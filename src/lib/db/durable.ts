import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readConfigEnv } from "@/lib/config";
import { getDb } from "./index";

export type DurableRunStatus =
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed";

export interface DurableRunRecord {
  runId: string;
  sessionId: string;
  taskId: string;
  traceId: string;
  status: DurableRunStatus;
  resumeToken: string | null;
  checkpointJson: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DurableStepRecord {
  id: string;
  runId: string;
  idempotencyKey: string;
  stepName: string;
  status: "completed" | "failed";
  resultJson: string | null;
  createdAt: string;
}

const initializedDurableDbs = new WeakSet<object>();

function ensureDurableSchema(): void {
  const db = getDb();
  if (initializedDurableDbs.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS durable_runs (
      run_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      trace_id TEXT NOT NULL,
      status TEXT NOT NULL,
      resume_token TEXT,
      checkpoint_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_durable_runs_task
      ON durable_runs(task_id, updated_at);

    CREATE TABLE IF NOT EXISTS durable_steps (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      step_name TEXT NOT NULL,
      status TEXT NOT NULL,
      result_json TEXT,
      created_at TEXT NOT NULL
    );
  `);
  initializedDurableDbs.add(db);
}

export function resetDurableSchemaFlag(): void {
  // Handled automatically per DatabaseSync instance via WeakSet
}

function getHmacSecret(): string {
  const configured = readConfigEnv("CONCIERGE_WEBHOOK_SECRET");
  if (configured && configured.length >= 16) return configured;

  const keyFile = path.resolve(process.cwd(), ".concierge-data", "hmac.key");
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, generated, "utf8");
    return generated;
  } catch {
    return "aura-ephemeral-local-hmac-fallback-key";
  }
}

export function signApprovalResumeToken(params: {
  approvalId: string;
  taskId: string;
  sessionId: string;
  issuedAt?: number;
}): string {
  const issuedAt = params.issuedAt ?? Date.now();
  const payload = `${params.approvalId}.${params.taskId}.${params.sessionId}.${issuedAt}`;
  const sig = crypto
    .createHmac("sha256", getHmacSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyApprovalResumeToken(
  token: string,
  expectedApprovalId?: string
): {
  valid: boolean;
  approvalId?: string;
  taskId?: string;
  sessionId?: string;
  issuedAt?: number;
} {
  const parts = token.split(".");
  if (parts.length !== 5) return { valid: false };
  const [approvalId, taskId, sessionId, issuedAtStr, providedSig] = parts;
  if (expectedApprovalId && approvalId !== expectedApprovalId) {
    return { valid: false };
  }

  const payload = `${approvalId}.${taskId}.${sessionId}.${issuedAtStr}`;
  const expectedSig = crypto
    .createHmac("sha256", getHmacSecret())
    .update(payload)
    .digest("hex");

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false };
  }

  return {
    valid: true,
    approvalId,
    taskId,
    sessionId,
    issuedAt: Number(issuedAtStr),
  };
}

export function createDurableRun(params: {
  sessionId: string;
  taskId: string;
  traceId: string;
  checkpoint?: Record<string, unknown>;
}): DurableRunRecord {
  ensureDurableSchema();
  const db = getDb();
  const now = new Date().toISOString();
  const runId = crypto.randomUUID();
  const checkpointJson = params.checkpoint
    ? JSON.stringify(params.checkpoint)
    : null;

  db.prepare(
    `INSERT INTO durable_runs
       (run_id, session_id, task_id, trace_id, status, resume_token, checkpoint_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'running', NULL, ?, ?, ?)`
  ).run(runId, params.sessionId, params.taskId, params.traceId, checkpointJson, now, now);

  return {
    runId,
    sessionId: params.sessionId,
    taskId: params.taskId,
    traceId: params.traceId,
    status: "running",
    resumeToken: null,
    checkpointJson,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateDurableRun(
  runId: string,
  patch: {
    status?: DurableRunStatus;
    resumeToken?: string | null;
    checkpoint?: Record<string, unknown>;
  }
): void {
  ensureDurableSchema();
  const db = getDb();
  const now = new Date().toISOString();
  const row = db
    .prepare(`SELECT status, resume_token, checkpoint_json FROM durable_runs WHERE run_id = ?`)
    .get(runId) as Record<string, unknown> | undefined;
  if (!row) return;

  const nextStatus = patch.status ?? String(row.status);
  const nextToken =
    patch.resumeToken !== undefined
      ? patch.resumeToken
      : (row.resume_token as string | null);
  const nextCheckpoint =
    patch.checkpoint !== undefined
      ? JSON.stringify(patch.checkpoint)
      : (row.checkpoint_json as string | null);

  db.prepare(
    `UPDATE durable_runs
     SET status = ?, resume_token = ?, checkpoint_json = ?, updated_at = ?
     WHERE run_id = ?`
  ).run(nextStatus, nextToken, nextCheckpoint, now, runId);
}

export function suspendDurableRunForApproval(params: {
  taskId: string;
  approvalId: string;
  sessionId: string;
  summary: string;
}): string {
  ensureDurableSchema();
  const db = getDb();
  const token = signApprovalResumeToken({
    approvalId: params.approvalId,
    taskId: params.taskId,
    sessionId: params.sessionId,
  });
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE durable_runs
     SET status = 'awaiting_approval',
         resume_token = ?,
         checkpoint_json = ?,
         updated_at = ?
     WHERE task_id = ?`
  ).run(
    token,
    JSON.stringify({ approvalId: params.approvalId, summary: params.summary }),
    now,
    params.taskId
  );
  return token;
}

export function recordIdempotentStep(params: {
  runId: string;
  idempotencyKey: string;
  stepName: string;
  status: "completed" | "failed";
  result?: unknown;
}): { duplicate: boolean; existingResultJson?: string | null } {
  ensureDurableSchema();
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT result_json FROM durable_steps WHERE idempotency_key = ?`
    )
    .get(params.idempotencyKey) as { result_json?: string | null } | undefined;

  if (existing) {
    return { duplicate: true, existingResultJson: existing.result_json ?? null };
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO durable_steps (id, run_id, idempotency_key, step_name, status, result_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.runId,
    params.idempotencyKey,
    params.stepName,
    params.status,
    params.result !== undefined ? JSON.stringify(params.result) : null,
    now
  );
  return { duplicate: false };
}

export function getDurableRunByTask(taskId: string): DurableRunRecord | null {
  ensureDurableSchema();
  const db = getDb();
  const r = db
    .prepare(
      `SELECT * FROM durable_runs WHERE task_id = ? ORDER BY updated_at DESC LIMIT 1`
    )
    .get(taskId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    runId: String(r.run_id),
    sessionId: String(r.session_id),
    taskId: String(r.task_id),
    traceId: String(r.trace_id),
    status: String(r.status) as DurableRunStatus,
    resumeToken: (r.resume_token as string | null) ?? null,
    checkpointJson: (r.checkpoint_json as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
