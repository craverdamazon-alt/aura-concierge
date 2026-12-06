"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Palette,
  Sparkles,
  FolderOpen,
  ExternalLink,
  RefreshCw,
  FileText,
  Folder,
} from "lucide-react";

interface ArtCraftApp {
  id: string;
  name: string;
  category: string;
  role: string;
  formats: string[];
  cliPath: string | null;
  guiPath: string | null;
  installed: boolean;
}

interface WorkspaceEntry {
  relativePath: string;
  isDir: boolean;
  sizeBytes: number;
  modifiedAt: string;
}

interface ArtCraftTabProps {
  onSendPrompt: (prompt: string) => void;
}

const PROJECT_BLUEPRINTS = [
  {
    title: "Brainstorm a Multi-App ArtCraft Project",
    prompt:
      "Look at all the ArtCraft apps installed on my PC using artcraft_list_apps, and suggest 3 creative, practical multi-app projects I could build that chain multiple ArtCraft apps together (explain which apps connect and what you can automate via their CLIs).",
  },
  {
    title: "Build a Full Proposal + Slides + PDF Packet",
    prompt:
      "Let's test a multi-app ArtCraft workflow in a new workspace folder called 'demo-pitch': write a concise Markdown project brief, convert it to DOCX and PDF using WordCraft CLI, create a 3-slide DeckCraft presentation, and combine the PDF outputs with PdfCraft CLI!",
  },
  {
    title: "Design Brand Kit (SVG + Photo + Spec Sheet)",
    prompt:
      "Suggest and scaffold a brand kit project in my ArtCraft workspace combining VectorCraft (clean SVG logo/icon), PhotoCraft (social banner conversion), DesignCraft/WordCraft (brand guide), and PdfCraft (final print-ready PDF).",
  },
];

export function ArtCraftTab({ onSendPrompt }: ArtCraftTabProps) {
  const [workspace, setWorkspace] = useState("");
  const [apps, setApps] = useState<ArtCraftApp[]>([]);
  const [files, setFiles] = useState<WorkspaceEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [launchingId, setLaunchingId] = useState<string | null>(null);

  const loadSuite = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/artcraft");
      const data = await res.json();
      if (res.ok) {
        setWorkspace(data.workspace || "");
        setApps(data.apps || []);
        setFiles(data.files || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSuite();
  }, [loadSuite]);

  const handleOpenApp = async (appId: string) => {
    setLaunchingId(appId);
    try {
      await fetch("/api/artcraft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open_gui", appId }),
      });
    } finally {
      setLaunchingId(null);
    }
  };

  const installedApps = apps.filter((a) => a.installed);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-violet-500/25 bg-violet-950/20 p-3 text-[11px] leading-relaxed">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-violet-300">
            <Palette className="h-4 w-4" />
            ArtCraft Native Suite ({installedApps.length} apps)
          </span>
          <button
            type="button"
            onClick={loadSuite}
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            title="Refresh apps & workspace"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
        <p className="mt-1 text-slate-300">
          Aura orchestrates your installed ArtCraft CLIs natively inside:
        </p>
        <code className="mt-1 block truncate rounded bg-black/40 px-2 py-1 text-[10px] text-indigo-300">
          {workspace || "C:\\AGTEST\\artcraft-projects"}
        </code>
      </div>

      {/* Creative Multi-App Project Starters */}
      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <Sparkles className="h-3.5 w-3.5 text-amber-400" />
          Multi-App Project Starters
        </p>
        {PROJECT_BLUEPRINTS.map((bp) => (
          <button
            key={bp.title}
            type="button"
            onClick={() => onSendPrompt(bp.prompt)}
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-left text-xs font-medium text-slate-200 transition hover:border-violet-400/50 hover:bg-violet-500/10 hover:text-white"
          >
            {bp.title}
          </button>
        ))}
      </div>

      {/* Workspace Files */}
      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <FolderOpen className="h-3.5 w-3.5 text-indigo-400" />
          Workspace Files ({files.length})
        </p>
        {files.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
            No project files yet — pick a starter above or ask Aura in chat/Telegram!
          </p>
        ) : (
          <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-black/30 p-2">
            {files.map((f) => (
              <div
                key={f.relativePath}
                className="flex items-center justify-between gap-2 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-white/5"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  {f.isDir ? (
                    <Folder className="h-3 w-3 shrink-0 text-amber-400" />
                  ) : (
                    <FileText className="h-3 w-3 shrink-0 text-indigo-300" />
                  )}
                  <span className="truncate">{f.relativePath}</span>
                </span>
                {!f.isDir && (
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {(f.sizeBytes / 1024).toFixed(1)} KB
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Installed ArtCraft Apps Grid */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Installed Apps ({installedApps.length})
        </p>
        <div className="grid grid-cols-1 gap-1.5">
          {installedApps.map((app) => (
            <div
              key={app.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-white">
                    {app.name}
                  </span>
                  {app.cliPath && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                      CLI
                    </span>
                  )}
                </div>
                <p className="truncate text-[10px] text-slate-400">{app.role}</p>
              </div>
              {app.guiPath && (
                <button
                  type="button"
                  disabled={launchingId === app.id}
                  onClick={() => handleOpenApp(app.id)}
                  title={`Launch ${app.name} on PC desktop`}
                  className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40"
                >
                  <ExternalLink className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
