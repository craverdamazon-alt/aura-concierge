"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles,
  Send,
  Plus,
  Brain,
  Radio,
  MessageSquare,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Palette,
  Plug,
  Volume2,
  Eye,
  EyeOff,
  Download,
  Paperclip,
  X,
  ListChecks,
  Gauge,
  CornerDownLeft,
  SlidersHorizontal,
  MonitorDown,
} from "lucide-react";
import type {
  ApprovalRecord,
  BrowserStateSnapshot,
  ConciergeEvent,
  MemoryRecord,
  MessageRecord,
  SessionRecord,
  TaskRecord,
  TaskStepRecord,
  WatcherRecord,
} from "@/lib/types";
import type { ProviderStatus } from "@/lib/agent/provider";
import { ApprovalBanner } from "./ApprovalBanner";
import { BrowserPanel } from "./BrowserPanel";
import { MarkdownMessage } from "./MarkdownMessage";
import {
  MemoryChannelsDrawer,
  type ChannelStatusMap,
  type DrawerTab,
} from "./MemoryChannelsDrawer";
import { VoiceControls } from "./VoiceControls";
import { VoicePlayerBar, type VoicePlayerHandle } from "./VoicePlayerBar";
import { SetupWizardModal } from "./SetupWizardModal";

const QUICK_PROMPTS = [
  "Research the top 3 quiet Italian restaurants in Austin for Friday 7pm and check OpenTable availability.",
  "Open news.ycombinator.com and summarize the top 5 AI stories right now.",
  "Compare prices for Sony WH-1000XM5 headphones across major retailers.",
  "Remember that my home city is Seattle and I prefer window seats and vegetarian options.",
];

const URL_SPLIT_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?"'])/g;
const LARGE_FILE_INLINE_LIMIT = 128 * 1024; // 128 KB — larger files become path mentions

function renderAutoLinkedText(text: string) {
  const parts = text.split(URL_SPLIT_RE);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={`${idx}-${part}`}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="underline decoration-white/60 underline-offset-2 hover:decoration-white"
        >
          {part}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function ConciergeDashboard() {
  const [provider, setProvider] = useState<ProviderStatus | null>(null);
  const [channels, setChannels] = useState<ChannelStatusMap | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [activeTask, setActiveTask] = useState<TaskRecord | null>(null);
  const [steps, setSteps] = useState<TaskStepRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [watchers, setWatchers] = useState<WatcherRecord[]>([]);
  const [vaultBadge, setVaultBadge] = useState<{
    initialized: boolean;
    unlocked: boolean;
    entryCount: number;
  }>({ initialized: false, unlocked: false, entryCount: 0 });
  const [browser, setBrowser] = useState<BrowserStateSnapshot>({
    isOpen: false,
    headless: true,
    currentUrl: null,
    pageTitle: null,
    screenshotBase64: null,
    updatedAt: null,
  });

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("memory");
  const [mobilePane, setMobilePane] = useState<"chat" | "browser">("chat");
  const [speakResponses, setSpeakResponses] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const setupAutoPromptedRef = useRef(false);
  const [installerInfo, setInstallerInfo] = useState<{
    available: boolean;
    filename?: string;
    sizeBytes?: number;
  }>({ available: false });
  const [privacyMode, setPrivacyMode] = useState(false);
  const [ctrlEnterToSend, setCtrlEnterToSend] = useState(false);
  const [showContextMeter, setShowContextMeter] = useState(true);
  const [showChecklist, setShowChecklist] = useState(true);
  const [queuedMessage, setQueuedMessage] = useState<{
    text: string;
    channel: "web" | "voice";
  } | null>(null);
  const [phaseElapsedSec, setPhaseElapsedSec] = useState(0);
  const [phaseStartedAt, setPhaseStartedAt] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setPrivacyMode(localStorage.getItem("aura.privacyMode") === "1");
      setCtrlEnterToSend(localStorage.getItem("aura.ctrlEnterToSend") === "1");
      const savedMeter = localStorage.getItem("aura.showContextMeter");
      if (savedMeter !== null) setShowContextMeter(savedMeter === "1");
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const togglePrivacyMode = () => {
    setPrivacyMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("aura.privacyMode", next ? "1" : "0");
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const toggleCtrlEnter = () => {
    setCtrlEnterToSend((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("aura.ctrlEnterToSend", next ? "1" : "0");
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const contextUsage = useMemo(() => {
    const maxTokens = 128000;
    let estimatedTokens = 1200;
    for (const msg of messages) {
      estimatedTokens += 8 + Math.ceil((msg.content?.length ?? 0) / 4);
    }
    if (streamingText) {
      estimatedTokens += Math.ceil(streamingText.length / 4);
    }
    const percentUsed = Math.min(100, Math.round((estimatedTokens / maxTokens) * 100));
    const percentRemaining = Math.max(0, 100 - percentUsed);
    const status =
      percentRemaining <= 15
        ? "critical"
        : percentRemaining <= 25
          ? "warning"
          : "ok";
    return { estimatedTokens, maxTokens, percentUsed, percentRemaining, status };
  }, [messages, streamingText]);

  const openDrawer = (tab: DrawerTab) => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const upsertWatcherState = useCallback((watcher: WatcherRecord) => {
    setWatchers((prev) => {
      const idx = prev.findIndex((w) => w.id === watcher.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = watcher;
        return copy;
      }
      return [watcher, ...prev];
    });
  }, []);

  const activeSessionRef = useRef<string | null>(null);
  const speakRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const voicePlayerRef = useRef<VoicePlayerHandle | null>(null);

  useEffect(() => {
    activeSessionRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    speakRef.current = speakResponses;
  }, [speakResponses]);

  const loadSession = useCallback(async (id: string) => {
    setActiveSessionId(id);
    const res = await fetch(`/api/sessions/${id}`);
    if (!res.ok) return;
    const data = await res.json();
    setMessages(data.messages || []);
    setActiveTask(data.tasks?.[0] ?? null);
    setSteps(data.steps || []);
    setApprovals(data.pendingApprovals || []);
  }, []);

  const refreshStatus = useCallback(async () => {
    const res = await fetch("/api/status");
    if (!res.ok) return;
    const data = await res.json();
    setProvider(data.provider);
    if (
      data.provider &&
      !data.provider.isConfigured &&
      !setupAutoPromptedRef.current
    ) {
      setupAutoPromptedRef.current = true;
      setSetupOpen(true);
    }
    setChannels(data.channels);
    setBrowser(data.browser);
    setMemories(data.memories || []);
    setWatchers(data.watchers || []);
    if (data.vault) setVaultBadge(data.vault);
    setApprovals(data.pendingApprovals || []);
    const list: SessionRecord[] = data.sessions || [];
    setSessions(list);
    if (!activeSessionRef.current && list.length > 0) {
      loadSession(list[0].id);
    }
  }, [loadSession]);

  useEffect(() => {
    refreshStatus();
    fetch("/api/installer?info=1")
      .then((r) => r.json())
      .then((d) => {
        if (d && typeof d.available === "boolean") {
          setInstallerInfo(d);
        }
      })
      .catch(() => {});
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("pane") === "browser") {
        setMobilePane("browser");
      }
    }
  }, [refreshStatus]);

  // Live SSE connection
  useEffect(() => {
    const es = new EventSource("/api/stream");

    es.addEventListener("concierge", (e) => {
      try {
        const event = JSON.parse((e as MessageEvent).data) as ConciergeEvent;

        if (event.type === "browser_frame") {
          setBrowser(event.frame);
          return;
        }

        if (event.type === "memory_updated") {
          setMemories((prev) => {
            const idx = prev.findIndex((m) => m.id === event.memory.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = event.memory;
              return copy;
            }
            return [event.memory, ...prev];
          });
          return;
        }

        if (event.type === "watcher_updated") {
          upsertWatcherState(event.watcher);
          return;
        }

        if (event.type === "approval_requested") {
          setApprovals((prev) =>
            prev.some((a) => a.id === event.approval.id)
              ? prev
              : [event.approval, ...prev]
          );
          return;
        }

        if (event.type === "approval_resolved") {
          setApprovals((prev) =>
            prev.filter((a) => a.id !== event.approval.id)
          );
          return;
        }

        if (event.type === "message_delta") {
          if (event.sessionId === activeSessionRef.current) {
            setStreamingText((prev) =>
              event.reset ? event.delta : prev + event.delta
            );
            if (speakRef.current) {
              voicePlayerRef.current?.feedStreamDelta(
                event.delta,
                event.reset
              );
            }
          }
          return;
        }

        if (event.type === "message_added") {
          if (event.sessionId === activeSessionRef.current) {
            if (event.message.role === "assistant") {
              setStreamingText("");
              if (speakRef.current) {
                voicePlayerRef.current?.flushStream(event.message.content);
              }
            }
            setMessages((prev) =>
              prev.some((m) => m.id === event.message.id)
                ? prev
                : [...prev, event.message]
            );
          }
          // Refresh session list ordering/titles
          fetch("/api/sessions")
            .then((r) => r.json())
            .then((d) => d.sessions && setSessions(d.sessions))
            .catch(() => {});
          return;
        }

        if (event.type === "task_updated") {
          if (event.sessionId === activeSessionRef.current) {
            setActiveTask(event.task);
            if (event.task.status === "running") {
              setSteps((prev) =>
                prev.length > 0 && prev[0].taskId !== event.task.id ? [] : prev
              );
            }
          }
          return;
        }

        if (event.type === "task_step") {
          if (event.sessionId === activeSessionRef.current) {
            setSteps((prev) =>
              prev.some((s) => s.id === event.step.id)
                ? prev
                : [...prev, event.step]
            );
          }
        }
      } catch {
        // Ignore malformed event
      }
    });

    return () => {
      es.close();
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, approvals, streamingText]);

  const handleNewSession = async () => {
    const res = await fetch("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "web" }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const created: SessionRecord = data.session;
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setMessages([]);
    setStreamingText("");
    setActiveTask(null);
    setSteps([]);
  };

  const sendMessage = useCallback(
    async (
      text: string,
      channel: "web" | "voice" = "web",
      options?: { bypassQueue?: boolean }
    ) => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;

      const currentlyRunning =
        activeTask?.status === "running" ||
        activeTask?.status === "waiting_approval";

      if (currentlyRunning && !options?.bypassQueue && approvals.length === 0) {
        setQueuedMessage({ text: trimmed, channel });
        setInput("");
        return;
      }

      setSending(true);
      setInput("");

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: activeSessionId ?? undefined,
            message: trimmed,
            channel,
          }),
        });
        const data = await res.json();
        if (res.ok && data.sessionId) {
          if (data.sessionId !== activeSessionId) {
            setActiveSessionId(data.sessionId);
            activeSessionRef.current = data.sessionId;
            if (data.userMessage) {
              setMessages([data.userMessage]);
            }
          }
          if (data.task) {
            setActiveTask(data.task);
            setSteps([]);
          }
        }
      } finally {
        setSending(false);
      }
    },
    [activeSessionId, activeTask?.status, approvals.length, sending]
  );

  const isTaskActive =
    activeTask?.status === "running" || activeTask?.status === "waiting_approval";

  // Auto-flush queued message once the active task finishes
  useEffect(() => {
    if (!isTaskActive && queuedMessage && !sending) {
      const pending = queuedMessage;
      setQueuedMessage(null);
      sendMessage(pending.text, pending.channel, { bypassQueue: true });
    }
  }, [isTaskActive, queuedMessage, sendMessage, sending]);

  // Reset phase timer whenever the active task status or latest step changes
  const latestStep = steps.length > 0 ? steps[steps.length - 1] : null;
  useEffect(() => {
    if (!isTaskActive) {
      setPhaseStartedAt(null);
      setPhaseElapsedSec(0);
      return;
    }
    setPhaseStartedAt(Date.now());
    setPhaseElapsedSec(0);
  }, [isTaskActive, activeTask?.status, latestStep?.id]);

  useEffect(() => {
    if (!isTaskActive || phaseStartedAt === null) return;
    const timer = setInterval(() => {
      setPhaseElapsedSec(Math.max(0, Math.floor((Date.now() - phaseStartedAt) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [isTaskActive, phaseStartedAt]);

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const additions: string[] = [];
    for (const file of Array.from(files)) {
      const filePathHint =
        (file as File & { path?: string }).path || file.name;
      const isTextLike =
        file.type.startsWith("text/") ||
        /\.(txt|md|json|csv|ts|tsx|js|jsx|py|log|yaml|yml)$/i.test(file.name);
      if (isTextLike && file.size <= LARGE_FILE_INLINE_LIMIT) {
        try {
          const content = await file.text();
          additions.push(
            `[Attached file: ${file.name}]\n\`\`\`\n${content.slice(0, 6000)}\n\`\`\``
          );
          continue;
        } catch {
          // Fall back to path mention
        }
      }
      const sizeKb = Math.max(1, Math.round(file.size / 1024));
      additions.push(`@${filePathHint} (${sizeKb} KB local file)`);
    }
    if (additions.length > 0) {
      setInput((prev) => (prev.trim() ? `${prev}\n${additions.join("\n")}` : additions.join("\n")));
    }
  };

  const handleResolveApproval = async (
    id: string,
    approved: boolean,
    note?: string
  ) => {
    const res = await fetch(`/api/approvals/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approved, note }),
    });
    if (res.ok) {
      setApprovals((prev) => prev.filter((a) => a.id !== id));
    }
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090b10] text-slate-100">
      {/* Left Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-white/10 bg-[#0b0e15] md:flex">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/25">
              <Sparkles className="h-4 w-4 text-white" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">Aura</h1>
              <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                AI Concierge
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleNewSession}
            title="New concierge request"
            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition hover:bg-indigo-500/20 hover:text-indigo-200"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Sessions
          </p>
          {sessions.length === 0 ? (
            <p className="px-2 py-4 text-xs text-slate-500">
              Start a request to open your first concierge thread.
            </p>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => loadSession(s.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition ${
                  activeSessionId === s.id
                    ? "bg-indigo-500/15 text-white ring-1 ring-indigo-500/30"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  <span className="truncate font-medium">
                    {privacyMode ? `Session • ${s.id.slice(-4)}` : s.title}
                  </span>
                </div>
                <span className="shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[9px] uppercase text-slate-400">
                  {s.channel}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="border-t border-white/10 p-3 space-y-2">
          <button
            type="button"
            onClick={() => openDrawer("artcraft")}
            className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.07]"
          >
            <span className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-violet-400" />
              ArtCraft Studio
            </span>
            <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] text-violet-300">
              19
            </span>
          </button>
          <button
            type="button"
            onClick={() => openDrawer("vault")}
            className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.07]"
          >
            <span className="flex items-center gap-2">
              <ShieldCheck
                className={`h-4 w-4 ${
                  vaultBadge.unlocked ? "text-emerald-400" : "text-slate-400"
                }`}
              />
              Vault
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] ${
                vaultBadge.unlocked
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-white/10 text-slate-400"
              }`}
            >
              {vaultBadge.unlocked ? "Unlocked" : "Locked"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => openDrawer("watchers")}
            className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.07]"
          >
            <span className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-400" />
              Watchers
            </span>
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-300">
              {watchers.filter((w) => w.enabled).length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => openDrawer("memory")}
            className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.07]"
          >
            <span className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-indigo-400" />
              Memory &amp; Channels
            </span>
            <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-300">
              {memories.length}
            </span>
          </button>
          <a
            href="/api/installer"
            download={installerInfo.filename || "Aura-Setup.exe"}
            title={
              installerInfo.available
                ? `Download ${installerInfo.filename} (${Math.round((installerInfo.sizeBytes || 0) / (1024 * 1024))} MB)`
                : "Build installer via npm run desktop:build"
            }
            className="flex w-full items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/15"
          >
            <span className="flex items-center gap-2">
              <MonitorDown className="h-4 w-4 text-emerald-400" />
              Desktop Installer
            </span>
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
              {installerInfo.available && installerInfo.sizeBytes
                ? `${Math.round(installerInfo.sizeBytes / (1024 * 1024))} MB`
                : ".exe"}
            </span>
          </a>
        </div>
      </aside>

      {/* Main Split Workspace */}
      <main className="flex flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex items-center justify-between border-b border-white/10 bg-[#0b0e15]/80 px-5 py-3 backdrop-blur">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-white">
              Concierge Workspace
            </span>
            {provider && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  provider.isConfigured
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {provider.isConfigured ? (
                  <>
                    <CheckCircle2 className="h-3 w-3" />
                    {provider.hybrid?.hybridModeActive
                      ? `Hybrid: ${provider.activeProvider} + Gemini Live Search`
                      : `${provider.activeProvider} / ${provider.activeModel}`}
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-3 w-3" />
                    Add API key in .env.local
                  </>
                )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              title="Open Aura Setup Wizard (API keys, Telegram & browser)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden xl:inline">Setup</span>
            </button>
            <button
              type="button"
              onClick={togglePrivacyMode}
              title={
                privacyMode
                  ? "Privacy mode ON — sensitive titles, memories & IDs masked"
                  : "Enable Privacy / Screen-Share mode"
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                privacyMode
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              {privacyMode ? (
                <EyeOff className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span className="hidden xl:inline">
                {privacyMode ? "Privacy On" : "Privacy"}
              </span>
            </button>
            <a
              href="/api/diagnostics?download=1"
              download
              title="Download redacted diagnostics bundle (JSON)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <Download className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden xl:inline">Diagnostics</span>
            </a>
            <button
              type="button"
              onClick={() => openDrawer("integrations")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 hover:text-white"
            >
              <Plug className="h-3.5 w-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Integrations</span>
            </button>
            <button
              type="button"
              onClick={() => openDrawer("artcraft")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <Palette className="h-3.5 w-3.5 text-violet-400" />
              <span className="hidden sm:inline">ArtCraft</span>
            </button>
            <button
              type="button"
              onClick={() => openDrawer("vault")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <ShieldCheck
                className={`h-3.5 w-3.5 ${
                  vaultBadge.unlocked ? "text-emerald-400" : "text-slate-400"
                }`}
              />
              <span className="hidden sm:inline">Vault</span>
            </button>
            <button
              type="button"
              onClick={() => openDrawer("watchers")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <Clock className="h-3.5 w-3.5 text-amber-400" />
              Watchers
              {watchers.filter((w) => w.enabled).length > 0 && (
                <span className="rounded-full bg-amber-500/20 px-1.5 text-[10px] text-amber-300">
                  {watchers.filter((w) => w.enabled).length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => openDrawer("channels")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <Radio className="h-3.5 w-3.5 text-emerald-400" />
              Channels
            </button>
            <button
              type="button"
              onClick={handleNewSession}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 md:hidden"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>
        </header>

        {/* Mobile Chat / Browser Switcher */}
        <div className="flex items-center gap-2 border-b border-white/10 bg-[#0b0e15] px-4 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePane("chat")}
            className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
              mobilePane === "chat"
                ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Chat {approvals.length > 0 ? `(${approvals.length} approval)` : ""}
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("browser")}
            className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
              mobilePane === "browser"
                ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Live Browser {browser.isOpen ? "• Active" : ""}
          </button>
        </div>

        {/* Body Grid: Chat + Live Browser */}
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-hidden p-3 sm:p-4 lg:grid-cols-12">
          {/* Chat Column */}
          <section
            className={`flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0e121b] lg:col-span-6 xl:col-span-6 ${
              mobilePane === "chat" ? "flex" : "hidden lg:flex"
            }`}
          >
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-8 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <h2 className="mt-4 text-lg font-semibold text-white">
                    What can Aura handle for you today?
                  </h2>
                  <p className="mt-1 max-w-md text-xs text-slate-400">
                    Delegate web research, comparisons, form-filling, or bookings.
                    Aura operates an isolated browser and always asks your approval
                    before committing.
                  </p>

                  <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-2 text-left">
                    {QUICK_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300 transition hover:border-indigo-500/40 hover:bg-indigo-500/10 hover:text-white"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>

                  {installerInfo.available && (
                    <a
                      href="/api/installer"
                      download={installerInfo.filename || "Aura-Setup.exe"}
                      className="mt-4 flex w-full max-w-lg items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-left transition hover:bg-emerald-500/15"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
                          <MonitorDown className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white">
                            Download Aura Desktop App (Windows .exe)
                          </p>
                          <p className="truncate text-[11px] text-emerald-200/80">
                            {installerInfo.filename} • One-click installer with system tray &amp; Setup Wizard
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950">
                        Download
                      </span>
                    </a>
                  )}
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "max-w-[82%] bg-indigo-600 text-white shadow-md shadow-indigo-950/40"
                          : "max-w-[95%] w-full border border-white/10 bg-white/[0.04] text-slate-100"
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider opacity-70">
                        <div className="flex items-center gap-2">
                          <span>{msg.role === "user" ? "You" : "Aura"}</span>
                          <span>•</span>
                          <span>{msg.channel}</span>
                        </div>
                        {msg.role === "assistant" && (
                          <button
                            type="button"
                            onClick={() =>
                              voicePlayerRef.current?.speak(
                                msg.content,
                                "Aura Replay"
                              )
                            }
                            title="Play this reply with Aura Voice"
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-300 hover:bg-indigo-500/20 hover:text-indigo-200"
                          >
                            <Volume2 className="h-3 w-3" />
                            Listen
                          </button>
                        )}
                      </div>
                      {msg.role === "assistant" ? (
                        <MarkdownMessage content={msg.content} />
                      ) : (
                        <div className="whitespace-pre-wrap break-words text-[13px]">
                          {renderAutoLinkedText(msg.content)}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {streamingText && (
                <div className="flex justify-start">
                  <div className="max-w-[95%] w-full rounded-2xl border border-indigo-500/30 bg-indigo-500/[0.06] px-4 py-3 text-sm leading-relaxed text-slate-100">
                    <div className="mb-1.5 flex items-center gap-2 text-[10px] uppercase tracking-wider text-indigo-300">
                      <span>Aura</span>
                      <span>•</span>
                      <span>streaming</span>
                    </div>
                    <MarkdownMessage content={streamingText} />
                  </div>
                </div>
              )}

              {isTaskActive && (
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3.5 py-2.5 text-xs text-indigo-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-400" />
                      <span className="truncate font-medium">
                        {activeTask?.status === "waiting_approval"
                          ? "Paused — waiting on approval..."
                          : latestStep?.toolName
                            ? `Running ${latestStep.toolName}...`
                            : latestStep?.title || "Thinking..."}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[11px] text-indigo-300/90">
                      <span>{phaseElapsedSec}s</span>
                      {steps.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowChecklist((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] hover:bg-indigo-500/25"
                        >
                          <ListChecks className="h-3 w-3" />
                          {steps.length} step{steps.length === 1 ? "" : "s"}
                        </button>
                      )}
                    </div>
                  </div>
                  {showChecklist && steps.length > 0 && (
                    <div className="space-y-1 border-t border-indigo-400/20 pt-2">
                      {steps.length > 7 && (
                        <p className="text-[10px] text-indigo-300/70">
                          ⋮ {steps.length - 7} earlier step{steps.length - 7 === 1 ? "" : "s"}
                        </p>
                      )}
                      {steps.slice(-7).map((s, idx, arr) => {
                        const isLatest = idx === arr.length - 1;
                        return (
                          <div
                            key={s.id}
                            className="flex items-center gap-2 text-[11px] text-slate-200"
                          >
                            {isLatest ? (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-indigo-300" />
                            ) : s.kind === "error" ? (
                              <AlertCircle className="h-3 w-3 shrink-0 text-rose-400" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                            )}
                            <span className="truncate">{s.title}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            {approvals.length > 0 && (
              <div className="max-h-72 overflow-y-auto border-t border-amber-500/30 bg-[#0c0f18] p-3">
                <ApprovalBanner
                  approvals={approvals}
                  onResolve={handleResolveApproval}
                />
              </div>
            )}

            {/* Voice Transport & Voice Suite Selector */}
            <VoicePlayerBar ref={voicePlayerRef} />

            {/* Queued Message Card */}
            {queuedMessage && (
              <div className="flex items-center justify-between gap-2 border-t border-indigo-500/25 bg-indigo-950/30 px-3.5 py-2 text-xs">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                    Queued • Waiting on{" "}
                    {activeTask?.status === "waiting_approval"
                      ? "approval"
                      : latestStep?.toolName || "current turn"}
                  </p>
                  <p className="truncate text-slate-200">{queuedMessage.text}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const pending = queuedMessage;
                      setQueuedMessage(null);
                      sendMessage(pending.text, pending.channel, {
                        bypassQueue: true,
                      });
                    }}
                    className="rounded-md bg-indigo-500/25 px-2 py-1 text-[10px] font-semibold text-indigo-100 hover:bg-indigo-500/40"
                  >
                    Send Now
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueuedMessage(null)}
                    title="Cancel queued message"
                    className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input, "web");
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleAttachFiles(e.dataTransfer.files);
              }}
              className="border-t border-white/10 bg-black/30 p-3 space-y-2"
            >
              <div className="flex items-end gap-2">
                <VoiceControls
                  onTranscript={(spoken) => sendMessage(spoken, "voice")}
                  speakResponses={speakResponses}
                  onToggleSpeak={() =>
                    setSpeakResponses((v) => {
                      if (v) voicePlayerRef.current?.stop();
                      return !v;
                    })
                  }
                  disabled={sending}
                />

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleAttachFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach file (large files insert as disk path mentions)"
                  className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
                >
                  <Paperclip className="h-4 w-4" />
                </button>

                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    if (ctrlEnterToSend) {
                      if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        sendMessage(input, "web");
                      }
                    } else if (!e.shiftKey) {
                      e.preventDefault();
                      sendMessage(input, "web");
                    }
                  }}
                  placeholder={
                    approvals.length > 0
                      ? "Reply YES / NO or click Approve above..."
                      : isTaskActive
                        ? "Queue a follow-up message while Aura works..."
                        : "Ask Aura to research, compare, or prepare a booking..."
                  }
                  className="max-h-32 min-h-[40px] flex-1 resize-y rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                />

                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-400 disabled:opacity-40"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {isTaskActive && approvals.length === 0 ? "Queue" : "Send"}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-slate-400">
                <button
                  type="button"
                  onClick={toggleCtrlEnter}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/5 hover:text-slate-200"
                  title="Toggle whether Enter sends or inserts a newline"
                >
                  <CornerDownLeft className="h-3 w-3" />
                  {ctrlEnterToSend
                    ? "Ctrl+Enter to send (Enter = newline)"
                    : "Enter to send (Shift+Enter = newline)"}
                </button>

                {showContextMeter && (
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                        contextUsage.status === "critical"
                          ? "bg-rose-500/20 text-rose-300"
                          : contextUsage.status === "warning"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-white/5 text-slate-400"
                      }`}
                      title={`Estimated ~${contextUsage.estimatedTokens.toLocaleString()} / ${contextUsage.maxTokens.toLocaleString()} tokens (${contextUsage.percentRemaining}% remaining)`}
                    >
                      <Gauge className="h-3 w-3" />
                      Context {contextUsage.percentUsed}%
                    </span>
                    {contextUsage.status !== "ok" && (
                      <button
                        type="button"
                        onClick={handleNewSession}
                        className="text-indigo-300 underline hover:text-indigo-200"
                      >
                        New thread
                      </button>
                    )}
                  </div>
                )}
              </div>
            </form>
          </section>

          {/* Browser & Action Timeline Column */}
          <section
            className={`overflow-hidden lg:col-span-6 xl:col-span-6 ${
              mobilePane === "browser" ? "block h-full" : "hidden lg:block"
            }`}
          >
            <BrowserPanel
              browser={browser}
              activeTask={activeTask}
              steps={steps}
              sessionId={activeSessionId}
              onBrowserUpdate={setBrowser}
            />
          </section>
        </div>
      </main>

      <MemoryChannelsDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        onClose={() => setDrawerOpen(false)}
        memories={memories}
        watchers={watchers}
        channels={channels}
        onMemoryAdded={(memory) =>
          setMemories((prev) => {
            const idx = prev.findIndex((m) => m.id === memory.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = memory;
              return copy;
            }
            return [memory, ...prev];
          })
        }
        onMemoryDeleted={(id) =>
          setMemories((prev) => prev.filter((m) => m.id !== id))
        }
        onWatcherUpserted={upsertWatcherState}
        onWatcherDeleted={(id) =>
          setWatchers((prev) => prev.filter((w) => w.id !== id))
        }
        onVaultStatusChange={setVaultBadge}
        onSendChatPrompt={(prompt) => {
          setMobilePane("chat");
          sendMessage(prompt, "web");
        }}
        privacyMode={privacyMode}
      />

      <SetupWizardModal
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        onSaved={() => {
          refreshStatus();
        }}
      />
    </div>
  );
}
