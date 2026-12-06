import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureChannelApprovalNotifier } from "@/lib/channels/router";
import {
  getTelegramBotInfo,
  getTelegramPollerStatus,
  startTelegramPolling,
  stopTelegramPolling,
} from "@/lib/channels/telegram";

export const dynamic = "force-dynamic";

const ActionSchema = z.object({
  action: z.enum(["start", "stop", "refresh"]),
});

export async function GET() {
  ensureChannelApprovalNotifier();
  const status = getTelegramPollerStatus();
  if (status.configured && !status.bot) {
    await getTelegramBotInfo();
  }
  return NextResponse.json({ telegram: getTelegramPollerStatus() });
}

export async function POST(request: Request) {
  ensureChannelApprovalNotifier();
  const raw = await request.json().catch(() => null);
  const parsed = ActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  if (parsed.data.action === "start") {
    const telegram = await startTelegramPolling();
    return NextResponse.json({ telegram });
  }
  if (parsed.data.action === "stop") {
    const telegram = stopTelegramPolling();
    return NextResponse.json({ telegram });
  }

  await getTelegramBotInfo();
  return NextResponse.json({ telegram: getTelegramPollerStatus() });
}
