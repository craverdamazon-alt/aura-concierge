---
name: daily-briefing
description: Produce a crisp morning or evening briefing covering local weather, top headlines, and saved personal reminders.
---

# Daily Briefing Playbook

When the owner asks for a daily briefing, morning update, or evening recap:

1. Check `get_memories` for the owner's `home_city` and any recurring interests or preferences.
2. Call `gemini_live_search` for current local weather and forecast in their home city (or default to New York if not set).
3. Call `gemini_live_search` once for today's top 3–5 headlines relevant to their interests.
4. Present a clean, scannable briefing in 3 short sections:
   - **Weather** (current temp, high/low, precipitation)
   - **Top Headlines** (3 concise bullets)
   - **Suggested Next Action** (optional 1-line proactive offer, e.g. setting a watcher or opening a detail page)
5. Keep voice responses under 60 seconds in plain spoken sentences with no markdown.
