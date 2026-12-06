import { generateText, streamText, type CoreMessage, type ToolSet } from "ai";
import {
  addMessage,
  addTaskStep,
  createTask,
  findRecurringMemoryCategories,
  formatMemoriesForPrompt,
  getSession,
  listMessages,
  updateSessionTitle,
  updateTaskStatus,
} from "@/lib/db";
import { conciergeBus } from "@/lib/events";
import { createConciergeTools } from "@/lib/browser/tools";
import { resolvePhoneDashboardUrl } from "@/lib/channels/router";
import { connectMcpTools } from "@/lib/mcp";
import {
  formatSkillCandidatesForPrompt,
  formatSkillsForPrompt,
} from "@/lib/skills";
import {
  ensureBriefingScheduler,
  formatBriefingForPrompt,
} from "@/lib/scheduler/briefing-cache";
import {
  createSpanId,
  createTraceId,
  recordTraceSpan,
} from "@/lib/telemetry/trace";
import { createDurableRun, updateDurableRun } from "@/lib/db/durable";
import { indexDocumentEmbedding } from "@/lib/db/hybrid-memory";
import type { ChannelType, MessageRecord, TaskRecord } from "@/lib/types";
import { tryResolveApprovalFromMessage } from "./approval-gate";
import { buildConciergeSystemPrompt } from "./prompts";
import { getLanguageModel, getProviderStatus } from "./provider";

declare global {
  var __conciergeSessionQueues: Map<string, Promise<unknown>> | undefined;
}

const sessionQueues: Map<string, Promise<unknown>> =
  globalThis.__conciergeSessionQueues ??
  (globalThis.__conciergeSessionQueues = new Map());

function enqueueSessionWork<T>(
  sessionId: string,
  fn: () => Promise<T>
): Promise<T> {
  const previous = sessionQueues.get(sessionId) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  const tracked = next.finally(() => {
    if (sessionQueues.get(sessionId) === tracked) {
      sessionQueues.delete(sessionId);
    }
  });
  sessionQueues.set(sessionId, tracked);
  return next;
}

export interface ConciergeTurnResult {
  sessionId: string;
  task: TaskRecord | null;
  userMessage: MessageRecord;
  assistantMessage: MessageRecord | null;
  handledApproval?: boolean;
}

function buildConversationHistory(sessionId: string): CoreMessage[] {
  const recent = listMessages(sessionId, 40);
  const filtered = recent
    .filter((m) => m.role === "user" || m.role === "assistant")
    .filter(
      (m) =>
        m.content !==
        "I completed the requested browser actions. Let me know what you would like me to do next."
    )
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

  // Auto-compact long threads: preserve the newest 12 turns verbatim and summarize earlier turns
  const totalChars = filtered.reduce((acc, m) => acc + m.content.length, 0);
  let compacted = filtered;
  if (filtered.length > 16 || totalChars > 16_000) {
    const keepRecent = 12;
    const older = filtered.slice(0, Math.max(0, filtered.length - keepRecent));
    const latest = filtered.slice(-keepRecent);
    if (older.length > 0) {
      const digest = older
        .map(
          (m) =>
            `- ${m.role === "user" ? "Owner" : "Aura"}: ${m.content.replace(/\s+/g, " ").slice(0, 180)}`
        )
        .join("\n");
      compacted = [
        {
          role: "user",
          content: `[Compacted summary of ${older.length} earlier messages in this session:\n${digest}]`,
        },
        ...latest,
      ];
    }
  }

  // Ensure history starts with a user message for strict OpenAI-compatible models
  const firstUserIdx = compacted.findIndex((m) => m.role === "user");
  return firstUserIdx > 0 ? compacted.slice(firstUserIdx) : compacted;
}

export function startConciergeTurn(params: {
  sessionId: string;
  userText: string;
  channel: ChannelType;
}): {
  userMessage: MessageRecord;
  task: TaskRecord | null;
  handledApproval: boolean;
  immediateReply?: string;
  completion: Promise<ConciergeTurnResult>;
} {
  const { sessionId, userText, channel } = params;
  const trimmed = userText.trim();

  const userMessage = addMessage({
    sessionId,
    role: "user",
    channel,
    content: trimmed,
  });

  conciergeBus.emitEvent({
    type: "message_added",
    sessionId,
    message: userMessage,
  });

  // Check if this message resolves a pending HITL approval in this session
  const approvalCheck = tryResolveApprovalFromMessage(sessionId, trimmed);
  if (approvalCheck.handled) {
    const replyText = approvalCheck.reply || "Approval updated.";
    const assistantMessage = addMessage({
      sessionId,
      role: "assistant",
      channel,
      content: replyText,
      metadata: { approvalId: approvalCheck.approval?.id },
    });
    conciergeBus.emitEvent({
      type: "message_added",
      sessionId,
      message: assistantMessage,
    });
    return {
      userMessage,
      task: null,
      handledApproval: true,
      immediateReply: replyText,
      completion: Promise.resolve({
        sessionId,
        task: null,
        userMessage,
        assistantMessage,
        handledApproval: true,
      }),
    };
  }

  // Auto-title session from the first meaningful user request
  const session = getSession(sessionId);
  if (session && session.title === "New Concierge Request") {
    const cleanTitle = trimmed.replace(/\s+/g, " ").slice(0, 64);
    if (cleanTitle.length > 0) {
      updateSessionTitle(sessionId, cleanTitle);
    }
  }

  const task = createTask(sessionId, trimmed);
  conciergeBus.emitEvent({
    type: "task_updated",
    sessionId,
    task,
  });

  const completion = enqueueSessionWork(sessionId, () =>
    executeConciergeTask({
      sessionId,
      task,
      channel,
      userMessage,
    })
  );

  return {
    userMessage,
    task,
    handledApproval: false,
    completion,
  };
}

async function executeConciergeTask(params: {
  sessionId: string;
  task: TaskRecord;
  channel: ChannelType;
  userMessage: MessageRecord;
}): Promise<ConciergeTurnResult> {
  const { sessionId, task, channel, userMessage } = params;

  const providerStatus = getProviderStatus();
  if (!providerStatus.isConfigured) {
    const setupReply = [
      "I am ready to run, but no LLM API key is configured yet.",
      "",
      "To activate your AI concierge:",
      "1. Copy `.env.example` to `.env.local` in `c:\\AGTEST`.",
      "2. Add `SILICONFLOW_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`.",
      "3. Restart the dev server and send your request again.",
      "",
      "In the meantime, you can already test the Live Browser controls, Memory panel, and Channel setup right here in the dashboard.",
    ].join("\n");

    const failedTask =
      updateTaskStatus(task.id, "failed", {
        error: providerStatus.setupHint || "Missing LLM API key",
        summary: "Waiting for LLM API key configuration",
      }) ?? task;

    conciergeBus.emitEvent({
      type: "task_updated",
      sessionId,
      task: failedTask,
    });

    const assistantMessage = addMessage({
      sessionId,
      role: "assistant",
      channel,
      content: setupReply,
      metadata: { taskId: task.id, needsSetup: true },
    });

    conciergeBus.emitEvent({
      type: "message_added",
      sessionId,
      message: assistantMessage,
    });

    return {
      sessionId,
      task: failedTask,
      userMessage,
      assistantMessage,
    };
  }

  let mcpClose: (() => Promise<void>) | null = null;
  const traceId = createTraceId();
  const spanId = createSpanId();
  const startedAtMs = Date.now();
  const startedAtIso = new Date(startedAtMs).toISOString();
  const durableRun = createDurableRun({
    sessionId,
    taskId: task.id,
    traceId,
    checkpoint: { goal: task.goal, channel },
  });

  try {
    const { model, provider, modelName } = getLanguageModel();
    const startStep = addTaskStep({
      taskId: task.id,
      kind: "info",
      title: `Started concierge run (${provider}/${modelName})`,
      detail: task.goal,
    });
    conciergeBus.emitEvent({
      type: "task_step",
      sessionId,
      taskId: task.id,
      step: startStep,
    });

    ensureBriefingScheduler();
    const system = buildConciergeSystemPrompt({
      memoriesBlock: formatMemoriesForPrompt(),
      briefingBlock: formatBriefingForPrompt(),
      skillsBlock: formatSkillsForPrompt(),
      skillSuggestionsBlock: formatSkillCandidatesForPrompt(
        findRecurringMemoryCategories(3)
      ),
      channel,
      nowIso: new Date().toISOString(),
      dashboardUrl: resolvePhoneDashboardUrl(),
    });

    const messages = buildConversationHistory(sessionId);
    const builtInTools = createConciergeTools({ sessionId, taskId: task.id });
    const mcp = await connectMcpTools({ sessionId, taskId: task.id });
    mcpClose = mcp.closeAll;

    const connectedMcp = mcp.servers.filter((s) => s.connected);
    if (connectedMcp.length > 0) {
      const mcpStep = addTaskStep({
        taskId: task.id,
        kind: "info",
        title: `Connected ${connectedMcp.length} MCP server${connectedMcp.length === 1 ? "" : "s"}`,
        detail: connectedMcp
          .map((s) => `${s.name} (${s.toolCount ?? 0} tools)`)
          .join(", "),
      });
      conciergeBus.emitEvent({
        type: "task_step",
        sessionId,
        taskId: task.id,
        step: mcpStep,
      });
    }

    const tools: ToolSet = { ...builtInTools, ...mcp.tools };

    const streamResult = streamText({
      model,
      system,
      messages,
      tools,
      maxSteps: 14,
      onStepFinish: ({ text, toolCalls }) => {
        if (text && text.trim().length > 0) {
          const thoughtStep = addTaskStep({
            taskId: task.id,
            kind: "thought",
            title: "Concierge update",
            detail: text.trim().slice(0, 600),
          });
          conciergeBus.emitEvent({
            type: "task_step",
            sessionId,
            taskId: task.id,
            step: thoughtStep,
          });
        }
        if (toolCalls && toolCalls.length > 0) {
          conciergeBus.emitEvent({
            type: "message_delta",
            sessionId,
            taskId: task.id,
            delta: "",
            reset: true,
          });
        }
      },
    });

    for await (const delta of streamResult.textStream) {
      if (delta) {
        conciergeBus.emitEvent({
          type: "message_delta",
          sessionId,
          taskId: task.id,
          delta,
        });
      }
    }

    const [resolvedText, resolvedSteps] = await Promise.all([
      streamResult.text,
      streamResult.steps,
    ]);

    const lastStepText = [...resolvedSteps]
      .reverse()
      .find((step) => step.text && step.text.trim().length > 0)
      ?.text.trim();
    let finalText = lastStepText || resolvedText.trim();
    if (!finalText) {
      // If the model finished tool steps (or returned blank) without writing a final answer,
      // ask it once without tools to produce a direct human reply.
      const followUp = await generateText({
        model,
        system,
        messages: [
          ...messages,
          {
            role: "user",
            content:
              "Please give a clear, direct final answer to my last message based on what you found.",
          },
        ],
      }).catch(() => null);
      finalText =
        followUp?.text.trim() ||
        "I finished checking that, but didn't get a full text response back from the model. Please try asking again or send /new to start a fresh thread.";
    }

    const completedTask =
      updateTaskStatus(task.id, "completed", {
        summary: finalText.slice(0, 240),
      }) ?? task;

    conciergeBus.emitEvent({
      type: "task_updated",
      sessionId,
      task: completedTask,
    });

    const assistantMessage = addMessage({
      sessionId,
      role: "assistant",
      channel,
      content: finalText,
      metadata: {
        taskId: task.id,
        traceId,
        provider,
        modelName,
        steps: resolvedSteps.length,
        durationMs: Date.now() - startedAtMs,
      },
    });

    updateDurableRun(durableRun.runId, {
      status: "completed",
      checkpoint: {
        goal: task.goal,
        steps: resolvedSteps.length,
        summary: finalText.slice(0, 240),
      },
    });

    void indexDocumentEmbedding({
      docId: assistantMessage.id,
      kind: "message",
      title: `Aura (${channel})`,
      content: finalText.slice(0, 1500),
    });

    recordTraceSpan({
      traceId,
      spanId,
      name: "aura.concierge.turn",
      startedAt: startedAtIso,
      durationMs: Date.now() - startedAtMs,
      status: "ok",
      attributes: {
        sessionId,
        taskId: task.id,
        channel,
        provider,
        modelName,
        steps: resolvedSteps.length,
        mcpServerCount: connectedMcp.length,
      },
    });

    conciergeBus.emitEvent({
      type: "message_added",
      sessionId,
      message: assistantMessage,
    });

    return {
      sessionId,
      task: completedTask,
      userMessage,
      assistantMessage,
    };
  } catch (err) {
    const apiErr = err as {
      message?: string;
      statusCode?: number;
      responseBody?: string;
    };
    const baseMsg = err instanceof Error ? err.message : String(err);
    const extraDetail =
      apiErr?.responseBody && typeof apiErr.responseBody === "string"
        ? ` (${apiErr.statusCode ?? "API"}: ${apiErr.responseBody.slice(0, 240)})`
        : "";
    const errorMsg = `${baseMsg}${extraDetail}`;
    const errStep = addTaskStep({
      taskId: task.id,
      kind: "error",
      title: "Concierge run encountered an error",
      detail: errorMsg,
    });
    conciergeBus.emitEvent({
      type: "task_step",
      sessionId,
      taskId: task.id,
      step: errStep,
    });

    const failedTask =
      updateTaskStatus(task.id, "failed", { error: errorMsg }) ?? task;

    conciergeBus.emitEvent({
      type: "task_updated",
      sessionId,
      task: failedTask,
    });

    const assistantMessage = addMessage({
      sessionId,
      role: "assistant",
      channel,
      content: `I ran into an error while handling that request: ${errorMsg}`,
      metadata: { taskId: task.id, error: errorMsg },
    });

    conciergeBus.emitEvent({
      type: "message_added",
      sessionId,
      message: assistantMessage,
    });

    updateDurableRun(durableRun.runId, {
      status: "failed",
      checkpoint: { error: errorMsg.slice(0, 240) },
    });

    recordTraceSpan({
      traceId,
      spanId,
      name: "aura.concierge.turn",
      startedAt: startedAtIso,
      durationMs: Date.now() - startedAtMs,
      status: "error",
      attributes: {
        sessionId,
        taskId: task.id,
        channel,
        error: errorMsg.slice(0, 240),
      },
    });

    return {
      sessionId,
      task: failedTask,
      userMessage,
      assistantMessage,
    };
  } finally {
    if (mcpClose) {
      await mcpClose();
    }
  }
}
