/**
 * Local Telegram long-polling bridge for self-hosted development (no ngrok required).
 * Run with: npm run telegram:poll
 */
import fs from "node:fs";
import path from "node:path";

function loadEnvFile(filename: string) {
  const fullPath = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(fullPath)) return;
  const lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!(k in process.env)) {
      process.env[k] = v;
    }
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const secret = process.env.CONCIERGE_WEBHOOK_SECRET?.trim();

if (!token) {
  console.error("Missing TELEGRAM_BOT_TOKEN in .env.local");
  process.exit(1);
}

async function resolveLocalServer(): Promise<string> {
  if (process.env.CONCIERGE_LOCAL_URL) return process.env.CONCIERGE_LOCAL_URL;
  for (const candidate of ["http://localhost:3001", "http://localhost:3000"]) {
    try {
      const r = await fetch(`${candidate}/api/status`);
      if (r.ok) return candidate;
    } catch {
      // try next
    }
  }
  return "http://localhost:3001";
}

let offset = 0;

async function poll() {
  const localServer = await resolveLocalServer();
  console.log(`Telegram poller active -> forwarding updates to ${localServer}/api/webhooks/telegram`);
  while (true) {
    try {
      const url = `https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${offset}`;
      const res = await fetch(url);
      if (!res.ok) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      const data = (await res.json()) as {
        ok: boolean;
        result?: Array<{ update_id: number }>;
      };
      for (const update of data.result || []) {
        offset = update.update_id + 1;
        await fetch(`${localServer}/api/webhooks/telegram`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}),
          },
          body: JSON.stringify(update),
        });
      }
    } catch (err) {
      console.error("[telegram:poll] error:", err);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

poll();
