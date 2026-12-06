import { startConciergeTurn } from "@/lib/agent/orchestrator";
import { ensureChannelApprovalNotifier } from "@/lib/channels/router";
import {
  buildTwimlVoiceGather,
  isAllowedPhone,
} from "@/lib/channels/twilio";
import { getOrCreateChannelSession } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  ensureChannelApprovalNotifier();

  const formData = await request.formData().catch(() => null);
  const from = String(formData?.get("From") || "unknown").trim();
  const speechResult = String(formData?.get("SpeechResult") || "").trim();
  const actionUrl = `${
    process.env.CONCIERGE_PUBLIC_URL?.replace(/\/$/, "") || ""
  }/api/webhooks/twilio/voice`;

  if (from !== "unknown" && !isAllowedPhone(from)) {
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Say>This private concierge line is restricted.</Say><Hangup/></Response>`,
      { status: 403, headers: { "Content-Type": "text/xml" } }
    );
  }

  if (!speechResult) {
    return new Response(
      buildTwimlVoiceGather({
        prompt:
          "Hi, this is Aura, your personal concierge. What would you like me to handle for you today?",
        actionUrl,
      }),
      { headers: { "Content-Type": "text/xml" } }
    );
  }

  const session = getOrCreateChannelSession(
    "voice",
    from,
    `Phone Call • ${from}`
  );

  const turn = startConciergeTurn({
    sessionId: session.id,
    userText: speechResult,
    channel: "voice",
  });

  // For quick voice answers, wait briefly; if it's a longer browser workflow,
  // confirm handoff so the caller isn't left in silence and continue in background.
  const raceResult = await Promise.race([
    turn.completion.then((r) => ({ done: true as const, result: r })),
    new Promise<{ done: false }>((resolve) =>
      setTimeout(() => resolve({ done: false }), 7000)
    ),
  ]);

  const reply = raceResult.done
    ? raceResult.result.assistantMessage?.content ||
      "Done. Is there anything else I can help with?"
    : "I am working on that in the browser now. You can watch live progress and approve any final steps in your dashboard or by text. Anything else while I run this?";

  return new Response(
    buildTwimlVoiceGather({
      prompt: reply.replace(/[#*_`]/g, "").slice(0, 700),
      actionUrl,
    }),
    { headers: { "Content-Type": "text/xml" } }
  );
}
