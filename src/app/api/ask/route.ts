import { NextResponse } from "next/server";
import { generateText } from "ai";
import { z } from "zod";
import {
  runGeminiLiveSearch,
  runWebSearchFallback,
} from "@/lib/agent/live-search";
import { startConciergeTurn } from "@/lib/agent/orchestrator";
import { getLanguageModel, getProviderStatus } from "@/lib/agent/provider";
import { createSession, getSession } from "@/lib/db";
import {
  ensureBriefingScheduler,
  formatBriefingForPrompt,
  readCachedBriefing,
} from "@/lib/scheduler/briefing-cache";

export const dynamic = "force-dynamic";

const AskRequestSchema = z.object({
  question: z.string().min(1, "Question is required"),
  mode: z.enum(["live", "agent", "auto"]).optional().default("live"),
  voice: z.boolean().optional().default(false),
  sessionId: z.string().optional(),
});

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = AskRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid request payload",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const { question, mode, voice, sessionId } = parsed.data;
  const timestamp = new Date().toISOString();
  ensureBriefingScheduler();

  // Instant cached-briefing path for UK weather / UK news / World news (zero live search latency)
  const isBriefingQuery =
    /\b(uk|britain|british|england|scotland|wales|northern ireland|london|manchester|birmingham|bristol|leeds|edinburgh|cardiff|belfast|world\s*news|global\s*news|top\s*news|headlines|news\s*today|weather\s*today)\b/i.test(
      question
    ) && !/\b(new york|nyc|tokyo|paris|sydney|refresh|live search)\b/i.test(question);

  if ((mode === "live" || mode === "auto") && isBriefingQuery) {
    const cached = readCachedBriefing();
    const ageMs = cached
      ? Date.now() - new Date(cached.updatedAt).getTime()
      : Infinity;
    if (cached && ageMs < 8 * 60 * 60 * 1000 && getProviderStatus().isConfigured) {
      try {
        const { model, modelName } = getLanguageModel();
        const style = voice
          ? "Reply in 2 to 4 warm, natural, conversational spoken sentences with no emojis, no markdown, no bullet lists, and no headers."
          : "Reply concisely and clearly using the cached briefing.";
        const synth = await generateText({
          model,
          maxRetries: 1,
          system: `You are Aura answering from your pre-fetched scheduled news and UK regional weather briefing. ${style}\n\n${formatBriefingForPrompt(cached)}`,
          prompt: question,
        });
        const answer = synth.text.trim();
        if (answer) {
          return NextResponse.json({
            success: true,
            answer,
            source: "scheduled_briefing_cache",
            model: modelName,
            sources: [],
            timestamp: cached.updatedAt,
          });
        }
      } catch {
        // Fall through to live search if synthesis fails
      }
    }
  }

  if (mode === "live" || mode === "auto") {
    const search = await runGeminiLiveSearch(question, {
      conciseForVoice: voice,
      nowIso: timestamp,
    });

    if (search.ok && search.answer) {
      return NextResponse.json({
        success: true,
        answer: search.answer,
        source: "gemini_live_search",
        model: search.modelName,
        sources: search.sources,
        timestamp,
      });
    }

    // Fast web-search + active-LLM synthesis fallback when Gemini grounding hits quota
    const webFallback = await runWebSearchFallback(question, {
      conciseForVoice: voice,
      nowIso: timestamp,
    });

    if (webFallback.ok && webFallback.answer) {
      return NextResponse.json({
        success: true,
        answer: webFallback.answer,
        source: "web_search_fallback",
        model: webFallback.modelName,
        sources: webFallback.sources,
        timestamp,
      });
    }

    if (mode === "live") {
      return NextResponse.json(
        {
          success: false,
          error: webFallback.error || search.error || "Live search unavailable",
          configured: search.configured || webFallback.configured,
          hitQuota: search.hitQuota,
          timestamp,
        },
        { status: search.configured || webFallback.configured ? 502 : 503 }
      );
    }
  }

  // Full Aura concierge orchestrator path ("agent" mode or "auto" fallback)
  const channel = voice ? "voice" : "web";
  let session = sessionId ? getSession(sessionId) : null;
  if (!session) {
    session = createSession({ channel });
  }

  const turn = startConciergeTurn({
    sessionId: session.id,
    userText: question,
    channel,
  });

  const completed = await turn.completion;
  const answer = completed.assistantMessage?.content?.trim() || "";

  if (!answer || completed.task?.status === "failed") {
    return NextResponse.json(
      {
        success: false,
        error: completed.task?.error || answer || "Aura agent turn failed",
        sessionId: session.id,
        timestamp: new Date().toISOString(),
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    success: true,
    answer,
    source: "aura_agent",
    sessionId: session.id,
    sources: [],
    timestamp: new Date().toISOString(),
  });
}
