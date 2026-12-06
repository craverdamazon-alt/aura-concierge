import fs from "node:fs";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { conciergeBus } from "@/lib/events";
import type { BrowserCookieSiteSummary, BrowserStateSnapshot } from "@/lib/types";
import {
  capturePageSnapshot,
  extractReadOnlyPageData,
  type InteractiveElementInfo,
  type PageSnapshotResult,
  type ReadOnlyPageData,
} from "./snapshot";

function resolveProfileDir(): string {
  const configured = process.env.CONCIERGE_BROWSER_PROFILE_DIR || ".concierge-browser";
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
}

function defaultHeadless(): boolean {
  const raw = (process.env.CONCIERGE_BROWSER_HEADLESS ?? "true").toLowerCase();
  return raw !== "false" && raw !== "0";
}

function defaultMuted(): boolean {
  const raw = (process.env.CONCIERGE_BROWSER_MUTED ?? "true").toLowerCase();
  return raw !== "false" && raw !== "0";
}

export function normalizeCookieDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^\.+/, "");
}

export function summarizeCookiesByDomain(
  cookies: Array<{ domain: string; secure: boolean; httpOnly: boolean }>
): BrowserCookieSiteSummary[] {
  const byDomain = new Map<string, BrowserCookieSiteSummary>();
  for (const cookie of cookies) {
    const normalized = normalizeCookieDomain(cookie.domain);
    if (!normalized) continue;
    const entry = byDomain.get(normalized) ?? {
      domain: normalized,
      count: 0,
      secureCount: 0,
      httpOnlyCount: 0,
    };
    entry.count += 1;
    if (cookie.secure) entry.secureCount += 1;
    if (cookie.httpOnly) entry.httpOnlyCount += 1;
    byDomain.set(normalized, entry);
  }
  return Array.from(byDomain.values()).sort(
    (a, b) => b.count - a.count || a.domain.localeCompare(b.domain)
  );
}

export class BrowserManager {
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private headless: boolean = defaultHeadless();
  private muted: boolean = defaultMuted();
  private lastElements: Map<string, InteractiveElementInfo> = new Map();
  private lastState: BrowserStateSnapshot = {
    isOpen: false,
    headless: defaultHeadless(),
    muted: defaultMuted(),
    currentUrl: null,
    pageTitle: null,
    screenshotBase64: null,
    updatedAt: null,
  };

  getState(): BrowserStateSnapshot {
    return { ...this.lastState };
  }

  getElementInfo(ref: string): InteractiveElementInfo | undefined {
    return this.lastElements.get(ref);
  }

  async ensureOpen(overrideHeadless?: boolean): Promise<Page> {
    if (overrideHeadless !== undefined && overrideHeadless !== this.headless) {
      await this.close();
      this.headless = overrideHeadless;
    }

    if (this.context && this.page && !this.page.isClosed()) {
      return this.page;
    }

    const profileDir = resolveProfileDir();
    fs.mkdirSync(profileDir, { recursive: true });

    const launchArgs = ["--disable-blink-features=AutomationControlled"];
    if (this.muted) {
      launchArgs.push("--mute-audio");
    }

    this.context = await chromium.launchPersistentContext(profileDir, {
      headless: this.headless,
      viewport: { width: 1280, height: 800 },
      args: launchArgs,
    });

    const pages = this.context.pages();
    this.page = pages.length > 0 ? pages[0] : await this.context.newPage();
    this.page.setDefaultTimeout(15000);

    this.context.on("close", () => {
      this.context = null;
      this.page = null;
      this.lastState = {
        ...this.lastState,
        isOpen: false,
        updatedAt: new Date().toISOString(),
      };
    });

    this.lastState = {
      ...this.lastState,
      isOpen: true,
      headless: this.headless,
      muted: this.muted,
      currentUrl: this.page.url(),
      updatedAt: new Date().toISOString(),
    };

    return this.page;
  }

  async setHeadless(headless: boolean, sessionId?: string): Promise<BrowserStateSnapshot> {
    const previousUrl = this.page && !this.page.isClosed() ? this.page.url() : null;
    await this.close();
    this.headless = headless;
    const page = await this.ensureOpen(headless);
    if (previousUrl && previousUrl !== "about:blank") {
      await page.goto(previousUrl, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
    }
    return this.captureFrame(sessionId);
  }

  async close(): Promise<void> {
    if (this.context) {
      try {
        await this.context.close();
      } catch {
        // ignore close errors
      }
    }
    this.context = null;
    this.page = null;
    this.lastElements.clear();
    this.lastState = {
      isOpen: false,
      headless: this.headless,
      currentUrl: null,
      pageTitle: null,
      screenshotBase64: null,
      updatedAt: new Date().toISOString(),
    };
  }

  async captureFrame(sessionId?: string): Promise<BrowserStateSnapshot> {
    if (!this.page || this.page.isClosed()) {
      return this.getState();
    }

    let screenshotBase64: string | null = null;
    try {
      const buffer = await this.page.screenshot({
        type: "jpeg",
        quality: 65,
        fullPage: false,
      });
      screenshotBase64 = buffer.toString("base64");
    } catch {
      screenshotBase64 = this.lastState.screenshotBase64;
    }

    const currentUrl = this.page.url();
    const pageTitle = await this.page.title().catch(() => "");

    this.lastState = {
      isOpen: true,
      headless: this.headless,
      muted: this.muted,
      currentUrl,
      pageTitle,
      screenshotBase64,
      updatedAt: new Date().toISOString(),
    };

    if (sessionId) {
      conciergeBus.emitEvent({
        type: "browser_frame",
        sessionId,
        frame: this.getState(),
      });
    }

    return this.getState();
  }

  async navigate(
    url: string,
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const normalizedUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const page = await this.ensureOpen();
    await page.goto(normalizedUrl, {
      waitUntil: "domcontentloaded",
      timeout: 25000,
    });
    await page.waitForTimeout(700);
    const snapshot = await this.snapshot(sessionId);
    return snapshot;
  }

  async snapshot(
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    const snapshot = await capturePageSnapshot(page);
    this.lastElements.clear();
    for (const el of snapshot.elements) {
      this.lastElements.set(el.ref, el);
    }
    const frame = await this.captureFrame(sessionId);
    return { snapshot, frame };
  }

  async clickRef(
    ref: string,
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    const locator = page.locator(`[data-concierge-ref="${ref}"]`).first();
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    await locator.click({ timeout: 10000 });
    await page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(700);
    return this.snapshot(sessionId);
  }

  async typeRef(
    ref: string,
    text: string,
    pressEnter = false,
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    const locator = page.locator(`[data-concierge-ref="${ref}"]`).first();
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    await locator.fill(text, { timeout: 10000 });
    if (pressEnter) {
      await locator.press("Enter");
      await page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {});
    }
    await page.waitForTimeout(500);
    return this.snapshot(sessionId);
  }

  async selectRef(
    ref: string,
    value: string,
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    const locator = page.locator(`[data-concierge-ref="${ref}"]`).first();
    await locator.selectOption(value, { timeout: 10000 }).catch(async () => {
      await locator.selectOption({ label: value }, { timeout: 10000 });
    });
    await page.waitForTimeout(400);
    return this.snapshot(sessionId);
  }

  async scroll(
    direction: "down" | "up",
    amount = 650,
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    const delta = direction === "down" ? Math.abs(amount) : -Math.abs(amount);
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(450);
    return this.snapshot(sessionId);
  }

  async goBack(
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    await page.goBack({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(500);
    return this.snapshot(sessionId);
  }

  async waitMs(
    ms: number,
    sessionId?: string
  ): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();
    await page.waitForTimeout(Math.min(Math.max(ms, 200), 10000));
    return this.snapshot(sessionId);
  }

  /**
   * Remote phone/web handoff: click at normalized viewport coordinates (0..1, 0..1)
   * so taps on any phone screen map cleanly onto the 1280x800 Playwright viewport.
   */
  async clickAtRatio(
    xRatio: number,
    yRatio: number,
    sessionId?: string
  ): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const vp = page.viewportSize() ?? { width: 1280, height: 800 };
    const x = Math.round(Math.min(1, Math.max(0, xRatio)) * vp.width);
    const y = Math.round(Math.min(1, Math.max(0, yRatio)) * vp.height);

    await page.mouse.click(x, y);
    await page.waitForLoadState("domcontentloaded", { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(450);
    return this.captureFrame(sessionId);
  }

  /**
   * Remote phone/web handoff: type text into whichever element is currently focused
   * in the remote browser (ideal for logins, 2FA codes, or search boxes).
   */
  async typeKeyboard(
    text: string,
    pressEnter = false,
    sessionId?: string
  ): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    if (text.length > 0) {
      await page.keyboard.type(text, { delay: 18 });
    }
    if (pressEnter) {
      await page.keyboard.press("Enter");
      await page.waitForLoadState("domcontentloaded", { timeout: 6000 }).catch(() => {});
    }
    await page.waitForTimeout(400);
    return this.captureFrame(sessionId);
  }

  async pressKey(
    key: string,
    sessionId?: string
  ): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.keyboard.press(key);
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(350);
    return this.captureFrame(sessionId);
  }

  /**
   * Zero-exposure credential autofill: injects username/password directly into
   * Playwright input refs locally without ever exposing the password to the LLM.
   */
  async autofillCredential(params: {
    usernameRef?: string;
    passwordRef: string;
    username: string;
    password: string;
    sessionId?: string;
  }): Promise<{ snapshot: PageSnapshotResult; frame: BrowserStateSnapshot }> {
    const page = await this.ensureOpen();

    if (params.usernameRef && params.username) {
      const uLoc = page
        .locator(`[data-concierge-ref="${params.usernameRef}"]`)
        .first();
      await uLoc.scrollIntoViewIfNeeded().catch(() => {});
      await uLoc.fill(params.username, { timeout: 10000 });
    }

    const pLoc = page
      .locator(`[data-concierge-ref="${params.passwordRef}"]`)
      .first();
    await pLoc.scrollIntoViewIfNeeded().catch(() => {});
    await pLoc.fill(params.password, { timeout: 10000 });

    await page.waitForTimeout(350);
    return this.snapshot(params.sessionId);
  }

  async setMuted(muted: boolean, sessionId?: string): Promise<BrowserStateSnapshot> {
    const wasOpen = Boolean(this.context && this.page && !this.page.isClosed());
    const previousUrl = wasOpen && this.page ? this.page.url() : null;
    this.muted = muted;
    if (!wasOpen) {
      this.lastState = {
        ...this.lastState,
        muted: this.muted,
        updatedAt: new Date().toISOString(),
      };
      if (sessionId) {
        conciergeBus.emitEvent({
          type: "browser_frame",
          sessionId,
          frame: this.getState(),
        });
      }
      return this.getState();
    }
    await this.close();
    const page = await this.ensureOpen(this.headless);
    if (previousUrl && previousUrl !== "about:blank") {
      await page
        .goto(previousUrl, { waitUntil: "domcontentloaded", timeout: 20000 })
        .catch(() => {});
    }
    return this.captureFrame(sessionId);
  }

  async listCookieSites(): Promise<BrowserCookieSiteSummary[]> {
    await this.ensureOpen();
    if (!this.context) return [];
    const cookies = await this.context.cookies();
    return summarizeCookiesByDomain(cookies);
  }

  async clearCookiesForDomain(domain: string): Promise<{
    removed: number;
    sites: BrowserCookieSiteSummary[];
  }> {
    await this.ensureOpen();
    if (!this.context) return { removed: 0, sites: [] };
    const target = normalizeCookieDomain(domain);
    const before = await this.context.cookies();
    const matching = before.filter(
      (c) => normalizeCookieDomain(c.domain) === target
    );
    if (matching.length > 0) {
      await this.context.clearCookies({ domain: target });
      await this.context.clearCookies({ domain: `.${target}` });
    }
    const after = await this.context.cookies();
    return {
      removed: Math.max(0, before.length - after.length),
      sites: summarizeCookiesByDomain(after),
    };
  }

  async clearAllBrowserData(): Promise<{
    removedCookies: number;
    sites: BrowserCookieSiteSummary[];
  }> {
    await this.ensureOpen();
    if (!this.context) return { removedCookies: 0, sites: [] };
    const before = await this.context.cookies();
    await this.context.clearCookies();
    if (this.page && !this.page.isClosed()) {
      await this.page
        .evaluate(() => {
          try {
            window.localStorage?.clear();
            window.sessionStorage?.clear();
          } catch {
            // Ignore opaque origin storage restrictions
          }
        })
        .catch(() => {});
    }
    const after = await this.context.cookies();
    return {
      removedCookies: Math.max(0, before.length - after.length),
      sites: summarizeCookiesByDomain(after),
    };
  }

  /**
   * Opens up to 5 URLs in parallel read-only tabs (blocking heavy media/fonts),
   * extracts structured JSON-LD + OpenGraph + clean main text + gate detection,
   * and closes the temporary tabs cleanly.
   */
  async readUrls(urls: string[]): Promise<
    Array<{
      requestedUrl: string;
      ok: boolean;
      data?: ReadOnlyPageData;
      error?: string;
    }>
  > {
    await this.ensureOpen();
    const ctx = this.context;
    if (!ctx) {
      throw new Error("Browser context unavailable");
    }

    const targets = urls
      .map((u) => u.trim())
      .filter(Boolean)
      .slice(0, 5)
      .map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));

    return Promise.all(
      targets.map(async (targetUrl) => {
        const tempPage = await ctx.newPage();
        try {
          // Skip heavy visual assets for fast read-only structured extraction
          await tempPage.route("**/*", (route) => {
            const type = route.request().resourceType();
            if (type === "image" || type === "media" || type === "font") {
              return route.abort();
            }
            return route.continue();
          });

          await tempPage.goto(targetUrl, {
            waitUntil: "domcontentloaded",
            timeout: 18000,
          });
          await tempPage.waitForTimeout(600);
          const data = await extractReadOnlyPageData(tempPage);
          return { requestedUrl: targetUrl, ok: true, data };
        } catch (err) {
          return {
            requestedUrl: targetUrl,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        } finally {
          await tempPage.close().catch(() => {});
        }
      })
    );
  }
}

declare global {
  var __conciergeBrowser: BrowserManager | undefined;
}

export const browserManager: BrowserManager =
  globalThis.__conciergeBrowser ?? (globalThis.__conciergeBrowser = new BrowserManager());
