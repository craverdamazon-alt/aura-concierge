---
name: weekly-integrity-review
description: Run Aura's weekly system integrity audit, check API key/free-tier term changes, and research high-ROI agentic platform upgrades.
---

# Weekly Integrity & Ecosystem Intelligence Playbook

When running the weekly Aura integrity check (scheduled or on demand):

1. **Part 1 — Deterministic System Integrity Check**:
   - Call `run_integrity_audit` first to test all providers, Ollama embeddings, 3x/day UK briefing cache, Telegram bot polling, every enabled MCP server (`mailcraft`, `kilo-vps`, `floot`, etc.), HITL/prop-firm governance rules, and SQLite maintenance.
   - Flag any `FAIL` or `WARN` items clearly at the very top of the report.

2. **Part 2 — Targeted API Terms & Agentic Ecosystem Watch**:
   - Call `delegate_research` with 2–3 parallel `research` / `market_intelligence` subagents to check:
     1. Recent API pricing, free-tier limit, or deprecation changes affecting **Gemini API**, **SiliconFlow**, **Deepgram**, **Floot MCP**, or **Open-Meteo**.
     2. Major new releases or breaking changes in **Model Context Protocol (MCP)**, **Vercel AI SDK**, **Playwright MCP**, **Ollama local models**, or **Agent2Agent (A2A)**.
   - Ignore hype and enterprise-only cloud tools; focus ONLY on changes relevant to a single-PC Windows local-first assistant with strict HITL safety and low-cost/free-first discipline.

3. **Part 3 — Concise Executive Brief**:
   - Present the report in 3 short sections:
     - **System Health Scorecard** (green/amber/red summary + any action needed)
     - **API Terms & Deprecation Watch** (only list actual changes; say "No breaking changes detected" if quiet)
     - **Top 2–3 Worthwhile Upgrades to Consider** (briefly noting benefit, complexity, and whether free or paid)
   - Never apply code changes automatically; propose next steps for the owner to approve.
