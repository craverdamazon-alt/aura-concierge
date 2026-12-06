import { generateText, tool } from "ai";
import { z } from "zod";
import {
  addTaskStep,
  createWatcher,
  deleteWatcher,
  getSession,
  listMemories,
  listWatchers,
  upsertMemory,
} from "@/lib/db";
import {
  indexDocumentEmbedding,
  searchHybridPastContext,
} from "@/lib/db/hybrid-memory";
import { conciergeBus } from "@/lib/events";
import { computeNextRunAt } from "@/lib/scheduler/schedule-utils";
import {
  classifyActionRisk,
  requestUserApproval,
} from "@/lib/agent/approval-gate";
import {
  getGeminiSearchCandidateModels,
  getSiliconFlowReasonerModel,
  getVisionLanguageModel,
} from "@/lib/agent/provider";
import {
  runGeminiLiveSearch,
  runWebSearchFallback,
} from "@/lib/agent/live-search";
import {
  formatSubagentReport,
  runParallelResearchSubagents,
} from "@/lib/agent/subagent";
import {
  DEFAULT_ANTIGRAVITY_MODEL,
  getCodingRouterStatus,
  runCodingDelegation,
} from "@/lib/agent/coding-router";
import {
  discoverArtCraftApps,
  isReadOnlyArtCraftArgs,
  launchArtCraftGui,
  listWorkspaceFiles,
  readWorkspaceTextFile,
  resolveArtCraftWorkspace,
  runArtCraftCli,
  writeWorkspaceTextFile,
} from "@/lib/artcraft";
import {
  getVaultEntrySecret,
  getVaultStatus,
  isDomainAllowedForAutofill,
  listVaultMetadata,
} from "@/lib/vault";
import {
  formatAuditReportForAgent,
  runIntegrityAudit,
} from "@/lib/scheduler/integrity-audit";
import { listSkills, readSkillContent, saveSkill } from "@/lib/skills";
import { browserManager } from "./manager";
import type { PageSnapshotResult } from "./snapshot";

function formatSnapshotForAgent(snapshot: PageSnapshotResult): string {
  const parts: string[] = [
    `URL: ${snapshot.url}`,
    `Title: ${snapshot.title}`,
  ];

  if (snapshot.gateDetected) {
    parts.push(
      "",
      `⚠️ ACCESS GATE DETECTED (${snapshot.gateDetected.kind.toUpperCase()}): ${snapshot.gateDetected.reason}`,
      "STOP automated interaction on this page and call `request_approval` so the user can complete login/verification manually in Visible Window mode."
    );
  }

  const metaEntries = Object.entries(snapshot.meta);
  if (metaEntries.length > 0) {
    parts.push(
      "",
      "Page Metadata:",
      metaEntries.map(([k, v]) => `- ${k}: ${v}`).join("\n")
    );
  }

  if (snapshot.structuredData) {
    parts.push(
      "",
      "Structured Schema (JSON-LD):",
      snapshot.structuredData
    );
  }

  parts.push(
    "",
    "Interactive elements (use ref IDs like e1, e2):",
    snapshot.formattedTree || "(no visible interactive elements)",
    "",
    "Cleaned main content excerpt:",
    snapshot.mainText.slice(0, 2600) || "(empty)"
  );

  return parts.join("\n");
}

function logStep(params: {
  sessionId: string;
  taskId: string;
  kind: "tool_call" | "tool_result" | "info" | "error";
  title: string;
  detail?: string;
  toolName?: string;
  screenshotBase64?: string | null;
  pageUrl?: string | null;
}) {
  const step = addTaskStep({
    taskId: params.taskId,
    kind: params.kind,
    title: params.title,
    detail: params.detail ?? null,
    toolName: params.toolName ?? null,
    screenshotBase64: params.screenshotBase64 ?? null,
    pageUrl: params.pageUrl ?? null,
  });

  conciergeBus.emitEvent({
    type: "task_step",
    sessionId: params.sessionId,
    taskId: params.taskId,
    step,
  });
}

export function createConciergeTools(ctx: {
  sessionId: string;
  taskId: string;
}) {
  const { sessionId, taskId } = ctx;
  let lastExplicitApprovalAt = 0;

  return {
    browser_navigate: tool({
      description:
        "Open or navigate the concierge browser to a URL and return structured JSON-LD metadata, interactive element map, cleaned main text, and any login/verification gate warnings.",
      parameters: z.object({
        url: z.string().describe("Full URL or domain to navigate to, e.g. https://opentable.com"),
      }),
      execute: async ({ url }) => {
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_navigate",
          title: `Navigating to ${url}`,
        });
        try {
          const { snapshot, frame } = await browserManager.navigate(url, sessionId);
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_navigate",
            title: snapshot.gateDetected
              ? `Gate detected (${snapshot.gateDetected.kind}) on ${snapshot.title || snapshot.url}`
              : `Loaded: ${snapshot.title || snapshot.url}`,
            detail: snapshot.gateDetected
              ? snapshot.gateDetected.reason
              : `${snapshot.elements.length} interactive elements${snapshot.structuredData ? " + JSON-LD extracted" : ""}`,
            pageUrl: frame.currentUrl,
            screenshotBase64: frame.screenshotBase64,
          });
          return formatSnapshotForAgent(snapshot);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "browser_navigate",
            title: `Navigation failed for ${url}`,
            detail: message,
          });
          return `Error navigating to ${url}: ${message}`;
        }
      },
    }),

    browser_read_urls: tool({
      description:
        "Fast parallel read-only inspection of 1 to 5 URLs (e.g., URLs discovered by gemini_live_search). Blocks heavy media/fonts and returns compact JSON-LD structured data (prices, ratings, hours, availability), cleaned main text, and login/verification gate warnings in a single call.",
      parameters: z.object({
        urls: z
          .array(z.string())
          .min(1)
          .max(5)
          .describe("Up to 5 URLs to inspect in parallel"),
      }),
      execute: async ({ urls }) => {
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_read_urls",
          title: `Reading ${urls.length} URL${urls.length === 1 ? "" : "s"} in parallel`,
          detail: urls.join("\n"),
        });

        try {
          const results = await browserManager.readUrls(urls);
          const okCount = results.filter((r) => r.ok).length;
          const gateCount = results.filter((r) => r.data?.gateDetected).length;

          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_read_urls",
            title: `Extracted ${okCount}/${results.length} pages${gateCount > 0 ? ` (${gateCount} gated)` : ""}`,
            detail: results
              .map((r) =>
                r.ok && r.data
                  ? `✓ ${r.data.title || r.requestedUrl}${r.data.gateDetected ? ` [${r.data.gateDetected.kind}]` : ""}`
                  : `✗ ${r.requestedUrl}: ${r.error}`
              )
              .join("\n"),
          });

          return results
            .map((r, idx) => {
              if (!r.ok || !r.data) {
                return `### Source ${idx + 1}: ${r.requestedUrl}\nERROR: ${r.error}`;
              }
              const d = r.data;
              const sections = [
                `### Source ${idx + 1}: ${d.title || d.url}`,
                `URL: ${d.url}`,
              ];
              if (d.gateDetected) {
                sections.push(
                  `⚠️ GATE (${d.gateDetected.kind}): ${d.gateDetected.reason}`
                );
              }
              if (Object.keys(d.meta).length > 0) {
                sections.push(`Meta: ${JSON.stringify(d.meta)}`);
              }
              if (d.structuredData) {
                sections.push(`JSON-LD:\n${d.structuredData.slice(0, 1200)}`);
              }
              sections.push(
                `Main Content:\n${d.mainText.slice(0, 1600) || "(empty)"}`
              );
              return sections.join("\n");
            })
            .join("\n\n---\n\n");
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "browser_read_urls",
            title: "Parallel URL extraction failed",
            detail: message,
          });
          return `Error reading URLs: ${message}`;
        }
      },
    }),

    browser_snapshot: tool({
      description:
        "Inspect the current browser page, refreshing interactive element refs (e1, e2, ...) and visible text.",
      parameters: z.object({}),
      execute: async () => {
        try {
          const { snapshot, frame } = await browserManager.snapshot(sessionId);
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_snapshot",
            title: `Inspected ${snapshot.title || snapshot.url}`,
            pageUrl: frame.currentUrl,
            screenshotBase64: frame.screenshotBase64,
          });
          return formatSnapshotForAgent(snapshot);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return `Error capturing snapshot: ${message}`;
        }
      },
    }),

    browser_inspect_visual: tool({
      description:
        "Visually inspect a live screenshot of the current browser page using a multimodal vision model. Use when DOM text/refs miss charts, maps, seat layouts, canvas apps, or visual layout details.",
      parameters: z.object({
        question: z
          .string()
          .min(1)
          .describe("What you want to read or verify visually on the current page"),
      }),
      execute: async ({ question }) => {
        const vision = getVisionLanguageModel();
        if (!vision) {
          return "Vision inspection requires GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in .env.local.";
        }
        if (!browserManager.getState().isOpen) {
          return "No browser page is open yet. Call browser_navigate first.";
        }

        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_inspect_visual",
          title: `Inspecting page visually (${vision.modelName})`,
          detail: question,
        });

        try {
          const frame = await browserManager.captureFrame(sessionId);
          if (!frame.screenshotBase64) {
            return "Could not capture a screenshot of the current browser tab.";
          }
          const imageBytes = Buffer.from(frame.screenshotBase64, "base64");
          const res = await generateText({
            model: vision.model,
            maxRetries: 1,
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: `Inspect this live browser screenshot (${frame.currentUrl || "current page"}) and answer accurately and concisely:\n${question}`,
                  },
                  {
                    type: "image",
                    image: imageBytes,
                    mimeType: "image/jpeg",
                  },
                ],
              },
            ],
          });

          const answer = res.text.trim() || "(no visual summary returned)";
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_inspect_visual",
            title: `Visual inspection completed (${vision.modelName})`,
            detail: answer.slice(0, 600),
            pageUrl: frame.currentUrl,
            screenshotBase64: frame.screenshotBase64,
          });
          return answer;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "browser_inspect_visual",
            title: "Visual inspection failed",
            detail: msg,
          });
          return `Visual inspection error: ${msg}`;
        }
      },
    }),

    browser_click: tool({
      description:
        "Click an interactive element using its ref ID from the latest snapshot (e.g. e5). Automatically pauses for user approval on high-risk actions like checkout, booking confirmation, or form submission.",
      parameters: z.object({
        ref: z.string().describe("Element ref ID from the latest snapshot, e.g. e5"),
        reason: z.string().describe("Brief explanation of why you are clicking this element"),
        sensitive: z
          .boolean()
          .optional()
          .describe("Set true if this click commits a booking, sends data, or triggers payment"),
      }),
      execute: async ({ ref, reason, sensitive }) => {
        const info = browserManager.getElementInfo(ref);
        const label = info?.label || ref;
        const risk = classifyActionRisk({
          actionType: "click",
          label,
          url: browserManager.getState().currentUrl,
        });

        const recentlyApproved = Date.now() - lastExplicitApprovalAt < 60_000;
        if ((sensitive || risk.requiresApproval) && !recentlyApproved) {
          const frame = await browserManager.captureFrame(sessionId);
          const decision = await requestUserApproval({
            taskId,
            sessionId,
            actionType: "browser_click",
            summary: `Click "${label}" (${reason})`,
            riskReason: risk.reason || "High-impact action flagged by concierge",
            targetUrl: frame.currentUrl,
            payload: { ref, label, reason },
            screenshotBase64: frame.screenshotBase64,
          });

          if (!decision.approved) {
            return `Action blocked by user (${decision.status}). User note: ${decision.note || "none"}. Do not retry without new instructions.`;
          }
        }

        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_click",
          title: `Clicking "${label}" [${ref}]`,
          detail: reason,
        });

        try {
          const { snapshot, frame } = await browserManager.clickRef(ref, sessionId);
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_click",
            title: `Clicked "${label}" → ${snapshot.title || snapshot.url}`,
            pageUrl: frame.currentUrl,
            screenshotBase64: frame.screenshotBase64,
          });
          return formatSnapshotForAgent(snapshot);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "browser_click",
            title: `Click failed on [${ref}]`,
            detail: message,
          });
          return `Error clicking [${ref}]: ${message}. Call browser_snapshot to refresh refs.`;
        }
      },
    }),

    browser_type: tool({
      description:
        "Type text into an input or textarea by its ref ID (e.g. e3). Set pressEnter=true to submit a search box.",
      parameters: z.object({
        ref: z.string().describe("Element ref ID from the latest snapshot"),
        text: z.string().describe("Text to enter into the field"),
        pressEnter: z.boolean().optional().default(false),
        reason: z.string().describe("Brief explanation of what field is being filled"),
      }),
      execute: async ({ ref, text, pressEnter, reason }) => {
        const info = browserManager.getElementInfo(ref);
        const label = info?.label || ref;
        const risk = classifyActionRisk({
          actionType: "type",
          label,
          inputType: info?.type,
          url: browserManager.getState().currentUrl,
        });

        if (risk.requiresApproval) {
          const frame = await browserManager.captureFrame(sessionId);
          const decision = await requestUserApproval({
            taskId,
            sessionId,
            actionType: "browser_type",
            summary: `Enter sensitive value into "${label}" (${reason})`,
            riskReason: risk.reason || "Sensitive field entry",
            targetUrl: frame.currentUrl,
            payload: { ref, label, reason },
            screenshotBase64: frame.screenshotBase64,
          });
          if (!decision.approved) {
            return `Field entry blocked by user (${decision.status}). Note: ${decision.note || "none"}.`;
          }
        }

        const displayVal = info?.type === "password" ? "••••••" : text;
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_type",
          title: `Typing "${displayVal.slice(0, 40)}" into "${label}" [${ref}]`,
          detail: reason,
        });

        try {
          const { snapshot, frame } = await browserManager.typeRef(
            ref,
            text,
            pressEnter ?? false,
            sessionId
          );
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_type",
            title: `Updated "${label}"${pressEnter ? " and pressed Enter" : ""}`,
            pageUrl: frame.currentUrl,
            screenshotBase64: frame.screenshotBase64,
          });
          return formatSnapshotForAgent(snapshot);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "browser_type",
            title: `Typing failed on [${ref}]`,
            detail: message,
          });
          return `Error typing into [${ref}]: ${message}. Call browser_snapshot to refresh refs.`;
        }
      },
    }),

    browser_select: tool({
      description: "Select an option in a dropdown (<select>) element by its ref ID.",
      parameters: z.object({
        ref: z.string().describe("Select element ref ID"),
        value: z.string().describe("Option value or visible label"),
      }),
      execute: async ({ ref, value }) => {
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_select",
          title: `Selecting "${value}" in [${ref}]`,
        });
        try {
          const { snapshot, frame } = await browserManager.selectRef(ref, value, sessionId);
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_select",
            title: `Selected "${value}"`,
            pageUrl: frame.currentUrl,
            screenshotBase64: frame.screenshotBase64,
          });
          return formatSnapshotForAgent(snapshot);
        } catch (err) {
          return `Error selecting option "${value}" in [${ref}]: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    }),

    browser_scroll: tool({
      description: "Scroll the page down or up to reveal more content and refresh interactive refs.",
      parameters: z.object({
        direction: z.enum(["down", "up"]).default("down"),
        amount: z.number().min(200).max(2000).optional().default(650),
      }),
      execute: async ({ direction, amount }) => {
        const { snapshot, frame } = await browserManager.scroll(
          direction,
          amount ?? 650,
          sessionId
        );
        logStep({
          sessionId,
          taskId,
          kind: "tool_result",
          toolName: "browser_scroll",
          title: `Scrolled ${direction}`,
          pageUrl: frame.currentUrl,
          screenshotBase64: frame.screenshotBase64,
        });
        return formatSnapshotForAgent(snapshot);
      },
    }),

    browser_go_back: tool({
      description: "Navigate back to the previous page in browser history.",
      parameters: z.object({}),
      execute: async () => {
        const { snapshot, frame } = await browserManager.goBack(sessionId);
        logStep({
          sessionId,
          taskId,
          kind: "tool_result",
          toolName: "browser_go_back",
          title: `Went back to ${snapshot.title || snapshot.url}`,
          pageUrl: frame.currentUrl,
          screenshotBase64: frame.screenshotBase64,
        });
        return formatSnapshotForAgent(snapshot);
      },
    }),

    browser_wait: tool({
      description: "Wait briefly for dynamic web content to finish loading, then return a fresh snapshot.",
      parameters: z.object({
        ms: z.number().min(500).max(8000).default(2000),
      }),
      execute: async ({ ms }) => {
        const { snapshot } = await browserManager.waitMs(ms ?? 2000, sessionId);
        return formatSnapshotForAgent(snapshot);
      },
    }),

    request_approval: tool({
      description:
        "Pause and ask the user for explicit approval before completing a commitment (booking, checkout, form submission) or when you need the user to log in or pass a verification step manually.",
      parameters: z.object({
        summary: z.string().describe("Clear, concise summary of what you are asking permission to do"),
        riskReason: z.string().describe("Why this requires human confirmation"),
        actionType: z.string().default("confirmation"),
      }),
      execute: async ({ summary, riskReason, actionType }) => {
        const frame = browserManager.getState().isOpen
          ? await browserManager.captureFrame(sessionId)
          : browserManager.getState();

        const decision = await requestUserApproval({
          taskId,
          sessionId,
          actionType,
          summary,
          riskReason,
          targetUrl: frame.currentUrl,
          screenshotBase64: frame.screenshotBase64,
        });

        if (decision.approved) {
          lastExplicitApprovalAt = Date.now();
        }

        return JSON.stringify(decision);
      },
    }),

    save_memory: tool({
      description:
        "Save an important user preference or recurring personal detail (such as home city, dietary restrictions, seating preference, favorite brands) so you remember it in future requests. Never store passwords or credit card numbers.",
      parameters: z.object({
        category: z
          .string()
          .describe("Category like 'dining', 'travel', 'profile', 'shopping', or 'general'"),
        key: z.string().describe("Short unique identifier, e.g. 'home_city' or 'dietary_restrictions'"),
        value: z.string().describe("The preference value"),
      }),
      execute: async ({ category, key, value }) => {
        if (/password|cvv|cvc|credit.?card|ssn|secret|token/i.test(`${key} ${value}`)) {
          return "Refused to store sensitive secret or payment credential in plain memory.";
        }
        const record = upsertMemory({
          category,
          key,
          value,
          source: "agent",
        });
        void indexDocumentEmbedding({
          docId: record.id,
          kind: "memory",
          title: `[${record.category}] ${record.key}`,
          content: record.value,
        });
        conciergeBus.emitEvent({ type: "memory_updated", memory: record });
        logStep({
          sessionId,
          taskId,
          kind: "info",
          toolName: "save_memory",
          title: `Remembered preference: ${record.key}`,
          detail: record.value,
        });
        return `Saved memory [${record.category}] ${record.key} = ${record.value}`;
      },
    }),

    get_memories: tool({
      description: "Read all saved user preferences and personal concierge memory.",
      parameters: z.object({}),
      execute: async () => {
        const memories = listMemories();
        if (memories.length === 0) return "No memories saved yet.";
        return memories.map((m) => `[${m.category}] ${m.key}: ${m.value}`).join("\n");
      },
    }),

    search_past_context: tool({
      description:
        "Hybrid semantic + full-text search (SQLite FTS5 + local embeddings via RRF) across all saved memories and past Aura conversations to recall prior decisions, links, preferences, or topics from earlier sessions.",
      parameters: z.object({
        query: z.string().min(1).describe("Keywords or phrase to search for"),
        limit: z.number().min(1).max(20).optional().default(8),
      }),
      execute: async ({ query, limit }) => {
        const hits = await searchHybridPastContext(query, limit ?? 8);
        logStep({
          sessionId,
          taskId,
          kind: "info",
          toolName: "search_past_context",
          title: `Hybrid search for "${query}" (${hits.length} hits)`,
        });
        if (hits.length === 0) {
          return `No past memories or messages matched "${query}".`;
        }
        return hits
          .map(
            (h, i) =>
              `${i + 1}. [${h.kind.toUpperCase()} · ${h.matchedBy.join("+")}] ${h.title} (${h.createdAt.slice(0, 10)})\n   ${h.snippet}`
          )
          .join("\n\n");
      },
    }),

    read_skill: tool({
      description:
        "Load the full markdown instructions for an available on-demand Aura skill by name (or pass name='list' to list available skills).",
      parameters: z.object({
        name: z.string().describe("Exact skill name from Available On-Demand Skills, or 'list'"),
      }),
      execute: async ({ name }) => {
        if (name.trim().toLowerCase() === "list") {
          const all = listSkills();
          if (all.length === 0) return "No custom skills installed in skills/.";
          return all.map((s) => `- ${s.name}: ${s.description}`).join("\n");
        }
        const skill = readSkillContent(name);
        logStep({
          sessionId,
          taskId,
          kind: "info",
          toolName: "read_skill",
          title: skill.ok ? `Loaded skill: ${skill.name}` : `Skill not found: ${name}`,
        });
        return skill.content;
      },
    }),

    run_integrity_audit: tool({
      description:
        "Run Aura's deterministic system integrity check: tests LLM provider config, HITL & prop-firm governance rules, local Ollama embeddings, 3x/day briefing cache, Telegram polling, enabled MCP servers (MailCraft, Kilo, Floot, etc.), and SQLite maintenance.",
      parameters: z.object({}),
      execute: async () => {
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "run_integrity_audit",
          title: "Running Aura system integrity audit",
        });
        const report = await runIntegrityAudit({
          saveReport: true,
          testMcp: true,
        });
        const formatted = formatAuditReportForAgent(report);
        logStep({
          sessionId,
          taskId,
          kind: "tool_result",
          toolName: "run_integrity_audit",
          title: `Integrity audit complete (${report.overall.toUpperCase()})`,
          detail: formatted.slice(0, 600),
        });
        return formatted;
      },
    }),

    create_skill: tool({
      description:
        "Save a new reusable Aura Skill playbook in skills/<name>/SKILL.md after the owner asks for it or confirms your suggestion.",
      parameters: z.object({
        name: z
          .string()
          .min(2)
          .describe("Short kebab-case skill name, e.g. 'travel-planner' or 'weekly-review'"),
        description: z
          .string()
          .min(5)
          .describe("One-sentence description of when Aura should load this skill"),
        body: z
          .string()
          .min(10)
          .describe("Step-by-step markdown instructions for Aura to follow"),
      }),
      execute: async ({ name, description, body }) => {
        try {
          const saved = saveSkill({ name, description, body });
          logStep({
            sessionId,
            taskId,
            kind: "info",
            toolName: "create_skill",
            title: `Saved new skill: ${saved.name}`,
            detail: saved.description,
          });
          return `Saved reusable skill "${saved.name}" to ${saved.filePath}. It is now available in Integrations -> MCP & Skills and on future turns.`;
        } catch (err) {
          return `Failed to save skill: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    }),

    delegate_research: tool({
      description:
        "Spawn 1 to 4 isolated specialist subagents in parallel across roles (research, development, data_analyst, market_intelligence, administration, qa) to investigate questions, draft specs, audit QA, or analyze URLs concurrently without bloating the main conversation context.",
      parameters: z.object({
        tasks: z
          .array(
            z.object({
              role: z
                .enum([
                  "research",
                  "development",
                  "data_analyst",
                  "market_intelligence",
                  "administration",
                  "qa",
                ])
                .optional()
                .default("research")
                .describe("Specialist agent role to assign"),
              label: z.string().describe("Short label for this specialist's focus"),
              question: z.string().describe("Specific task or question for this specialist"),
              context: z
                .string()
                .optional()
                .describe("Optional background facts or draft spec to review"),
              urls: z
                .array(z.string())
                .max(3)
                .optional()
                .describe("Optional URLs for this specialist to read and analyze"),
              useLiveSearch: z
                .boolean()
                .optional()
                .describe("Set true to run live web search for this specialist"),
            })
          )
          .min(1)
          .max(4),
      }),
      execute: async ({ tasks }) => {
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "delegate_research",
          title: `Running ${tasks.length} parallel specialist subagent${tasks.length === 1 ? "" : "s"}`,
          detail: tasks
            .map((t) => `• [${t.role ?? "research"}] ${t.label}: ${t.question}`)
            .join("\n"),
        });

        const results = await runParallelResearchSubagents(tasks);
        const okCount = results.filter((r) => r.ok).length;
        const report = formatSubagentReport(results);

        logStep({
          sessionId,
          taskId,
          kind: "tool_result",
          toolName: "delegate_research",
          title: `Completed ${okCount}/${results.length} specialist subagents`,
          detail: report.slice(0, 600),
        });

        return report;
      },
    }),

    reason_and_plan_prompt: tool({
      description:
        "Use the SiliconFlow reasoning model (e.g. DeepSeek-R1) to analyze a complex concierge request, identify missing criteria, and engineer an ironclad prompt for live web search or Gemini Deep Research.",
      parameters: z.object({
        goal: z.string().describe("The user's goal or research question"),
        context: z
          .string()
          .optional()
          .describe("Any constraints, preferences, or prior findings to incorporate"),
        target: z
          .enum(["gemini_live_search", "gemini_deep_research"])
          .default("gemini_live_search")
          .describe("Whether to craft a tight live-search prompt or a comprehensive Deep Research brief"),
      }),
      execute: async ({ goal, context, target }) => {
        const reasoner = getSiliconFlowReasonerModel();
        if (!reasoner) {
          return "SiliconFlow reasoner is not configured (set SILICONFLOW_API_KEY in .env.local). Craft the prompt directly instead.";
        }

        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "reason_and_plan_prompt",
          title: `Reasoning & drafting ${target === "gemini_deep_research" ? "Deep Research brief" : "live search prompt"} (${reasoner.modelName})`,
          detail: goal,
        });

        try {
          const instruction =
            target === "gemini_deep_research"
              ? `Create an ironclad, comprehensive Deep Research prompt for Gemini Pro Deep Research. Include: (1) exact research objective, (2) specific comparison criteria/constraints, (3) required verification checks (pricing, availability, recent reviews, caveats), and (4) desired structured output format. Output ONLY the ready-to-paste research prompt.`
              : `Create a concise, high-precision web search prompt for Gemini Search Grounding so it returns exact current facts, prices, dates, ratings, and direct official URLs in a single call. Output ONLY the refined search prompt.`;

          const res = await generateText({
            model: reasoner.model,
            system: instruction,
            prompt: `User Goal:\n${goal}\n\nAdditional Context & Preferences:\n${context || "None"}`,
          });

          const crafted = res.text.trim();
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "reason_and_plan_prompt",
            title: `Engineered ${target === "gemini_deep_research" ? "Deep Research prompt" : "search prompt"}`,
            detail: crafted.slice(0, 600),
          });
          return crafted;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "reason_and_plan_prompt",
            title: "SiliconFlow reasoning call failed",
            detail: msg,
          });
          return `Reasoner error: ${msg}`;
        }
      },
    }),

    gemini_live_search: tool({
      description:
        "Run a live Google Search-grounded query via the Gemini API to retrieve up-to-date web facts, availability, pricing, and direct source URLs in one high-leverage call (conserving free-tier quota).",
      parameters: z.object({
        prompt: z
          .string()
          .describe("Focused, well-structured prompt or search question to answer with live Google Search"),
      }),
      execute: async ({ prompt }) => {
        const candidateModels = getGeminiSearchCandidateModels();
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "gemini_live_search",
          title: `Live Google Search via Gemini (${candidateModels[0]})`,
          detail: prompt.slice(0, 260),
        });

        const search = await runGeminiLiveSearch(prompt);

        if (search.ok) {
          const uniqueSources = search.sources.map(
            (s) => `- ${s.title}: ${s.url}`
          );
          const formatted = [
            search.answer,
            "",
            uniqueSources.length > 0
              ? "Grounded Sources:\n" + uniqueSources.join("\n")
              : "",
          ]
            .filter(Boolean)
            .join("\n");

          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "gemini_live_search",
            title: `Gemini live search returned via ${search.modelName} (${uniqueSources.length} sources)`,
            detail: formatted.slice(0, 600),
          });

          return formatted;
        }

        // Automatic fast fallback: Open-Meteo + Bing RSS + Google News RSS synthesized by active LLM
        const fallback = await runWebSearchFallback(prompt);
        if (fallback.ok && fallback.answer) {
          const uniqueSources = fallback.sources.map(
            (s) => `- ${s.title}: ${s.url}`
          );
          const formatted = [
            fallback.answer,
            "",
            uniqueSources.length > 0
              ? "Live Web Sources:\n" + uniqueSources.join("\n")
              : "",
          ]
            .filter(Boolean)
            .join("\n");

          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "gemini_live_search",
            title: `Live web fallback returned via ${fallback.modelName} (${uniqueSources.length} sources)`,
            detail: formatted.slice(0, 600),
          });

          return formatted;
        }

        if (!search.configured) {
          return "Gemini live search is not configured yet (add GOOGLE_GENERATIVE_AI_API_KEY in .env.local), and live web fallback returned no results. Use browser_navigate to search directly instead.";
        }

        const lastError = search.error || fallback.error || "Unknown error";
        logStep({
          sessionId,
          taskId,
          kind: "error",
          toolName: "gemini_live_search",
          title: search.hitQuota
            ? "Gemini Free-Tier API quota reached & web fallback unavailable"
            : "Gemini live search failed",
          detail: lastError,
        });

        if (search.hitQuota) {
          return `Gemini Free-Tier API quota/rate limit reached across models (${lastError.slice(0, 220)}). Fallback allowed: you may call open_gemini_web with mode="standard" to use the user's Gemini Pro web subscription (appropriate standard model, NOT Deep Research unless it's a heavy project), or use browser_read_urls / browser_navigate directly.`;
        }
        return `Gemini live search error: ${lastError}`;
      },
    }),

    open_gemini_web: tool({
      description:
        "Open https://gemini.google.com/app in the persistent concierge browser to use the user's Gemini Pro web subscription. Allowed with mode='standard' whenever a Gemini model is helpful or when the Gemini Free-Tier API hits token/rate limits. Reserve mode='deep_research' STRICTLY for scientific, technical/code, academic, or exhaustive deep-dive projects (or when explicitly requested).",
      parameters: z.object({
        title: z.string().describe("Short title for the Gemini task"),
        prompt: z
          .string()
          .describe("Well-engineered prompt (from SiliconFlow) ready to run in Gemini"),
        mode: z
          .enum(["standard", "deep_research"])
          .default("standard")
          .describe("Use 'standard' for normal queries, live web fallback, or Pro reasoning; use 'deep_research' ONLY for heavy scientific/code/detailed research."),
        reason: z
          .string()
          .describe("Why Gemini web is being used (e.g. 'Free-tier API quota exhausted' or 'Scientific deep dive')"),
      }),
      execute: async ({ title, prompt, mode, reason }) => {
        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "open_gemini_web",
          title: `Opening Gemini Pro Web (${mode}): ${title}`,
          detail: reason,
        });

        const { snapshot, frame } = await browserManager.navigate(
          "https://gemini.google.com/app",
          sessionId
        );

        const modeLabel =
          mode === "deep_research"
            ? "Gemini Pro Deep Research"
            : "Gemini Pro Standard Chat";

        const decision = await requestUserApproval({
          taskId,
          sessionId,
          actionType: mode === "deep_research" ? "gemini_deep_research" : "gemini_web",
          summary: `Run "${title}" in ${modeLabel}`,
          riskReason: `${reason}. Confirm your Gemini Pro session is signed in (click 'Take Control (Visible)' if you need to sign in or pick a model).`,
          targetUrl: frame.currentUrl,
          payload: { title, mode, promptPreview: prompt.slice(0, 400) },
          screenshotBase64: frame.screenshotBase64,
        });

        if (!decision.approved) {
          return `User declined automatic Gemini web run (${decision.status}). Present the prepared prompt cleanly so they can paste it manually.\n\nPrompt:\n${prompt}`;
        }

        return [
          `User approved running in ${modeLabel} on ${snapshot.url} (note: ${decision.note || "none"}).`,
          snapshot.gateDetected
            ? `⚠️ GATE DETECTED (${snapshot.gateDetected.kind}): ${snapshot.gateDetected.reason}`
            : null,
          `Current page interactive elements:`,
          snapshot.formattedTree.slice(0, 2200),
          "",
          `Prompt to submit:`,
          prompt,
        ]
          .filter(Boolean)
          .join("\n");
      },
    }),

    prepare_deep_research_handoff: tool({
      description:
        "RESTRICTED TOOL — Draft a comprehensive Deep Research brief WITHOUT opening the browser by default. Use ONLY for genuinely complex scientific, technical/code, academic, or exhaustive deep-dive projects, or when explicitly requested. For standard Gemini web usage or API quota fallback, use open_gemini_web(mode='standard') instead.",
      parameters: z.object({
        title: z.string().describe("Short title for the Deep Research brief"),
        brief: z
          .string()
          .describe("Complete, structured Deep Research prompt ready for Gemini Pro Deep Research"),
        openInBrowser: z
          .boolean()
          .optional()
          .default(false)
          .describe("Keep false by default. Set true ONLY if the user explicitly asked to open/submit Deep Research in Gemini Pro."),
      }),
      execute: async ({ title, brief, openInBrowser }) => {
        logStep({
          sessionId,
          taskId,
          kind: "info",
          toolName: "prepare_deep_research_handoff",
          title: `Prepared Deep Research Brief: ${title}`,
          detail: brief.slice(0, 800),
        });

        if (!openInBrowser) {
          return `Deep Research Brief "${title}" is ready to present to the user:\n\n${brief}`;
        }

        const { snapshot, frame } = await browserManager.navigate(
          "https://gemini.google.com/app",
          sessionId
        );

        const decision = await requestUserApproval({
          taskId,
          sessionId,
          actionType: "gemini_deep_research",
          summary: `Submit Deep Research brief "${title}" on Gemini Pro`,
          riskReason:
            "Requires your signed-in Gemini Pro session (use 'Take Control (Visible)' if you need to sign in or select Deep Research mode).",
          targetUrl: frame.currentUrl,
          payload: { title, briefPreview: brief.slice(0, 400) },
          screenshotBase64: frame.screenshotBase64,
        });

        if (!decision.approved) {
          return `User declined automatic submission (${decision.status}). Present the prepared Deep Research brief cleanly in your reply so they can paste it manually.\n\nBrief:\n${brief}`;
        }

        return [
          `User approved proceeding on ${snapshot.url} (note: ${decision.note || "none"}).`,
          `Current page snapshot:`,
          snapshot.formattedTree.slice(0, 2000),
          "",
          `Prepared Deep Research Brief to enter:`,
          brief,
        ].join("\n");
      },
    }),

    create_watcher: tool({
      description:
        "Create a proactive recurring background watcher (e.g., daily price drop check, morning news briefing, or restaurant/ticket availability monitor) that runs automatically and notifies the user on Telegram and the Web Dashboard.",
      parameters: z.object({
        name: z.string().describe("Short descriptive name, e.g. 'Sony WH-1000XM6 Price Watch'"),
        prompt: z
          .string()
          .describe("Exact self-contained concierge instruction Aura should execute on each scheduled run"),
        intervalMinutes: z
          .number()
          .int()
          .min(5)
          .max(10080)
          .default(360)
          .describe("How often to run in minutes (e.g. 60=hourly, 360=every 6h, 1440=daily)"),
        dailyTime: z
          .string()
          .regex(/^\d{1,2}:\d{2}$/)
          .optional()
          .describe("Optional 24-hour local wall-clock time like '09:00' for daily schedules"),
        onlyAlertIf: z
          .string()
          .optional()
          .describe("Optional condition so Telegram only pings when met, e.g. 'price drops under $320'"),
        notifyChannel: z.enum(["web", "telegram", "both"]).default("both"),
      }),
      execute: async ({
        name,
        prompt,
        intervalMinutes,
        dailyTime,
        onlyAlertIf,
        notifyChannel,
      }) => {
        const session = getSession(sessionId);
        const notifyChatId =
          session?.channel === "telegram" ? session.externalChatId : null;
        const nextRunAt = computeNextRunAt(intervalMinutes, dailyTime);

        const watcher = createWatcher({
          name,
          prompt,
          intervalMinutes,
          dailyTime: dailyTime ?? null,
          onlyAlertIf: onlyAlertIf ?? null,
          notifyChannel,
          notifyChatId,
          nextRunAt,
        });

        conciergeBus.emitEvent({ type: "watcher_updated", watcher });
        logStep({
          sessionId,
          taskId,
          kind: "info",
          toolName: "create_watcher",
          title: `Scheduled watcher: ${watcher.name}`,
          detail: `Next run: ${new Date(watcher.nextRunAt).toLocaleString()}${
            watcher.onlyAlertIf ? ` | Alert if: ${watcher.onlyAlertIf}` : ""
          }`,
        });

        return JSON.stringify({
          created: true,
          id: watcher.id,
          name: watcher.name,
          nextRunAt: watcher.nextRunAt,
          notifyChannel: watcher.notifyChannel,
          onlyAlertIf: watcher.onlyAlertIf,
        });
      },
    }),

    list_watchers: tool({
      description: "List all proactive scheduled watchers, their next run time, and latest summaries.",
      parameters: z.object({}),
      execute: async () => {
        const watchers = listWatchers();
        if (watchers.length === 0) return "No proactive watchers scheduled yet.";
        return watchers
          .map(
            (w) =>
              `- [${w.id}] ${w.name} (${w.enabled ? "active" : "paused"}, ${
                w.dailyTime ? `daily @ ${w.dailyTime}` : `every ${w.intervalMinutes}m`
              }, next: ${w.nextRunAt}, last: ${w.lastStatus}${
                w.onlyAlertIf ? `, alert if: ${w.onlyAlertIf}` : ""
              })`
          )
          .join("\n");
      },
    }),

    delete_watcher: tool({
      description: "Delete a scheduled proactive watcher by its ID (e.g. wtc_...).",
      parameters: z.object({
        id: z.string().describe("Watcher ID returned by list_watchers or create_watcher"),
      }),
      execute: async ({ id }) => {
        const ok = deleteWatcher(id);
        return ok
          ? `Deleted watcher ${id}.`
          : `Watcher ${id} not found.`;
      },
    }),

    list_vault_entries: tool({
      description:
        "List non-secret metadata (id, label, allowed domain, username) for credentials saved in Aura's encrypted Vault. Passwords are NEVER returned to the LLM.",
      parameters: z.object({}),
      execute: async () => {
        const status = getVaultStatus();
        if (!status.initialized) {
          return "Aura Vault has not been set up yet. Ask the user to create a Master Password in the Vault tab.";
        }
        if (!status.unlocked) {
          return "Aura Vault is currently LOCKED. Ask the user to unlock the Vault tab in the dashboard before autofilling credentials.";
        }
        const entries = listVaultMetadata();
        if (entries.length === 0) {
          return "Aura Vault is unlocked, but has no saved entries yet.";
        }
        return entries
          .map(
            (e) =>
              `- [${e.id}] ${e.label} | domain: ${e.domain} | username: ${e.username || "(none)"}`
          )
          .join("\n");
      },
    }),

    browser_autofill_credential: tool({
      description:
        "Zero-exposure credential autofill: securely injects a saved Vault entry's username and password directly into browser input refs WITHOUT revealing the password to the LLM. Enforces strict HTTPS + domain matching and mandatory user approval.",
      parameters: z.object({
        entryId: z.string().describe("Vault entry ID from list_vault_entries, e.g. vlt_..."),
        usernameRef: z
          .string()
          .optional()
          .describe("Optional element ref for the username/email input (e.g. e3)"),
        passwordRef: z
          .string()
          .describe("Element ref for the password input (e.g. e4)"),
      }),
      execute: async ({ entryId, usernameRef, passwordRef }) => {
        const status = getVaultStatus();
        if (!status.unlocked) {
          return "Aura Vault is LOCKED. Ask the user to unlock the Vault tab in the Dashboard (or sign in manually using the phone handoff link).";
        }

        const entry = getVaultEntrySecret(entryId);
        if (!entry) {
          return `Vault entry "${entryId}" not found.`;
        }

        const currentUrl = browserManager.getState().currentUrl || "";
        const domainCheck = isDomainAllowedForAutofill(currentUrl, entry.domain);
        if (!domainCheck.allowed) {
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "browser_autofill_credential",
            title: `Blocked vault autofill for "${entry.label}"`,
            detail: domainCheck.reason,
            pageUrl: currentUrl,
          });
          return `SECURITY BLOCK: ${domainCheck.reason}`;
        }

        const frame = await browserManager.captureFrame(sessionId);
        const decision = await requestUserApproval({
          taskId,
          sessionId,
          actionType: "vault_autofill",
          summary: `Autofill "${entry.label}" (${entry.username || "saved login"}) on ${entry.domain}`,
          riskReason: `Zero-exposure vault autofill (${domainCheck.reason}). Password stays encrypted locally and is never sent to the AI model.`,
          targetUrl: frame.currentUrl,
          payload: {
            entryId: entry.id,
            label: entry.label,
            domain: entry.domain,
            username: entry.username,
          },
          screenshotBase64: frame.screenshotBase64,
        });

        if (!decision.approved) {
          return `Vault autofill rejected by user (${decision.status}). Note: ${decision.note || "none"}.`;
        }

        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "browser_autofill_credential",
          title: `Autofilling "${entry.label}" (••••••) into [${passwordRef}]`,
          pageUrl: frame.currentUrl,
        });

        try {
          const { snapshot, frame: afterFrame } =
            await browserManager.autofillCredential({
              usernameRef,
              passwordRef,
              username: entry.username,
              password: entry.password,
              sessionId,
            });
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "browser_autofill_credential",
            title: `Securely autofilled "${entry.label}" on ${entry.domain}`,
            pageUrl: afterFrame.currentUrl,
            screenshotBase64: afterFrame.screenshotBase64,
          });
          return `Successfully autofilled credentials for "${entry.label}" locally (password redacted).\n\n${formatSnapshotForAgent(
            snapshot
          )}`;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return `Error autofilling credentials: ${message}`;
        }
      },
    }),

    artcraft_list_apps: tool({
      description:
        "List all installed ArtCraft suite desktop apps and native CLIs on this PC (WordCraft, GridCraft, DeckCraft, PdfCraft, MailCraft, PhotoCraft, VectorCraft, DesignCraft, FigCraft, LightCraft, FilmCraft, EffectCraft, AniCraft, SoundCraft, CADCraft, SolidCraft, MaterialCraft, TextureCraft, Craft Anything) along with their roles, formats, and the sandboxed project workspace folder.",
      parameters: z.object({}),
      execute: async () => {
        const apps = discoverArtCraftApps();
        const installed = apps.filter((a) => a.installed);
        const workspace = resolveArtCraftWorkspace();
        return [
          `ArtCraft Workspace: ${workspace}`,
          `Installed ArtCraft Apps (${installed.length}/${apps.length}):`,
          ...installed.map(
            (a) =>
              `- ${a.name} (id: "${a.id}", category: ${a.category}, CLI: ${
                a.cliPath ? "yes" : "no"
              }, GUI: ${a.guiPath ? "yes" : "no"}) — ${a.role} [formats: ${a.formats.join(", ")}]`
          ),
        ].join("\n");
      },
    }),

    artcraft_workspace: tool({
      description:
        "List, read, or write project files strictly inside the sandboxed ArtCraft workspace (e.g., create Markdown docs for WordCraft, CSV/JSON data for GridCraft, SVG graphics for VectorCraft, or JSON command scripts for DeckCraft/PdfCraft/PhotoCraft).",
      parameters: z.object({
        action: z.enum(["list", "read", "write"]),
        relativePath: z
          .string()
          .optional()
          .default("")
          .describe("Path relative to the ArtCraft workspace, e.g. 'brand-launch/proposal.md'"),
        content: z
          .string()
          .optional()
          .describe("UTF-8 text content to write when action='write'"),
      }),
      execute: async ({ action, relativePath, content }) => {
        try {
          if (action === "list") {
            const entries = listWorkspaceFiles(relativePath || "");
            if (entries.length === 0) {
              return `ArtCraft workspace (${resolveArtCraftWorkspace()}) is currently empty.`;
            }
            return entries
              .map(
                (e) =>
                  `${e.isDir ? "[DIR]" : "[FILE]"} ${e.relativePath}${
                    e.isDir ? "" : ` (${e.sizeBytes} bytes)`
                  }`
              )
              .join("\n");
          }
          if (action === "read") {
            const file = readWorkspaceTextFile(relativePath || "");
            return `File: ${file.relativePath}${file.truncated ? " (truncated)" : ""}\n\n${file.content}`;
          }
          const saved = writeWorkspaceTextFile(relativePath || "", content ?? "");
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "artcraft_workspace",
            title: `Saved ArtCraft file: ${saved.relativePath}`,
            detail: `${saved.bytes} bytes`,
          });
          return `Saved ${saved.relativePath} (${saved.bytes} bytes) at ${saved.fullPath}`;
        } catch (err) {
          return `ArtCraft workspace error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    }),

    artcraft_help: tool({
      description:
        "Inspect the exact CLI usage, subcommands, or tool registry of any installed ArtCraft app (e.g., appId='pdfcraft', args=['--help'] or appId='deckcraft', args=['commands']). Always call this before guessing unfamiliar CLI flags.",
      parameters: z.object({
        appId: z.string().describe("ArtCraft app ID, e.g. 'wordcraft', 'pdfcraft', 'deckcraft', 'gridcraft', 'mailcraft', 'photocraft'"),
        args: z
          .array(z.string())
          .optional()
          .default(["--help"])
          .describe("Read-only help arguments like ['--help'], ['help', 'run'], or ['commands']"),
      }),
      execute: async ({ appId, args }) => {
        const safeArgs = args && args.length > 0 ? args : ["--help"];
        if (!isReadOnlyArtCraftArgs(safeArgs)) {
          return "artcraft_help only permits read-only help/commands/info flags. Use artcraft_run_cli for execution.";
        }
        try {
          const res = await runArtCraftCli({ appId, args: safeArgs, timeoutMs: 20_000 });
          return [
            `CLI: ${res.cliPath}`,
            `Exit: ${res.exitCode}`,
            res.stdout || res.stderr || "(no output)",
          ].join("\n");
        } catch (err) {
          return `ArtCraft help error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    }),

    artcraft_run_cli: tool({
      description:
        "Run any installed ArtCraft native CLI (e.g. wordcraft, pdfcraft, deckcraft, gridcraft, mailcraft, photocraft, vectorcraft, filmcraft, soundcraft, cadcraft, etc.) with arguments inside the sandboxed ArtCraft workspace. High-impact MailCraft send/delete actions pause for user approval.",
      parameters: z.object({
        appId: z.string().describe("ArtCraft app ID, e.g. 'wordcraft', 'pdfcraft', 'deckcraft', 'photocraft'"),
        args: z
          .array(z.string())
          .describe("Exact CLI argument array (no shell quoting needed), e.g. ['convert', 'brief.md', 'brief.docx']"),
        workingSubDir: z
          .string()
          .optional()
          .describe("Optional project subfolder inside ArtCraft workspace, e.g. 'client-pitch'"),
        reason: z
          .string()
          .describe("Brief explanation of what this ArtCraft CLI step produces"),
      }),
      execute: async ({ appId, args, workingSubDir, reason }) => {
        const isRisky =
          (appId.toLowerCase() === "mailcraft" &&
            args.some((a) => /send|delete|purge|remove|draft/i.test(a))) ||
          args.some((a) => /^(delete|remove|purge|destroy)$/i.test(a));

        if (isRisky) {
          const decision = await requestUserApproval({
            taskId,
            sessionId,
            actionType: "artcraft_cli",
            summary: `Run ${appId}-cli ${args.join(" ")} (${reason})`,
            riskReason: "High-impact ArtCraft CLI action (email send or delete).",
            payload: { appId, args, workingSubDir },
          });
          if (!decision.approved) {
            return `ArtCraft CLI command cancelled by user (${decision.status}).`;
          }
        }

        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "artcraft_run_cli",
          title: `Running ${appId}-cli (${reason})`,
          detail: `${appId}-cli ${args.join(" ")}`,
        });

        try {
          const res = await runArtCraftCli({
            appId,
            args,
            workingSubDir,
          });
          logStep({
            sessionId,
            taskId,
            kind: res.ok ? "tool_result" : "error",
            toolName: "artcraft_run_cli",
            title: res.ok
              ? `${appId}-cli finished (exit 0)`
              : `${appId}-cli exited with code ${res.exitCode}`,
            detail: (res.stdout || res.stderr || "Completed").slice(0, 600),
          });
          return [
            `OK: ${res.ok} (exit ${res.exitCode})`,
            `CWD: ${res.cwd}`,
            res.stdout ? `STDOUT:\n${res.stdout}` : null,
            res.stderr ? `STDERR:\n${res.stderr}` : null,
          ]
            .filter(Boolean)
            .join("\n\n");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "artcraft_run_cli",
            title: `${appId}-cli error`,
            detail: msg,
          });
          return `ArtCraft CLI error: ${msg}`;
        }
      },
    }),

    artcraft_open_gui: tool({
      description:
        "Launch a native ArtCraft desktop application on the PC (optionally opening a specific project file from the ArtCraft workspace) so the user can inspect or edit it directly on their PC or via RustDesk. Pauses for user approval first.",
      parameters: z.object({
        appId: z.string().describe("ArtCraft app ID, e.g. 'pdfcraft', 'wordcraft', 'deckcraft', 'photocraft'"),
        fileRelativePath: z
          .string()
          .optional()
          .describe("Optional workspace file path to open in the app, e.g. 'pitch/proposal.pdf'"),
        reason: z.string().describe("Why you are opening this ArtCraft app"),
      }),
      execute: async ({ appId, fileRelativePath, reason }) => {
        const decision = await requestUserApproval({
          taskId,
          sessionId,
          actionType: "artcraft_open_gui",
          summary: `Open ${appId}${fileRelativePath ? ` with "${fileRelativePath}"` : ""} on PC desktop`,
          riskReason: `${reason}. Launches the native desktop window on your PC (viewable directly or via RustDesk).`,
          payload: { appId, fileRelativePath },
        });

        if (!decision.approved) {
          return `User declined opening ${appId} GUI (${decision.status}).`;
        }

        try {
          const launched = launchArtCraftGui({ appId, fileRelativePath });
          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "artcraft_open_gui",
            title: `Launched ${appId} desktop app`,
            detail: launched.openedFile || launched.guiPath,
          });
          return `Launched ${appId} (${launched.guiPath})${
            launched.openedFile ? ` opening ${launched.openedFile}` : ""
          }. You can view or edit it on your PC or via RustDesk.`;
        } catch (err) {
          return `Failed to launch ${appId}: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    }),

    delegate_coding_task: tool({
      description:
        "Delegate a local PC file-editing, refactoring, debugging, or coding task. Defaults to Antigravity CLI (gemini-4-hydrogen) as primary and automatically switches to Kilo (delegate_to_kilo) if Antigravity hits its fair-use/quota limit or is unavailable. Always pauses for explicit user HITL approval first.",
      parameters: z.object({
        task: z
          .string()
          .min(5)
          .max(4000)
          .describe("Clear coding or file-editing instructions for the delegate"),
        workdir: z
          .string()
          .optional()
          .describe(
            "Target project folder on the PC (defaults to Aura workspace C:\\AGTEST)"
          ),
        provider: z
          .enum(["auto", "antigravity", "kilo"])
          .optional()
          .default("auto")
          .describe(
            "'auto' (default): try Antigravity (gemini-4-hydrogen) first and automatically fall back to Kilo on fair-use/quota exhaustion; or force 'antigravity' / 'kilo'."
          ),
        model: z
          .string()
          .optional()
          .describe(
            `Optional Antigravity model override (defaults to ${DEFAULT_ANTIGRAVITY_MODEL}).`
          ),
      }),
      execute: async ({ task, workdir, provider, model }) => {
        const status = getCodingRouterStatus();
        const plannedRoute =
          provider === "kilo"
            ? "Kilo (explicit)"
            : provider === "antigravity"
              ? `Antigravity (${model || status.defaultModel})`
              : status.antigravityInCooldown
                ? "Kilo (Antigravity in fair-use cooldown)"
                : `Antigravity (${model || status.defaultModel}) -> auto-fallback to Kilo`;

        const decision = await requestUserApproval({
          taskId,
          sessionId,
          actionType: "coding_delegate",
          summary: `Run coding task via ${plannedRoute}`,
          riskReason: `May modify local files in "${workdir || process.cwd()}". Task: ${task.slice(0, 220)}`,
          payload: { provider, model: model || status.defaultModel, workdir, task },
        });

        if (!decision.approved) {
          return `Coding task blocked by user (${decision.status}). Note: ${decision.note || "none"}.`;
        }

        logStep({
          sessionId,
          taskId,
          kind: "tool_call",
          toolName: "delegate_coding_task",
          title: `Dispatching coding task (${plannedRoute})`,
          detail: task.slice(0, 240),
        });

        try {
          const result = await runCodingDelegation({
            task,
            workdir,
            provider,
            model,
          });

          if (!result.ok) {
            logStep({
              sessionId,
              taskId,
              kind: "error",
              toolName: "delegate_coding_task",
              title: `Coding task failed (${result.providerUsed})`,
              detail: result.error || "Unknown error",
            });
            return `Coding delegation failed (${result.providerUsed}): ${result.error || "Unknown error"}`;
          }

          const header = result.fallbackTriggered
            ? `[Provider: Kilo (auto-switched from Antigravity — ${result.fallbackReason})]`
            : result.providerUsed === "antigravity"
              ? `[Provider: Antigravity (${result.model || DEFAULT_ANTIGRAVITY_MODEL})]`
              : `[Provider: Kilo]`;

          logStep({
            sessionId,
            taskId,
            kind: "tool_result",
            toolName: "delegate_coding_task",
            title: result.fallbackTriggered
              ? "Completed via Kilo (auto-fallback)"
              : `Completed via ${result.providerUsed}`,
            detail: result.output.slice(0, 300),
          });

          return `${header}\n\n${result.output}`;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logStep({
            sessionId,
            taskId,
            kind: "error",
            toolName: "delegate_coding_task",
            title: "Coding delegation error",
            detail: msg,
          });
          return `Coding delegation error: ${msg}`;
        }
      },
    }),
  };
}
