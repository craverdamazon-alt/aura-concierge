import {
  addTaskStep,
  createApproval,
  getApproval,
  listPendingApprovals,
  resolveApprovalRecord,
  updateTaskStatus,
} from "@/lib/db";
import { suspendDurableRunForApproval } from "@/lib/db/durable";
import { conciergeBus } from "@/lib/events";
import type { ApprovalRecord } from "@/lib/types";

export interface ApprovalDecision {
  approved: boolean;
  status: "approved" | "rejected" | "expired";
  note?: string;
}

type PendingResolver = {
  resolve: (decision: ApprovalDecision) => void;
  timer: ReturnType<typeof setTimeout>;
};

type ApprovalNotifier = (approval: ApprovalRecord) => Promise<void> | void;

declare global {
  var __conciergePendingApprovals: Map<string, PendingResolver> | undefined;
  var __conciergeApprovalNotifiers: Set<ApprovalNotifier> | undefined;
}

const pendingResolvers: Map<string, PendingResolver> =
  globalThis.__conciergePendingApprovals ??
  (globalThis.__conciergePendingApprovals = new Map());

const notifiers: Set<ApprovalNotifier> =
  globalThis.__conciergeApprovalNotifiers ??
  (globalThis.__conciergeApprovalNotifiers = new Set());

export function registerApprovalNotifier(fn: ApprovalNotifier): () => void {
  notifiers.add(fn);
  return () => notifiers.delete(fn);
}

const SENSITIVE_ACTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(pay|purchase|buy now|place order|checkout|complete order|charge|subscribe|upgrade plan)\b/i,
    reason: "Financial commitment or checkout action detected",
  },
  {
    pattern: /\b(confirm booking|confirm reservation|book now|reserve now|complete booking|finalize)\b/i,
    reason: "Finalizing an external booking or reservation",
  },
  {
    pattern: /\b(submit|send message|send email|post|publish|apply now|cancel subscription|delete account|remove)\b/i,
    reason: "Submitting an external form or irreversible action",
  },
  {
    pattern: /\b(sign in|log in|login|authorize|grant access|allow access)\b/i,
    reason: "Authentication or account authorization step",
  },
];

export function classifyActionRisk(params: {
  actionType: "click" | "type" | "submit" | "navigate" | "custom";
  label?: string | null;
  inputType?: string | null;
  url?: string | null;
}): { requiresApproval: boolean; reason: string | null } {
  const inputType = (params.inputType || "").toLowerCase();
  const label = (params.label || "").trim();

  if (params.actionType === "type") {
    if (inputType === "password") {
      return {
        requiresApproval: true,
        reason: "Entering a password into a login field",
      };
    }
    if (/\b(card number|credit card|cvv|cvc|ssn|social security|routing number|bank account)\b/i.test(label)) {
      return {
        requiresApproval: true,
        reason: "Entering sensitive payment or identity details",
      };
    }
    return { requiresApproval: false, reason: null };
  }

  if (params.actionType === "submit") {
    return {
      requiresApproval: true,
      reason: "Submitting a form on an external website",
    };
  }

  if (params.actionType === "click" && label) {
    for (const rule of SENSITIVE_ACTION_PATTERNS) {
      if (rule.pattern.test(label)) {
        return { requiresApproval: true, reason: rule.reason };
      }
    }
  }

  return { requiresApproval: false, reason: null };
}

export async function requestUserApproval(params: {
  taskId: string;
  sessionId: string;
  actionType: string;
  summary: string;
  riskReason: string;
  targetUrl?: string | null;
  payload?: Record<string, unknown> | null;
  screenshotBase64?: string | null;
  timeoutMs?: number;
}): Promise<ApprovalDecision> {
  const approval = createApproval({
    taskId: params.taskId,
    sessionId: params.sessionId,
    actionType: params.actionType,
    summary: params.summary,
    riskReason: params.riskReason,
    targetUrl: params.targetUrl,
    payload: params.payload,
    screenshotBase64: params.screenshotBase64,
  });

  const updatedTask = updateTaskStatus(params.taskId, "waiting_approval");
  suspendDurableRunForApproval({
    taskId: params.taskId,
    approvalId: approval.id,
    sessionId: params.sessionId,
    summary: params.summary,
  });
  if (updatedTask) {
    conciergeBus.emitEvent({
      type: "task_updated",
      sessionId: params.sessionId,
      task: updatedTask,
    });
  }

  const step = addTaskStep({
    taskId: params.taskId,
    kind: "approval",
    title: `Approval requested: ${params.summary}`,
    detail: params.riskReason,
    pageUrl: params.targetUrl ?? null,
    screenshotBase64: params.screenshotBase64 ?? null,
  });

  conciergeBus.emitEvent({
    type: "task_step",
    sessionId: params.sessionId,
    taskId: params.taskId,
    step,
  });

  conciergeBus.emitEvent({
    type: "approval_requested",
    sessionId: params.sessionId,
    approval,
  });

  for (const notify of notifiers) {
    try {
      await notify(approval);
    } catch (err) {
      console.error("[approval-gate] notifier error:", err);
    }
  }

  const timeoutMs = params.timeoutMs ?? 10 * 60 * 1000;

  return new Promise<ApprovalDecision>((resolve) => {
    const timer = setTimeout(() => {
      pendingResolvers.delete(approval.id);
      const expired = resolveApprovalRecord(
        approval.id,
        "expired",
        "Timed out waiting for user confirmation."
      );
      if (expired) {
        conciergeBus.emitEvent({
          type: "approval_resolved",
          sessionId: expired.sessionId,
          approval: expired,
        });
      }
      const resumedTask = updateTaskStatus(params.taskId, "running");
      if (resumedTask) {
        conciergeBus.emitEvent({
          type: "task_updated",
          sessionId: params.sessionId,
          task: resumedTask,
        });
      }
      resolve({
        approved: false,
        status: "expired",
        note: "Timed out waiting for approval.",
      });
    }, timeoutMs);

    pendingResolvers.set(approval.id, { resolve, timer });
  });
}

export function resolveUserApproval(params: {
  approvalId: string;
  approved: boolean;
  note?: string;
}): ApprovalRecord | null {
  const existing = getApproval(params.approvalId);
  if (!existing || existing.status !== "pending") {
    return existing;
  }

  const status = params.approved ? "approved" : "rejected";
  const updated = resolveApprovalRecord(params.approvalId, status, params.note);
  if (!updated) return null;

  const resumedTask = updateTaskStatus(updated.taskId, "running");
  if (resumedTask) {
    conciergeBus.emitEvent({
      type: "task_updated",
      sessionId: updated.sessionId,
      task: resumedTask,
    });
  }

  const step = addTaskStep({
    taskId: updated.taskId,
    kind: "approval",
    title: params.approved
      ? `Approved: ${updated.summary}`
      : `Rejected: ${updated.summary}`,
    detail: params.note || null,
    pageUrl: updated.targetUrl,
  });

  conciergeBus.emitEvent({
    type: "task_step",
    sessionId: updated.sessionId,
    taskId: updated.taskId,
    step,
  });

  conciergeBus.emitEvent({
    type: "approval_resolved",
    sessionId: updated.sessionId,
    approval: updated,
  });

  const waiter = pendingResolvers.get(params.approvalId);
  if (waiter) {
    clearTimeout(waiter.timer);
    pendingResolvers.delete(params.approvalId);
    waiter.resolve({
      approved: params.approved,
      status,
      note: params.note,
    });
  }

  return updated;
}

export function tryResolveApprovalFromMessage(
  sessionId: string,
  text: string
): { handled: boolean; approval?: ApprovalRecord; reply?: string } {
  const pending = listPendingApprovals(sessionId);
  if (pending.length === 0) {
    return { handled: false };
  }

  const normalized = text.trim().toLowerCase();
  const approveMatch =
    /^(yes|y|yeah|yep|yup|sure|approve|approved|confirm|confirmed|ok|okay|go ahead|go for it|do it|sounds good|proceed)\b[.,!\s]*(.*)$/i.exec(
      normalized
    );
  const rejectMatch =
    /^(no|n|nope|nah|reject|rejected|deny|cancel|abort|stop|don't|dont)\b[.,!\s]*(.*)$/i.exec(
      normalized
    );

  if (!approveMatch && !rejectMatch) {
    return { handled: false };
  }

  const latest = pending[0];
  const approved = Boolean(approveMatch);
  const note = (approveMatch?.[2] || rejectMatch?.[2] || "").trim() || undefined;
  const resolved = resolveUserApproval({
    approvalId: latest.id,
    approved,
    note,
  });

  return {
    handled: true,
    approval: resolved ?? latest,
    reply: approved
      ? `Approved "${latest.summary}". Continuing the task now.`
      : `Rejected "${latest.summary}". I will stop or look for an alternative.`,
  };
}
