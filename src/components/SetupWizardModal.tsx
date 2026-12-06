"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Globe,
  KeyRound,
  Loader2,
  MessageSquare,
  Sparkles,
  X,
} from "lucide-react";

interface SetupStatus {
  isDesktopApp: boolean;
  needsOnboarding: boolean;
  providerConfigured: boolean;
  activeProvider: string;
  activeModel: string;
  playwrightInstalled: boolean;
  configuredKeys: Record<string, boolean>;
}

interface SetupWizardModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function SetupWizardModal({
  open,
  onClose,
  onSaved,
}: SetupWizardModalProps) {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [provider, setProvider] = useState("gemini");
  const [geminiKey, setGeminiKey] = useState("");
  const [siliconflowKey, setSiliconflowKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [deepgramKey, setDeepgramKey] = useState("");
  const [telegramToken, setTelegramToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [installingBrowser, setInstallingBrowser] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setError(null);
    fetch("/api/setup")
      .then((r) => r.json())
      .then((d) => {
        if (d.setup) {
          setStatus(d.setup);
          if (d.setup.activeProvider) {
            setProvider(d.setup.activeProvider);
          }
        }
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const keys: Record<string, string> = {
        CONCIERGE_LLM_PROVIDER: provider,
      };
      if (geminiKey.trim()) keys.GOOGLE_GENERATIVE_AI_API_KEY = geminiKey.trim();
      if (siliconflowKey.trim()) keys.SILICONFLOW_API_KEY = siliconflowKey.trim();
      if (openaiKey.trim()) keys.OPENAI_API_KEY = openaiKey.trim();
      if (anthropicKey.trim()) keys.ANTHROPIC_API_KEY = anthropicKey.trim();
      if (deepgramKey.trim()) keys.DEEPGRAM_API_KEY = deepgramKey.trim();
      if (telegramToken.trim()) {
        keys.TELEGRAM_BOT_TOKEN = telegramToken.trim();
        keys.TELEGRAM_AUTO_POLL = "true";
      }

      const res = await fetch("/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_keys", keys }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save setup");
        return;
      }
      if (data.setup) setStatus(data.setup);
      setGeminiKey("");
      setSiliconflowKey("");
      setOpenaiKey("");
      setAnthropicKey("");
      setDeepgramKey("");
      setTelegramToken("");
      setFeedback("Configuration saved locally — Aura is ready!");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save configuration");
    } finally {
      setSaving(false);
    }
  };

  const handleInstallBrowser = async () => {
    setInstallingBrowser(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "install_browser" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Browser installation failed");
        return;
      }
      if (data.setup) setStatus(data.setup);
      setFeedback("Isolated Chromium browser installed and ready!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Browser installation failed");
    } finally {
      setInstallingBrowser(false);
    }
  };

  const isKeySet = (k: string) => Boolean(status?.configuredKeys?.[k]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0d111a] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600">
              <Sparkles className="h-4 w-4 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Aura Setup Wizard</h2>
              <p className="text-[11px] text-slate-400">
                Configure API keys, channels &amp; isolated browser locally
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step pills */}
        <div className="flex items-center gap-1 border-b border-white/10 bg-black/25 px-5 py-2.5 text-xs">
          {[
            { id: 1 as const, label: "1. AI Brain", icon: KeyRound },
            { id: 2 as const, label: "2. Voice & Telegram", icon: MessageSquare },
            { id: 3 as const, label: "3. Isolated Browser", icon: Globe },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setStep(id)}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                step === id
                  ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="space-y-4 p-5 text-xs">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200">
              {error}
            </div>
          )}
          {feedback && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {feedback}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Primary AI Provider
                </label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#111726] px-3 py-2 text-xs text-white focus:border-indigo-400/60 focus:outline-none"
                >
                  <option value="gemini">Google Gemini (Free AI Studio key)</option>
                  <option value="siliconflow">SiliconFlow (DeepSeek / Hybrid)</option>
                  <option value="openai">OpenAI (GPT-4o)</option>
                  <option value="anthropic">Anthropic (Claude)</option>
                </select>
              </div>

              <div className="space-y-2.5">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] font-medium text-slate-300">
                      Google Gemini API Key (also enables Live Web Search)
                    </label>
                    {isKeySet("GOOGLE_GENERATIVE_AI_API_KEY") && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                        Configured
                      </span>
                    )}
                  </div>
                  <input
                    type="password"
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    placeholder="AIza... (leave blank to keep existing)"
                    className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                  />
                </div>

                {provider === "siliconflow" && (
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-slate-300">
                        SiliconFlow API Key
                      </label>
                      {isKeySet("SILICONFLOW_API_KEY") && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                          Configured
                        </span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={siliconflowKey}
                      onChange={(e) => setSiliconflowKey(e.target.value)}
                      placeholder="sk-... (leave blank to keep existing)"
                      className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                    />
                  </div>
                )}

                {provider === "openai" && (
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-slate-300">
                        OpenAI API Key
                      </label>
                      {isKeySet("OPENAI_API_KEY") && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                          Configured
                        </span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={openaiKey}
                      onChange={(e) => setOpenaiKey(e.target.value)}
                      placeholder="sk-... (leave blank to keep existing)"
                      className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                    />
                  </div>
                )}

                {provider === "anthropic" && (
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-slate-300">
                        Anthropic API Key
                      </label>
                      {isKeySet("ANTHROPIC_API_KEY") && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                          Configured
                        </span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={anthropicKey}
                      onChange={(e) => setAnthropicKey(e.target.value)}
                      placeholder="sk-ant-... (leave blank to keep existing)"
                      className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <p className="text-[11px] text-slate-400">
                Keys are saved strictly on your PC in <code className="text-indigo-300">.env.local</code> and never sent anywhere except your chosen AI provider.
              </p>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-slate-300">
                    Deepgram API Key (Optional — Aura Studio Voices)
                  </label>
                  {isKeySet("DEEPGRAM_API_KEY") && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                      Configured
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={deepgramKey}
                  onChange={(e) => setDeepgramKey(e.target.value)}
                  placeholder="Optional Deepgram key"
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-slate-300">
                    Telegram Bot Token (Optional — Mobile Concierge &amp; Approvals)
                  </label>
                  {isKeySet("TELEGRAM_BOT_TOKEN") && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                      Configured
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={telegramToken}
                  onChange={(e) => setTelegramToken(e.target.value)}
                  placeholder="Create via @BotFather -> /newbot"
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
                />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    Isolated Playwright Chromium
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      status?.playwrightInstalled
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {status?.playwrightInstalled ? "Installed" : "Not Installed"}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Aura uses an isolated Chromium profile so it never touches your primary Chrome browser or passwords.
                </p>
                {!status?.playwrightInstalled && (
                  <button
                    type="button"
                    disabled={installingBrowser}
                    onClick={handleInstallBrowser}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                  >
                    {installingBrowser && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {installingBrowser
                      ? "Installing Chromium..."
                      : "Install Isolated Browser"}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/10 bg-black/30 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
          >
            Close
          </button>
          <div className="flex items-center gap-2">
            {step < 3 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                Next →
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Configuration
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
