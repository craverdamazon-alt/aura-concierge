import { NextResponse } from "next/server";
import { buildRedactedDiagnosticsBundle } from "@/lib/telemetry/diagnostics";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const bundle = buildRedactedDiagnosticsBundle();
  const url = new URL(request.url);
  const download = url.searchParams.get("download") === "1";

  if (download) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="aura-diagnostics-${stamp}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return NextResponse.json(bundle, {
    headers: { "Cache-Control": "no-store" },
  });
}
