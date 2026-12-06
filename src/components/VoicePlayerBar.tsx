"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  ExternalLink,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
} from "lucide-react";
import type { TtsProviderId, TtsProviderInfo } from "@/lib/audio/tts";

export interface VoicePlayerHandle {
  speak: (text: string, label?: string) => void;
  feedStreamDelta: (delta: string, reset?: boolean) => void;
  flushStream: (fallbackText?: string) => void;
  stop: () => void;
}

interface VoicePrefs {
  provider: TtsProviderId;
  voiceId: string;
  rate: number;
  conversational: boolean;
}

const STORAGE_KEY = "aura_voice_prefs_v1";
const SPEEDS = [0.8, 1.0, 1.25, 1.5];

function cleanSpeechText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    // Strip all Unicode emojis, pictographs, variation selectors, ZWJ
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, "")
    // Drop standalone markdown headers & horizontal rules
    .replace(/^\s*#{1,6}\s+.*$/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    // Strip bullet/numbered list prefixes
    .replace(/^\s*(?:[-*•▪▸‣]+|\d+[.)])\s+/gm, "")
    .replace(/[*_~>|]+/g, " ")
    .replace(/°F\b/g, " degrees Fahrenheit")
    .replace(/°C\b/g, " degrees Celsius")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitIntoSentences(text: string): string[] {
  const clean = cleanSpeechText(text);
  if (!clean) return [];
  const parts = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [clean];
  return parts.map((p) => p.trim()).filter(Boolean);
}

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const VoicePlayerBar = forwardRef<VoicePlayerHandle>(
  function VoicePlayerBar(_props, ref) {
    const [providers, setProviders] = useState<TtsProviderInfo[]>([]);
    const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
    const [prefs, setPrefs] = useState<VoicePrefs>({
      provider: "browser",
      voiceId: "",
      rate: 1.0,
      conversational: true,
    });
    const [settingsOpen, setSettingsOpen] = useState(false);

    // Playback state
    const [status, setStatus] = useState<"idle" | "loading" | "playing" | "paused">("idle");
    const [error, setError] = useState<string | null>(null);
    const [activeLabel, setActiveLabel] = useState("Aura Voice");
    const [progressLabel, setProgressLabel] = useState("");
    const [progressPct, setProgressPct] = useState(0);

    // Refs for browser TTS sentence engine
    const sentencesRef = useRef<string[]>([]);
    const sentenceIdxRef = useRef(0);
    const browserActiveRef = useRef(false);
    const prefsRef = useRef(prefs);
    const browserVoicesRef = useRef(browserVoices);

    // Refs for streaming sentence-by-sentence speech
    const streamBufferRef = useRef("");
    const streamingTurnActiveRef = useRef(false);
    const proQueueActiveRef = useRef(false);
    const startDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const turnStartedSpeakingRef = useRef(false);

    // Refs for Pro MP3 audio engine
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const objectUrlRef = useRef<string | null>(null);

    prefsRef.current = prefs;
    browserVoicesRef.current = browserVoices;

    // Load saved voice prefs
    useEffect(() => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<VoicePrefs>;
          setPrefs((prev) => ({
            provider: parsed.provider || prev.provider,
            voiceId: typeof parsed.voiceId === "string" ? parsed.voiceId : prev.voiceId,
            rate: typeof parsed.rate === "number" ? parsed.rate : prev.rate,
            conversational:
              typeof parsed.conversational === "boolean"
                ? parsed.conversational
                : prev.conversational,
          }));
        }
      } catch {
        // ignore storage errors
      }
    }, []);

    const updatePrefs = (patch: Partial<VoicePrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        if (audioRef.current && patch.rate) {
          audioRef.current.playbackRate = next.rate;
        }
        return next;
      });
    };

    // Fetch backend TTS providers + load browser voices
    useEffect(() => {
      fetch("/api/tts")
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d.providers)) setProviders(d.providers);
        })
        .catch(() => {});

      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

      const loadVoices = () => {
        const list = window.speechSynthesis.getVoices();
        if (!list.length) return;
        // Sort Natural / Online / Google English voices first
        const sorted = [...list].sort((a, b) => {
          const score = (v: SpeechSynthesisVoice) => {
            let s = 0;
            if (/^en/i.test(v.lang)) s += 100;
            if (/natural|neural|online|google/i.test(v.name)) s += 50;
            if (v.default) s += 10;
            return s;
          };
          return score(b) - score(a) || a.name.localeCompare(b.name);
        });
        setBrowserVoices(sorted);
      };

      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
      return () => {
        window.speechSynthesis.onvoiceschanged = null;
      };
    }, []);

    const stopAll = useCallback(() => {
      if (startDelayTimerRef.current) {
        clearTimeout(startDelayTimerRef.current);
        startDelayTimerRef.current = null;
      }
      turnStartedSpeakingRef.current = false;
      browserActiveRef.current = false;
      proQueueActiveRef.current = false;
      streamingTurnActiveRef.current = false;
      streamBufferRef.current = "";
      sentencesRef.current = [];
      sentenceIdxRef.current = 0;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      setStatus("idle");
      setError(null);
      setProgressPct(0);
      setProgressLabel("");
    }, []);

    useEffect(() => {
      return () => stopAll();
    }, [stopAll]);

    const speakBrowserSentence = useCallback((idx: number) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
      const sentences = sentencesRef.current;
      if (idx < 0) idx = 0;
      if (idx >= sentences.length) {
        browserActiveRef.current = false;
        setStatus("idle");
        setProgressPct(100);
        setProgressLabel("Finished");
        return;
      }

      sentenceIdxRef.current = idx;
      browserActiveRef.current = true;
      window.speechSynthesis.cancel();

      const utter = new SpeechSynthesisUtterance(sentences[idx]);
      utter.rate = prefsRef.current.rate;
      const chosen = browserVoicesRef.current.find(
        (v) => v.voiceURI === prefsRef.current.voiceId
      );
      if (chosen) {
        utter.voice = chosen;
      } else if (browserVoicesRef.current[0]) {
        utter.voice = browserVoicesRef.current[0];
      }

      setStatus("playing");
      setProgressLabel(`Part ${idx + 1} / ${sentences.length}`);
      setProgressPct(Math.round(((idx + 1) / sentences.length) * 100));

      utter.onend = () => {
        if (!browserActiveRef.current) return;
        speakBrowserSentence(idx + 1);
      };
      utter.onerror = (ev) => {
        if (ev.error === "canceled" || ev.error === "interrupted") return;
        browserActiveRef.current = false;
        setStatus("idle");
        setError(`Browser speech error: ${ev.error}`);
      };

      window.speechSynthesis.speak(utter);
    }, []);

    const speakText = useCallback(
      async (text: string, label = "Aura Reply") => {
        stopAll();
        setActiveLabel(label);
        setError(null);

        const currentPrefs = prefsRef.current;
        let spokenSource = text;

        if (currentPrefs.conversational) {
          setStatus("loading");
          setProgressLabel("Preparing conversational briefing...");
          try {
            const rw = await fetch("/api/tts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "rewrite", text }),
            });
            if (rw.ok) {
              const data = (await rw.json()) as { script?: string };
              if (data.script && data.script.trim()) {
                spokenSource = data.script.trim();
              }
            }
          } catch {
            // fall back to sanitized text
          }
        }

        if (currentPrefs.provider === "browser") {
          const sentences = splitIntoSentences(spokenSource);
          if (sentences.length === 0) {
            setStatus("idle");
            return;
          }
          sentencesRef.current = sentences;
          speakBrowserSentence(0);
          return;
        }

        // Pro voice suite (Deepgram / OpenAI / ElevenLabs) via /api/tts
        setStatus("loading");
        setProgressLabel(`Synthesizing (${currentPrefs.provider})...`);
        try {
          const res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "speak",
              provider: currentPrefs.provider,
              text: spokenSource,
              voice: currentPrefs.voiceId || undefined,
            }),
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            setError(errData.error || `Voice synthesis failed (${res.status})`);
            setStatus("idle");
            // Graceful fallback to browser voice if pro key is missing
            const sentences = splitIntoSentences(text);
            if (sentences.length > 0) {
              sentencesRef.current = sentences;
              speakBrowserSentence(0);
            }
            return;
          }

          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;

          const audio = new Audio(url);
          audio.playbackRate = currentPrefs.rate;
          audioRef.current = audio;

          audio.ontimeupdate = () => {
            if (!audio.duration) return;
            setProgressPct(Math.round((audio.currentTime / audio.duration) * 100));
            setProgressLabel(
              `${formatSeconds(audio.currentTime)} / ${formatSeconds(audio.duration)}`
            );
          };
          audio.onended = () => {
            setStatus("idle");
            setProgressPct(100);
          };
          audio.onplay = () => setStatus("playing");
          audio.onpause = () => {
            if (audio.currentTime > 0 && audio.currentTime < (audio.duration || 0)) {
              setStatus("paused");
            }
          };

          await audio.play();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Audio playback error");
          setStatus("idle");
        }
      },
      [speakBrowserSentence, stopAll]
    );

    const speakProSentence = useCallback(
      async (idx: number) => {
        const sentences = sentencesRef.current;
        if (idx < 0) idx = 0;
        if (idx >= sentences.length) {
          proQueueActiveRef.current = false;
          if (!streamingTurnActiveRef.current) {
            setStatus("idle");
            setProgressPct(100);
            setProgressLabel("Finished");
          }
          return;
        }

        sentenceIdxRef.current = idx;
        proQueueActiveRef.current = true;
        const currentPrefs = prefsRef.current;

        if (audioRef.current) {
          audioRef.current.pause();
        }
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
          objectUrlRef.current = null;
        }

        setStatus("loading");
        setProgressLabel(`Part ${idx + 1} / ${sentences.length}`);

        try {
          const res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              provider: currentPrefs.provider,
              text: sentences[idx],
              voice: currentPrefs.voiceId || undefined,
            }),
          });
          if (!proQueueActiveRef.current) return;
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            setError(errData.error || `Voice synthesis failed (${res.status})`);
            proQueueActiveRef.current = false;
            speakBrowserSentence(idx);
            return;
          }

          const blob = await res.blob();
          if (!proQueueActiveRef.current) return;
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;

          const audio = new Audio(url);
          audio.playbackRate = prefsRef.current.rate;
          audioRef.current = audio;

          audio.ontimeupdate = () => {
            if (!audio.duration) return;
            setProgressPct(Math.round((audio.currentTime / audio.duration) * 100));
            setProgressLabel(
              `Part ${idx + 1}/${sentences.length} • ${formatSeconds(audio.currentTime)} / ${formatSeconds(audio.duration)}`
            );
          };
          audio.onended = () => {
            if (!proQueueActiveRef.current) return;
            void speakProSentence(idx + 1);
          };
          audio.onplay = () => setStatus("playing");
          audio.onpause = () => {
            if (audio.currentTime > 0 && audio.currentTime < (audio.duration || 0)) {
              setStatus("paused");
            }
          };

          await audio.play();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Audio playback error");
          proQueueActiveRef.current = false;
          setStatus("idle");
        }
      },
      [speakBrowserSentence]
    );

    const startQueuedPlayback = useCallback(
      (startIdx: number) => {
        if (sentencesRef.current.length <= startIdx) return;
        turnStartedSpeakingRef.current = true;
        if (prefsRef.current.provider === "browser") {
          if (!browserActiveRef.current) {
            speakBrowserSentence(startIdx);
          }
        } else {
          if (!proQueueActiveRef.current) {
            void speakProSentence(startIdx);
          }
        }
      },
      [speakBrowserSentence, speakProSentence]
    );

    const enqueueStreamSentence = useCallback(
      (rawSentence: string) => {
        const clean = cleanSpeechText(rawSentence);
        if (!clean) return;
        const nextIdx = sentencesRef.current.length;
        sentencesRef.current.push(clean);
        setActiveLabel("Aura Live Voice");

        // Wait ~950ms before speaking the very first sentence of a turn so
        // mid-turn search/tool calls (which emit reset=true) don't interrupt speech.
        if (!turnStartedSpeakingRef.current) {
          if (!startDelayTimerRef.current) {
            setStatus("loading");
            setProgressLabel("Preparing voice...");
            startDelayTimerRef.current = setTimeout(() => {
              startDelayTimerRef.current = null;
              startQueuedPlayback(0);
            }, 950);
          }
          return;
        }

        if (prefsRef.current.provider === "browser") {
          if (!browserActiveRef.current) {
            speakBrowserSentence(nextIdx);
          } else {
            setProgressLabel(
              `Part ${sentenceIdxRef.current + 1} / ${sentencesRef.current.length}`
            );
          }
        } else {
          if (!proQueueActiveRef.current) {
            void speakProSentence(nextIdx);
          }
        }
      },
      [speakBrowserSentence, speakProSentence, startQueuedPlayback]
    );

    const feedStreamDelta = useCallback(
      (delta: string, reset?: boolean) => {
        // In Natural conversational mode, wait for the complete reply so the AI
        // can reconstruct bullets/headers into smooth spoken prose.
        if (prefsRef.current.conversational) {
          return;
        }
        if (reset) {
          stopAll();
          streamingTurnActiveRef.current = true;
          streamBufferRef.current = delta;
          return;
        }
        if (!streamingTurnActiveRef.current) {
          stopAll();
          streamingTurnActiveRef.current = true;
        }
        streamBufferRef.current += delta;

        // Flush any completed sentence immediately so voice starts on the first sentence
        while (true) {
          const match = streamBufferRef.current.match(
            /^([\s\S]{15,}?[.!?](?:["')\]]*)?(?:\s+|\n+)|[\s\S]{25,}?\n+)/
          );
          if (!match) break;
          const chunk = match[1];
          streamBufferRef.current = streamBufferRef.current.slice(chunk.length);
          enqueueStreamSentence(chunk);
        }
      },
      [enqueueStreamSentence, stopAll]
    );

    const flushStream = useCallback(
      (fallbackText?: string) => {
        if (prefsRef.current.conversational) {
          if (fallbackText) {
            void speakText(fallbackText, "Aura Briefing");
          }
          return;
        }
        streamingTurnActiveRef.current = false;
        const leftover = streamBufferRef.current.trim();
        streamBufferRef.current = "";
        if (leftover) {
          enqueueStreamSentence(leftover);
        } else if (sentencesRef.current.length === 0 && fallbackText) {
          void speakText(fallbackText, "Aura Reply");
          return;
        }
        // Turn finished — if still waiting on the initial grace timer, start immediately
        if (startDelayTimerRef.current) {
          clearTimeout(startDelayTimerRef.current);
          startDelayTimerRef.current = null;
          startQueuedPlayback(0);
        }
      },
      [enqueueStreamSentence, speakText, startQueuedPlayback]
    );

    useImperativeHandle(
      ref,
      () => ({
        speak: (text: string, label?: string) => {
          void speakText(text, label);
        },
        feedStreamDelta,
        flushStream,
        stop: stopAll,
      }),
      [feedStreamDelta, flushStream, speakText, stopAll]
    );

    const handleTogglePlayPause = () => {
      if (prefs.provider !== "browser" && audioRef.current) {
        if (audioRef.current.paused) {
          void audioRef.current.play();
        } else {
          audioRef.current.pause();
        }
        return;
      }

      // Browser TTS
      if (status === "playing") {
        browserActiveRef.current = false;
        window.speechSynthesis.cancel();
        setStatus("paused");
      } else if (status === "paused" && sentencesRef.current.length > 0) {
        speakBrowserSentence(sentenceIdxRef.current);
      }
    };

    const handleRewind = () => {
      if (prefs.provider !== "browser" && audioRef.current) {
        audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10);
        return;
      }
      if (sentencesRef.current.length > 0) {
        speakBrowserSentence(Math.max(0, sentenceIdxRef.current - 1));
      }
    };

    const handleForward = () => {
      if (prefs.provider !== "browser" && audioRef.current) {
        const dur = audioRef.current.duration || 0;
        audioRef.current.currentTime = Math.min(dur, audioRef.current.currentTime + 10);
        return;
      }
      if (sentencesRef.current.length > 0) {
        speakBrowserSentence(
          Math.min(sentencesRef.current.length - 1, sentenceIdxRef.current + 1)
        );
      }
    };

    const cycleSpeed = () => {
      const idx = SPEEDS.indexOf(prefs.rate);
      const next = SPEEDS[(idx + 1) % SPEEDS.length];
      updatePrefs({ rate: next });
    };

    const activeProviderInfo = providers.find((p) => p.id === prefs.provider);

    return (
      <div className="relative border-t border-white/10 bg-[#0b101d] px-3 py-2">
        {/* Main Voice Transport Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
            <button
              type="button"
              onClick={handleRewind}
              disabled={status === "idle" || status === "loading"}
              title={prefs.provider === "browser" ? "Previous sentence" : "Rewind 10s"}
              className="rounded-md border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-35"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleTogglePlayPause}
              disabled={status === "idle" || status === "loading"}
              title={status === "playing" ? "Pause voice" : "Resume voice"}
              className="rounded-md bg-indigo-500 p-1.5 text-white hover:bg-indigo-400 disabled:opacity-35"
            >
              {status === "loading" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : status === "playing" ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={handleForward}
              disabled={status === "idle" || status === "loading"}
              title={prefs.provider === "browser" ? "Next sentence" : "Forward 10s"}
              className="rounded-md border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-35"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={stopAll}
              disabled={status === "idle"}
              title="Stop voice"
              className="rounded-md border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-35"
            >
              <Square className="h-3.5 w-3.5" />
            </button>

            <div className="ml-1 hidden min-w-0 sm:block">
              <div className="truncate text-[11px] font-medium text-slate-200">
                {status === "idle"
                  ? `Voice Ready (${activeProviderInfo?.label || "Browser Neural"})`
                  : `${activeLabel} • ${progressLabel}`}
              </div>
              {status !== "idle" && (
                <div className="mt-1 h-1 w-32 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-indigo-400 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                updatePrefs({ conversational: !prefs.conversational })
              }
              title={
                prefs.conversational
                  ? "Natural mode: rewrites bullets & headers into conversational speech (click for Instant streaming)"
                  : "Instant mode: speaks sentence-by-sentence while streaming (click for Natural rewrite)"
              }
              className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                prefs.conversational
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              {prefs.conversational ? "Natural" : "Instant"}
            </button>
            <button
              type="button"
              onClick={cycleSpeed}
              title="Change playback speed"
              className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-semibold text-slate-300 hover:bg-white/10 hover:text-white"
            >
              {prefs.rate}x
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                settingsOpen
                  ? "border-cyan-500/40 bg-cyan-500/20 text-cyan-200"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              Voices
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-1.5 text-[11px] text-amber-300">{error}</div>
        )}

        {/* Voice Suite & Voice Picker Popover */}
        {settingsOpen && (
          <div className="mt-2 space-y-3 rounded-xl border border-white/15 bg-[#0f1629] p-3 text-xs shadow-xl">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">
                Voice Suite &amp; Quality Settings
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded p-0.5 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Provider Selector Cards */}
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {providers.map((p) => {
                const selected = prefs.provider === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      const defaultVoice =
                        p.id === "browser"
                          ? browserVoices[0]?.voiceURI || ""
                          : p.voices[0]?.id || "";
                      updatePrefs({ provider: p.id, voiceId: defaultVoice });
                    }}
                    className={`flex items-start justify-between gap-2 rounded-lg border p-2 text-left transition ${
                      selected
                        ? "border-indigo-500/60 bg-indigo-500/15 text-white"
                        : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">{p.label}</div>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        {p.tier === "free"
                          ? "Free built-in"
                          : p.configured
                            ? "Pro suite ready"
                            : `Add ${p.envKey} in .env.local`}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                        p.configured
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {p.tier === "free" ? "FREE" : p.configured ? "READY" : "SETUP"}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Voice Dropdown for Selected Provider */}
            {prefs.provider === "browser" ? (
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  Free Voice (tip: pick &quot;Natural&quot;, &quot;Online&quot;, or &quot;Google&quot; voices for highest quality)
                </label>
                <select
                  value={prefs.voiceId}
                  onChange={(e) => updatePrefs({ voiceId: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                >
                  {browserVoices.length === 0 && (
                    <option value="">System Default Voice</option>
                  )}
                  {browserVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              activeProviderInfo && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] text-slate-400">
                      {activeProviderInfo.label} Voice
                    </label>
                    <a
                      href={activeProviderInfo.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-[10px] text-cyan-300 hover:underline"
                    >
                      Get API key <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                  <select
                    value={prefs.voiceId}
                    onChange={(e) => updatePrefs({ voiceId: e.target.value })}
                    className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                  >
                    {activeProviderInfo.voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                        {v.accent ? ` — ${v.accent}` : ""}
                      </option>
                    ))}
                  </select>
                  {!activeProviderInfo.configured && (
                    <p className="text-[10px] text-amber-300">
                      Set <code className="text-white">{activeProviderInfo.envKey}</code> in{" "}
                      <code className="text-white">C:\AGTEST\.env.local</code> and restart Aura to activate this pro voice suite.
                    </p>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>
    );
  }
);
