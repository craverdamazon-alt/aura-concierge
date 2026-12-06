"use client";

import { useState } from "react";
import { ShieldAlert, Check, X, ExternalLink } from "lucide-react";
import type { ApprovalRecord } from "@/lib/types";

interface ApprovalBannerProps {
  approvals: ApprovalRecord[];
  onResolve: (id: string, approved: boolean, note?: string) => Promise<void>;
}

export function ApprovalBanner({ approvals, onResolve }: ApprovalBannerProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  if (approvals.length === 0) return null;

  return (
    <div className="space-y-3">
      {approvals.map((approval) => {
        const isBusy = busyId === approval.id;
        return (
          <div
            key={approval.id}
            className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 shadow-lg shadow-amber-950/20 backdrop-blur"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 rounded-lg bg-amber-500/20 p-2 text-amber-300">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                      Approval Required
                    </span>
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                      {approval.actionType}
                    </span>
                  </div>
                  <h4 className="mt-1 text-sm font-semibold text-white">
                    {approval.summary}
                  </h4>
                  <p className="mt-0.5 text-xs text-amber-100/80">
                    {approval.riskReason}
                  </p>
                  {approval.targetUrl && (
                    <a
                      href={approval.targetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span className="max-w-xs truncate">{approval.targetUrl}</span>
                    </a>
                  )}
                </div>
              </div>
            </div>

            {approval.screenshotBase64 && (
              <div className="mt-3 overflow-hidden rounded-lg border border-white/10 bg-black/50">
                <img
                  src={`data:image/jpeg;base64,${approval.screenshotBase64}`}
                  alt="Page state awaiting approval"
                  className="max-h-44 w-full object-contain"
                />
              </div>
            )}

            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                value={notes[approval.id] || ""}
                onChange={(e) =>
                  setNotes((prev) => ({ ...prev, [approval.id]: e.target.value }))
                }
                placeholder="Optional note or correction for Aura..."
                className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white placeholder-slate-400 focus:border-amber-400/60 focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  disabled={isBusy}
                  onClick={async () => {
                    setBusyId(approval.id);
                    try {
                      await onResolve(approval.id, true, notes[approval.id]);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve
                </button>
                <button
                  disabled={isBusy}
                  onClick={async () => {
                    setBusyId(approval.id);
                    try {
                      await onResolve(approval.id, false, notes[approval.id]);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3.5 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                  Reject
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
