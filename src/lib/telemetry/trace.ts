import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface TraceSpanRecord {
  traceId: string;
  spanId: string;
  name: string;
  startedAt: string;
  durationMs: number;
  status: "ok" | "error";
  attributes: Record<string, string | number | boolean | null | undefined>;
}

export function createTraceId(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function createSpanId(): string {
  return crypto.randomBytes(8).toString("hex");
}

function resolveTraceLogPath(): string {
  return path.resolve(process.cwd(), ".concierge-data", "traces.jsonl");
}

export function recordTraceSpan(
  span: TraceSpanRecord,
  logPath = resolveTraceLogPath()
): void {
  try {
    const dir = path.dirname(logPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.appendFileSync(logPath, JSON.stringify(span) + "\n", "utf8");
  } catch {
    // Never let telemetry I/O break an agent turn
  }
}

export function readRecentTraceSpans(
  limit = 50,
  logPath = resolveTraceLogPath()
): TraceSpanRecord[] {
  try {
    if (!fs.existsSync(logPath)) return [];
    const lines = fs
      .readFileSync(logPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    return lines
      .slice(-Math.max(1, Math.min(limit, 200)))
      .map((line) => JSON.parse(line) as TraceSpanRecord)
      .reverse();
  } catch {
    return [];
  }
}
