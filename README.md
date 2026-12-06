# Aura — Self-Hosted Personal AI Concierge

**Aura** is a self-hosted, multi-channel personal AI concierge and operating system built on **Next.js 15, React 19, TypeScript, SQLite (`node:sqlite`), Playwright, MCP, and Electron**.

It runs privately on your PC, streams live browser sessions with strict **Human-in-the-Loop (HITL)** safety gates, connects to **Telegram, SMS/WhatsApp, and Voice**, and ships with a **one-click Windows desktop installer** and guided in-app Setup Wizard.

👉 **[Download Aura for Windows (One-Click `.exe` Installer)](https://github.com/craverdamazon-alt/aura-concierge/releases/latest)**

---

## Key Features

* **One-Click Desktop App & Guided Setup Wizard:** Native Windows Electron app with System Tray (Watchers & Telegram stay alive in the background), embedded Node runtime, and an in-app Setup Wizard to configure API keys and install the isolated browser without manually editing `.env.local`.
* **Isolated Playwright Browser & Controls:** Persistent `.concierge-browser` profile (never touches your primary Chrome), default audio muting (`--mute-audio` with toggle), per-site **Cookies & Browser Data** manager, live tap-to-click viewport, and multimodal screenshot vision.
* **Strict Human-in-the-Loop (HITL) Safety & Encrypted Vault:** Pauses for explicit approval before checkouts, payments, logins, form submits, external emails, or coding dispatches. AES-256-GCM encrypted Vault autofills approved logins without exposing passwords in chat.
* **Live Dashboard UX & Privacy Mode:** Real-time SSE chat, live **Step Checklist & phase timers**, **Context Usage Meter**, queued follow-up messages (`Send Now` / cancel), optional `Ctrl+Enter` send toggle, **Privacy / Screen-Share Mode**, and **1-Click Redacted Diagnostics** (`/api/diagnostics?download=1`).
* **Hybrid Multi-Model Search & Specialist Subagents:** Gemini Google Search Grounding with automatic Open-Meteo/RSS fallback, parallel URL reader, and 6-role specialist subagents with collapsible Action Log grouping.
* **Proactive Watchers & Cross-Tool Skills:** Scheduled Watchers with **Same thread** vs. **New thread per run** modes and Telegram alerts, plus self-improving on-demand Skills that auto-discover both local `skills/` and user-global `~/.agents/skills`.
* **Antigravity CLI → Kilo Auto-Fallback Coding Router:** `delegate_coding_task` runs local Antigravity CLI (`gemini-4-hydrogen`) first and automatically switches to Kilo (`kilo-vps` MCP) on fair-use/quota limits—always behind HITL approval.
* **MCP Integrations & ArtCraft Suite:** 1-click MCP presets (Floot, Kilo, n8n, Hugging Face, HubSpot, Gmail, Drive, Calendar, GitHub) and native CLI/GUI orchestration for the 19-app ArtCraft creative suite.

---

## Quick Start (Developers)

Requires **Node.js 22+** (for built-in `node:sqlite`).

```bash
git clone https://github.com/craverdamazon-alt/aura-concierge.git
cd aura-concierge
npm install
npm run browser:install
cp .env.example .env.local
npm run dev
```

Open **[http://localhost:3001](http://localhost:3001)** — or launch the in-app **Setup Wizard** from the top bar to configure your API keys.

## Useful Commands

* `npm run dev` — Start the development server on port **3001**
* `npm run typecheck` — Run strict TypeScript check (`tsc --noEmit`)
* `npm test` — Run the Vitest test suite
* `npm run build` — Build production Next.js standalone bundle
* `npm run desktop:build` — Package the Windows one-click NSIS installer (`dist-desktop/Aura Setup 1.0.0.exe`)

## Contributing

Bug reports, feature ideas, and Pull Requests are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

## License

[MIT](./LICENSE)
