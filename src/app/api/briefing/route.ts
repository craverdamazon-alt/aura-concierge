import { NextResponse } from "next/server";
import {
  BRIEFING_SCHEDULE_SLOTS,
  ensureBriefingScheduler,
  readCachedBriefing,
  refreshScheduledBriefing,
} from "@/lib/scheduler/briefing-cache";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureBriefingScheduler();
  return NextResponse.json({
    schedule: BRIEFING_SCHEDULE_SLOTS,
    briefing: readCachedBriefing(),
  });
}

export async function POST() {
  try {
    const briefing = await refreshScheduledBriefing("manual");
    return NextResponse.json({
      ok: true,
      schedule: BRIEFING_SCHEDULE_SLOTS,
      briefing,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
