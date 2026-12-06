import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteWatcher, getWatcher, updateWatcher } from "@/lib/db";
import { conciergeBus } from "@/lib/events";
import {
  computeNextRunAt,
  ensureWatcherScheduler,
  runWatcherNow,
} from "@/lib/scheduler/watchers";

export const dynamic = "force-dynamic";

const ActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run_now") }),
  z.object({ action: z.literal("toggle") }),
  z.object({
    action: z.literal("set_session_mode"),
    sessionMode: z.enum(["reuse", "new"]),
  }),
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  ensureWatcherScheduler();
  const { id } = await context.params;
  const existing = getWatcher(id);
  if (!existing) {
    return NextResponse.json({ error: "Watcher not found" }, { status: 404 });
  }

  const raw = await request.json().catch(() => null);
  const parsed = ActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  if (parsed.data.action === "toggle") {
    const nextEnabled = !existing.enabled;
    const updated = updateWatcher(id, {
      enabled: nextEnabled,
      nextRunAt: nextEnabled
        ? computeNextRunAt(existing.intervalMinutes, existing.dailyTime)
        : existing.nextRunAt,
    });
    if (updated) {
      conciergeBus.emitEvent({ type: "watcher_updated", watcher: updated });
    }
    return NextResponse.json({ watcher: updated });
  }

  if (parsed.data.action === "set_session_mode") {
    const updated = updateWatcher(id, {
      sessionMode: parsed.data.sessionMode,
    });
    if (updated) {
      conciergeBus.emitEvent({ type: "watcher_updated", watcher: updated });
    }
    return NextResponse.json({ watcher: updated });
  }

  // Trigger async background run so UI stays instant and streams via SSE
  runWatcherNow(id).catch((err) => {
    console.error("[/api/watchers/[id]] run_now failed:", err);
  });

  return NextResponse.json({ watcher: getWatcher(id), triggered: true }, { status: 202 });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const deleted = deleteWatcher(id);
  if (!deleted) {
    return NextResponse.json({ error: "Watcher not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
