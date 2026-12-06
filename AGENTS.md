# AGENTS.md: C:\AGTEST (Aura Personal AI Concierge, plus sub-projects)

## Project
**Aura** is a self-hosted, multi-channel AI concierge built on Next.js 15, React 19, TypeScript, Tailwind 4, Vercel AI SDK v4 and Playwright.
- Data is stored locally in SQLite through `node:sqlite`.
- Channels: a web dashboard (SSE), Telegram, and Twilio SMS, WhatsApp and Voice.
- High-risk browser actions pass through human-in-the-loop (HITL) approval gates.

## Layout
- `src/app/api/*`: route handlers for approvals, artcraft, browser, channels, chat, memories, sessions, status, stream, vault, watchers and webhooks.
- `src/lib/*`: agent, artcraft, audio, browser (Playwright), channels, db, scheduler and vault. Tests live in `src/lib/__tests__`.
- `src/components`: React UI.
- `scripts/`: PowerShell for autostart, backup and run/stop.
- `docs/`: `AURA_MANUAL.md`.
- Sub-projects have their **own** `AGENTS.md`: `tv-imbalance-bridge/`, `tv-imbalance-worker/`, `simpmusic-fork/`.
- Not source code, don't edit: `Levitate/` (packaged binary), `.next/`, `node_modules/`, `.toolchains/`, `.concierge-*` (runtime data, browser profile, backups).

## Commands
- Dev server: `npm run dev` (port **3001**)
- Type check: `npm run typecheck`
- Tests: `npm test` (Vitest; files matching `src/**/*.test.ts`)
- Lint: `npm run lint`
- Build: `npm run build`

## Conventions
- Use TypeScript in strict mode. Import from `src` with the `@/` alias.
- Validate inputs with Zod.
- Add or extend a Vitest test for any change in `src/lib`.
- Run `npm run typecheck && npm test` before calling a task done.

## Security
- **Never read, print or commit** `.env.local`. Use `.env.example` to look up key names.
- Never weaken the HITL approval gates (checkout, payments, passwords, form submits).
- `.concierge-browser/` is an isolated Playwright profile. Never point it at the primary Chrome profile.
- **Prop-firm compliance:** no automated access to, login to, or order routing for Topstep/TopstepX or The Trading Pit.
