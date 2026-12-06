"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ShieldCheck,
  Lock,
  Unlock,
  Plus,
  Trash2,
  Copy,
  Check,
  Eye,
  EyeOff,
  Wand2,
  KeyRound,
} from "lucide-react";

export interface VaultEntryMeta {
  id: string;
  label: string;
  domain: string;
  username: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultClientStatus {
  initialized: boolean;
  unlocked: boolean;
  autoLockAt: string | null;
  entryCount: number;
  entries: VaultEntryMeta[];
}

interface VaultTabProps {
  onStatusChange?: (status: {
    initialized: boolean;
    unlocked: boolean;
    entryCount: number;
  }) => void;
}

export function VaultTab({ onStatusChange }: VaultTabProps) {
  const [vault, setVault] = useState<VaultClientStatus | null>(null);
  const [masterPwd, setMasterPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Add entry form
  const [label, setLabel] = useState("");
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [showNewPwd, setShowNewPwd] = useState(false);

  // Revealed / copied tracking
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadVault = useCallback(async () => {
    try {
      const res = await fetch("/api/vault");
      const data = await res.json();
      if (res.ok && data.vault) {
        setVault(data.vault);
        onStatusChange?.({
          initialized: data.vault.initialized,
          unlocked: data.vault.unlocked,
          entryCount: data.vault.entryCount,
        });
      }
    } catch {
      // ignore
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadVault();
  }, [loadVault]);

  const handleInit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (masterPwd.length < 10) {
      setError("Use a strong Master Password (at least 10 characters or a 4–5 word passphrase).");
      return;
    }
    if (masterPwd !== confirmPwd) {
      setError("Master passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "init", masterPassword: masterPwd }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to initialize vault");
        return;
      }
      setMasterPwd("");
      setConfirmPwd("");
      setVault(data.vault);
      onStatusChange?.(data.vault);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unlock", masterPassword: masterPwd }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Wrong master password");
        return;
      }
      setMasterPwd("");
      setVault(data.vault);
      onStatusChange?.(data.vault);
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    setBusy(true);
    setRevealed({});
    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lock" }),
      });
      const data = await res.json();
      if (res.ok && data.vault) {
        setVault(data.vault);
        onStatusChange?.(data.vault);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async () => {
    const res = await fetch("/api/vault", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "generate_password", length: 20 }),
    });
    const data = await res.json();
    if (res.ok && data.password) {
      setPassword(data.password);
      setShowNewPwd(true);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !domain.trim() || !password) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          label: label.trim(),
          domain: domain.trim(),
          username: username.trim(),
          password,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not save entry");
        return;
      }
      setLabel("");
      setDomain("");
      setUsername("");
      setPassword("");
      setNotes("");
      setShowNewPwd(false);
      setVault(data.vault);
      onStatusChange?.(data.vault);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyPassword = async (id: string) => {
    try {
      let secret = revealed[id];
      if (!secret) {
        const res = await fetch(`/api/vault/${id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reveal" }),
        });
        const data = await res.json();
        if (!res.ok || !data.password) return;
        secret = data.password;
      }
      await navigator.clipboard.writeText(secret);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const handleToggleReveal = async (id: string) => {
    if (revealed[id]) {
      setRevealed((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      return;
    }
    const res = await fetch(`/api/vault/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reveal" }),
    });
    const data = await res.json();
    if (res.ok && data.password) {
      setRevealed((prev) => ({ ...prev, [id]: data.password }));
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/vault/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (res.ok && data.vault) {
      setVault(data.vault);
      onStatusChange?.(data.vault);
    }
  };

  if (!vault) {
    return (
      <p className="py-8 text-center text-xs text-slate-500">
        Loading vault status...
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3 text-[11px] leading-relaxed text-emerald-100/90">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
          <ShieldCheck className="h-4 w-4" />
          AES-256-GCM + scrypt Zero-Exposure Vault
        </div>
        <p className="mt-1 text-slate-300">
          Encrypted locally in <code className="text-emerald-300">.concierge-data/vault.enc</code>.
          SiliconFlow &amp; Gemini never see your passwords — Aura can only autofill
          matching HTTPS domains after your explicit approval.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {!vault.initialized ? (
        <form
          onSubmit={handleInit}
          className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <KeyRound className="h-4 w-4 text-indigo-400" />
            Create Your Master Password
          </div>
          <p className="text-[11px] text-slate-400">
            Choose a memorable 4–5 word passphrase (10+ characters). It cannot be
            recovered if lost — never store it in plain text.
          </p>
          <input
            type="password"
            value={masterPwd}
            onChange={(e) => setMasterPwd(e.target.value)}
            placeholder="Master password (min 10 chars)"
            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
          />
          <input
            type="password"
            value={confirmPwd}
            onChange={(e) => setConfirmPwd(e.target.value)}
            placeholder="Confirm master password"
            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !masterPwd}
            className="w-full rounded-lg bg-indigo-500 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
          >
            {busy ? "Deriving scrypt key..." : "Create Encrypted Vault"}
          </button>
        </form>
      ) : !vault.unlocked ? (
        <form
          onSubmit={handleUnlock}
          className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Lock className="h-4 w-4 text-amber-400" />
            Vault is Locked
          </div>
          <p className="text-[11px] text-slate-400">
            Enter your Master Password to unlock for 15 minutes (auto-wipes RAM key
            on timeout).
          </p>
          <input
            type="password"
            value={masterPwd}
            onChange={(e) => setMasterPwd(e.target.value)}
            placeholder="Enter Master Password"
            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !masterPwd}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
          >
            <Unlock className="h-3.5 w-3.5" />
            {busy ? "Unlocking..." : "Unlock Vault"}
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          {/* Unlocked Header Bar */}
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
            <div>
              <span className="font-semibold text-emerald-300">Vault Unlocked</span>
              {vault.autoLockAt && (
                <p className="text-[10px] text-emerald-100/70">
                  Auto-locks at{" "}
                  {new Date(vault.autoLockAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleLock}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              <Lock className="h-3 w-3" />
              Lock Now
            </button>
          </div>

          {/* Add Credential Form */}
          <form
            onSubmit={handleAdd}
            className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3.5"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Add Credential
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Label (e.g. RustDesk)"
                className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
              />
              <input
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="Domain (e.g. opentable.com)"
                className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
              />
            </div>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username / Email (optional)"
              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              <input
                type={showNewPwd ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNewPwd((v) => !v)}
                title="Show / hide password"
                className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:text-white"
              >
                {showNewPwd ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={handleGenerate}
                title="Generate strong 20-char password"
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-2 py-1.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
              >
                <Wand2 className="h-3 w-3" />
                Gen
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Notes (optional, e.g. Tailscale IP)"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-400/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !label.trim() || !domain.trim() || !password}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Save
              </button>
            </div>
          </form>

          {/* Saved Entries */}
          <div className="space-y-2">
            {vault.entries.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No credentials saved yet. Add your RustDesk or website logins above!
              </p>
            ) : (
              vault.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white">
                        {entry.label}
                      </p>
                      <p className="text-[11px] text-indigo-300/90">
                        {entry.domain}
                        {entry.username ? ` • ${entry.username}` : ""}
                      </p>
                      {entry.notes && (
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {entry.notes}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(entry.id)}
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {revealed[entry.id] && (
                    <div className="rounded-lg bg-black/50 px-2.5 py-1.5 font-mono text-xs text-amber-200 break-all">
                      {revealed[entry.id]}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleCopyPassword(entry.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                    >
                      {copiedId === entry.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy Password
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleReveal(entry.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      {revealed[entry.id] ? (
                        <>
                          <EyeOff className="h-3 w-3" />
                          Hide
                        </>
                      ) : (
                        <>
                          <Eye className="h-3 w-3" />
                          Reveal
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
