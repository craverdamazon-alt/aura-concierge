"use client";

import { useEffect, useState } from "react";
import {
  Brain,
  Plus,
  Trash2,
  Radio,
  Phone,
  MessageSquare,
  Globe,
  X,
  Play,
  Square,
  RefreshCw,
  Clock,
  Pause,
  Bell,
  ShieldCheck,
  Palette,
  Plug,
} from "lucide-react";
import type { MemoryRecord, WatcherRecord } from "@/lib/types";
import { ArtCraftTab } from "./ArtCraftTab";
import { IntegrationsTab } from "./IntegrationsTab";
import { VaultTab } from "./VaultTab";

export interface ChannelStatusMap {
  web: { enabled: boolean; configured: boolean };
  voiceWeb: { enabled: boolean; configured: boolean };
  telegram: {
    enabled: boolean;
    configured: boolean;
    polling?: boolean;
    botUsername?: string | null;
    lastChatId?: string | null;
    lastError?: string | null;
    webhookPath: string;
  };
  twilioMessaging: { enabled: boolean; configured: boolean; webhookPath: string };
  twilioVoice: { enabled: boolean; configured: boolean; webhookPath: string };
}

interface TelegramLiveStatus {
  configured: boolean;
  polling: boolean;
  bot: { id: number; username: string; firstName: string } | null;
  lastChatId: string | null;
  lastError: string | null;
  allowedChatId: string | null;
}

export type DrawerTab =
  | "memory"
  | "watchers"
  | "vault"
  | "artcraft"
  | "integrations"
  | "channels";

interface MemoryChannelsDrawerProps {
  open: boolean;
  initialTab?: DrawerTab;
  onClose: () => void;
  memories: MemoryRecord[];
  watchers: WatcherRecord[];
  channels: ChannelStatusMap | null;
  onMemoryAdded: (memory: MemoryRecord) => void;
  onMemoryDeleted: (id: string) => void;
  onWatcherUpserted: (watcher: WatcherRecord) => void;
  onWatcherDeleted: (id: string) => void;
  onVaultStatusChange?: (status: {
    initialized: boolean;
    unlocked: boolean;
    entryCount: number;
  }) => void;
  onSendChatPrompt?: (prompt: string) => void;
  privacyMode?: boolean;
}

export function MemoryChannelsDrawer({
  open,
  initialTab = "memory",
  onClose,
  memories,
  watchers,
  channels,
  onMemoryAdded,
  onMemoryDeleted,
  onWatcherUpserted,
  onWatcherDeleted,
  onVaultStatusChange,
  onSendChatPrompt,
  privacyMode = false,
}: MemoryChannelsDrawerProps) {
  const [section, setSection] = useState<DrawerTab>(initialTab);
  const [category, setCategory] = useState("preferences");
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [tgStatus, setTgStatus] = useState<TelegramLiveStatus | null>(null);
  const [tgBusy, setTgBusy] = useState(false);

  // Watcher form state
  const [wName, setWName] = useState("");
  const [wPrompt, setWPrompt] = useState("");
  const [wScheduleMode, setWScheduleMode] = useState<"60" | "360" | "daily">("daily");
  const [wDailyTime, setWDailyTime] = useState("09:00");
  const [wCondition, setWCondition] = useState("");
  const [wNotifyTelegram, setWNotifyTelegram] = useState(true);
  const [wSessionMode, setWSessionMode] = useState<"reuse" | "new">("reuse");
  const [wSaving, setWSaving] = useState(false);
  const [wBusyId, setWBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSection(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || section !== "channels") return;
    fetch("/api/channels/telegram")
      .then((r) => r.json())
      .then((d) => d.telegram && setTgStatus(d.telegram))
      .catch(() => {});
  }, [open, section]);

  useEffect(() => {
    if (!open || section !== "watchers") return;
    fetch("/api/watchers")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.watchers)) {
          for (const w of d.watchers) onWatcherUpserted(w);
        }
      })
      .catch(() => {});
  }, [open, section, onWatcherUpserted]);

  const handleCreateWatcher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wName.trim() || !wPrompt.trim()) return;
    setWSaving(true);
    try {
      const res = await fetch("/api/watchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: wName.trim(),
          prompt: wPrompt.trim(),
          intervalMinutes: wScheduleMode === "daily" ? 1440 : Number(wScheduleMode),
          dailyTime: wScheduleMode === "daily" ? wDailyTime : null,
          onlyAlertIf: wCondition.trim() || null,
          notifyChannel: wNotifyTelegram ? "both" : "web",
          sessionMode: wSessionMode,
        }),
      });
      const data = await res.json();
      if (res.ok && data.watcher) {
        onWatcherUpserted(data.watcher);
        setWName("");
        setWPrompt("");
        setWCondition("");
      }
    } finally {
      setWSaving(false);
    }
  };

  const handleWatcherAction = async (
    id: string,
    action: "run_now" | "toggle" | "set_session_mode",
    sessionMode?: "reuse" | "new"
  ) => {
    setWBusyId(id);
    try {
      const res = await fetch(`/api/watchers/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "set_session_mode" ? { action, sessionMode } : { action }
        ),
      });
      const data = await res.json();
      if (res.ok && data.watcher) {
        onWatcherUpserted(data.watcher);
      }
    } finally {
      setWBusyId(null);
    }
  };

  const handleDeleteWatcher = async (id: string) => {
    setWBusyId(id);
    try {
      const res = await fetch(`/api/watchers/${id}`, { method: "DELETE" });
      if (res.ok) onWatcherDeleted(id);
    } finally {
      setWBusyId(null);
    }
  };

  const controlTelegram = async (action: "start" | "stop" | "refresh") => {
    setTgBusy(true);
    try {
      const res = await fetch("/api/channels/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (data.telegram) setTgStatus(data.telegram);
    } finally {
      setTgBusy(false);
    }
  };

  if (!open) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim() || !value.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, key: key.trim(), value: value.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.memory) {
        onMemoryAdded(data.memory);
        setKey("");
        setValue("");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/memories/${id}`, { method: "DELETE" });
    if (res.ok) onMemoryDeleted(id);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0d111a] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSection("memory")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                section === "memory"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Brain className="h-3.5 w-3.5" />
              Memory ({memories.length})
            </button>
            <button
              type="button"
              onClick={() => setSection("watchers")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                section === "watchers"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Watchers
            </button>
            <button
              type="button"
              onClick={() => setSection("vault")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                section === "vault"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Vault
            </button>
            <button
              type="button"
              onClick={() => setSection("artcraft")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                section === "artcraft"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
              ArtCraft
            </button>
            <button
              type="button"
              onClick={() => setSection("integrations")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                section === "integrations"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Plug className="h-3.5 w-3.5" />
              MCP &amp; Skills
            </button>
            <button
              type="button"
              onClick={() => setSection("channels")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                section === "channels"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Channels
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {section === "memory" ? (
            <div className="space-y-5">
              <p className="text-xs text-slate-400">
                Aura remembers your preferences across Web, Messaging, and Voice sessions.
                Never store passwords or card CVVs here.
              </p>

              <form onSubmit={handleAdd} className="space-y-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Category (e.g. dining)"
                    className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                  />
                  <input
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="Key (e.g. home_city)"
                    className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="Value (e.g. San Francisco, prefer outdoor patio)"
                    className="flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={saving || !key.trim() || !value.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Save
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {memories.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No preferences saved yet. Tell Aura your city, dining style, or travel preferences.
                  </p>
                ) : (
                  memories.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3"
                    >
                      <div>
                        <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase text-indigo-300">
                          {m.category}
                        </span>
                        <p className="mt-1 text-xs font-semibold text-white">{m.key}</p>
                        <p className="mt-0.5 text-xs text-slate-300">
                          {privacyMode ? "•••••••• (masked in privacy mode)" : m.value}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(m.id)}
                        className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : section === "watchers" ? (
            <div className="space-y-5">
              <p className="text-xs text-slate-400">
                Schedule recurring background tasks (price drops, morning briefings,
                availability checks). You can also create watchers by asking Aura in chat or Telegram!
              </p>

              <form
                onSubmit={handleCreateWatcher}
                className="space-y-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3.5"
              >
                <input
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  placeholder="Watcher name (e.g. Sony WH-1000XM6 Price Watch)"
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                />
                <textarea
                  rows={2}
                  value={wPrompt}
                  onChange={(e) => setWPrompt(e.target.value)}
                  placeholder="Task prompt (e.g. Use gemini_live_search to check Sony WH-1000XM6 prices across major stores)"
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={wScheduleMode}
                    onChange={(e) =>
                      setWScheduleMode(e.target.value as "60" | "360" | "daily")
                    }
                    className="rounded-lg border border-white/10 bg-[#0d111a] px-2.5 py-1.5 text-xs text-white focus:border-indigo-400/60 focus:outline-none"
                  >
                    <option value="daily">Daily at time</option>
                    <option value="360">Every 6 hours</option>
                    <option value="60">Every hour</option>
                  </select>
                  {wScheduleMode === "daily" ? (
                    <input
                      type="time"
                      value={wDailyTime}
                      onChange={(e) => setWDailyTime(e.target.value)}
                      className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white focus:border-indigo-400/60 focus:outline-none"
                    />
                  ) : (
                    <div className="flex items-center px-2 text-[11px] text-slate-400">
                      Runs automatically while Aura is open
                    </div>
                  )}
                </div>
                <input
                  value={wCondition}
                  onChange={(e) => setWCondition(e.target.value)}
                  placeholder="Optional alert condition (e.g. price drops under $320)"
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Runs in:</span>
                  <select
                    value={wSessionMode}
                    onChange={(e) =>
                      setWSessionMode(e.target.value as "reuse" | "new")
                    }
                    className="rounded-lg border border-white/10 bg-[#0d111a] px-2.5 py-1 text-xs text-white focus:border-indigo-400/60 focus:outline-none"
                  >
                    <option value="reuse">Same conversation each run</option>
                    <option value="new">New conversation each run</option>
                  </select>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={wNotifyTelegram}
                      onChange={(e) => setWNotifyTelegram(e.target.checked)}
                      className="rounded border-white/20 bg-black/40 text-indigo-500"
                    />
                    <Bell className="h-3.5 w-3.5 text-sky-400" />
                    Alert me on Telegram
                  </label>
                  <button
                    type="submit"
                    disabled={wSaving || !wName.trim() || !wPrompt.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Schedule
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {watchers.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No watchers scheduled yet. Create one above or tell Aura in chat!
                  </p>
                ) : (
                  watchers.map((w) => {
                    const isBusy = wBusyId === w.id || w.lastStatus === "running";
                    return (
                      <div
                        key={w.id}
                        className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-white">
                                {w.name}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  w.lastStatus === "running"
                                    ? "bg-indigo-500/20 text-indigo-300"
                                    : w.lastStatus === "alerted"
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : w.lastStatus === "error"
                                        ? "bg-rose-500/20 text-rose-300"
                                        : w.enabled
                                          ? "bg-white/10 text-slate-300"
                                          : "bg-slate-800 text-slate-500"
                                }`}
                              >
                                {!w.enabled ? "paused" : w.lastStatus}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-400">
                              {w.dailyTime
                                ? `Daily at ${w.dailyTime}`
                                : `Every ${w.intervalMinutes} min`}{" "}
                              • Next:{" "}
                              {new Date(w.nextRunAt).toLocaleString([], {
                                month: "short",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                            {w.onlyAlertIf && (
                              <p className="mt-0.5 text-[11px] text-amber-300/90">
                                Alert if: {w.onlyAlertIf}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteWatcher(w.id)}
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {w.lastSummary && (
                          <p className="rounded-lg bg-black/30 p-2 text-[11px] leading-relaxed text-slate-300">
                            {w.lastSummary}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleWatcherAction(w.id, "run_now")}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-40"
                          >
                            <Play className="h-3 w-3" />
                            {w.lastStatus === "running" ? "Running..." : "Run Now"}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleWatcherAction(
                                w.id,
                                "set_session_mode",
                                w.sessionMode === "new" ? "reuse" : "new"
                              )
                            }
                            title="Switch between continuing the same conversation or starting a new conversation each run"
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40"
                          >
                            {w.sessionMode === "new" ? "New thread/run" : "Same thread"}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleWatcherAction(w.id, "toggle")}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10 disabled:opacity-40"
                          >
                            {w.enabled ? (
                              <>
                                <Pause className="h-3 w-3" />
                                Pause
                              </>
                            ) : (
                              <>
                                <Play className="h-3 w-3" />
                                Resume
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : section === "vault" ? (
            <VaultTab onStatusChange={onVaultStatusChange} />
          ) : section === "artcraft" ? (
            <ArtCraftTab
              onSendPrompt={(prompt) => {
                onClose();
                onSendChatPrompt?.(prompt);
              }}
            />
          ) : section === "integrations" ? (
            <IntegrationsTab
              onRunSkillPrompt={(prompt) => {
                onClose();
                onSendChatPrompt?.(prompt);
              }}
            />
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                All channels share the same Aura brain, persistent browser, and HITL approval engine. Configure optional keys in <code className="text-indigo-300">.env.local</code>.
              </p>

              <ChannelCard
                icon={<Globe className="h-4 w-4 text-indigo-400" />}
                name="Web Dashboard & Voice"
                active={true}
                detail="Built-in chat, live browser stream, approval cards, and browser microphone/speech."
              />

              {/* Interactive Telegram Control Card */}
              <div className="rounded-xl border border-sky-500/25 bg-sky-950/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-sky-400" />
                    <span className="text-xs font-semibold text-white">
                      Telegram Bot (Mobile)
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      tgStatus?.polling
                        ? "bg-emerald-500/20 text-emerald-300"
                        : tgStatus?.configured || channels?.telegram.configured
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-slate-700/60 text-slate-400"
                    }`}
                  >
                    {tgStatus?.polling
                      ? "Listening Live"
                      : tgStatus?.configured || channels?.telegram.configured
                        ? "Token Ready"
                        : "Not Configured"}
                  </span>
                </div>

                {tgStatus?.bot && (
                  <p className="text-[11px] text-sky-200">
                    Connected bot:{" "}
                    {privacyMode ? (
                      <span className="font-semibold text-slate-400">
                        @•••••• (masked)
                      </span>
                    ) : (
                      <a
                        href={`https://t.me/${tgStatus.bot.username}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold underline"
                      >
                        @{tgStatus.bot.username}
                      </a>
                    )}
                  </p>
                )}

                {tgStatus?.lastChatId && (
                  <p className="text-[11px] text-slate-300">
                    Your Chat ID:{" "}
                    <code className="rounded bg-black/40 px-1.5 py-0.5 text-indigo-300">
                      {privacyMode ? "••••••••" : tgStatus.lastChatId}
                    </code>{" "}
                    {tgStatus.allowedChatId
                      ? "(Locked to owner)"
                      : "(Optional: set TELEGRAM_ALLOWED_CHAT_ID)"}
                  </p>
                )}

                {tgStatus?.lastError && (
                  <p className="text-[11px] text-rose-300">{tgStatus.lastError}</p>
                )}

                <p className="text-[11px] leading-relaxed text-slate-400">
                  1. Message <code className="text-sky-300">@BotFather</code> →{" "}
                  <code className="text-sky-300">/newbot</code> and copy the token.
                  <br />
                  2. Paste into <code className="text-indigo-300">TELEGRAM_BOT_TOKEN=</code> in{" "}
                  <code className="text-indigo-300">.env.local</code> &amp; save.
                  <br />
                  3. Click <strong>Start Listening</strong> below — approval screenshots arrive right in Telegram and you can reply <strong>YES / NO</strong>!
                </p>

                <div className="flex items-center gap-2 pt-1">
                  {tgStatus?.polling ? (
                    <button
                      type="button"
                      disabled={tgBusy}
                      onClick={() => controlTelegram("stop")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
                    >
                      <Square className="h-3 w-3" />
                      Stop Listening
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={tgBusy}
                      onClick={() => controlTelegram("start")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40"
                    >
                      <Play className="h-3 w-3" />
                      Start Listening
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={tgBusy}
                    onClick={() => controlTelegram("refresh")}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10 disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3 w-3 ${tgBusy ? "animate-spin" : ""}`} />
                    Refresh
                  </button>
                </div>
              </div>

              <ChannelCard
                icon={<MessageSquare className="h-4 w-4 text-emerald-400" />}
                name="Twilio SMS & WhatsApp"
                active={Boolean(channels?.twilioMessaging.configured)}
                detail="Set TWILIO_ACCOUNT_SID & TWILIO_AUTH_TOKEN. Point webhook to /api/webhooks/twilio/message. Reply YES/NO to approve browser actions."
              />

              <ChannelCard
                icon={<Phone className="h-4 w-4 text-amber-400" />}
                name="Twilio Voice Telephony"
                active={Boolean(channels?.twilioVoice.configured)}
                detail="Set TWILIO_PHONE_NUMBER & CONCIERGE_PUBLIC_URL. Inbound calls hit /api/webhooks/twilio/voice with speech gather + concierge replies."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChannelCard({
  icon,
  name,
  active,
  detail,
}: {
  icon: React.ReactNode;
  name: string;
  active: boolean;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {icon}
          <span className="text-xs font-semibold text-white">{name}</span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            active
              ? "bg-emerald-500/20 text-emerald-300"
              : "bg-slate-700/60 text-slate-400"
          }`}
        >
          {active ? "Connected" : "Not Configured"}
        </span>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{detail}</p>
    </div>
  );
}
