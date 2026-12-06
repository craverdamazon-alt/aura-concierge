import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSetupStatus, saveSetupKeys } from "@/lib/setup";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

const SetupActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save_keys"),
    keys: z.record(z.string(), z.string().max(500)),
  }),
  z.object({
    action: z.literal("install_browser"),
  }),
]);

export async function GET() {
  return NextResponse.json({ setup: getSetupStatus() });
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = SetupActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid setup request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (parsed.data.action === "save_keys") {
    try {
      const result = saveSetupKeys(parsed.data.keys);
      return NextResponse.json({
        ok: true,
        savedCount: result.savedKeys.length,
        setup: result.status,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Failed to save configuration" },
        { status: 500 }
      );
    }
  }

  // Install isolated Playwright Chromium browser on demand
  try {
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
    await execFileAsync(npxCmd, ["playwright", "install", "chromium"], {
      cwd: process.cwd(),
      timeout: 300_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return NextResponse.json({
      ok: true,
      setup: getSetupStatus(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to install Playwright Chromium browser",
      },
      { status: 500 }
    );
  }
}
