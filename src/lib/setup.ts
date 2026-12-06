import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { getProviderStatus } from "@/lib/agent/provider";
import { readConfigEnv, resolveEnvLocalPath } from "@/lib/config";

export const ALLOWED_SETUP_KEYS = [
  "CONCIERGE_LLM_PROVIDER",
  "CONCIERGE_LLM_MODEL",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "SILICONFLOW_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "DEEPGRAM_API_KEY",
  "GROQ_API_KEY",
  "ELEVENLABS_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_ALLOWED_CHAT_ID",
  "TELEGRAM_AUTO_POLL",
] as const;

export type AllowedSetupKey = (typeof ALLOWED_SETUP_KEYS)[number];

const ALLOWED_SET = new Set<string>(ALLOWED_SETUP_KEYS);

function formatEnvValue(raw: string): string {
  const clean = raw.replace(/\r?\n/g, "").trim();
  if (/[#\s"'=]/.test(clean)) {
    return JSON.stringify(clean);
  }
  return clean;
}

/**
 * Pure helper that merges updated keys into an existing `.env.local` string
 * while preserving comments, blank lines, and unrelated keys.
 */
export function mergeEnvLocalContent(
  existingContent: string,
  updates: Record<string, string>
): string {
  const sanitized = new Map<string, string>();
  for (const [k, v] of Object.entries(updates)) {
    if (!ALLOWED_SET.has(k)) continue;
    const trimmed = v.trim();
    if (!trimmed) continue;
    sanitized.set(k, formatEnvValue(trimmed));
  }

  if (sanitized.size === 0) return existingContent;

  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const seen = new Set<string>();
  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) return line;
    const key = trimmed.slice(0, eq).trim();
    if (sanitized.has(key)) {
      seen.add(key);
      return `${key}=${sanitized.get(key)}`;
    }
    return line;
  });

  const additions: string[] = [];
  for (const [key, val] of sanitized.entries()) {
    if (!seen.has(key)) {
      additions.push(`${key}=${val}`);
    }
  }

  if (additions.length > 0) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== "") {
      nextLines.push("");
    }
    nextLines.push(...additions);
  }

  return nextLines.join("\n").replace(/\n+$/, "\n");
}

export function isPlaywrightChromiumInstalled(): boolean {
  try {
    const exe = chromium.executablePath();
    return Boolean(exe && fs.existsSync(exe));
  } catch {
    return false;
  }
}

export interface SetupStatusSnapshot {
  isDesktopApp: boolean;
  needsOnboarding: boolean;
  providerConfigured: boolean;
  activeProvider: string;
  activeModel: string;
  playwrightInstalled: boolean;
  configuredKeys: Record<AllowedSetupKey, boolean>;
}

export function getSetupStatus(): SetupStatusSnapshot {
  const provider = getProviderStatus();
  const configuredKeys = {} as Record<AllowedSetupKey, boolean>;
  for (const key of ALLOWED_SETUP_KEYS) {
    configuredKeys[key] = Boolean(readConfigEnv(key));
  }
  return {
    isDesktopApp: Boolean(process.env.AURA_DESKTOP_APP === "1"),
    needsOnboarding: !provider.isConfigured,
    providerConfigured: provider.isConfigured,
    activeProvider: provider.activeProvider ?? "gemini",
    activeModel: provider.activeModel ?? "",
    playwrightInstalled: isPlaywrightChromiumInstalled(),
    configuredKeys,
  };
}

export function saveSetupKeys(
  updates: Record<string, string>,
  envPath = resolveEnvLocalPath()
): { savedKeys: string[]; status: SetupStatusSnapshot } {
  const dir = path.dirname(envPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const existing = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, "utf8")
    : "# Aura Personal AI Concierge — Local Configuration\n";

  const merged = mergeEnvLocalContent(existing, updates);
  fs.writeFileSync(envPath, merged, "utf8");

  const savedKeys: string[] = [];
  for (const [key, val] of Object.entries(updates)) {
    if (!ALLOWED_SET.has(key)) continue;
    const trimmed = val.trim();
    if (!trimmed) continue;
    process.env[key] = trimmed;
    savedKeys.push(key);
  }

  return { savedKeys, status: getSetupStatus() };
}
