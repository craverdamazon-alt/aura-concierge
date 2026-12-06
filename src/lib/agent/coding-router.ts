import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { experimental_createMCPClient } from "ai";
import { Experimental_StdioMCPTransport } from "ai/mcp-stdio";
import { containsBlockedTarget } from "@/lib/agent/policy";
import { readConfigEnv } from "@/lib/config";
import { loadMcpConfig } from "@/lib/mcp";

const execFileAsync = promisify(execFile);

export const DEFAULT_ANTIGRAVITY_MODEL = "gemini-4-hydrogen";
export const DEFAULT_QUOTA_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes

export type CodingProviderPreference = "auto" | "antigravity" | "kilo";
export type CodingProviderUsed = "antigravity" | "kilo";

export interface CodingDelegationRequest {
  task: string;
  workdir?: string;
  provider?: CodingProviderPreference;
  model?: string;
  timeoutMs?: number;
}

export interface CodingDelegationResult {
  ok: boolean;
  providerUsed: CodingProviderUsed;
  model?: string;
  fallbackTriggered: boolean;
  fallbackReason?: string;
  output: string;
  error?: string;
}

export interface CodingRouterRunners {
  runAntigravity?: (params: {
    prompt: string;
    workdir: string;
    model: string;
    timeoutMs: number;
  }) => Promise<{ ok: boolean; output: string; error?: string }>;
  runKilo?: (params: {
    prompt: string;
    workdir: string;
  }) => Promise<{ ok: boolean; output: string; error?: string }>;
  now?: () => number;
}

interface RouterState {
  antigravityCooldownUntil: number;
  lastCooldownReason: string | null;
}

declare global {
  var __auraCodingRouterState: RouterState | undefined;
}

function getRouterState(): RouterState {
  if (!globalThis.__auraCodingRouterState) {
    globalThis.__auraCodingRouterState = {
      antigravityCooldownUntil: 0,
      lastCooldownReason: null,
    };
  }
  return globalThis.__auraCodingRouterState;
}

export function resetCodingRouterState(): void {
  globalThis.__auraCodingRouterState = {
    antigravityCooldownUntil: 0,
    lastCooldownReason: null,
  };
}

export function getCodingRouterStatus(nowMs = Date.now()): {
  primaryProvider: "antigravity";
  defaultModel: string;
  fallbackProvider: "kilo";
  antigravityInCooldown: boolean;
  cooldownRemainingSec: number;
  cooldownReason: string | null;
} {
  const state = getRouterState();
  const remainingMs = Math.max(0, state.antigravityCooldownUntil - nowMs);
  return {
    primaryProvider: "antigravity",
    defaultModel:
      readConfigEnv("AURA_ANTIGRAVITY_MODEL") || DEFAULT_ANTIGRAVITY_MODEL,
    fallbackProvider: "kilo",
    antigravityInCooldown: remainingMs > 0,
    cooldownRemainingSec: Math.ceil(remainingMs / 1000),
    cooldownReason: remainingMs > 0 ? state.lastCooldownReason : null,
  };
}

const QUOTA_OR_FAIR_USE_RE =
  /(quota|fair[\s_-]*use|rate[\s_-]*limit|429|resource_exhausted|weekly\s+limit|usage\s+limit|limit\s+reached|out\s+of\s+quota|capacity\s+exhausted|too\s+many\s+requests|insufficient\s+credits?)/i;

const CLI_UNAVAILABLE_RE =
  /(enoent|not\s+recognized|command\s+not\s+found|not\s+signed\s+in|authentication\s+required|please\s+sign\s+in|login\s+required)/i;

export function classifyAntigravityFailure(message: string): {
  shouldFallbackToKilo: boolean;
  isQuotaLimit: boolean;
  reason: string;
} {
  const text = message || "";
  if (QUOTA_OR_FAIR_USE_RE.test(text)) {
    return {
      shouldFallbackToKilo: true,
      isQuotaLimit: true,
      reason: "Antigravity fair-use / quota limit reached",
    };
  }
  if (CLI_UNAVAILABLE_RE.test(text)) {
    return {
      shouldFallbackToKilo: true,
      isQuotaLimit: false,
      reason: "Antigravity CLI (`agy`) unavailable or not signed in",
    };
  }
  return {
    shouldFallbackToKilo: false,
    isQuotaLimit: false,
    reason: text.slice(0, 240) || "Antigravity execution failed",
  };
}

const FORBIDDEN_SYSTEM_ROOTS = [
  /^[a-z]:[\\/]windows([\\/]|$)/i,
  /^[a-z]:[\\/]program files/i,
  /^[a-z]:[\\/]programdata([\\/]|$)/i,
  /^\/(etc|usr|bin|sbin|boot|sys|proc)(\/|$)/i,
];

export function resolveSafeCodingWorkdir(requested?: string): string {
  const fallback = process.cwd();
  const trimmed = requested?.trim() ?? "";

  if (trimmed) {
    for (const re of FORBIDDEN_SYSTEM_ROOTS) {
      if (re.test(trimmed)) {
        throw new Error(
          `Security block: refusing to run coding delegate inside system directory "${trimmed}".`
        );
      }
    }
  }

  const target = trimmed
    ? path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(fallback, trimmed)
    : fallback;

  for (const re of FORBIDDEN_SYSTEM_ROOTS) {
    if (re.test(target)) {
      throw new Error(
        `Security block: refusing to run coding delegate inside system directory "${target}".`
      );
    }
  }
  if (!fs.existsSync(target)) {
    throw new Error(`Working directory does not exist: "${target}".`);
  }
  return target;
}

export function buildAntigravityCliArgs(params: {
  prompt: string;
  model: string;
  timeoutMs: number;
}): string[] {
  const timeoutSec = Math.max(30, Math.round(params.timeoutMs / 1000));
  return [
    "-p",
    params.prompt,
    "--model",
    params.model,
    "--mode",
    "accept-edits",
    "--sandbox",
    "--output-format",
    "text",
    "--print-timeout",
    `${timeoutSec}s`,
  ];
}

export function resolveAntigravityCliBinary(): string {
  const configured = readConfigEnv("AURA_ANTIGRAVITY_CLI_PATH");
  if (configured && configured.trim()) return configured.trim();
  const segments = ["AppData", "Local", "agy", "bin", "agy.exe"];
  const defaultWinPath = segments.reduce(
    (acc, seg) => path.join(acc, seg),
    os.homedir()
  );
  if (fs.existsSync(defaultWinPath)) return defaultWinPath;
  return "agy";
}

async function defaultRunAntigravity(params: {
  prompt: string;
  workdir: string;
  model: string;
  timeoutMs: number;
}): Promise<{ ok: boolean; output: string; error?: string }> {
  const agyBin = resolveAntigravityCliBinary();
  const args = buildAntigravityCliArgs(params);

  try {
    const { stdout, stderr } = await execFileAsync(agyBin, args, {
      cwd: params.workdir,
      timeout: params.timeoutMs + 10_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    const combined = [stdout?.trim(), stderr?.trim()].filter(Boolean).join("\n");
    if (QUOTA_OR_FAIR_USE_RE.test(combined) && !stdout?.trim()) {
      return { ok: false, output: "", error: combined };
    }
    return { ok: true, output: stdout?.trim() || combined || "(completed with no output)" };
  } catch (err) {
    const execErr = err as {
      message?: string;
      stdout?: string;
      stderr?: string;
      code?: string;
    };
    const detail = [
      execErr.code ? `[${execErr.code}]` : "",
      execErr.stderr?.trim(),
      execErr.stdout?.trim(),
      execErr.message,
    ]
      .filter(Boolean)
      .join("\n");
    return { ok: false, output: "", error: detail || String(err) };
  }
}

async function defaultRunKilo(params: {
  prompt: string;
  workdir: string;
}): Promise<{ ok: boolean; output: string; error?: string }> {
  const { config: cfg } = loadMcpConfig();
  const kiloEntry = cfg.mcpServers["kilo-vps"];
  if (!kiloEntry || !kiloEntry.enabled) {
    return {
      ok: false,
      output: "",
      error:
        "Kilo fallback server (`kilo-vps`) is not configured or enabled in mcp.json.",
    };
  }
  if (kiloEntry.transport !== "stdio") {
    return {
      ok: false,
      output: "",
      error: "Kilo fallback currently expects the stdio `kilo-vps` MCP bridge.",
    };
  }

  let client: Awaited<ReturnType<typeof experimental_createMCPClient>> | null = null;
  try {
    const transport = new Experimental_StdioMCPTransport({
      command: kiloEntry.command,
      args: kiloEntry.args,
      env: {
        ...(process.env as Record<string, string>),
        ...(kiloEntry.env ?? {}),
      },
    });
    client = await experimental_createMCPClient({ transport });
    const tools = await client.tools();
    const delegateTool = tools["delegate_to_kilo"];
    if (!delegateTool || !delegateTool.execute) {
      return {
        ok: false,
        output: "",
        error: "Connected to `kilo-vps` MCP, but `delegate_to_kilo` tool was not found.",
      };
    }

    const result = await delegateTool.execute(
      {
        task: params.prompt,
        workdir: params.workdir,
      },
      { toolCallId: "kilo-fallback", messages: [] }
    );
    const text =
      typeof result === "string" ? result : JSON.stringify(result, null, 2);
    return { ok: true, output: text };
  } catch (err) {
    return {
      ok: false,
      output: "",
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (client) {
      await client.close().catch(() => {});
    }
  }
}

export async function runCodingDelegation(
  req: CodingDelegationRequest,
  runners: CodingRouterRunners = {}
): Promise<CodingDelegationResult> {
  if (containsBlockedTarget(req.task)) {
    return {
      ok: false,
      providerUsed: "antigravity",
      fallbackTriggered: false,
      output: "",
      error:
        "Blocked by governance policy: prop-firm accounts and private credentials are strictly off-limits.",
    };
  }

  const workdir = resolveSafeCodingWorkdir(req.workdir);
  const preference: CodingProviderPreference = req.provider ?? "auto";
  const model =
    req.model?.trim() ||
    readConfigEnv("AURA_ANTIGRAVITY_MODEL") ||
    DEFAULT_ANTIGRAVITY_MODEL;
  const timeoutMs = req.timeoutMs ?? 180_000;
  const now = runners.now ?? (() => Date.now());
  const runAntigravity = runners.runAntigravity ?? defaultRunAntigravity;
  const runKilo = runners.runKilo ?? defaultRunKilo;

  // Explicit Kilo request
  if (preference === "kilo") {
    const kiloRes = await runKilo({ prompt: req.task, workdir });
    return {
      ok: kiloRes.ok,
      providerUsed: "kilo",
      fallbackTriggered: false,
      output: kiloRes.output,
      error: kiloRes.error,
    };
  }

  // Check active fair-use cooldown in auto mode
  const state = getRouterState();
  const nowMs = now();
  if (preference === "auto" && state.antigravityCooldownUntil > nowMs) {
    const reason =
      state.lastCooldownReason ||
      "Antigravity fair-use cooldown active — routing directly to Kilo";
    const kiloRes = await runKilo({ prompt: req.task, workdir });
    return {
      ok: kiloRes.ok,
      providerUsed: "kilo",
      fallbackTriggered: true,
      fallbackReason: reason,
      output: kiloRes.output,
      error: kiloRes.error,
    };
  }

  // Primary: Antigravity CLI (defaulting to gemini-4-hydrogen)
  const agyRes = await runAntigravity({
    prompt: req.task,
    workdir,
    model,
    timeoutMs,
  });

  if (agyRes.ok) {
    return {
      ok: true,
      providerUsed: "antigravity",
      model,
      fallbackTriggered: false,
      output: agyRes.output,
    };
  }

  const classification = classifyAntigravityFailure(agyRes.error || "");
  if (classification.isQuotaLimit) {
    state.antigravityCooldownUntil = nowMs + DEFAULT_QUOTA_COOLDOWN_MS;
    state.lastCooldownReason = classification.reason;
  }

  // Automatic switch to Kilo when in auto mode and quota/CLI-unavailable hit
  if (preference === "auto" && classification.shouldFallbackToKilo) {
    const kiloRes = await runKilo({ prompt: req.task, workdir });
    return {
      ok: kiloRes.ok,
      providerUsed: "kilo",
      fallbackTriggered: true,
      fallbackReason: classification.reason,
      output: kiloRes.output,
      error: kiloRes.ok
        ? undefined
        : `${classification.reason}; Kilo fallback also failed: ${kiloRes.error}`,
    };
  }

  return {
    ok: false,
    providerUsed: "antigravity",
    model,
    fallbackTriggered: false,
    output: "",
    error: agyRes.error || classification.reason,
  };
}
