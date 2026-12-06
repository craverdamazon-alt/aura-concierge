import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  ApprovalRecord,
  ApprovalStatus,
  ChannelType,
  MemoryRecord,
  MessageRecord,
  MessageRole,
  SessionRecord,
  TaskRecord,
  TaskStatus,
  TaskStepKind,
  TaskStepRecord,
  WatcherLastStatus,
  WatcherNotifyChannel,
  WatcherRecord,
  WatcherSessionMode,
} from "../types";

const SCHEMA_VERSION = 3;

declare global {
  var __conciergeDb: DatabaseSync | undefined;
  var __conciergeDbPath: string | undefined;
  var __conciergeDbSchemaVersion: number | undefined;
}

function resolveDbPath(): string {
  const configured = process.env.CONCIERGE_DB_PATH || ".concierge-data/concierge.db";
  if (configured === ":memory:") return configured;
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      channel TEXT NOT NULL,
      external_chat_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_channel_ext
      ON sessions(channel, external_chat_id);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      channel TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session_created
      ON messages(session_id, created_at);

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      goal TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_session_created
      ON tasks(session_id, created_at);

    CREATE TABLE IF NOT EXISTS task_steps (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      step_number INTEGER NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      detail TEXT,
      tool_name TEXT,
      screenshot_base64 TEXT,
      page_url TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_task_steps_task_num
      ON task_steps(task_id, step_number);

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      risk_reason TEXT NOT NULL,
      target_url TEXT,
      payload_json TEXT,
      screenshot_base64 TEXT,
      status TEXT NOT NULL,
      resolution_note TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_approvals_status
      ON approvals(status, created_at);

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS watchers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      interval_minutes INTEGER NOT NULL,
      daily_time TEXT,
      only_alert_if TEXT,
      notify_channel TEXT NOT NULL,
      notify_chat_id TEXT,
      session_mode TEXT NOT NULL DEFAULT 'reuse',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT NOT NULL,
      last_status TEXT NOT NULL DEFAULT 'idle',
      last_summary TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_watchers_next_run
      ON watchers(enabled, next_run_at);
  `);

  // Safe migration for existing databases lacking watchers.session_mode
  const watcherCols = db
    .prepare(`PRAGMA table_info(watchers)`)
    .all() as Array<{ name?: string }>;
  if (!watcherCols.some((c) => c.name === "session_mode")) {
    db.exec(
      `ALTER TABLE watchers ADD COLUMN session_mode TEXT NOT NULL DEFAULT 'reuse'`
    );
  }
}

export function getDb(): DatabaseSync {
  const dbPath = resolveDbPath();
  if (globalThis.__conciergeDb && globalThis.__conciergeDbPath === dbPath) {
    if (globalThis.__conciergeDbSchemaVersion !== SCHEMA_VERSION) {
      initSchema(globalThis.__conciergeDb);
      globalThis.__conciergeDbSchemaVersion = SCHEMA_VERSION;
    }
    return globalThis.__conciergeDb;
  }

  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  initSchema(db);
  globalThis.__conciergeDb = db;
  globalThis.__conciergeDbPath = dbPath;
  globalThis.__conciergeDbSchemaVersion = SCHEMA_VERSION;
  return db;
}

export function resetDbForTests() {
  if (globalThis.__conciergeDb) {
    try {
      globalThis.__conciergeDb.close();
    } catch {
      // ignore close errors
    }
  }
  globalThis.__conciergeDb = undefined;
  globalThis.__conciergeDbPath = undefined;
  globalThis.__conciergeDbSchemaVersion = undefined;
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
}

// ---------- Sessions ----------

function mapSession(row: Record<string, unknown>): SessionRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    channel: row.channel as ChannelType,
    externalChatId: row.external_chat_id ? String(row.external_chat_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listSessions(limit = 30): SessionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, title, channel, external_chat_id, created_at, updated_at
       FROM sessions
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .all(limit) as Record<string, unknown>[];
  return rows.map(mapSession);
}

export function getSession(id: string): SessionRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, title, channel, external_chat_id, created_at, updated_at
       FROM sessions WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapSession(row) : null;
}

export function createSession(params: {
  title?: string;
  channel?: ChannelType;
  externalChatId?: string | null;
}): SessionRecord {
  const db = getDb();
  const id = newId("ses");
  const now = nowIso();
  const title = params.title?.trim() || "New Concierge Request";
  const channel: ChannelType = params.channel ?? "web";
  const externalChatId = params.externalChatId ?? null;

  db.prepare(
    `INSERT INTO sessions (id, title, channel, external_chat_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, title, channel, externalChatId, now, now);

  return {
    id,
    title,
    channel,
    externalChatId,
    createdAt: now,
    updatedAt: now,
  };
}

export function getOrCreateChannelSession(
  channel: ChannelType,
  externalChatId: string,
  defaultTitle?: string
): SessionRecord {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, title, channel, external_chat_id, created_at, updated_at
       FROM sessions
       WHERE channel = ? AND external_chat_id = ?
       ORDER BY updated_at DESC
       LIMIT 1`
    )
    .get(channel, externalChatId) as Record<string, unknown> | undefined;

  if (row) return mapSession(row);

  return createSession({
    title: defaultTitle || `${channel.toUpperCase()} Concierge (${externalChatId})`,
    channel,
    externalChatId,
  });
}

export function updateSessionTitle(id: string, title: string) {
  const db = getDb();
  db.prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`).run(
    title.slice(0, 120),
    nowIso(),
    id
  );
}

export function touchSession(id: string) {
  const db = getDb();
  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(nowIso(), id);
}

// ---------- Messages ----------

function mapMessage(row: Record<string, unknown>): MessageRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    role: row.role as MessageRole,
    channel: row.channel as ChannelType,
    content: String(row.content),
    metadataJson: row.metadata_json ? String(row.metadata_json) : null,
    createdAt: String(row.created_at),
  };
}

export function listMessages(sessionId: string, limit = 200): MessageRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, session_id, role, channel, content, metadata_json, created_at
       FROM messages
       WHERE session_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`
    )
    .all(sessionId, limit) as Record<string, unknown>[];
  return rows.reverse().map(mapMessage);
}

export function addMessage(params: {
  sessionId: string;
  role: MessageRole;
  channel: ChannelType;
  content: string;
  metadata?: Record<string, unknown> | null;
}): MessageRecord {
  const db = getDb();
  const id = newId("msg");
  const now = nowIso();
  const metadataJson = params.metadata ? JSON.stringify(params.metadata) : null;

  db.prepare(
    `INSERT INTO messages (id, session_id, role, channel, content, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, params.sessionId, params.role, params.channel, params.content, metadataJson, now);

  touchSession(params.sessionId);

  return {
    id,
    sessionId: params.sessionId,
    role: params.role,
    channel: params.channel,
    content: params.content,
    metadataJson,
    createdAt: now,
  };
}

// ---------- Tasks & Steps ----------

function mapTask(row: Record<string, unknown>): TaskRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    goal: String(row.goal),
    status: row.status as TaskStatus,
    summary: row.summary ? String(row.summary) : null,
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTaskStep(row: Record<string, unknown>): TaskStepRecord {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    stepNumber: Number(row.step_number),
    kind: row.kind as TaskStepKind,
    title: String(row.title),
    detail: row.detail ? String(row.detail) : null,
    toolName: row.tool_name ? String(row.tool_name) : null,
    screenshotBase64: row.screenshot_base64 ? String(row.screenshot_base64) : null,
    pageUrl: row.page_url ? String(row.page_url) : null,
    createdAt: String(row.created_at),
  };
}

export function createTask(sessionId: string, goal: string): TaskRecord {
  const db = getDb();
  const id = newId("tsk");
  const now = nowIso();
  db.prepare(
    `INSERT INTO tasks (id, session_id, goal, status, summary, error, created_at, updated_at)
     VALUES (?, ?, ?, 'running', NULL, NULL, ?, ?)`
  ).run(id, sessionId, goal, now, now);

  return {
    id,
    sessionId,
    goal,
    status: "running",
    summary: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function getTask(id: string): TaskRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, session_id, goal, status, summary, error, created_at, updated_at
       FROM tasks WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapTask(row) : null;
}

export function listTasks(sessionId?: string, limit = 25): TaskRecord[] {
  const db = getDb();
  const rows = sessionId
    ? (db
        .prepare(
          `SELECT id, session_id, goal, status, summary, error, created_at, updated_at
           FROM tasks WHERE session_id = ?
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(sessionId, limit) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT id, session_id, goal, status, summary, error, created_at, updated_at
           FROM tasks
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(limit) as Record<string, unknown>[]);
  return rows.map(mapTask);
}

export function updateTaskStatus(
  id: string,
  status: TaskStatus,
  extras?: { summary?: string | null; error?: string | null }
): TaskRecord | null {
  const db = getDb();
  const now = nowIso();
  const existing = getTask(id);
  if (!existing) return null;

  const summary = extras?.summary !== undefined ? extras.summary : existing.summary;
  const error = extras?.error !== undefined ? extras.error : existing.error;

  db.prepare(
    `UPDATE tasks SET status = ?, summary = ?, error = ?, updated_at = ? WHERE id = ?`
  ).run(status, summary, error, now, id);

  return {
    ...existing,
    status,
    summary,
    error,
    updatedAt: now,
  };
}

export function addTaskStep(params: {
  taskId: string;
  kind: TaskStepKind;
  title: string;
  detail?: string | null;
  toolName?: string | null;
  screenshotBase64?: string | null;
  pageUrl?: string | null;
}): TaskStepRecord {
  const db = getDb();
  const countRow = db
    .prepare(`SELECT COALESCE(MAX(step_number), 0) as max_step FROM task_steps WHERE task_id = ?`)
    .get(params.taskId) as Record<string, unknown>;
  const stepNumber = Number(countRow?.max_step ?? 0) + 1;
  const id = newId("stp");
  const now = nowIso();

  db.prepare(
    `INSERT INTO task_steps (
       id, task_id, step_number, kind, title, detail, tool_name,
       screenshot_base64, page_url, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.taskId,
    stepNumber,
    params.kind,
    params.title,
    params.detail ?? null,
    params.toolName ?? null,
    params.screenshotBase64 ?? null,
    params.pageUrl ?? null,
    now
  );

  return {
    id,
    taskId: params.taskId,
    stepNumber,
    kind: params.kind,
    title: params.title,
    detail: params.detail ?? null,
    toolName: params.toolName ?? null,
    screenshotBase64: params.screenshotBase64 ?? null,
    pageUrl: params.pageUrl ?? null,
    createdAt: now,
  };
}

export function listTaskSteps(taskId: string, limit = 150): TaskStepRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, task_id, step_number, kind, title, detail, tool_name,
              screenshot_base64, page_url, created_at
       FROM task_steps
       WHERE task_id = ?
       ORDER BY step_number ASC
       LIMIT ?`
    )
    .all(taskId, limit) as Record<string, unknown>[];
  return rows.map(mapTaskStep);
}

// ---------- Approvals ----------

function mapApproval(row: Record<string, unknown>): ApprovalRecord {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    sessionId: String(row.session_id),
    actionType: String(row.action_type),
    summary: String(row.summary),
    riskReason: String(row.risk_reason),
    targetUrl: row.target_url ? String(row.target_url) : null,
    payloadJson: row.payload_json ? String(row.payload_json) : null,
    screenshotBase64: row.screenshot_base64 ? String(row.screenshot_base64) : null,
    status: row.status as ApprovalStatus,
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    createdAt: String(row.created_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

export function createApproval(params: {
  taskId: string;
  sessionId: string;
  actionType: string;
  summary: string;
  riskReason: string;
  targetUrl?: string | null;
  payload?: Record<string, unknown> | null;
  screenshotBase64?: string | null;
}): ApprovalRecord {
  const db = getDb();
  const id = newId("apr");
  const now = nowIso();
  const payloadJson = params.payload ? JSON.stringify(params.payload) : null;

  db.prepare(
    `INSERT INTO approvals (
       id, task_id, session_id, action_type, summary, risk_reason,
       target_url, payload_json, screenshot_base64, status, resolution_note,
       created_at, resolved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`
  ).run(
    id,
    params.taskId,
    params.sessionId,
    params.actionType,
    params.summary,
    params.riskReason,
    params.targetUrl ?? null,
    payloadJson,
    params.screenshotBase64 ?? null,
    now
  );

  return {
    id,
    taskId: params.taskId,
    sessionId: params.sessionId,
    actionType: params.actionType,
    summary: params.summary,
    riskReason: params.riskReason,
    targetUrl: params.targetUrl ?? null,
    payloadJson,
    screenshotBase64: params.screenshotBase64 ?? null,
    status: "pending",
    resolutionNote: null,
    createdAt: now,
    resolvedAt: null,
  };
}

export function getApproval(id: string): ApprovalRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, task_id, session_id, action_type, summary, risk_reason,
              target_url, payload_json, screenshot_base64, status, resolution_note,
              created_at, resolved_at
       FROM approvals WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapApproval(row) : null;
}

export function listPendingApprovals(sessionId?: string): ApprovalRecord[] {
  const db = getDb();
  const rows = sessionId
    ? (db
        .prepare(
          `SELECT id, task_id, session_id, action_type, summary, risk_reason,
                  target_url, payload_json, screenshot_base64, status, resolution_note,
                  created_at, resolved_at
           FROM approvals
           WHERE status = 'pending' AND session_id = ?
           ORDER BY created_at ASC`
        )
        .all(sessionId) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT id, task_id, session_id, action_type, summary, risk_reason,
                  target_url, payload_json, screenshot_base64, status, resolution_note,
                  created_at, resolved_at
           FROM approvals
           WHERE status = 'pending'
           ORDER BY created_at ASC`
        )
        .all() as Record<string, unknown>[]);
  return rows.map(mapApproval);
}

export function resolveApprovalRecord(
  id: string,
  status: Extract<ApprovalStatus, "approved" | "rejected" | "expired">,
  resolutionNote?: string | null
): ApprovalRecord | null {
  const db = getDb();
  const existing = getApproval(id);
  if (!existing) return null;

  const resolvedAt = nowIso();
  db.prepare(
    `UPDATE approvals SET status = ?, resolution_note = ?, resolved_at = ? WHERE id = ?`
  ).run(status, resolutionNote ?? null, resolvedAt, id);

  return {
    ...existing,
    status,
    resolutionNote: resolutionNote ?? null,
    resolvedAt,
  };
}

// ---------- Memories ----------

function mapMemory(row: Record<string, unknown>): MemoryRecord {
  return {
    id: String(row.id),
    category: String(row.category),
    key: String(row.key),
    value: String(row.value),
    source: String(row.source),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listMemories(): MemoryRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, category, key, value, source, created_at, updated_at
       FROM memories
       ORDER BY category ASC, key ASC`
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapMemory);
}

export function upsertMemory(params: {
  category: string;
  key: string;
  value: string;
  source?: string;
}): MemoryRecord {
  const db = getDb();
  const now = nowIso();
  const normalizedKey = params.key.trim().toLowerCase();
  const existing = db
    .prepare(
      `SELECT id, category, key, value, source, created_at, updated_at
       FROM memories WHERE key = ?`
    )
    .get(normalizedKey) as Record<string, unknown> | undefined;

  if (existing) {
    db.prepare(
      `UPDATE memories SET category = ?, value = ?, source = ?, updated_at = ? WHERE key = ?`
    ).run(
      params.category.trim() || "general",
      params.value.trim(),
      params.source || "user",
      now,
      normalizedKey
    );
    return {
      ...mapMemory(existing),
      category: params.category.trim() || "general",
      value: params.value.trim(),
      source: params.source || "user",
      updatedAt: now,
    };
  }

  const id = newId("mem");
  db.prepare(
    `INSERT INTO memories (id, category, key, value, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.category.trim() || "general",
    normalizedKey,
    params.value.trim(),
    params.source || "user",
    now,
    now
  );

  return {
    id,
    category: params.category.trim() || "general",
    key: normalizedKey,
    value: params.value.trim(),
    source: params.source || "user",
    createdAt: now,
    updatedAt: now,
  };
}

export function deleteMemory(id: string): boolean {
  const db = getDb();
  const result = db.prepare(`DELETE FROM memories WHERE id = ?`).run(id);
  return Number(result.changes) > 0;
}

export function formatMemoriesForPrompt(): string {
  const items = listMemories();
  if (items.length === 0) {
    return "No personal preferences saved yet.";
  }
  return items
    .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
    .join("\n");
}

// ---------- Proactive Watchers ----------

function mapWatcher(row: Record<string, unknown>): WatcherRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    prompt: String(row.prompt),
    intervalMinutes: Number(row.interval_minutes),
    dailyTime: row.daily_time ? String(row.daily_time) : null,
    onlyAlertIf: row.only_alert_if ? String(row.only_alert_if) : null,
    notifyChannel: row.notify_channel as WatcherNotifyChannel,
    notifyChatId: row.notify_chat_id ? String(row.notify_chat_id) : null,
    sessionMode:
      row.session_mode === "new" ? "new" : ("reuse" as WatcherSessionMode),
    enabled: Boolean(Number(row.enabled)),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    nextRunAt: String(row.next_run_at),
    lastStatus: (row.last_status as WatcherLastStatus) || "idle",
    lastSummary: row.last_summary ? String(row.last_summary) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listWatchers(): WatcherRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, prompt, interval_minutes, daily_time, only_alert_if,
              notify_channel, notify_chat_id, session_mode, enabled, last_run_at, next_run_at,
              last_status, last_summary, created_at, updated_at
       FROM watchers
       ORDER BY created_at DESC`
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapWatcher);
}

export function getWatcher(id: string): WatcherRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, name, prompt, interval_minutes, daily_time, only_alert_if,
              notify_channel, notify_chat_id, session_mode, enabled, last_run_at, next_run_at,
              last_status, last_summary, created_at, updated_at
       FROM watchers WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapWatcher(row) : null;
}

export function createWatcher(params: {
  name: string;
  prompt: string;
  intervalMinutes: number;
  dailyTime?: string | null;
  onlyAlertIf?: string | null;
  notifyChannel?: WatcherNotifyChannel;
  notifyChatId?: string | null;
  sessionMode?: WatcherSessionMode;
  nextRunAt: string;
}): WatcherRecord {
  const db = getDb();
  const id = newId("wtc");
  const now = nowIso();
  const notifyChannel: WatcherNotifyChannel = params.notifyChannel ?? "both";
  const sessionMode: WatcherSessionMode =
    params.sessionMode === "new" ? "new" : "reuse";

  db.prepare(
    `INSERT INTO watchers (
       id, name, prompt, interval_minutes, daily_time, only_alert_if,
       notify_channel, notify_chat_id, session_mode, enabled, last_run_at, next_run_at,
       last_status, last_summary, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, 'idle', NULL, ?, ?)`
  ).run(
    id,
    params.name.trim(),
    params.prompt.trim(),
    Math.max(5, Math.round(params.intervalMinutes)),
    params.dailyTime ?? null,
    params.onlyAlertIf?.trim() || null,
    notifyChannel,
    params.notifyChatId?.trim() || null,
    sessionMode,
    params.nextRunAt,
    now,
    now
  );

  return getWatcher(id)!;
}

export function updateWatcher(
  id: string,
  patch: Partial<{
    enabled: boolean;
    sessionMode: WatcherSessionMode;
    lastRunAt: string | null;
    nextRunAt: string;
    lastStatus: WatcherLastStatus;
    lastSummary: string | null;
  }>
): WatcherRecord | null {
  const db = getDb();
  const existing = getWatcher(id);
  if (!existing) return null;

  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
  const sessionMode: WatcherSessionMode =
    patch.sessionMode !== undefined ? patch.sessionMode : existing.sessionMode;
  const lastRunAt = patch.lastRunAt !== undefined ? patch.lastRunAt : existing.lastRunAt;
  const nextRunAt = patch.nextRunAt !== undefined ? patch.nextRunAt : existing.nextRunAt;
  const lastStatus = patch.lastStatus !== undefined ? patch.lastStatus : existing.lastStatus;
  const lastSummary = patch.lastSummary !== undefined ? patch.lastSummary : existing.lastSummary;
  const now = nowIso();

  db.prepare(
    `UPDATE watchers
     SET enabled = ?, session_mode = ?, last_run_at = ?, next_run_at = ?, last_status = ?, last_summary = ?, updated_at = ?
     WHERE id = ?`
  ).run(enabled, sessionMode, lastRunAt, nextRunAt, lastStatus, lastSummary, now, id);

  return getWatcher(id);
}

export function listDueWatchers(nowIsoStr = nowIso()): WatcherRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, prompt, interval_minutes, daily_time, only_alert_if,
              notify_channel, notify_chat_id, session_mode, enabled, last_run_at, next_run_at,
              last_status, last_summary, created_at, updated_at
       FROM watchers
       WHERE enabled = 1 AND last_status != 'running' AND next_run_at <= ?
       ORDER BY next_run_at ASC`
    )
    .all(nowIsoStr) as Record<string, unknown>[];
  return rows.map(mapWatcher);
}

export function deleteWatcher(id: string): boolean {
  const db = getDb();
  const result = db.prepare(`DELETE FROM watchers WHERE id = ?`).run(id);
  return Number(result.changes) > 0;
}

export function getLatestChannelChatId(channel: ChannelType): string | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT external_chat_id
       FROM sessions
       WHERE channel = ? AND external_chat_id IS NOT NULL AND external_chat_id != ''
       ORDER BY updated_at DESC
       LIMIT 1`
    )
    .get(channel) as Record<string, unknown> | undefined;
  return row?.external_chat_id ? String(row.external_chat_id) : null;
}

/**
 * Cleans up orphaned in-progress records left behind after a sudden PC reboot
 * or server restart so watchers never stay permanently stuck and ghost approvals
 * cannot hijack future replies.
 */
export function recoverStaleStateOnBoot(): {
  expiredApprovals: number;
  failedTasks: number;
  resetWatchers: number;
} {
  const db = getDb();
  const now = nowIso();

  const appr = db
    .prepare(
      `UPDATE approvals
       SET status = 'expired',
           resolution_note = 'Expired after server restart',
           resolved_at = ?
       WHERE status = 'pending'`
    )
    .run(now);

  const tasks = db
    .prepare(
      `UPDATE tasks
       SET status = 'failed',
           error = 'Interrupted by server restart',
           updated_at = ?
       WHERE status IN ('running', 'waiting_approval')`
    )
    .run(now);

  const watchers = db
    .prepare(
      `UPDATE watchers
       SET last_status = 'idle',
           updated_at = ?
       WHERE last_status = 'running'`
    )
    .run(now);

  return {
    expiredApprovals: Number(appr.changes),
    failedTasks: Number(tasks.changes),
    resetWatchers: Number(watchers.changes),
  };
}

/**
 * Strips heavy base64 screenshots from old task_steps and resolved approvals
 * while preserving all text history, URLs, sessions, memories, and watchers.
 */
export function pruneOldScreenshots(daysToKeep = 7): {
  prunedSteps: number;
  prunedApprovals: number;
} {
  const db = getDb();
  const cutoff = new Date(
    Date.now() - Math.max(1, daysToKeep) * 24 * 60 * 60 * 1000
  ).toISOString();

  const steps = db
    .prepare(
      `UPDATE task_steps
       SET screenshot_base64 = NULL
       WHERE screenshot_base64 IS NOT NULL AND created_at < ?`
    )
    .run(cutoff);

  const approvals = db
    .prepare(
      `UPDATE approvals
       SET screenshot_base64 = NULL
       WHERE screenshot_base64 IS NOT NULL AND status != 'pending' AND created_at < ?`
    )
    .run(cutoff);

  return {
    prunedSteps: Number(steps.changes),
    prunedApprovals: Number(approvals.changes),
  };
}

export interface RecurringMemoryTopic {
  category: string;
  count: number;
  keys: string[];
}

export function findRecurringMemoryCategories(
  minCount = 3
): RecurringMemoryTopic[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT lower(category) AS cat, COUNT(*) AS cnt, GROUP_CONCAT(key, ', ') AS keys
       FROM memories
       WHERE lower(category) NOT IN ('general', 'profile')
       GROUP BY lower(category)
       HAVING COUNT(*) >= ?
       ORDER BY cnt DESC
       LIMIT 5`
    )
    .all(minCount) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    category: String(r.cat),
    count: Number(r.cnt),
    keys: String(r.keys || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  }));
}

export interface PastContextHit {
  kind: "memory" | "message";
  id: string;
  sessionId?: string;
  title: string;
  snippet: string;
  createdAt: string;
}

function buildFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9_-]/g, ""))
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  return tokens.map((t) => `"${t}"*`).join(" OR ");
}

/**
 * Full-text search across saved memories and past chat messages.
 * Uses SQLite FTS5 when available, with a safe LIKE fallback.
 */
export function searchPastContext(
  query: string,
  limit = 10
): PastContextHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const db = getDb();
  const capped = Math.max(1, Math.min(limit, 25));
  const hits: PastContextHit[] = [];

  // 1. Search memories
  const likeTerm = `%${trimmed.toLowerCase()}%`;
  const memRows = db
    .prepare(
      `SELECT id, category, key, value, updated_at
       FROM memories
       WHERE lower(key) LIKE ? OR lower(value) LIKE ? OR lower(category) LIKE ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .all(likeTerm, likeTerm, likeTerm, Math.min(5, capped)) as Array<
    Record<string, unknown>
  >;

  for (const r of memRows) {
    hits.push({
      kind: "memory",
      id: String(r.id),
      title: `[${String(r.category)}] ${String(r.key)}`,
      snippet: String(r.value),
      createdAt: String(r.updated_at),
    });
  }

  // 2. Search messages via FTS5 (auto-created on demand) or LIKE fallback
  const remaining = capped - hits.length;
  if (remaining <= 0) return hits;

  const ftsQuery = buildFtsQuery(trimmed);
  let usedFts = false;

  if (ftsQuery) {
    try {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          message_id UNINDEXED,
          session_id UNINDEXED,
          content
        );
      `);
      const indexedCount = db
        .prepare(`SELECT COUNT(*) AS cnt FROM messages_fts`)
        .get() as { cnt: number };
      const totalCount = db
        .prepare(`SELECT COUNT(*) AS cnt FROM messages`)
        .get() as { cnt: number };
      if (indexedCount.cnt !== totalCount.cnt) {
        db.exec(`
          DELETE FROM messages_fts;
          INSERT INTO messages_fts (message_id, session_id, content)
          SELECT id, session_id, content FROM messages;
        `);
      }

      const ftsRows = db
        .prepare(
          `SELECT m.id, m.session_id, m.role, m.content, m.created_at, s.title AS session_title
           FROM messages_fts f
           JOIN messages m ON m.id = f.message_id
           LEFT JOIN sessions s ON s.id = m.session_id
           WHERE messages_fts MATCH ?
           ORDER BY bm25(messages_fts), m.created_at DESC
           LIMIT ?`
        )
        .all(ftsQuery, remaining) as Array<Record<string, unknown>>;

      for (const r of ftsRows) {
        hits.push({
          kind: "message",
          id: String(r.id),
          sessionId: String(r.session_id),
          title: `${String(r.session_title || "Session")} (${String(r.role)})`,
          snippet: String(r.content).slice(0, 320),
          createdAt: String(r.created_at),
        });
      }
      usedFts = true;
    } catch {
      usedFts = false;
    }
  }

  if (!usedFts) {
    const msgRows = db
      .prepare(
        `SELECT m.id, m.session_id, m.role, m.content, m.created_at, s.title AS session_title
         FROM messages m
         LEFT JOIN sessions s ON s.id = m.session_id
         WHERE lower(m.content) LIKE ?
         ORDER BY m.created_at DESC
         LIMIT ?`
      )
      .all(likeTerm, remaining) as Array<Record<string, unknown>>;

    for (const r of msgRows) {
      hits.push({
        kind: "message",
        id: String(r.id),
        sessionId: String(r.session_id),
        title: `${String(r.session_title || "Session")} (${String(r.role)})`,
        snippet: String(r.content).slice(0, 320),
        createdAt: String(r.created_at),
      });
    }
  }

  return hits;
}
