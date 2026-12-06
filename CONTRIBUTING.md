# Contributing to Aura Concierge

Thanks for helping improve **Aura**!

## Local Development Setup

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/aura-concierge.git
   cd aura-concierge
   ```
2. Install dependencies (Node.js 22+ required for `node:sqlite`):
   ```bash
   npm install
   npx playwright install chromium
   ```
3. Copy `.env.example` to `.env.local` (or launch Aura and use the in-app **Setup Wizard**):
   ```bash
   cp .env.example .env.local
   ```
4. Start the dev server on `http://localhost:3001`:
   ```bash
   npm run dev
   ```

## Before Opening a Pull Request

* Use TypeScript in strict mode and validate API inputs with Zod.
* Add or extend a Vitest test for any change under `src/lib/`.
* Never weaken Human-in-the-Loop (HITL) approval gates or commit `.env.local` / `mcp.json`.
* Run typecheck and tests locally:
  ```bash
  npm run typecheck
  npm test
  ```

## Building the Windows Desktop Installer

```bash
npm run desktop:build
```
The one-click NSIS installer is generated in `dist-desktop/Aura Setup <version>.exe`.
