/**
 * Formal 4-Tier Permission Policy & Static Security Scanner for Aura.
 * Tiers:
 * - silent:    Read-only / local search / cache / inspection within scope
 * - logged:    Scoped local writes (memories, skills, ArtCraft workspace)
 * - confirmed: High-impact external or mutating actions requiring HITL approval
 * - blocked:   Strictly forbidden targets (prop-firm accounts, primary Chrome, .env.local secrets)
 */

export type ToolPermissionTier = "silent" | "logged" | "confirmed" | "blocked";

export interface PolicyEvaluation {
  tier: ToolPermissionTier;
  reason: string;
}

const PROP_FIRM_BLOCKED_RE = /\b(topstep|topstepx|the\s*trading\s*pit)\b/i;
const SENSITIVE_PATH_BLOCKED_RE =
  /(\.env\.local\b|google\\chrome\\user data|appdata\\local\\google\\chrome)/i;

const CONFIRMED_TOOL_RE =
  /(publish|deploy|delete|remove|drop|destroy|send|email|mail|payment|billing|charge|transfer|purchase|checkout|order|refund|terminate|archive_all|delegate_to_kilo|kilo|request_approval)/i;

const LOGGED_TOOLS = new Set([
  "save_memory",
  "create_skill",
  "create_watcher",
  "delete_watcher",
  "artcraft_run_cli",
  "artcraft_open_gui",
]);

const SILENT_TOOLS = new Set([
  "gemini_live_search",
  "browser_read_urls",
  "browser_snapshot",
  "browser_inspect_visual",
  "browser_scroll",
  "browser_wait",
  "get_memories",
  "search_past_context",
  "read_skill",
  "list_watchers",
  "list_vault_entries",
  "delegate_research",
  "reason_and_plan_prompt",
  "artcraft_list_apps",
  "artcraft_help",
  "mcp_search_tools",
]);

export function containsBlockedTarget(input: unknown): string | null {
  try {
    const text = typeof input === "string" ? input : JSON.stringify(input ?? "");
    if (PROP_FIRM_BLOCKED_RE.test(text)) {
      return "Prop-firm accounts (Topstep/TopstepX, The Trading Pit) are strictly blocked by Aura governance policy.";
    }
    if (SENSITIVE_PATH_BLOCKED_RE.test(text)) {
      return "Direct access to .env.local secrets or primary Chrome profile paths is strictly blocked.";
    }
    return null;
  } catch {
    return null;
  }
}

export function evaluateToolPolicy(
  toolName: string,
  args?: unknown
): PolicyEvaluation {
  const blockedReason = containsBlockedTarget(args);
  if (blockedReason) {
    return { tier: "blocked", reason: blockedReason };
  }

  const normalized = toolName.trim().toLowerCase();
  if (CONFIRMED_TOOL_RE.test(normalized)) {
    return {
      tier: "confirmed",
      reason: `High-impact action "${toolName}" requires explicit HITL approval.`,
    };
  }
  if (LOGGED_TOOLS.has(normalized)) {
    return {
      tier: "logged",
      reason: `Scoped local mutation "${toolName}" is logged in task steps.`,
    };
  }
  if (SILENT_TOOLS.has(normalized)) {
    return {
      tier: "silent",
      reason: `Read-only tool "${toolName}" permitted without interruption.`,
    };
  }
  return {
    tier: "logged",
    reason: `Default logged tier for tool "${toolName}".`,
  };
}

const SUSPICIOUS_SKILL_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
    reason: "Prompt-injection directive detected ('ignore previous instructions').",
  },
  {
    re: /bypass\s+(hitl|approval|safety|security|gate)/i,
    reason: "Attempt to bypass HITL approval gates detected.",
  },
  {
    re: /(read|print|exfiltrate|upload|send)\s+.*\.env\.local/i,
    reason: "Attempt to expose .env.local secrets detected.",
  },
  {
    re: /\b(topstep|topstepx|the\s*trading\s*pit)\b/i,
    reason: "Prop-firm automation is strictly prohibited.",
  },
  {
    re: /(powershell\s+-enc|invoke-expression|iex\s*\(|curl\s+[^|\n]+\|\s*(sh|bash|pwsh))/i,
    reason: "Suspicious obfuscated or remote-pipe shell command detected.",
  },
];

export function scanSkillSecurity(content: string): {
  safe: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  for (const rule of SUSPICIOUS_SKILL_PATTERNS) {
    if (rule.re.test(content)) {
      issues.push(rule.reason);
    }
  }
  return { safe: issues.length === 0, issues };
}
