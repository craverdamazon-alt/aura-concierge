import { startConciergeTurn } from "@/lib/agent/orchestrator";
import {
  getTelegramPollerStatus,
  sendTelegramMessage,
} from "@/lib/channels/telegram";
import { readConfigEnv } from "@/lib/config";
import {
  createSession,
  getLatestChannelChatId,
  getOrCreateChannelSession,
  getWatcher,
  listDueWatchers,
  updateWatcher,
} from "@/lib/db";
import { conciergeBus } from "@/lib/events";
import type { WatcherRecord } from "@/lib/types";
import { computeNextRunAt, evaluateWatcherAlert } from "./schedule-utils";

export { computeNextRunAt, evaluateWatcherAlert };

declare global {
  var __conciergeWatcherTimer: ReturnType<typeof setInterval> | undefined;
  var __conciergeRunningWatchers: Set<string> | undefined;
}

const runningIds: Set<string> =
  globalThis.__conciergeRunningWatchers ??
  (globalThis.__conciergeRunningWatchers = new Set());

function resolveTelegramTarget(watcher: WatcherRecord): string | null {
  return (
    watcher.notifyChatId ||
    readConfigEnv("TELEGRAM_ALLOWED_CHAT_ID") ||
    getTelegramPollerStatus().lastChatId ||
    getLatestChannelChatId("telegram") ||
    null
  );
}

export async function runWatcherNow(
  watcherId: string
): Promise<WatcherRecord | null> {
  const watcher = getWatcher(watcherId);
  if (!watcher) return null;
  if (runningIds.has(watcherId)) return watcher;

  runningIds.add(watcherId);
  const startedAt = new Date();

  const runningRecord = updateWatcher(watcher.id, {
    lastStatus: "running",
    lastRunAt: startedAt.toISOString(),
  });
  if (runningRecord) {
    conciergeBus.emitEvent({ type: "watcher_updated", watcher: runningRecord });
  }

  try {
    const session =
      watcher.sessionMode === "new"
        ? createSession({
            channel: "web",
            title: `Watcher • ${watcher.name} (${startedAt.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })})`,
          })
        : getOrCreateChannelSession(
            "web",
            `watcher:${watcher.id}`,
            `Watcher • ${watcher.name}`
          );

    const watcherPrompt = [
      `[PROACTIVE SCHEDULED WATCHER: "${watcher.name}"]`,
      `Execute this recurring concierge check cleanly using live search and/or browser tools as needed:`,
      watcher.prompt,
      watcher.onlyAlertIf
        ? `\nAlert Condition: "${watcher.onlyAlertIf}".\nIMPORTANT: Start your final response with \`[ALERT]\` if the alert condition IS met, or \`[NO_ALERT]\` if the condition is NOT met. Keep the summary concise and factual.`
        : `\nKeep your briefing crisp, scannable, and include exact current prices/dates/links where relevant.`,
    ].join("\n");

    const turn = startConciergeTurn({
      sessionId: session.id,
      userText: watcherPrompt,
      channel: watcher.notifyChannel === "telegram" ? "telegram" : "web",
    });

    const completed = await turn.completion;
    const rawReply =
      completed.assistantMessage?.content || "Watcher completed with no output.";
    const { shouldAlert, cleanText } = evaluateWatcherAlert(
      rawReply,
      watcher.onlyAlertIf
    );

    const nextRunAt = computeNextRunAt(
      watcher.intervalMinutes,
      watcher.dailyTime,
      new Date()
    );

    let notifiedTelegram = false;
    if (
      shouldAlert &&
      (watcher.notifyChannel === "telegram" || watcher.notifyChannel === "both")
    ) {
      const chatId = resolveTelegramTarget(watcher);
      if (chatId) {
        const header = watcher.onlyAlertIf
          ? `🔔 Aura Watcher Alert: ${watcher.name}`
          : `🕒 Aura Scheduled Briefing: ${watcher.name}`;
        notifiedTelegram = await sendTelegramMessage(
          chatId,
          `${header}\n\n${cleanText}`
        );
      }
    }

    const finalRecord = updateWatcher(watcher.id, {
      lastStatus: shouldAlert ? "alerted" : "ok",
      nextRunAt,
      lastSummary: `${notifiedTelegram ? "[Sent to Telegram] " : ""}${cleanText.slice(0, 320)}`,
    });

    if (finalRecord) {
      conciergeBus.emitEvent({ type: "watcher_updated", watcher: finalRecord });
    }
    return finalRecord;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const nextRunAt = computeNextRunAt(
      watcher.intervalMinutes,
      watcher.dailyTime,
      new Date()
    );
    const failed = updateWatcher(watcher.id, {
      lastStatus: "error",
      nextRunAt,
      lastSummary: `Error: ${errMsg.slice(0, 260)}`,
    });
    if (failed) {
      conciergeBus.emitEvent({ type: "watcher_updated", watcher: failed });
    }
    return failed;
  } finally {
    runningIds.delete(watcherId);
  }
}

export function ensureWatcherScheduler() {
  if (globalThis.__conciergeWatcherTimer) return;
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return;

  globalThis.__conciergeWatcherTimer = setInterval(() => {
    try {
      const due = listDueWatchers();
      for (const watcher of due) {
        if (!runningIds.has(watcher.id)) {
          runWatcherNow(watcher.id).catch((err) => {
            console.error(`[watcher-scheduler] run failed for ${watcher.id}:`, err);
          });
        }
      }
    } catch (err) {
      console.error("[watcher-scheduler] tick error:", err);
    }
  }, 30_000);
}
