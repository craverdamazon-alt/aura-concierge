import { NextResponse } from "next/server";
import { getProviderStatus } from "@/lib/agent/provider";
import { browserManager } from "@/lib/browser/manager";
import { ensureChannelApprovalNotifier } from "@/lib/channels/router";
import { getTelegramPollerStatus } from "@/lib/channels/telegram";
import { readConfigEnv } from "@/lib/config";
import {
  listMemories,
  listPendingApprovals,
  listSessions,
  listWatchers,
} from "@/lib/db";
import { ensureWatcherScheduler } from "@/lib/scheduler/watchers";
import {
  BRIEFING_SCHEDULE_SLOTS,
  ensureBriefingScheduler,
  readCachedBriefing,
} from "@/lib/scheduler/briefing-cache";
import { getMcpStatusSummary } from "@/lib/mcp";
import { listSkills } from "@/lib/skills";
import { getVaultStatus } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureChannelApprovalNotifier();
  ensureWatcherScheduler();
  ensureBriefingScheduler();
  const provider = getProviderStatus();
  const browser = browserManager.getState();
  const sessions = listSessions(20);
  const pendingApprovals = listPendingApprovals();
  const memories = listMemories();
  const watchers = listWatchers();
  const vault = getVaultStatus();
  const telegramStatus = getTelegramPollerStatus();
  const skills = listSkills().map((s) => ({
    name: s.name,
    description: s.description,
  }));
  const mcp = getMcpStatusSummary();
  const cachedBriefing = readCachedBriefing();

  const channels = {
    web: { enabled: true, configured: true },
    voiceWeb: { enabled: true, configured: true },
    telegram: {
      enabled: telegramStatus.polling,
      configured: telegramStatus.configured,
      polling: telegramStatus.polling,
      botUsername: telegramStatus.bot?.username ?? null,
      lastChatId: telegramStatus.lastChatId,
      lastError: telegramStatus.lastError,
      webhookPath: "/api/webhooks/telegram",
    },
    twilioMessaging: {
      enabled: Boolean(
        readConfigEnv("TWILIO_ACCOUNT_SID") && readConfigEnv("TWILIO_AUTH_TOKEN")
      ),
      configured: Boolean(
        readConfigEnv("TWILIO_ACCOUNT_SID") && readConfigEnv("TWILIO_AUTH_TOKEN")
      ),
      webhookPath: "/api/webhooks/twilio/message",
    },
    twilioVoice: {
      enabled: Boolean(
        readConfigEnv("TWILIO_ACCOUNT_SID") &&
          readConfigEnv("TWILIO_AUTH_TOKEN") &&
          readConfigEnv("TWILIO_PHONE_NUMBER")
      ),
      configured: Boolean(
        readConfigEnv("TWILIO_ACCOUNT_SID") &&
          readConfigEnv("TWILIO_AUTH_TOKEN") &&
          readConfigEnv("TWILIO_PHONE_NUMBER")
      ),
      webhookPath: "/api/webhooks/twilio/voice",
    },
  };

  return NextResponse.json({
    provider,
    browser,
    channels,
    sessions,
    pendingApprovals,
    memories,
    watchers,
    skills,
    mcp,
    briefing: cachedBriefing
      ? {
          updatedAt: cachedBriefing.updatedAt,
          slot: cachedBriefing.slot,
          regions: cachedBriefing.ukWeather.length,
          ukNewsCount: cachedBriefing.ukNews.length,
          worldNewsCount: cachedBriefing.worldNews.length,
          schedule: BRIEFING_SCHEDULE_SLOTS,
        }
      : null,
    vault: {
      initialized: vault.initialized,
      unlocked: vault.unlocked,
      entryCount: vault.entryCount,
      autoLockAt: vault.autoLockAt,
    },
  });
}
