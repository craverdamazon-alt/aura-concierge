"use client";

import { useState } from "react";
import {
  Globe,
  RefreshCw,
  Eye,
  EyeOff,
  Power,
  Activity,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Terminal,
  ArrowLeft,
  ChevronUp,
  ChevronDown,
  CornerDownLeft,
  Delete,
  Lock,
  Unlock,
  MousePointerClick,
  Volume2,
  VolumeX,
  Cookie,
  Trash2,
  Layers,
} from "lucide-react";
import type {
  BrowserCookieSiteSummary,
  BrowserStateSnapshot,
  TaskRecord,
  TaskStepRecord,
} from "@/lib/types";

interface BrowserPanelProps {
  browser: BrowserStateSnapshot;
  activeTask: TaskRecord | null;
  steps: TaskStepRecord[];
  sessionId: string | null;
  onBrowserUpdate: (browser: BrowserStateSnapshot) => void;
}

export function BrowserPanel({
  browser,
  activeTask,
  steps,
  sessionId,
  onBrowserUpdate,
}: BrowserPanelProps) {
  const [urlInput, setUrlInput] = useState("");
  const [remoteText, setRemoteText] = useState("");
  const [maskInput, setMaskInput] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"viewport" | "timeline" | "cookies">("viewport");
  const [cookieSites, setCookieSites] = useState<BrowserCookieSiteSummary[]>([]);
  const [cookiesLoading, setCookiesLoading] = useState(false);
  const [cookiesLoaded, setCookiesLoaded] = useState(false);
  const [expandedSubagentGroups, setExpandedSubagentGroups] = useState<
    Record<string, boolean>
  >({});
  const [tapMarker, setTapMarker] = useState<{ xPct: number; yPct: number } | null>(
    null
  );

  const isMuted = browser.muted !== false;

  const loadCookies = async () => {
    setCookiesLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "list_cookies" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to list cookies");
        return;
      }
      if (data.browser) onBrowserUpdate(data.browser);
      setCookieSites(Array.isArray(data.sites) ? data.sites : []);
      setCookiesLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to list cookies");
    } finally {
      setCookiesLoading(false);
    }
  };

  const handleClearSiteCookies = async (domain: string) => {
    setCookiesLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear_site_cookies", domain }),
      });
      const data = await res.json();
      if (res.ok) {
        setCookieSites(Array.isArray(data.sites) ? data.sites : []);
      } else {
        setError(data.error || "Failed to clear cookies");
      }
    } finally {
      setCookiesLoading(false);
    }
  };

  const handleClearAllData = async () => {
    setCookiesLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear_all_data" }),
      });
      const data = await res.json();
      if (res.ok) {
        setCookieSites(Array.isArray(data.sites) ? data.sites : []);
      } else {
        setError(data.error || "Failed to clear browser data");
      }
    } finally {
      setCookiesLoading(false);
    }
  };

  const runBrowserAction = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, sessionId: sessionId ?? undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.hint ? `${data.error} — ${data.hint}` : data.error);
        return;
      }
      if (data.browser) {
        onBrowserUpdate(data.browser);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Browser command failed");
    } finally {
      setBusy(false);
    }
  };

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (busy) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const xRatio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const yRatio = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));

    setTapMarker({ xPct: xRatio * 100, yPct: yRatio * 100 });
    setTimeout(() => setTapMarker(null), 900);

    runBrowserAction({ action: "click_at", xRatio, yRatio });
  };

  const handleSendText = (pressEnter: boolean) => {
    if (!remoteText && !pressEnter) return;
    const textToSend = remoteText;
    setRemoteText("");
    if (textToSend.length === 0 && pressEnter) {
      runBrowserAction({ action: "press_key", key: "Enter" });
      return;
    }
    runBrowserAction({
      action: "type_text",
      text: textToSend,
      pressEnter,
    });
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-white/10 bg-[#0e121b] overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2">
          <div
            className={`h-2.5 w-2.5 rounded-full ${
              browser.isOpen ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-slate-600"
            }`}
          />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Concierge Browser
          </span>
          <span className="rounded bg-white/5 px-2 py-0.5 text-[11px] text-slate-400">
            {browser.headless ? "Headless" : "Visible Window"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runBrowserAction({ action: "set_muted", muted: !isMuted })
            }
            title={
              isMuted
                ? "Browser audio muted (click to unmute)"
                : "Browser audio unmuted (click to mute)"
            }
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
              isMuted
                ? "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                : "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
            }`}
          >
            {isMuted ? (
              <VolumeX className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-amber-300" />
            )}
            <span className="hidden xl:inline">{isMuted ? "Muted" : "Audio On"}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runBrowserAction({ action: "set_mode", headless: !browser.headless })
            }
            title="Switch between visible PC window and headless mode"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            {browser.headless ? (
              <>
                <Eye className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden sm:inline">PC Window</span>
              </>
            ) : (
              <>
                <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden sm:inline">Headless</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runBrowserAction({ action: "snapshot" })}
            title="Capture fresh screenshot"
            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
          </button>

          {browser.isOpen && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runBrowserAction({ action: "close" })}
              title="Close browser session"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <Power className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* URL bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (urlInput.trim()) {
            runBrowserAction({ action: "navigate", url: urlInput.trim() });
          }
        }}
        className="flex items-center gap-2 border-b border-white/10 bg-black/30 px-3 py-2"
      >
        <Globe className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder={browser.currentUrl || "Enter URL to open manually (e.g. gemini.google.com)..."}
          className="w-full bg-transparent text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !urlInput.trim()}
          className="rounded bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/30 disabled:opacity-40"
        >
          Go
        </button>
      </form>

      {error && (
        <div className="border-b border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("viewport")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              tab === "viewport"
                ? "bg-indigo-500/20 text-indigo-200"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Live Viewport
          </button>
          <button
            type="button"
            onClick={() => setTab("timeline")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
              tab === "timeline"
                ? "bg-indigo-500/20 text-indigo-200"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Action Log
            {steps.length > 0 && (
              <span className="rounded-full bg-white/10 px-1.5 text-[10px]">
                {steps.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("cookies");
              if (!cookiesLoaded) {
                loadCookies();
              }
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
              tab === "cookies"
                ? "bg-indigo-500/20 text-indigo-200"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Cookie className="h-3 w-3" />
            Cookies
          </button>
        </div>

        {activeTask && (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
              activeTask.status === "running"
                ? "bg-indigo-500/20 text-indigo-300"
                : activeTask.status === "waiting_approval"
                  ? "bg-amber-500/20 text-amber-300"
                  : activeTask.status === "completed"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
            }`}
          >
            <Activity className="h-3 w-3" />
            {activeTask.status.replace("_", " ")}
          </span>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3">
        {tab === "viewport" ? (
          browser.screenshotBase64 ? (
            <div className="space-y-2.5">
              {/* Interactive tap/click browser viewport */}
              <div className="relative overflow-hidden rounded-xl border border-indigo-500/30 bg-black shadow-lg shadow-black/40">
                <img
                  src={`data:image/jpeg;base64,${browser.screenshotBase64}`}
                  alt={browser.pageTitle || "Live concierge browser frame"}
                  onClick={handleImageClick}
                  className={`block w-full select-none ${
                    busy ? "cursor-wait opacity-85" : "cursor-crosshair"
                  }`}
                />
                {tapMarker && (
                  <span
                    style={{
                      left: `${tapMarker.xPct}%`,
                      top: `${tapMarker.yPct}%`,
                    }}
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-7 w-7 rounded-full border-2 border-indigo-400 bg-indigo-500/35 animate-ping"
                  />
                )}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1 truncate font-medium text-indigo-300">
                  <MousePointerClick className="h-3.5 w-3.5 shrink-0" />
                  Tap anywhere on the page to click
                </span>
                {browser.updatedAt && (
                  <span className="shrink-0">
                    {new Date(browser.updatedAt).toLocaleTimeString()}
                  </span>
                )}
              </div>

              {/* Mobile-friendly Remote Navigation & Keyboard Handoff Controls */}
              <div className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runBrowserAction({ action: "go_back" })}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runBrowserAction({ action: "scroll", direction: "up", amount: 500 })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    Up
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runBrowserAction({ action: "scroll", direction: "down", amount: 500 })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                    Down
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runBrowserAction({ action: "press_key", key: "Tab" })}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    Tab
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runBrowserAction({ action: "press_key", key: "Backspace" })
                    }
                    title="Send Backspace"
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <Delete className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runBrowserAction({ action: "press_key", key: "Enter" })}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <CornerDownLeft className="h-3.5 w-3.5" />
                    Enter
                  </button>
                </div>

                {/* Remote text / password / 2FA input bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendText(true);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => setMaskInput((v) => !v)}
                    title={
                      maskInput
                        ? "Password mask ON (click to show text)"
                        : "Mask input for passwords/2FA"
                    }
                    className={`rounded-lg border p-2 transition ${
                      maskInput
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                        : "border-white/10 bg-white/5 text-slate-400 hover:text-white"
                    }`}
                  >
                    {maskInput ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <input
                    type={maskInput ? "password" : "text"}
                    value={remoteText}
                    onChange={(e) => setRemoteText(e.target.value)}
                    placeholder={
                      maskInput
                        ? "Type hidden password / 2FA code into focused field..."
                        : "Tap a field above, then type text / 2FA code here..."
                    }
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy || !remoteText}
                    onClick={() => handleSendText(false)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    Type
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !remoteText}
                    className="rounded-lg bg-indigo-500 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                  >
                    Send ↵
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20 p-6 text-center">
              <Globe className="h-8 w-8 text-slate-600" />
              <p className="mt-3 text-sm font-medium text-slate-300">
                Browser Standby
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-500">
                Ask Aura to open a site — or type a URL above — then tap directly
                on the live viewport from your phone or PC to take control.
              </p>
            </div>
          )
        ) : tab === "cookies" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
              <div>
                <p className="text-xs font-semibold text-white">
                  Isolated Browser Cookies &amp; Storage
                </p>
                <p className="text-[11px] text-slate-400">
                  Manage cookies stored in <code className="text-indigo-300">.concierge-browser</code> per site.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={cookiesLoading}
                  onClick={loadCookies}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${cookiesLoading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  disabled={cookiesLoading || cookieSites.length === 0}
                  onClick={handleClearAllData}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear All
                </button>
              </div>
            </div>

            {cookiesLoading && !cookiesLoaded ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Loading browser cookies...
              </div>
            ) : cookieSites.length === 0 ? (
              <div className="flex min-h-[200px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20 p-6 text-center text-xs text-slate-500">
                <Cookie className="mb-2 h-6 w-6 text-slate-600" />
                No cookies stored in the isolated browser profile yet.
              </div>
            ) : (
              <div className="space-y-1.5">
                {cookieSites.map((site) => (
                  <div
                    key={site.domain}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-200">{site.domain}</p>
                      <p className="text-[10px] text-slate-400">
                        {site.count} cookie{site.count === 1 ? "" : "s"}
                        {site.secureCount > 0 ? ` • ${site.secureCount} secure` : ""}
                        {site.httpOnlyCount > 0 ? ` • ${site.httpOnlyCount} httpOnly` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={cookiesLoading}
                      onClick={() => handleClearSiteCookies(site.domain)}
                      title={`Delete cookies for ${site.domain}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200 disabled:opacity-40"
                    >
                      <Trash2 className="h-3 w-3" />
                      Clear
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : steps.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center text-xs text-slate-500">
            <Terminal className="mb-2 h-6 w-6 text-slate-600" />
            No actions logged for this session yet.
          </div>
        ) : (
          <div className="space-y-2">
            {(() => {
              const isSubagentStep = (s: TaskStepRecord) =>
                Boolean(
                  s.toolName?.toLowerCase().includes("subagent") ||
                    s.title.toLowerCase().includes("subagent")
                );
              const grouped: Array<
                | { kind: "single"; step: TaskStepRecord }
                | { kind: "subagent_group"; id: string; items: TaskStepRecord[] }
              > = [];
              for (const step of steps) {
                const prev = grouped[grouped.length - 1];
                if (isSubagentStep(step)) {
                  if (prev && prev.kind === "subagent_group") {
                    prev.items.push(step);
                  } else {
                    grouped.push({
                      kind: "subagent_group",
                      id: `sg-${step.id}`,
                      items: [step],
                    });
                  }
                } else {
                  grouped.push({ kind: "single", step });
                }
              }

              return grouped.map((entry) => {
                if (entry.kind === "subagent_group" && entry.items.length > 1) {
                  const isOpen = Boolean(expandedSubagentGroups[entry.id]);
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.06] p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSubagentGroups((prev) => ({
                            ...prev,
                            [entry.id]: !prev[entry.id],
                          }))
                        }
                        className="flex w-full items-center justify-between gap-2 text-left"
                      >
                        <span className="inline-flex items-center gap-2 font-medium text-indigo-200">
                          <Layers className="h-3.5 w-3.5 text-indigo-400" />
                          Subagent runs ({entry.items.length})
                        </span>
                        <span className="text-[10px] text-indigo-300/80">
                          {isOpen ? "Hide" : "Expand"}
                        </span>
                      </button>
                      {isOpen && (
                        <div className="mt-2 space-y-1.5 border-t border-indigo-500/20 pt-2">
                          {entry.items.map((step) => (
                            <div
                              key={step.id}
                              className="rounded-lg bg-black/30 px-2.5 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-slate-200">
                                  {step.title}
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  #{step.stepNumber}
                                </span>
                              </div>
                              {step.detail && (
                                <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-slate-400">
                                  {step.detail}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }

                const step =
                  entry.kind === "single" ? entry.step : entry.items[0];
                return (
                  <div
                    key={step.id}
                    className="rounded-xl border border-white/5 bg-white/[0.03] p-2.5 text-xs"
                  >
                    <div className="flex items-start gap-2">
                      <div className="mt-0.5 shrink-0">
                        {step.kind === "error" ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                        ) : step.kind === "approval" ? (
                          <ShieldCheck className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-indigo-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-200">{step.title}</span>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            #{step.stepNumber}
                          </span>
                        </div>
                        {step.detail && (
                          <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-400">
                            {step.detail}
                          </p>
                        )}
                        {step.pageUrl && (
                          <p className="mt-1 truncate text-[10px] text-indigo-400/80">
                            {step.pageUrl}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
