import { NextResponse } from "next/server";
import { z } from "zod";
import { startConciergeTurn } from "@/lib/agent/orchestrator";
import { createSession, getSession } from "@/lib/db";

export const dynamic = "force-dynamic";

const ChatRequestSchema = z.object({
  sessionId: z.string().optional(),
  message: z.string().min(1, "Message is required"),
  channel: z.enum(["web", "telegram", "sms", "whatsapp", "voice"]).default("web"),
  sync: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = ChatRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { message, channel, sync } = parsed.data;
  let session = parsed.data.sessionId ? getSession(parsed.data.sessionId) : null;
  if (!session) {
    session = createSession({ channel });
  }

  const turn = startConciergeTurn({
    sessionId: session.id,
    userText: message,
    channel,
  });

  if (sync) {
    const completed = await turn.completion;
    return NextResponse.json({
      sessionId: session.id,
      task: completed.task,
      userMessage: completed.userMessage,
      assistantMessage: completed.assistantMessage,
      handledApproval: completed.handledApproval ?? false,
    });
  }

  // Fire-and-forget background run; errors are persisted and emitted on conciergeBus
  turn.completion.catch((err) => {
    console.error("[/api/chat] background turn error:", err);
  });

  return NextResponse.json(
    {
      sessionId: session.id,
      task: turn.task,
      userMessage: turn.userMessage,
      handledApproval: turn.handledApproval,
      immediateReply: turn.immediateReply ?? null,
    },
    { status: 202 }
  );
}
