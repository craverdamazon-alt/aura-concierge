import { startConciergeTurn } from "@/lib/agent/orchestrator";
import { ensureChannelApprovalNotifier } from "@/lib/channels/router";
import {
  buildTwimlMessage,
  isAllowedPhone,
  sendTwilioMessage,
} from "@/lib/channels/twilio";
import { getOrCreateChannelSession } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  ensureChannelApprovalNotifier();

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return new Response(buildTwimlMessage("Invalid request."), {
      status: 400,
      headers: { "Content-Type": "text/xml" },
    });
  }

  const from = String(formData.get("From") || "").trim();
  const body = String(formData.get("Body") || "").trim();

  if (!from || !body) {
    return new Response(buildTwimlMessage("Empty message received."), {
      headers: { "Content-Type": "text/xml" },
    });
  }

  if (!isAllowedPhone(from)) {
    return new Response(
      buildTwimlMessage("This private concierge is restricted to its owner."),
      { status: 403, headers: { "Content-Type": "text/xml" } }
    );
  }

  const isWhatsApp = from.toLowerCase().startsWith("whatsapp:");
  const channel = isWhatsApp ? "whatsapp" : "sms";
  const normalizedId = from.replace(/^whatsapp:/i, "");

  const session = getOrCreateChannelSession(
    channel,
    normalizedId,
    `${isWhatsApp ? "WhatsApp" : "SMS"} • ${normalizedId}`
  );

  const turn = startConciergeTurn({
    sessionId: session.id,
    userText: body,
    channel,
  });

  if (turn.handledApproval) {
    return new Response(
      buildTwimlMessage(turn.immediateReply || "Approval updated."),
      { headers: { "Content-Type": "text/xml" } }
    );
  }

  // Send final result via Twilio REST API when browser workflow finishes
  turn.completion
    .then(async (result) => {
      if (result.assistantMessage?.content) {
        await sendTwilioMessage({
          to: normalizedId,
          body: result.assistantMessage.content,
          isWhatsApp,
        });
      }
    })
    .catch(async (err) => {
      await sendTwilioMessage({
        to: normalizedId,
        body: `Aura error: ${err instanceof Error ? err.message : String(err)}`,
        isWhatsApp,
      });
    });

  return new Response(
    buildTwimlMessage("Got it — Aura is working on your request now."),
    { headers: { "Content-Type": "text/xml" } }
  );
}
