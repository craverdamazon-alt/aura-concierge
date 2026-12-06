import os from "node:os";
import { registerApprovalNotifier } from "@/lib/agent/approval-gate";
import { readConfigEnv } from "@/lib/config";
import { getSession } from "@/lib/db";
import type { ApprovalRecord } from "@/lib/types";
import { sendTelegramMessage, sendTelegramPhoto } from "./telegram";
import { sendTwilioMessage } from "./twilio";

declare global {
  var __conciergeChannelNotifierRegistered: boolean | undefined;
}

/**
 * Resolves the private phone-reachable dashboard URL:
 * 1. Explicit CONCIERGE_DASHBOARD_URL in .env.local
 * 2. Auto-detected Tailscale CGNAT IPv4 (100.64.0.0/10) on port 3001
 * 3. First non-internal LAN IPv4 on port 3001
 */
export function resolvePhoneDashboardUrl(): string | null {
  const explicit = readConfigEnv("CONCIERGE_DASHBOARD_URL");
  if (explicit) return explicit.replace(/\/$/, "");

  const port = readConfigEnv("PORT") || "3001";
  const nets = os.networkInterfaces();
  let lanFallback: string | null = null;

  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family !== "IPv4" || net.internal) continue;
      const parts = net.address.split(".").map(Number);
      // Prefer Tailscale range 100.64.0.0 - 100.127.255.255
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) {
        return `http://${net.address}:${port}`;
      }
      if (!lanFallback) {
        lanFallback = `http://${net.address}:${port}`;
      }
    }
  }

  return lanFallback;
}

export function ensureChannelApprovalNotifier() {
  if (globalThis.__conciergeChannelNotifierRegistered) return;
  globalThis.__conciergeChannelNotifierRegistered = true;

  registerApprovalNotifier(async (approval: ApprovalRecord) => {
    const session = getSession(approval.sessionId);
    if (!session || !session.externalChatId) return;

    const dashUrl = resolvePhoneDashboardUrl();
    const text = [
      `⚠️ Aura needs your approval:`,
      `${approval.summary}`,
      `Reason: ${approval.riskReason}`,
      approval.targetUrl ? `Site: ${approval.targetUrl}` : null,
      dashUrl ? `📱 Take control on phone: ${dashUrl}/?pane=browser` : null,
      ``,
      `Reply YES to approve or NO to reject.`,
    ]
      .filter(Boolean)
      .join("\n");

    if (session.channel === "telegram") {
      if (approval.screenshotBase64) {
        await sendTelegramPhoto(
          session.externalChatId,
          approval.screenshotBase64,
          text
        );
      } else {
        await sendTelegramMessage(session.externalChatId, text);
      }
    } else if (session.channel === "sms") {
      await sendTwilioMessage({
        to: session.externalChatId,
        body: text,
        isWhatsApp: false,
      });
    } else if (session.channel === "whatsapp") {
      await sendTwilioMessage({
        to: session.externalChatId,
        body: text,
        isWhatsApp: true,
      });
    }
  });
}
