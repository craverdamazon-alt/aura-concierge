import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText } from "ai";
import { readConfigEnv } from "@/lib/config";

export interface TranscriptionResult {
  text: string;
  provider: string;
}

const GEMINI_AUDIO_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-2.5-flash",
];

const REDISCOVERY_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface SiliconFlowAsrCache {
  checkedAt: number;
  modelId: string | null;
  disabledUntil: number;
}

declare global {
  var __conciergeSfAsrCache: SiliconFlowAsrCache | undefined;
}

const sfAsrCache: SiliconFlowAsrCache =
  globalThis.__conciergeSfAsrCache ??
  (globalThis.__conciergeSfAsrCache = {
    checkedAt: 0,
    modelId: null,
    disabledUntil: 0,
  });

function cleanTranscript(raw: string): string {
  // Strip SenseVoice special tags like <|en|><|NEUTRAL|><|Speech|>
  return raw.replace(/<\|[^|>]+\|>/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Periodically checks SiliconFlow's live model catalog (every 6 hours) so if
 * SiliconFlow re-enables SenseVoiceSmall or adds a new speech-to-text model,
 * Aura automatically resumes using SiliconFlow credits for voice notes.
 */
async function discoverSiliconFlowAsrModel(
  apiKey: string,
  baseURL: string
): Promise<string | null> {
  const now = Date.now();
  if (now < sfAsrCache.disabledUntil) {
    return null;
  }

  const explicit = readConfigEnv("CONCIERGE_TRANSCRIPTION_MODEL");
  if (explicit) {
    return explicit;
  }

  if (sfAsrCache.checkedAt > 0 && now - sfAsrCache.checkedAt < REDISCOVERY_INTERVAL_MS) {
    return sfAsrCache.modelId;
  }

  try {
    const res = await fetch(
      `${baseURL}/models?type=audio&sub_type=speech-to-text`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
      }
    );
    sfAsrCache.checkedAt = now;
    if (!res.ok) {
      sfAsrCache.modelId = null;
      return null;
    }
    const json = (await res.json().catch(() => null)) as {
      data?: Array<{ id?: string }>;
    } | null;
    const activeIds = (json?.data || [])
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id));

    // Prefer SenseVoice / Whisper / TeleSpeech if listed, otherwise first available STT model
    const preferred =
      activeIds.find((id) => /sensevoice|whisper|telespeech|asr/i.test(id)) ||
      activeIds[0] ||
      null;

    sfAsrCache.modelId = preferred;
    return preferred;
  } catch {
    sfAsrCache.checkedAt = now;
    return sfAsrCache.modelId;
  }
}

async function transcribeWithSiliconFlow(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<{ result: TranscriptionResult | null; error?: string }> {
  const apiKey = readConfigEnv("SILICONFLOW_API_KEY");
  if (!apiKey) return { result: null };

  const baseURL = (
    readConfigEnv("SILICONFLOW_BASE_URL") || "https://api.siliconflow.com/v1"
  ).replace(/\/$/, "");

  const model = await discoverSiliconFlowAsrModel(apiKey, baseURL);
  if (!model) return { result: null };

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }),
    params.filename
  );
  form.append("model", model);

  const res = await fetch(`${baseURL}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!res.ok) {
    if (res.status === 400 || res.status === 403 || res.status === 404) {
      // Model was disabled or removed — back off for 6 hours before re-checking
      sfAsrCache.modelId = null;
      sfAsrCache.checkedAt = Date.now();
      sfAsrCache.disabledUntil = Date.now() + REDISCOVERY_INTERVAL_MS;
    }
    return { result: null, error: `siliconflow/${model} HTTP ${res.status}` };
  }

  const data = (await res.json().catch(() => null)) as { text?: string } | null;
  const cleaned = data?.text ? cleanTranscript(data.text) : "";
  return cleaned
    ? { result: { text: cleaned, provider: `siliconflow/${model}` } }
    : { result: null };
}

async function transcribeWithGeminiChain(params: {
  buffer: Buffer;
  mimeType: string;
}): Promise<{ result: TranscriptionResult | null; errors: string[] }> {
  const apiKey = readConfigEnv("GOOGLE_GENERATIVE_AI_API_KEY");
  if (!apiKey) return { result: null, errors: [] };

  const google = createGoogleGenerativeAI({ apiKey });
  const customModel = readConfigEnv("CONCIERGE_AUDIO_MODEL");
  const candidates = Array.from(
    new Set(
      customModel
        ? [customModel, ...GEMINI_AUDIO_FALLBACK_MODELS]
        : GEMINI_AUDIO_FALLBACK_MODELS
    )
  );

  const errors: string[] = [];

  for (const modelName of candidates) {
    try {
      const res = await generateText({
        model: google(modelName),
        maxRetries: 0,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "file",
                data: params.buffer,
                mimeType: params.mimeType || "audio/ogg",
              },
              {
                type: "text",
                text: "Transcribe this voice message verbatim in plain text. Output ONLY the exact spoken words with normal punctuation and no commentary.",
              },
            ],
          },
        ],
      });

      const cleaned = cleanTranscript(res.text || "");
      if (cleaned.length > 0) {
        return {
          result: { text: cleaned, provider: modelName },
          errors,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${modelName}: ${msg.slice(0, 140)}`);
    }
  }

  return { result: null, errors };
}

async function transcribeWithOpenAI(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<{ result: TranscriptionResult | null; error?: string }> {
  const apiKey = readConfigEnv("OPENAI_API_KEY");
  if (!apiKey) return { result: null };

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }),
    params.filename
  );
  form.append("model", "whisper-1");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!res.ok) {
    return { result: null, error: `openai HTTP ${res.status}` };
  }
  const data = (await res.json().catch(() => null)) as { text?: string } | null;
  const cleaned = data?.text ? cleanTranscript(data.text) : "";
  return cleaned
    ? { result: { text: cleaned, provider: "openai/whisper-1" } }
    : { result: null };
}

async function transcribeWithGroq(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<{ result: TranscriptionResult | null; error?: string }> {
  const apiKey = readConfigEnv("GROQ_API_KEY");
  if (!apiKey) return { result: null };

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }),
    params.filename
  );
  form.append("model", "whisper-large-v3-turbo");

  const res = await fetch(
    "https://api.groq.com/openai/v1/audio/transcriptions",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    }
  );

  if (!res.ok) {
    return { result: null, error: `groq HTTP ${res.status}` };
  }
  const data = (await res.json().catch(() => null)) as { text?: string } | null;
  const cleaned = data?.text ? cleanTranscript(data.text) : "";
  return cleaned
    ? { result: { text: cleaned, provider: "groq/whisper-large-v3-turbo" } }
    : { result: null };
}

export async function transcribeAudioBuffer(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<TranscriptionResult> {
  const errors: string[] = [];

  // 1. SiliconFlow ASR (auto-discovered every 6h; auto-resumes if SiliconFlow re-enables STT)
  try {
    const sf = await transcribeWithSiliconFlow(params);
    if (sf.result) return sf.result;
    if (sf.error) errors.push(sf.error);
  } catch (err) {
    errors.push(`siliconflow: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Optional Groq free Whisper (if GROQ_API_KEY is set)
  try {
    const groq = await transcribeWithGroq(params);
    if (groq.result) return groq.result;
    if (groq.error) errors.push(groq.error);
  } catch (err) {
    errors.push(`groq: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3. Gemini Flash-Lite multi-model chain (independent per-model quotas, native .ogg Opus support)
  const gemini = await transcribeWithGeminiChain(params);
  if (gemini.result) return gemini.result;
  errors.push(...gemini.errors);

  // 4. Optional OpenAI Whisper fallback
  try {
    const openai = await transcribeWithOpenAI(params);
    if (openai.result) return openai.result;
    if (openai.error) errors.push(openai.error);
  } catch (err) {
    errors.push(`openai: ${err instanceof Error ? err.message : String(err)}`);
  }

  throw new Error(
    errors.length > 0
      ? `Voice transcription failed (${errors.slice(0, 2).join(" | ")})`
      : "No transcription API key configured (add GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY)."
  );
}
