import type { Page } from "playwright";

export interface InteractiveElementInfo {
  ref: string;
  tag: string;
  role: string | null;
  type: string | null;
  label: string;
  value: string | null;
  href: string | null;
  disabled: boolean;
}

export interface AccessGateInfo {
  kind: "captcha" | "login" | "blocked";
  reason: string;
}

export interface ReadOnlyPageData {
  url: string;
  title: string;
  meta: Record<string, string>;
  structuredData: string | null;
  mainText: string;
  gateDetected: AccessGateInfo | null;
}

export interface PageSnapshotResult extends ReadOnlyPageData {
  elements: InteractiveElementInfo[];
  textSummary: string;
  formattedTree: string;
}

/**
 * Pure heuristic detector for login walls, CAPTCHAs / anti-bot challenges,
 * or hard access-denied pages so the concierge hands off cleanly to the user.
 */
export function detectAccessGate(params: {
  url: string;
  title: string;
  bodyText: string;
  hasPasswordInput: boolean;
  hasCaptchaIframe: boolean;
}): AccessGateInfo | null {
  const title = params.title || "";
  const body = params.bodyText.slice(0, 2500);
  const combined = `${title}\n${body}`;

  if (
    params.hasCaptchaIframe ||
    /\b(verify you are human|are you a robot|complete the security check|just a moment\.\.\.|checking your browser|enable javascript and cookies to continue|attention required!\s*\|\s*cloudflare|unusual traffic from your computer|captcha)\b/i.test(
      combined
    )
  ) {
    return {
      kind: "captcha",
      reason:
        "Site presented a human verification or anti-bot challenge. Switch to Visible Window mode so the user can complete it manually.",
    };
  }

  if (
    /\b(access denied|403 forbidden|request blocked|you have been blocked|pardon our interruption)\b/i.test(
      combined
    ) &&
    body.length < 1500
  ) {
    return {
      kind: "blocked",
      reason:
        "Site blocked automated/headless access. Try switching to Visible Window mode or ask the user to inspect it directly.",
    };
  }

  if (
    params.hasPasswordInput &&
    (/\/(login|signin|sign-in|auth|account|sso)\b/i.test(params.url) ||
      /\b(sign in|log in|enter your password|welcome back)\b/i.test(title))
  ) {
    return {
      kind: "login",
      reason:
        "Site requires account login. Ask the user to sign in using Visible Window mode (the persistent profile will remember the session).",
    };
  }

  return null;
}

/**
 * Compacts raw JSON-LD blocks into a concise, LLM-friendly summary
 * highlighting high-signal concierge fields (price, offers, ratings, hours, address).
 */
export function summarizeJsonLd(rawBlocks: string[], maxChars = 1800): string | null {
  const interestingKeys = new Set([
    "@type",
    "name",
    "headline",
    "description",
    "url",
    "price",
    "priceCurrency",
    "lowPrice",
    "highPrice",
    "priceRange",
    "availability",
    "offers",
    "aggregateRating",
    "ratingValue",
    "reviewCount",
    "ratingCount",
    "servesCuisine",
    "telephone",
    "address",
    "streetAddress",
    "addressLocality",
    "addressRegion",
    "openingHours",
    "openingHoursSpecification",
    "startDate",
    "endDate",
    "location",
    "brand",
    "sku",
    "acceptsReservations",
  ]);

  function prune(node: unknown, depth = 0): unknown {
    if (depth > 4 || node === null || node === undefined) return undefined;
    if (typeof node === "string") return node.trim().slice(0, 220);
    if (typeof node === "number" || typeof node === "boolean") return node;
    if (Array.isArray(node)) {
      const items = node
        .slice(0, 6)
        .map((item) => prune(item, depth + 1))
        .filter((v) => v !== undefined);
      return items.length > 0 ? items : undefined;
    }
    if (typeof node === "object") {
      const obj = node as Record<string, unknown>;
      if (Array.isArray(obj["@graph"])) {
        return prune(obj["@graph"], depth + 1);
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (interestingKeys.has(k)) {
          const cleaned = prune(v, depth + 1);
          if (cleaned !== undefined) out[k] = cleaned;
        }
      }
      return Object.keys(out).length > 0 ? out : undefined;
    }
    return undefined;
  }

  const parsed: unknown[] = [];
  for (const raw of rawBlocks.slice(0, 8)) {
    try {
      const json = JSON.parse(raw);
      const cleaned = prune(json);
      if (cleaned !== undefined) parsed.push(cleaned);
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }

  if (parsed.length === 0) return null;
  const serialized = JSON.stringify(parsed, null, 2);
  return serialized.length > maxChars
    ? `${serialized.slice(0, maxChars)}\n... (truncated)`
    : serialized;
}

async function extractStructuredFromPage(page: Page): Promise<{
  meta: Record<string, string>;
  rawJsonLd: string[];
  mainText: string;
  hasPasswordInput: boolean;
  hasCaptchaIframe: boolean;
}> {
  return page.evaluate(() => {
    const meta: Record<string, string> = {};
    const wantedMeta = [
      "og:title",
      "og:description",
      "description",
      "product:price:amount",
      "product:price:currency",
      "og:price:amount",
      "og:price:currency",
    ];
    for (const name of wantedMeta) {
      const el =
        document.querySelector(`meta[property="${name}"]`) ||
        document.querySelector(`meta[name="${name}"]`);
      const content = el?.getAttribute("content")?.trim();
      if (content) meta[name] = content.slice(0, 260);
    }

    const rawJsonLd = Array.from(
      document.querySelectorAll('script[type="application/ld+json"]')
    )
      .map((s) => s.textContent || "")
      .filter((txt) => txt.trim().length > 0)
      .slice(0, 8);

    const hasPasswordInput = Boolean(
      document.querySelector('input[type="password"]:not([disabled])')
    );

    const hasCaptchaIframe = Array.from(document.querySelectorAll("iframe")).some(
      (iframe) => {
        const src = (iframe.getAttribute("src") || "").toLowerCase();
        const title = (iframe.getAttribute("title") || "").toLowerCase();
        return (
          src.includes("recaptcha") ||
          src.includes("hcaptcha") ||
          src.includes("challenges.cloudflare.com") ||
          title.includes("captcha") ||
          title.includes("cloudflare")
        );
      }
    );

    // Prefer semantic main content container and strip noisy chrome
    const root =
      document.querySelector("main") ||
      document.querySelector('[role="main"]') ||
      document.querySelector("article") ||
      document.body;

    let mainText = "";
    if (root) {
      const clone = root.cloneNode(true) as HTMLElement;
      clone
        .querySelectorAll(
          "script, style, noscript, svg, nav, footer, aside, [aria-hidden='true'], [role='dialog'][aria-label*='cookie' i], [id*='cookie' i], [class*='cookie-banner' i]"
        )
        .forEach((n) => n.remove());
      mainText = (clone.innerText || clone.textContent || "")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/[ \t]{2,}/g, " ")
        .trim()
        .slice(0, 4000);
    }

    if (!mainText && document.body) {
      mainText = (document.body.innerText || "")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/[ \t]{2,}/g, " ")
        .trim()
        .slice(0, 4000);
    }

    return {
      meta,
      rawJsonLd,
      mainText,
      hasPasswordInput,
      hasCaptchaIframe,
    };
  });
}

export async function extractReadOnlyPageData(page: Page): Promise<ReadOnlyPageData> {
  const url = page.url();
  const title = await page.title().catch(() => "");
  const extracted = await extractStructuredFromPage(page);
  const structuredData = summarizeJsonLd(extracted.rawJsonLd);
  const gateDetected = detectAccessGate({
    url,
    title,
    bodyText: extracted.mainText,
    hasPasswordInput: extracted.hasPasswordInput,
    hasCaptchaIframe: extracted.hasCaptchaIframe,
  });

  return {
    url,
    title,
    meta: extracted.meta,
    structuredData,
    mainText: extracted.mainText,
    gateDetected,
  };
}

export async function capturePageSnapshot(
  page: Page,
  maxElements = 80
): Promise<PageSnapshotResult> {
  const readOnly = await extractReadOnlyPageData(page);

  const elements = await page.evaluate((limit: number) => {
    document.querySelectorAll("[data-concierge-ref]").forEach((el) => {
      el.removeAttribute("data-concierge-ref");
    });

    const selector = [
      "a[href]",
      "button",
      "input",
      "textarea",
      "select",
      "[role='button']",
      "[role='link']",
      "[role='textbox']",
      "[role='combobox']",
      "[role='checkbox']",
      "[role='radio']",
      "[role='tab']",
      "[role='menuitem']",
      "[contenteditable='true']",
    ].join(",");

    const candidates = Array.from(document.querySelectorAll(selector));
    const list: Array<{
      ref: string;
      tag: string;
      role: string | null;
      type: string | null;
      label: string;
      value: string | null;
      href: string | null;
      disabled: boolean;
    }> = [];

    let counter = 0;

    for (const el of candidates) {
      if (list.length >= limit) break;
      const htmlEl = el as HTMLElement;
      const style = window.getComputedStyle(htmlEl);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity || "1") === 0
      ) {
        continue;
      }

      const rect = htmlEl.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      if (rect.bottom < -200 || rect.top > window.innerHeight + 600) continue;

      const tag = htmlEl.tagName.toLowerCase();
      const inputEl = htmlEl as HTMLInputElement;
      const type = tag === "input" ? inputEl.type || "text" : null;
      if (type === "hidden") continue;

      const ariaLabel = htmlEl.getAttribute("aria-label") || "";
      const placeholder = htmlEl.getAttribute("placeholder") || "";
      const titleAttr = htmlEl.getAttribute("title") || "";
      const textContent = (htmlEl.innerText || htmlEl.textContent || "")
        .replace(/\s+/g, " ")
        .trim();

      let associatedLabel = "";
      if (htmlEl.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(htmlEl.id)}"]`);
        if (lbl) associatedLabel = (lbl.textContent || "").replace(/\s+/g, " ").trim();
      }

      const rawLabel =
        ariaLabel ||
        associatedLabel ||
        textContent ||
        placeholder ||
        titleAttr ||
        inputEl.name ||
        "";
      const label = rawLabel.slice(0, 120);

      if (!label && tag !== "input" && tag !== "textarea" && tag !== "select") {
        continue;
      }

      counter += 1;
      const ref = `e${counter}`;
      htmlEl.setAttribute("data-concierge-ref", ref);

      const value =
        tag === "input" || tag === "textarea" || tag === "select"
          ? type === "password"
            ? inputEl.value
              ? "***"
              : ""
            : (inputEl.value || "").slice(0, 80)
          : null;

      list.push({
        ref,
        tag,
        role: htmlEl.getAttribute("role"),
        type,
        label: label || `(${tag})`,
        value,
        href: tag === "a" ? (htmlEl as HTMLAnchorElement).href : null,
        disabled: Boolean(
          (htmlEl as HTMLButtonElement).disabled ||
            htmlEl.getAttribute("aria-disabled") === "true"
        ),
      });
    }

    return list;
  }, maxElements);

  const lines = elements.map((el) => {
    const parts: string[] = [
      `[${el.ref}]`,
      `<${el.tag}${el.type ? ` type=${el.type}` : ""}>`,
    ];
    if (el.role) parts.push(`role=${el.role}`);
    parts.push(`"${el.label}"`);
    if (el.value) parts.push(`value="${el.value}"`);
    if (el.disabled) parts.push("(disabled)");
    return parts.join(" ");
  });

  return {
    ...readOnly,
    elements,
    textSummary: readOnly.mainText,
    formattedTree: lines.join("\n"),
  };
}
