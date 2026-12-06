import { generateText } from "ai";
import { getLanguageModel, getProviderStatus } from "@/lib/agent/provider";
import { readConfigEnv } from "@/lib/config";

export type TtsProviderId = "browser" | "deepgram" | "openai" | "elevenlabs";

export interface TtsVoiceOption {
  id: string;
  label: string;
  accent?: string;
}

export interface TtsProviderInfo {
  id: TtsProviderId;
  label: string;
  tier: "free" | "pro";
  configured: boolean;
  envKey: string | null;
  docsUrl: string;
  voices: TtsVoiceOption[];
}

export const DEEPGRAM_VOICES: TtsVoiceOption[] = [
  { id: "aura-asteria-en", label: "Asteria (Warm Female)", accent: "US" },
  { id: "aura-luna-en", label: "Luna (Calm Female)", accent: "US" },
  { id: "aura-stella-en", label: "Stella (Clear Female)", accent: "US" },
  { id: "aura-athena-en", label: "Athena (British Female)", accent: "UK" },
  { id: "aura-orion-en", label: "Orion (Deep Male)", accent: "US" },
  { id: "aura-helios-en", label: "Helios (British Male)", accent: "UK" },
];

export const OPENAI_VOICES: TtsVoiceOption[] = [
  { id: "nova", label: "Nova (Natural Female)" },
  { id: "alloy", label: "Alloy (Balanced)" },
  { id: "echo", label: "Echo (Warm Male)" },
  { id: "fable", label: "Fable (Expressive UK)" },
  { id: "onyx", label: "Onyx (Deep Male)" },
  { id: "shimmer", label: "Shimmer (Bright Female)" },
];

export const ELEVENLABS_VOICES: TtsVoiceOption[] = [
  { id: "21m00Tcm4TlvDq8ikWAM", label: "Rachel (Calm Narrative)" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Sarah (Soft News)" },
  { id: "pNInz6obpgDQGcFmaJgB", label: "Adam (Deep Narrative)" },
  { id: "ErXwobaYiN019PkySvjV", label: "Antoni (Well-Rounded)" },
  { id: "TxGEqnHWrfWFTfGW9XjX", label: "Josh (Warm Conversational)" },
];

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    // Strip Unicode emojis, pictographs, variation selectors, and ZWJ sequences
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, "")
    // Drop markdown table separator lines and horizontal rules
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    // Drop standalone markdown headers (e.g. "### 1. Security & Foreign Affairs")
    .replace(/^\s*#{1,6}\s+.*$/gm, "")
    // Strip bullet/numbered list prefixes so items flow as sentences
    .replace(/^\s*(?:[-*•▪▸‣]+|\d+[.)])\s+/gm, "")
    .replace(/[*_~>|]+/g, " ")
    .replace(/°F\b/g, " degrees Fahrenheit")
    .replace(/°C\b/g, " degrees Celsius")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\n+/g, ". ")
    .replace(/\.\s*\./g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

export async function rewriteForConversationalSpeech(
  rawText: string
): Promise<string> {
  const fallback = stripMarkdownForSpeech(rawText);
  if (!fallback) return "";
  // Very short plain sentences without lists/headers don't need an LLM rewrite
  const hasStructure =
    /(^|\n)\s*(#{1,6}\s|[-*•]\s|\d+[.)]\s|\|)|\*\*|https?:\/\/|[\p{Extended_Pictographic}]/u.test(
      rawText
    );
  if (!hasStructure && fallback.length < 220) {
    return fallback;
  }

  const status = getProviderStatus();
  if (!status.isConfigured) {
    return fallback;
  }

  try {
    const { model } = getLanguageModel();
    const res = await generateText({
      model,
      maxRetries: 1,
      system: [
        "You are Aura's voice director. Rewrite the provided assistant response into warm, natural, conversational spoken English as if briefly speaking to a friend or executive.",
        "Rules:",
        "- NEVER include emojis, emoticons, markdown, asterisks, bullet points, numbered lists, section headers, or URLs.",
        "- Do NOT read headers or categories mechanically (e.g. never say 'Section 1, Healthcare, colon'). Instead weave key points together with natural transitions ('First...', 'Also...', 'On the business side...').",
        "- Keep all concrete facts, names, dates, and numbers accurate, but summarize long lists into a smooth, easy-to-listen-to spoken briefing.",
        "- Output ONLY the final spoken script as plain paragraphs.",
      ].join("\n"),
      prompt: rawText.slice(0, 6000),
    });

    const rewritten = stripMarkdownForSpeech(res.text.trim());
    return rewritten || fallback;
  } catch {
    return fallback;
  }
}

export function getTtsProvidersStatus(): TtsProviderInfo[] {
  return [
    {
      id: "browser",
      label: "Browser / Edge Neural Voices",
      tier: "free",
      configured: true,
      envKey: null,
      docsUrl: "https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis",
      voices: [],
    },
    {
      id: "deepgram",
      label: "Deepgram Aura Studio",
      tier: "pro",
      configured: Boolean(readConfigEnv("DEEPGRAM_API_KEY")),
      envKey: "DEEPGRAM_API_KEY",
      docsUrl: "https://console.deepgram.com/",
      voices: DEEPGRAM_VOICES,
    },
    {
      id: "openai",
      label: "OpenAI Neural TTS",
      tier: "pro",
      configured: Boolean(readConfigEnv("OPENAI_API_KEY")),
      envKey: "OPENAI_API_KEY",
      docsUrl: "https://platform.openai.com/api-keys",
      voices: OPENAI_VOICES,
    },
    {
      id: "elevenlabs",
      label: "ElevenLabs Professional",
      tier: "pro",
      configured: Boolean(readConfigEnv("ELEVENLABS_API_KEY")),
      envKey: "ELEVENLABS_API_KEY",
      docsUrl: "https://elevenlabs.io/app/settings/api-keys",
      voices: ELEVENLABS_VOICES,
    },
  ];
}

export async function synthesizeProSpeech(params: {
  provider: Exclude<TtsProviderId, "browser">;
  text: string;
  voice?: string;
}): Promise<{ ok: true; audio: ArrayBuffer; contentType: string } | { ok: false; error: string; status: number }> {
  const cleanText = stripMarkdownForSpeech(params.text).slice(0, 3500);
  if (!cleanText) {
    return { ok: false, error: "Nothing speakable in message.", status: 400 };
  }

  if (params.provider === "deepgram") {
    const key = readConfigEnv("DEEPGRAM_API_KEY");
    if (!key) {
      return { ok: false, error: "Add DEEPGRAM_API_KEY to .env.local to use Deepgram Aura voices.", status: 503 };
    }
    const model = params.voice?.trim() || "aura-asteria-en";
    const resp = await fetch(
      `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(model)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Token ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: cleanText }),
        signal: AbortSignal.timeout(25_000),
      }
    );
    if (!resp.ok) {
      const detail = (await resp.text()).slice(0, 200);
      return { ok: false, error: `Deepgram TTS error (${resp.status}): ${detail}`, status: 502 };
    }
    return { ok: true, audio: await resp.arrayBuffer(), contentType: "audio/mpeg" };
  }

  if (params.provider === "openai") {
    const key = readConfigEnv("OPENAI_API_KEY");
    if (!key) {
      return { ok: false, error: "Add OPENAI_API_KEY to .env.local to use OpenAI Neural TTS.", status: 503 };
    }
    const voice = params.voice?.trim() || "nova";
    const resp = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "tts-1",
        voice,
        input: cleanText,
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!resp.ok) {
      const detail = (await resp.text()).slice(0, 200);
      return { ok: false, error: `OpenAI TTS error (${resp.status}): ${detail}`, status: 502 };
    }
    return { ok: true, audio: await resp.arrayBuffer(), contentType: "audio/mpeg" };
  }

  // ElevenLabs
  const key = readConfigEnv("ELEVENLABS_API_KEY");
  if (!key) {
    return { ok: false, error: "Add ELEVENLABS_API_KEY to .env.local to use ElevenLabs voices.", status: 503 };
  }
  const voiceId = params.voice?.trim() || ELEVENLABS_VOICES[0].id;
  const resp = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": key,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: cleanText,
        model_id: "eleven_turbo_v2_5",
      }),
      signal: AbortSignal.timeout(25_000),
    }
  );
  if (!resp.ok) {
    const detail = (await resp.text()).slice(0, 200);
    return { ok: false, error: `ElevenLabs TTS error (${resp.status}): ${detail}`, status: 502 };
  }
  return { ok: true, audio: await resp.arrayBuffer(), contentType: "audio/mpeg" };
}
