# Aura — Personal AI Concierge Owner's Manual & Recovery Guide

This standalone manual documents everything built in `C:\AGTEST` so you can operate, maintain, and restore Aura independently at any time.

---

## 1. Architecture Summary

- **Web Dashboard & API:** Next.js 15 + TypeScript + Tailwind CSS on **`http://localhost:3001`** (private phone access via Tailscale: **`http://100.102.118.34:3001`**).
- **Primary LLM Brain:** SiliconFlow **`deepseek-ai/DeepSeek-V3.2`** (`https://api.siliconflow.com/v1`), with **`deepseek-ai/DeepSeek-R1`** available for complex reasoning/prompt engineering (`reason_and_plan_prompt`).
- **Live Web Grounding (Hybrid Mode):** Google AI Studio free-tier Gemini Search Grounding with automatic multi-model failover (`gemini-2.5-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3-flash-preview`).
- **Autonomous Browser Engine:** Playwright Chromium with persistent isolated profile (`.concierge-browser/`), Schema.org `JSON-LD` + `<main>` structured extraction, parallel `browser_read_urls` (up to 5 URLs), login/CAPTCHA/block gate detection, and interactive phone tap-to-click + remote keyboard handoff (`/?pane=browser`).
- **Telegram Mobile Concierge (`@my_aura_concierge_bot`):** Auto-starts on boot (`src/instrumentation.ts`), supports text + voice notes (**Groq `whisper-large-v3-turbo`** with Gemini Flash-Lite fallback and 6-hour SiliconFlow ASR auto-rediscovery), live browser approval screenshots, natural spoken `YES`/`NO` approvals, `/browser`, and `/new`.
- **Proactive Scheduled Watchers:** Recurring background tasks stored in SQLite (`concierge.db`) with daily wall-clock or interval schedules and optional smart `[ALERT]` / `[NO_ALERT]` Telegram notifications.
- **Built-in Encrypted Vault:** Local `.concierge-data/vault.enc` encrypted with **AES-256-GCM + `scrypt`** ($N=65536$), 15-minute auto-lock RAM wipe, strict HTTPS anti-phishing domain verification, and mandatory HITL approval so SiliconFlow/Gemini never see plaintext passwords.
- **Full PC Desktop Handoff:** RustDesk v1.5.3 Windows service connected privately over Tailscale (`100.102.118.34`, direct IP port `21118`).

---

## 2. Environment Configuration (`.env.local`)

Copy `.env.example` to `.env.local` if restoring on a new PC. Keep `.env.local` private (never uploaded to cloud backups or Git):

- `CONCIERGE_LLM_PROVIDER=siliconflow`
- `SILICONFLOW_API_KEY=...` (international `.com` endpoint `https://api.siliconflow.com/v1`)
- `GOOGLE_GENERATIVE_AI_API_KEY=...` (free AI Studio key for Hybrid Live Search)
- `GROQ_API_KEY=...` (free Groq Whisper key for fast Telegram voice notes)
- `TELEGRAM_BOT_TOKEN=...` & `TELEGRAM_ALLOWED_CHAT_ID=...` (locks bot to your Telegram account)
- `TELEGRAM_AUTO_POLL=true`

---

## 3. Essential PowerShell Commands (`C:\AGTEST`)

```powershell
# Stop background Aura server
powershell -ExecutionPolicy Bypass -File C:\AGTEST\scripts\stop-aura.ps1

# Rebuild production bundle after any code changes
cd C:\AGTEST
npm run build

# Start Aura silently in the background
Start-ScheduledTask -TaskName AuraConcierge

# Re-register Windows silent login auto-start
powershell -ExecutionPolicy Bypass -File C:\AGTEST\scripts\install-autostart.ps1

# Remove Windows auto-start
powershell -ExecutionPolicy Bypass -File C:\AGTEST\scripts\remove-autostart.ps1

# View recent background logs
Get-Content C:\AGTEST\.concierge-data\aura.log -Tail 40

# Run TypeScript check & automated test suite
npm run typecheck
npm test

# Run a manual local backup zip right now
powershell -ExecutionPolicy Bypass -File C:\AGTEST\scripts\backup-aura.ps1

# Keep laptop awake with lid closed while plugged in (0 = Do nothing, 1 = Sleep)
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
powercfg /setactive SCHEME_CURRENT
```

---

## 4. Telegram Bot Commands

- `/start` — Shows your Chat ID and phone browser handoff link
- `/browser` — Sends a fresh browser screenshot + one-tap `/?pane=browser` control link
- `/new` (or `/reset`) — Starts a fresh conversation thread
- **Voice notes** — Transcribed automatically via Groq Whisper (`whisper-large-v3-turbo`)
- **Approvals** — Reply `YES` / `Yeah` / `Go ahead` or `NO` / `Cancel` (by text or voice)

---

## 5. Restoring Aura on a New Windows PC

1. Install **Node.js 22+**, **Tailscale**, and optionally **RustDesk**.
2. Extract your latest `aura-backup-YYYY-MM-DD.zip` into `C:\AGTEST`.
3. Recreate `C:\AGTEST\.env.local` from `.env.example` with your API keys.
4. Run:
   ```powershell
   cd C:\AGTEST
   npm install
   npm run browser:install
   npm run build
   powershell -ExecutionPolicy Bypass -File .\scripts\install-autostart.ps1
   Start-ScheduledTask -TaskName AuraConcierge
   ```
5. Your SQLite memories/watchers (`concierge.db`) and encrypted Vault (`vault.enc`) are restored automatically!
