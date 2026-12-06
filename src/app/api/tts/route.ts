import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getTtsProvidersStatus,
  rewriteForConversationalSpeech,
  synthesizeProSpeech,
} from "@/lib/audio/tts";

export const dynamic = "force-dynamic";

const TtsRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("rewrite"),
    text: z.string().min(1, "Text is required"),
  }),
  z.object({
    action: z.literal("speak").optional().default("speak"),
    provider: z.enum(["deepgram", "openai", "elevenlabs"]),
    text: z.string().min(1, "Text is required"),
    voice: z.string().optional(),
    conversational: z.boolean().optional().default(false),
  }),
]);

export async function GET() {
  return NextResponse.json({
    providers: getTtsProvidersStatus(),
  });
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const normalized =
    raw && typeof raw === "object" && !("action" in raw)
      ? { ...(raw as Record<string, unknown>), action: "speak" }
      : raw;
  const parsed = TtsRequestSchema.safeParse(normalized);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid TTS payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "rewrite") {
      const script = await rewriteForConversationalSpeech(parsed.data.text);
      return NextResponse.json({ ok: true, script });
    }

    const spokenText = parsed.data.conversational
      ? await rewriteForConversationalSpeech(parsed.data.text)
      : parsed.data.text;

    const result = await synthesizeProSpeech({
      provider: parsed.data.provider,
      text: spokenText,
      voice: parsed.data.voice,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }
    return new Response(result.audio, {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
