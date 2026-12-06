import { NextResponse } from "next/server";
import {
  readLatestAuditReport,
  runIntegrityAudit,
} from "@/lib/scheduler/integrity-audit";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    latest: readLatestAuditReport(),
  });
}

export async function POST() {
  try {
    const report = await runIntegrityAudit({ saveReport: true, testMcp: true });
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
