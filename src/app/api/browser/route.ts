import { NextResponse } from "next/server";
import { z } from "zod";
import { browserManager } from "@/lib/browser/manager";

export const dynamic = "force-dynamic";

const ALLOWED_KEYS = [
  "Enter",
  "Backspace",
  "Tab",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
] as const;

const BrowserActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_mode"),
    headless: z.boolean(),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("set_muted"),
    muted: z.boolean(),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("list_cookies"),
  }),
  z.object({
    action: z.literal("clear_site_cookies"),
    domain: z.string().min(1).max(255),
  }),
  z.object({
    action: z.literal("clear_all_data"),
  }),
  z.object({
    action: z.literal("navigate"),
    url: z.string().min(1),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("snapshot"),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("click_at"),
    xRatio: z.number().min(0).max(1),
    yRatio: z.number().min(0).max(1),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("type_text"),
    text: z.string().max(2000),
    pressEnter: z.boolean().optional().default(false),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("press_key"),
    key: z.enum(ALLOWED_KEYS),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("scroll"),
    direction: z.enum(["up", "down"]),
    amount: z.number().min(100).max(2000).optional().default(500),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("go_back"),
    sessionId: z.string().optional(),
  }),
  z.object({
    action: z.literal("close"),
  }),
]);

export async function GET() {
  return NextResponse.json({ browser: browserManager.getState() });
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = BrowserActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid browser command", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const cmd = parsed.data;
    if (cmd.action === "set_mode") {
      const browser = await browserManager.setHeadless(cmd.headless, cmd.sessionId);
      return NextResponse.json({ browser });
    }
    if (cmd.action === "set_muted") {
      const browser = await browserManager.setMuted(cmd.muted, cmd.sessionId);
      return NextResponse.json({ browser });
    }
    if (cmd.action === "list_cookies") {
      const sites = await browserManager.listCookieSites();
      return NextResponse.json({ browser: browserManager.getState(), sites });
    }
    if (cmd.action === "clear_site_cookies") {
      const result = await browserManager.clearCookiesForDomain(cmd.domain);
      return NextResponse.json({
        browser: browserManager.getState(),
        removed: result.removed,
        sites: result.sites,
      });
    }
    if (cmd.action === "clear_all_data") {
      const result = await browserManager.clearAllBrowserData();
      return NextResponse.json({
        browser: browserManager.getState(),
        removedCookies: result.removedCookies,
        sites: result.sites,
      });
    }
    if (cmd.action === "navigate") {
      const { frame } = await browserManager.navigate(cmd.url, cmd.sessionId);
      return NextResponse.json({ browser: frame });
    }
    if (cmd.action === "snapshot") {
      const { frame } = await browserManager.snapshot(cmd.sessionId);
      return NextResponse.json({ browser: frame });
    }
    if (cmd.action === "click_at") {
      const browser = await browserManager.clickAtRatio(
        cmd.xRatio,
        cmd.yRatio,
        cmd.sessionId
      );
      return NextResponse.json({ browser });
    }
    if (cmd.action === "type_text") {
      const browser = await browserManager.typeKeyboard(
        cmd.text,
        cmd.pressEnter,
        cmd.sessionId
      );
      return NextResponse.json({ browser });
    }
    if (cmd.action === "press_key") {
      const browser = await browserManager.pressKey(cmd.key, cmd.sessionId);
      return NextResponse.json({ browser });
    }
    if (cmd.action === "scroll") {
      const { frame } = await browserManager.scroll(
        cmd.direction,
        cmd.amount,
        cmd.sessionId
      );
      return NextResponse.json({ browser: frame });
    }
    if (cmd.action === "go_back") {
      const { frame } = await browserManager.goBack(cmd.sessionId);
      return NextResponse.json({ browser: frame });
    }

    await browserManager.close();
    return NextResponse.json({ browser: browserManager.getState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        error: message,
        hint: "If Chromium is not installed yet, run `npm run browser:install`.",
      },
      { status: 500 }
    );
  }
}
