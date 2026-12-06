import { NextResponse } from "next/server";
import { ensureChannelApprovalNotifier } from "@/lib/channels/router";
import { handleTelegramUpdate, type TelegramUpdate } from "@/lib/channels/telegram";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  ensureChannelApprovalNotifier();

  const secret = process.env.CONCIERGE_WEBHOOK_SECRET?.trim();
  if (secret) {
    const provided = request.headers.get("x-telegram-bot-api-secret-token");
    if (provided !== secret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const update = (await request.json().catch(() => null)) as TelegramUpdate | null;
  if (!update) {
    return NextResponse.json({ error: "Invalid Telegram update" }, { status: 400 });
  }

  const result = await handleTelegramUpdate(update);
  return NextResponse.json(result);
}
