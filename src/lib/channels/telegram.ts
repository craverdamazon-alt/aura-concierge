import { startConciergeTurn } from "@/lib/agent/orchestrator";
import { transcribeAudioBuffer } from "@/lib/audio/transcribe";
import { browserManager } from "@/lib/browser/manager";
import { readConfigEnv } from "@/lib/config";
import { createSession, getOrCreateChannelSession } from "@/lib/db";
import { resolvePhoneDashboardUrl } from "./router";

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; first_name?: string; username?: string };
    chat: { id: number; type: string };
    text?: string;
    caption?: string;
    voice?: {
      file_id: string;
      duration?: number;
      mime_type?: string;
    };
    audio?: {
      file_id: string;
      file_name?: string;
      mime_type?: string;
    };
  };
}

export interface TelegramBotInfo {
  id: number;
  username: string;
  firstName: string;
}

export interface TelegramPollerStatus {
  configured: boolean;
  polling: boolean;
  bot: TelegramBotInfo | null;
  lastChatId: string | null;
  lastError: string | null;
  allowedChatId: string | null;
}

interface PollerRuntime {
  running: boolean;
  abortController: AbortController | null;
  offset: number;
  bot: TelegramBotInfo | null;
  lastChatId: string | null;
  lastError: string | null;
}

declare global {
  var __conciergeTelegramPoller: PollerRuntime | undefined;
}

const pollerState: PollerRuntime =
  globalThis.__conciergeTelegramPoller ??
  (globalThis.__conciergeTelegramPoller = {
    running: false,
    abortController: null,
    offset: 0,
    bot: null,
    lastChatId: null,
    lastError: null,
  });

function getToken(): string | undefined {
  return readConfigEnv("TELEGRAM_BOT_TOKEN");
}

export async function getTelegramBotInfo(): Promise<TelegramBotInfo | null> {
  const token = getToken();
  if (!token) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok: boolean;
      result?: { id: number; username?: string; first_name?: string };
    };
    if (!data.ok || !data.result) return null;
    const info: TelegramBotInfo = {
      id: data.result.id,
      username: data.result.username || "bot",
      firstName: data.result.first_name || "Aura",
    };
    pollerState.bot = info;
    return info;
  } catch {
    return null;
  }
}

/**
 * Splits long replies into Telegram-safe chunks (<= maxLen) along paragraph,
 * newline, or space boundaries so detailed tables/briefs are never truncated.
 */
export function splitTelegramMessage(text: string, maxLen = 3800): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  if (normalized.length <= maxLen) return [normalized];

  const chunks: string[] = [];
  let remaining = normalized;

  while (remaining.length > maxLen) {
    let splitIdx = remaining.lastIndexOf("\n\n", maxLen);
    if (splitIdx < maxLen * 0.4) {
      splitIdx = remaining.lastIndexOf("\n", maxLen);
    }
    if (splitIdx < maxLen * 0.4) {
      splitIdx = remaining.lastIndexOf(" ", maxLen);
    }
    if (splitIdx <= 0) {
      splitIdx = maxLen;
    }

    const piece = remaining.slice(0, splitIdx).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

export async function sendTelegramMessage(
  chatId: string | number,
  text: string
): Promise<boolean> {
  const token = getToken();
  if (!token) return false;

  const chunks = splitTelegramMessage(text, 3800);
  if (chunks.length === 0) return true;

  let allOk = true;
  for (const chunk of chunks) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: chunk,
      }),
    });
    if (!res.ok) allOk = false;
  }
  return allOk;
}

export async function sendTelegramPhoto(
  chatId: string | number,
  base64Jpeg: string,
  caption: string
): Promise<boolean> {
  const token = getToken();
  if (!token) return false;

  try {
    const buffer = Buffer.from(base64Jpeg, "base64");
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption.slice(0, 1000));
    form.append(
      "photo",
      new Blob([buffer], { type: "image/jpeg" }),
      "approval-preview.jpg"
    );

    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: "POST",
      body: form,
    });
    if (res.ok) return true;
  } catch {
    // Fall back to plain text below
  }
  return sendTelegramMessage(chatId, caption);
}

async function downloadTelegramFile(
  fileId: string
): Promise<{ buffer: Buffer; filename: string } | null> {
  const token = getToken();
  if (!token) return null;

  const metaRes = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
  );
  if (!metaRes.ok) return null;
  const metaJson = (await metaRes.json()) as {
    ok: boolean;
    result?: { file_path?: string };
  };
  const filePath = metaJson.result?.file_path;
  if (!metaJson.ok || !filePath) return null;

  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${token}/${filePath}`
  );
  if (!fileRes.ok) return null;
  const arrayBuf = await fileRes.arrayBuffer();
  const filename = filePath.split("/").pop() || "voice.ogg";
  return { buffer: Buffer.from(arrayBuf), filename };
}

export async function handleTelegramUpdate(update: TelegramUpdate): Promise<{
  ok: boolean;
  ignored?: boolean;
  reason?: string;
  sessionId?: string;
}> {
  const msg = update.message;
  if (!msg) {
    return { ok: true, ignored: true, reason: "No message payload" };
  }

  const chatId = String(msg.chat.id);
  pollerState.lastChatId = chatId;

  const allowedChat = readConfigEnv("TELEGRAM_ALLOWED_CHAT_ID");
  if (allowedChat && allowedChat !== chatId) {
    return { ok: true, ignored: true, reason: "Chat ID not in allowlist" };
  }

  let text = (msg.text || msg.caption || "").trim();
  const audioAttachment = msg.voice || msg.audio;

  if (!text && audioAttachment) {
    try {
      await sendTelegramMessage(chatId, "🎙️ Transcribing your voice note...");
      const downloaded = await downloadTelegramFile(audioAttachment.file_id);
      if (!downloaded) {
        await sendTelegramMessage(
          chatId,
          "Sorry, I couldn't download that voice note from Telegram."
        );
        return { ok: false, reason: "Failed to download Telegram audio" };
      }

      const mimeType =
        audioAttachment.mime_type ||
        (downloaded.filename.endsWith(".mp3") ? "audio/mpeg" : "audio/ogg");
      const filename =
        (msg.audio?.file_name || downloaded.filename).replace(/\.oga$/i, ".ogg");

      const transcript = await transcribeAudioBuffer({
        buffer: downloaded.buffer,
        filename,
        mimeType,
      });

      text = transcript.text;
      await sendTelegramMessage(
        chatId,
        `🎙️ Heard (${transcript.provider}): "${text}"`
      );
    } catch (err) {
      await sendTelegramMessage(
        chatId,
        `I couldn't transcribe that voice note: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return { ok: false, reason: "Transcription failed" };
    }
  }

  if (!text) {
    return { ok: true, ignored: true, reason: "No text or voice content" };
  }

  if (text === "/start") {
    const dashUrl = resolvePhoneDashboardUrl();
    await sendTelegramMessage(
      chatId,
      `Hi! Aura is connected to your Telegram.\n\nYour Chat ID is: ${chatId}\n${
        dashUrl ? `📱 Remote Browser Control: ${dashUrl}/?pane=browser\n` : ""
      }\nSend any text or voice message, reply YES / NO to approvals, send /browser for live handoff, or /new for a fresh thread.`
    );
    return { ok: true };
  }

  if (text === "/browser") {
    const dashUrl = resolvePhoneDashboardUrl();
    const state = browserManager.getState().isOpen
      ? await browserManager.captureFrame()
      : browserManager.getState();

    const caption = [
      state.isOpen
        ? `🌐 Live Browser: ${state.pageTitle || state.currentUrl || "Open"}`
        : "🌐 Concierge browser is currently in standby.",
      state.currentUrl ? `URL: ${state.currentUrl}` : null,
      dashUrl
        ? `📱 Tap to take control on your phone:\n${dashUrl}/?pane=browser`
        : "Open Aura on your PC (http://localhost:3001) to control the browser.",
    ]
      .filter(Boolean)
      .join("\n");

    if (state.screenshotBase64) {
      await sendTelegramPhoto(chatId, state.screenshotBase64, caption);
    } else {
      await sendTelegramMessage(chatId, caption);
    }
    return { ok: true };
  }

  if (text === "/new" || text === "/reset") {
    const senderLabel = msg.from?.first_name || msg.from?.username || chatId;
    createSession({
      title: `Telegram • ${senderLabel}`,
      channel: "telegram",
      externalChatId: chatId,
    });
    await sendTelegramMessage(
      chatId,
      "Started a fresh conversation thread! What would you like Aura to help with?"
    );
    return { ok: true };
  }

  const senderLabel = msg.from?.first_name || msg.from?.username || chatId;
  const session = getOrCreateChannelSession(
    "telegram",
    chatId,
    `Telegram • ${senderLabel}`
  );

  const turn = startConciergeTurn({
    sessionId: session.id,
    userText: text,
    channel: "telegram",
  });

  if (turn.handledApproval) {
    await sendTelegramMessage(
      chatId,
      turn.immediateReply || "Approval updated."
    );
    return { ok: true, sessionId: session.id };
  }

  sendTelegramMessage(chatId, "On it — Aura is working on your request...").catch(
    () => {}
  );

  turn.completion
    .then(async (result) => {
      if (result.assistantMessage?.content) {
        await sendTelegramMessage(chatId, result.assistantMessage.content);
      }
    })
    .catch(async (err) => {
      await sendTelegramMessage(
        chatId,
        `Aura encountered an error: ${err instanceof Error ? err.message : String(err)}`
      );
    });

  return { ok: true, sessionId: session.id };
}

export function getTelegramPollerStatus(): TelegramPollerStatus {
  return {
    configured: Boolean(getToken()),
    polling: pollerState.running,
    bot: pollerState.bot,
    lastChatId: pollerState.lastChatId,
    lastError: pollerState.lastError,
    allowedChatId: readConfigEnv("TELEGRAM_ALLOWED_CHAT_ID") ?? null,
  };
}

export async function startTelegramPolling(): Promise<TelegramPollerStatus> {
  const token = getToken();
  if (!token) {
    pollerState.lastError = "Missing TELEGRAM_BOT_TOKEN in .env.local";
    return getTelegramPollerStatus();
  }

  if (pollerState.running) {
    return getTelegramPollerStatus();
  }

  const info = await getTelegramBotInfo();
  if (!info) {
    pollerState.lastError = "Invalid TELEGRAM_BOT_TOKEN (Telegram getMe failed)";
    return getTelegramPollerStatus();
  }

  // Clear any old webhook so getUpdates polling works cleanly
  await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`).catch(() => {});

  const controller = new AbortController();
  pollerState.running = true;
  pollerState.abortController = controller;
  pollerState.lastError = null;

  (async () => {
    while (pollerState.running && !controller.signal.aborted) {
      try {
        const activeToken = getToken();
        if (!activeToken) {
          pollerState.running = false;
          pollerState.lastError = "TELEGRAM_BOT_TOKEN removed";
          break;
        }
        const url = `https://api.telegram.org/bot${activeToken}/getUpdates?timeout=25&offset=${pollerState.offset}`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          pollerState.lastError = `Telegram API HTTP ${res.status}`;
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        const data = (await res.json()) as {
          ok: boolean;
          result?: TelegramUpdate[];
          description?: string;
        };
        if (!data.ok) {
          pollerState.lastError = data.description || "Telegram getUpdates error";
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        pollerState.lastError = null;
        for (const update of data.result || []) {
          pollerState.offset = update.update_id + 1;
          await handleTelegramUpdate(update);
        }
      } catch (err) {
        if (controller.signal.aborted) break;
        pollerState.lastError = err instanceof Error ? err.message : String(err);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    pollerState.running = false;
  })();

  return getTelegramPollerStatus();
}

export function stopTelegramPolling(): TelegramPollerStatus {
  pollerState.running = false;
  pollerState.abortController?.abort();
  pollerState.abortController = null;
  return getTelegramPollerStatus();
}
