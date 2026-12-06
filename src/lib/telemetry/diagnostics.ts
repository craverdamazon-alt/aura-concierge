import { getCodingRouterStatus } from "@/lib/agent/coding-router";
import { getProviderStatus } from "@/lib/agent/provider";
import { browserManager } from "@/lib/browser/manager";
import { listSessions, listWatchers } from "@/lib/db";
import { readLatestAuditReport } from "@/lib/scheduler/integrity-audit";
import { listSkills } from "@/lib/skills";
import { readRecentTraceSpans } from "./trace";

const SENSITIVE_KEY_RE =
  /(token|secret|password|passphrase|api[_-]?key|authorization|cookie|credential|private[_-]?key|chat[_-]?id|phone|email|sid)/i;

const SECRET_STRING_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, replacement: "$1[REDACTED]" },
  { re: /\bsk-[A-Za-z0-9_-]{12,}\b/g, replacement: "[REDACTED_KEY]" },
  { re: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: "[REDACTED_KEY]" },
  { re: /\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED_BOT_TOKEN]" },
  {
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: "[REDACTED_EMAIL]",
  },
  { re: /\+\d{10,15}\b/g, replacement: "[REDACTED_PHONE]" },
];

export function redactString(input: string): string {
  let out = input;
  for (const { re, replacement } of SECRET_STRING_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}

export function redactDiagnosticsValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactDiagnosticsValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        result[key] = val === null || val === undefined || val === "" ? val : "[REDACTED]";
      } else {
        result[key] = redactDiagnosticsValue(val, depth + 1);
      }
    }
    return result;
  }
  return String(value);
}

export interface ContextUsageEstimate {
  estimatedTokens: number;
  maxTokens: number;
  percentUsed: number;
  percentRemaining: number;
  status: "ok" | "warning" | "critical";
  messageCount: number;
}

export function estimateSessionContextUsage(
  messages: Array<{ role: string; content: string }>,
  maxTokens = 128000
): ContextUsageEstimate {
  const safeMax = Math.max(1000, maxTokens);
  let estimatedTokens = 1200; // Base system prompt + tool definitions overhead
  for (const msg of messages) {
    estimatedTokens += 8 + Math.ceil((msg.content?.length ?? 0) / 4);
  }
  const percentUsed = Math.min(100, Math.round((estimatedTokens / safeMax) * 100));
  const percentRemaining = Math.max(0, 100 - percentUsed);
  const status: ContextUsageEstimate["status"] =
    percentRemaining <= 15 ? "critical" : percentRemaining <= 25 ? "warning" : "ok";
  return {
    estimatedTokens,
    maxTokens: safeMax,
    percentUsed,
    percentRemaining,
    status,
    messageCount: messages.length,
  };
}

export function buildRedactedDiagnosticsBundle(): Record<string, unknown> {
  const browser = browserManager.getState();
  const provider = getProviderStatus();
  const watchers = listWatchers();
  const sessions = listSessions(20);
  const skills = listSkills();
  const traces = readRecentTraceSpans(100);
  const latestAudit = readLatestAuditReport();

  const rawBundle = {
    schema: "aura.diagnostics.v1",
    generatedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeSeconds: Math.round(process.uptime()),
    },
    provider: {
      isConfigured: provider.isConfigured,
      activeProvider: provider.activeProvider,
      activeModel: provider.activeModel,
      hybridModeActive: provider.hybrid?.hybridModeActive ?? false,
    },
    codingRouter: getCodingRouterStatus(),
    browser: {
      isOpen: browser.isOpen,
      headless: browser.headless,
      muted: browser.muted ?? true,
      currentUrl: browser.currentUrl,
      pageTitle: browser.pageTitle,
      updatedAt: browser.updatedAt,
    },
    counts: {
      sessions: sessions.length,
      watchers: watchers.length,
      enabledWatchers: watchers.filter((w) => w.enabled).length,
      skillsLocal: skills.filter((s) => s.source !== "global").length,
      skillsGlobal: skills.filter((s) => s.source === "global").length,
      recentTraces: traces.length,
    },
    skills: skills.map((s) => ({
      name: s.name,
      source: s.source ?? "local",
    })),
    watchers: watchers.map((w) => ({
      id: w.id,
      name: w.name,
      intervalMinutes: w.intervalMinutes,
      dailyTime: w.dailyTime,
      notifyChannel: w.notifyChannel,
      sessionMode: w.sessionMode,
      enabled: w.enabled,
      lastStatus: w.lastStatus,
      lastRunAt: w.lastRunAt,
      nextRunAt: w.nextRunAt,
    })),
    latestAudit,
    traces,
  };

  return redactDiagnosticsValue(rawBundle) as Record<string, unknown>;
}
