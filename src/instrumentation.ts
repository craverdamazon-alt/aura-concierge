/**
 * Next.js server startup hook: automatically initializes the proactive Watcher
 * scheduler, approval channel notifier, and Telegram bot listener on boot so
 * Aura works 24/7 even after a silent Windows reboot (without opening the UI).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return;

  const fs = await import("node:fs");
  const path = await import("node:path");
  const { ensureChannelApprovalNotifier } = await import("@/lib/channels/router");
  const { startTelegramPolling } = await import("@/lib/channels/telegram");
  const { readConfigEnv } = await import("@/lib/config");
  const { pruneOldScreenshots, recoverStaleStateOnBoot } = await import("@/lib/db");
  const { ensureWatcherScheduler } = await import("@/lib/scheduler/watchers");

  // Recover any stale running/pending records from a prior crash or Windows reboot
  recoverStaleStateOnBoot();
  pruneOldScreenshots(7);

  // Rotate background log file if it exceeds 5 MB
  try {
    const logPath = path.resolve(process.cwd(), ".concierge-data", "aura.log");
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 5 * 1024 * 1024) {
      fs.writeFileSync(logPath, `--- Log rotated at ${new Date().toISOString()} ---\n`);
    }
  } catch {
    // ignore log rotation issues
  }

  ensureChannelApprovalNotifier();
  ensureWatcherScheduler();

  const hasTelegram = Boolean(readConfigEnv("TELEGRAM_BOT_TOKEN"));
  const autoPoll = (readConfigEnv("TELEGRAM_AUTO_POLL") ?? "true").toLowerCase();

  if (hasTelegram && autoPoll !== "false" && autoPoll !== "0") {
    startTelegramPolling().catch((err) => {
      console.error("[instrumentation] Telegram auto-poll failed:", err);
    });
  }
}
