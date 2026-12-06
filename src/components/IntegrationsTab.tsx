"use client";

import { useEffect, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plug,
  Plus,
  Trash2,
  XCircle,
} from "lucide-react";

interface McpPresetItem {
  id: string;
  label: string;
  description: string;
  docsUrl: string;
  transport: "stdio" | "sse";
  command?: string;
  args?: string[];
  url?: string;
  envKeys?: string[];
}

interface McpServerItem {
  name: string;
  transport: "stdio" | "sse";
  enabled: boolean;
  command?: string;
  args?: string[];
  url?: string;
}

interface SkillItem {
  name: string;
  description: string;
  source?: "local" | "global";
}

interface TestResult {
  ok: boolean;
  toolNames: string[];
  error?: string;
}

export function IntegrationsTab({
  onRunSkillPrompt,
}: {
  onRunSkillPrompt?: (prompt: string) => void;
}) {
  const [presets, setPresets] = useState<McpPresetItem[]>([]);
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const [error, setError] = useState<string | null>(null);

  // Custom MCP server form
  const [customName, setCustomName] = useState("");
  const [customTransport, setCustomTransport] = useState<"sse" | "stdio">("sse");
  const [customUrl, setCustomUrl] = useState("");
  const [customCmd, setCustomCmd] = useState("npx");
  const [customArgs, setCustomArgs] = useState("");

  // New Skill form
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillBody, setSkillBody] = useState("");

  const applyData = (data: {
    presets?: McpPresetItem[];
    mcp?: { servers?: McpServerItem[] };
    skills?: SkillItem[];
  }) => {
    if (Array.isArray(data.presets)) setPresets(data.presets);
    if (Array.isArray(data.mcp?.servers)) setServers(data.mcp.servers);
    if (Array.isArray(data.skills)) setSkills(data.skills);
  };

  useEffect(() => {
    fetch("/api/integrations")
      .then((r) => r.json())
      .then((d) => applyData(d))
      .catch(() => setError("Failed to load integrations"))
      .finally(() => setLoading(false));
  }, []);

  const postAction = async (body: Record<string, unknown>, key: string) => {
    setBusyKey(key);
    setError(null);
    try {
      const res = await fetch("/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Request failed");
        return null;
      }
      applyData(data);
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
      return null;
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddPreset = async (preset: McpPresetItem) => {
    await postAction(
      {
        action: "upsert_mcp",
        name: preset.id,
        transport: preset.transport,
        command: preset.command,
        args: preset.args,
        url: preset.url,
        enabled: true,
      },
      `preset:${preset.id}`
    );
  };

  const handleTest = async (name: string) => {
    const data = await postAction({ action: "test_mcp", name }, `test:${name}`);
    if (data?.test) {
      setTestResults((prev) => ({ ...prev, [name]: data.test }));
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim()) return;
    const args = customArgs
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const data = await postAction(
      {
        action: "upsert_mcp",
        name: customName.trim(),
        transport: customTransport,
        url: customTransport === "sse" ? customUrl.trim() : undefined,
        command: customTransport === "stdio" ? customCmd.trim() : undefined,
        args: customTransport === "stdio" ? args : undefined,
        enabled: true,
      },
      "custom_mcp"
    );
    if (data) {
      setCustomName("");
      setCustomUrl("");
      setCustomArgs("");
    }
  };

  const handleAddSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim() || !skillDesc.trim() || !skillBody.trim()) return;
    const data = await postAction(
      {
        action: "save_skill",
        name: skillName.trim(),
        description: skillDesc.trim(),
        body: skillBody.trim(),
      },
      "save_skill"
    );
    if (data) {
      setSkillName("");
      setSkillDesc("");
      setSkillBody("");
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading integrations...
      </div>
    );
  }

  const configuredNames = new Set(servers.map((s) => s.name));

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Quick MCP Presets */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Plug className="h-3.5 w-3.5 text-cyan-400" />
          1-Click MCP Integrations (Gmail, Drive, Calendar &amp; more)
        </div>
        <p className="text-[11px] text-slate-400">
          Add an MCP server to <code className="text-indigo-300">mcp.json</code>. Aura automatically loads enabled MCP tools on every turn.
        </p>

        <div className="space-y-2">
          {presets.map((preset) => {
            const added = configuredNames.has(preset.id);
            const busy = busyKey === `preset:${preset.id}`;
            return (
              <div
                key={preset.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-white">
                      {preset.label}
                    </span>
                    <a
                      href={preset.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-[10px] text-cyan-300 hover:underline"
                    >
                      setup docs <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {preset.description}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={added || busy}
                  onClick={() => handleAddPreset(preset)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    added
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-50"
                  }`}
                >
                  {added ? "Added" : busy ? "Adding..." : "+ Add"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Configured MCP Servers */}
      <div className="space-y-2.5 border-t border-white/10 pt-4">
        <h3 className="text-xs font-semibold text-white">
          Configured MCP Servers ({servers.length})
        </h3>
        {servers.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No MCP servers configured yet. Click "+ Add" above or add a custom server below.
          </p>
        ) : (
          <div className="space-y-2">
            {servers.map((srv) => {
              const test = testResults[srv.name];
              return (
                <div
                  key={srv.name}
                  className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white">
                          {srv.name}
                        </span>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                          {srv.transport}
                        </span>
                      </div>
                      <p className="truncate text-[10px] text-slate-400">
                        {srv.transport === "sse"
                          ? srv.url
                          : `${srv.command} ${(srv.args || []).join(" ")}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyKey === `test:${srv.name}`}
                        onClick={() => handleTest(srv.name)}
                        className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
                      >
                        {busyKey === `test:${srv.name}` ? "Testing..." : "Test"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          postAction(
                            {
                              action: "toggle_mcp",
                              name: srv.name,
                              enabled: !srv.enabled,
                            },
                            `toggle:${srv.name}`
                          )
                        }
                        className={`rounded-md px-2 py-1 text-[10px] font-semibold ${
                          srv.enabled
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-700/60 text-slate-400"
                        }`}
                      >
                        {srv.enabled ? "ON" : "OFF"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          postAction(
                            { action: "delete_mcp", name: srv.name },
                            `del:${srv.name}`
                          )
                        }
                        className="rounded-md p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                        title="Remove server"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {test && (
                    <div
                      className={`flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
                        test.ok
                          ? "bg-emerald-500/10 text-emerald-200"
                          : "bg-rose-500/10 text-rose-200"
                      }`}
                    >
                      {test.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        {test.ok
                          ? `Connected! ${test.toolNames.length} tools: ${test.toolNames.slice(0, 5).join(", ")}${test.toolNames.length > 5 ? "..." : ""}`
                          : test.error || "Connection failed"}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Custom MCP Server Form */}
        <form
          onSubmit={handleAddCustom}
          className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3"
        >
          <div className="text-[11px] font-semibold text-slate-300">
            Add Custom MCP Server
          </div>
          <div className="flex gap-2">
            <input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Name (e.g. notion)"
              className="flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
            />
            <select
              value={customTransport}
              onChange={(e) =>
                setCustomTransport(e.target.value as "sse" | "stdio")
              }
              className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-white"
            >
              <option value="sse">SSE URL</option>
              <option value="stdio">Stdio CLI</option>
            </select>
          </div>
          {customTransport === "sse" ? (
            <input
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="http://localhost:8931/sse"
              className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
            />
          ) : (
            <div className="flex gap-2">
              <input
                value={customCmd}
                onChange={(e) => setCustomCmd(e.target.value)}
                placeholder="npx"
                className="w-24 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                value={customArgs}
                onChange={(e) => setCustomArgs(e.target.value)}
                placeholder="-y @modelcontextprotocol/server-..."
                className="flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={busyKey === "custom_mcp" || !customName.trim()}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Save MCP Server
          </button>
        </form>
      </div>

      {/* On-Demand Skills */}
      <div className="space-y-2.5 border-t border-white/10 pt-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <BookOpen className="h-3.5 w-3.5 text-amber-400" />
          On-Demand Skills ({skills.length})
        </div>
        <div className="space-y-2">
          {skills.map((skill) => (
            <div
              key={skill.name}
              className="flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-white">
                  <span>{skill.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium uppercase ${
                      skill.source === "global"
                        ? "bg-cyan-500/15 text-cyan-300"
                        : "bg-white/10 text-slate-400"
                    }`}
                  >
                    {skill.source === "global" ? "~/.agents/skills" : "local"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  {skill.description}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {onRunSkillPrompt && (
                  <button
                    type="button"
                    onClick={() =>
                      onRunSkillPrompt(
                        `Use the "${skill.name}" skill to help me right now.`
                      )
                    }
                    className="rounded-md bg-amber-500/20 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30"
                  >
                    Run
                  </button>
                )}
                {skill.source !== "global" && (
                  <button
                    type="button"
                    onClick={() =>
                      postAction(
                        { action: "delete_skill", name: skill.name },
                        `del_skill:${skill.name}`
                      )
                    }
                    className="rounded-md p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    title="Delete skill"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={handleAddSkill}
          className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3"
        >
          <div className="text-[11px] font-semibold text-slate-300">
            Create New Skill Playbook
          </div>
          <input
            value={skillName}
            onChange={(e) => setSkillName(e.target.value)}
            placeholder="Skill name (e.g. travel-planner)"
            className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
          <input
            value={skillDesc}
            onChange={(e) => setSkillDesc(e.target.value)}
            placeholder="Short description of when Aura should use this skill"
            className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
          <textarea
            rows={3}
            value={skillBody}
            onChange={(e) => setSkillBody(e.target.value)}
            placeholder="Step-by-step markdown instructions for Aura..."
            className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={
              busyKey === "save_skill" ||
              !skillName.trim() ||
              !skillDesc.trim() ||
              !skillBody.trim()
            }
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Skill
          </button>
        </form>
      </div>
    </div>
  );
}
