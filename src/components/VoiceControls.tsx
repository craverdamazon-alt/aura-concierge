"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Volume2, VolumeX } from "lucide-react";

interface VoiceControlsProps {
  onTranscript: (text: string) => void;
  speakResponses: boolean;
  onToggleSpeak: () => void;
  disabled?: boolean;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionResultEvent {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

export function VoiceControls({
  onTranscript,
  speakResponses,
  onToggleSpeak,
  disabled,
}: VoiceControlsProps) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (Ctor) {
      setSupported(true);
    }
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const toggleListening = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      setInterim("");
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = "en-US";

    rec.onresult = (event) => {
      let finalTranscript = "";
      let interimTranscript = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          finalTranscript += res[0].transcript;
        } else {
          interimTranscript += res[0].transcript;
        }
      }
      setInterim(interimTranscript);
      if (finalTranscript.trim()) {
        setListening(false);
        setInterim("");
        onTranscript(finalTranscript.trim());
      }
    };

    rec.onerror = () => {
      setListening(false);
      setInterim("");
    };

    rec.onend = () => {
      setListening(false);
    };

    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="flex items-center gap-1.5">
      {supported && (
        <button
          type="button"
          disabled={disabled}
          onClick={toggleListening}
          title={listening ? "Stop voice capture" : "Speak to Aura"}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
            listening
              ? "animate-pulse bg-rose-500 text-white shadow-lg shadow-rose-500/30"
              : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
          } disabled:opacity-40`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          {listening && (
            <span className="max-w-32 truncate">
              {interim || "Listening..."}
            </span>
          )}
        </button>
      )}
      <button
        type="button"
        onClick={onToggleSpeak}
        title={speakResponses ? "Mute spoken replies" : "Read replies aloud"}
        className={`rounded-lg border p-2 transition ${
          speakResponses
            ? "border-indigo-500/40 bg-indigo-500/20 text-indigo-300"
            : "border-white/10 bg-white/5 text-slate-400 hover:text-white"
        }`}
      >
        {speakResponses ? (
          <Volume2 className="h-4 w-4" />
        ) : (
          <VolumeX className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}
