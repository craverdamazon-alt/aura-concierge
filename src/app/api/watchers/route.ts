import { NextResponse } from "next/server";
import { z } from "zod";
import { createWatcher, listWatchers } from "@/lib/db";
import { conciergeBus } from "@/lib/events";
import {
  computeNextRunAt,
  ensureWatcherScheduler,
  runWatcherNow,
} from "@/lib/scheduler/watchers";

export const dynamic = "force-dynamic";

const CreateWatcherSchema = z.object({
  name: z.string().min(2).max(120),
  prompt: z.string().min(5).max(2000),
  intervalMinutes: z.number().int().min(5).max(10080).default(360),
  dailyTime: z
    .string()
    .regex(/^\d{1,2}:\d{2}$/)
    .nullable()
    .optional(),
  onlyAlertIf: z.string().max(400).nullable().optional(),
  notifyChannel: z.enum(["web", "telegram", "both"]).default("both"),
  notifyChatId: z.string().nullable().optional(),
  sessionMode: z.enum(["reuse", "new"]).default("reuse"),
  runImmediately: z.boolean().optional().default(false),
});

export async function GET() {
  ensureWatcherScheduler();
  return NextResponse.json({ watchers: listWatchers() });
}

export async function POST(request: Request) {
  ensureWatcherScheduler();
  const raw = await request.json().catch(() => null);
  const parsed = CreateWatcherSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid watcher payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const nextRunAt = computeNextRunAt(data.intervalMinutes, data.dailyTime);
  const watcher = createWatcher({
    name: data.name,
    prompt: data.prompt,
    intervalMinutes: data.intervalMinutes,
    dailyTime: data.dailyTime ?? null,
    onlyAlertIf: data.onlyAlertIf ?? null,
    notifyChannel: data.notifyChannel,
    notifyChatId: data.notifyChatId ?? null,
    sessionMode: data.sessionMode,
    nextRunAt,
  });

  conciergeBus.emitEvent({ type: "watcher_updated", watcher });

  if (data.runImmediately) {
    runWatcherNow(watcher.id).catch((err) => {
      console.error("[/api/watchers] immediate run failed:", err);
    });
  }

  return NextResponse.json({ watcher }, { status: 201 });
}
