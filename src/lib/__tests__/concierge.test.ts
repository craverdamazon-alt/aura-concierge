import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addMessage,
  createSession,
  createTask,
  createWatcher,
  deleteMemory,
  deleteWatcher,
  formatMemoriesForPrompt,
  getApproval,
  getLatestChannelChatId,
  getOrCreateChannelSession,
  getTask,
  getWatcher,
  listDueWatchers,
  listMessages,
  listPendingApprovals,
  listWatchers,
  recoverStaleStateOnBoot,
  resetDbForTests,
  updateWatcher,
  upsertMemory,
} from "@/lib/db";
import { splitTelegramMessage } from "@/lib/channels/telegram";
import {
  addVaultEntry,
  generateStrongPassword,
  getVaultEntrySecret,
  getVaultStatus,
  initializeVault,
  isDomainAllowedForAutofill,
  listVaultMetadata,
  lockVault,
  unlockVault,
} from "@/lib/vault";
import {
  discoverArtCraftApps,
  isReadOnlyArtCraftArgs,
  resolveSafeWorkspacePath,
} from "@/lib/artcraft";
import {
  computeNextRunAt,
  evaluateWatcherAlert,
} from "@/lib/scheduler/schedule-utils";
import {
  classifyActionRisk,
  requestUserApproval,
  tryResolveApprovalFromMessage,
} from "@/lib/agent/approval-gate";
import {
  buildTwimlMessage,
  buildTwimlVoiceGather,
  isAllowedPhone,
} from "@/lib/channels/twilio";
import { getProviderStatus } from "@/lib/agent/provider";
import { detectAccessGate, summarizeJsonLd } from "@/lib/browser/snapshot";

describe("Concierge Core", () => {
  beforeEach(() => {
    process.env.CONCIERGE_DB_PATH = ":memory:";
    resetDbForTests();
  });

  afterEach(() => {
    resetDbForTests();
  });

  it("persists sessions, messages, channel mapping, and memories", () => {
    const s1 = getOrCreateChannelSession("telegram", "12345", "Telegram • Alex");
    const s2 = getOrCreateChannelSession("telegram", "12345");
    expect(s1.id).toBe(s2.id);

    addMessage({
      sessionId: s1.id,
      role: "user",
      channel: "telegram",
      content: "Find a sushi spot for tonight",
    });

    const msgs = listMessages(s1.id);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].content).toBe("Find a sushi spot for tonight");

    const mem = upsertMemory({
      category: "dining",
      key: "dietary",
      value: "Vegetarian",
    });
    expect(formatMemoriesForPrompt()).toContain("[dining] dietary: Vegetarian");
    expect(deleteMemory(mem.id)).toBe(true);
    expect(formatMemoriesForPrompt()).toBe("No personal preferences saved yet.");
  });

  it("classifies high-risk vs safe browser actions accurately", () => {
    expect(
      classifyActionRisk({ actionType: "click", label: "Place Order" }).requiresApproval
    ).toBe(true);
    expect(
      classifyActionRisk({ actionType: "click", label: "Confirm Reservation" }).requiresApproval
    ).toBe(true);
    expect(
      classifyActionRisk({ actionType: "type", label: "Password", inputType: "password" }).requiresApproval
    ).toBe(true);
    expect(
      classifyActionRisk({ actionType: "type", label: "Credit Card Number", inputType: "text" }).requiresApproval
    ).toBe(true);

    expect(
      classifyActionRisk({ actionType: "click", label: "Search Restaurants" }).requiresApproval
    ).toBe(false);
    expect(
      classifyActionRisk({ actionType: "type", label: "City", inputType: "text" }).requiresApproval
    ).toBe(false);
  });

  it("pauses on HITL approval and resumes when resolved via message reply", async () => {
    const session = createSession({ channel: "telegram", externalChatId: "999" });
    const task = createTask(session.id, "Book dinner for 2 at 7pm");

    const approvalPromise = requestUserApproval({
      taskId: task.id,
      sessionId: session.id,
      actionType: "browser_click",
      summary: 'Click "Confirm Reservation"',
      riskReason: "Finalizing an external booking",
      targetUrl: "https://example.com/reserve",
      timeoutMs: 10000,
    });

    expect(listPendingApprovals(session.id)).toHaveLength(1);
    expect(getTask(task.id)?.status).toBe("waiting_approval");

    const handled = tryResolveApprovalFromMessage(session.id, "YES go ahead please");
    expect(handled.handled).toBe(true);

    const decision = await approvalPromise;
    expect(decision.approved).toBe(true);
    expect(decision.status).toBe("approved");
    expect(decision.note).toBe("go ahead please");
    expect(getTask(task.id)?.status).toBe("running");
    expect(listPendingApprovals(session.id)).toHaveLength(0);
  });

  it("escapes TwiML XML safely and checks owner phone allowlist", () => {
    const xml = buildTwimlMessage('Found 2 options: "A & B" <top>');
    expect(xml).toContain("&amp;");
    expect(xml).toContain("&lt;top&gt;");

    const voiceXml = buildTwimlVoiceGather({
      prompt: "Hello & welcome",
      actionUrl: "https://example.com/api/webhooks/twilio/voice",
    });
    expect(voiceXml).toContain("<Gather");
    expect(voiceXml).toContain("Hello &amp; welcome");

    process.env.CONCIERGE_OWNER_PHONE = "+15551234567";
    expect(isAllowedPhone("whatsapp:+15551234567")).toBe(true);
    expect(isAllowedPhone("+15559999999")).toBe(false);
    delete process.env.CONCIERGE_OWNER_PHONE;
  });

  it("reports provider configuration status cleanly", () => {
    const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const prevSiliconFlow = process.env.SILICONFLOW_API_KEY;
    const prevOpenAI = process.env.OPENAI_API_KEY;
    const prevAnthropic = process.env.ANTHROPIC_API_KEY;
    const prevProvider = process.env.CONCIERGE_LLM_PROVIDER;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.SILICONFLOW_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.CONCIERGE_LLM_PROVIDER;

    const unconfigured = getProviderStatus();
    expect(unconfigured.isConfigured).toBe(false);

    process.env.SILICONFLOW_API_KEY = "sf-test-key";
    const sfConfigured = getProviderStatus();
    expect(sfConfigured.isConfigured).toBe(true);
    expect(sfConfigured.activeProvider).toBe("siliconflow");
    expect(sfConfigured.activeModel).toBe("deepseek-ai/DeepSeek-V3.2");
    expect(sfConfigured.hybrid.hybridModeActive).toBe(false);

    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
    const hybridConfigured = getProviderStatus();
    expect(hybridConfigured.hybrid.hybridModeActive).toBe(true);
    expect(hybridConfigured.hybrid.geminiLiveSearchReady).toBe(true);
    expect(hybridConfigured.hybrid.siliconFlowReasonerReady).toBe(true);

    delete process.env.SILICONFLOW_API_KEY;
    const configured = getProviderStatus();
    expect(configured.isConfigured).toBe(true);
    expect(configured.activeProvider).toBe("gemini");

    if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
    else delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (prevSiliconFlow !== undefined) process.env.SILICONFLOW_API_KEY = prevSiliconFlow;
    else delete process.env.SILICONFLOW_API_KEY;
    if (prevOpenAI !== undefined) process.env.OPENAI_API_KEY = prevOpenAI;
    if (prevAnthropic !== undefined) process.env.ANTHROPIC_API_KEY = prevAnthropic;
    if (prevProvider !== undefined) process.env.CONCIERGE_LLM_PROVIDER = prevProvider;
  });

  it("extracts high-signal JSON-LD fields and detects login/captcha/block gates", () => {
    const summary = summarizeJsonLd([
      JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Restaurant",
        name: "Osteria Aura",
        priceRange: "$$$",
        aggregateRating: { "@type": "AggregateRating", ratingValue: 4.8, reviewCount: 312 },
        unrelatedBlob: "should be stripped out",
      }),
    ]);

    expect(summary).toContain("Osteria Aura");
    expect(summary).toContain("4.8");
    expect(summary).not.toContain("unrelatedBlob");

    expect(
      detectAccessGate({
        url: "https://example.com/menu",
        title: "Just a moment...",
        bodyText: "Verify you are human before continuing",
        hasPasswordInput: false,
        hasCaptchaIframe: true,
      })?.kind
    ).toBe("captcha");

    expect(
      detectAccessGate({
        url: "https://accounts.example.com/signin",
        title: "Sign in to Example",
        bodyText: "Enter your password",
        hasPasswordInput: true,
        hasCaptchaIframe: false,
      })?.kind
    ).toBe("login");

    expect(
      detectAccessGate({
        url: "https://example.com/product/123",
        title: "Noise Cancelling Headphones",
        bodyText: "Great headphones in stock for $299.",
        hasPasswordInput: false,
        hasCaptchaIframe: false,
      })
    ).toBeNull();
  });

  it("persists proactive watchers, computes schedules, and evaluates alert conditions", () => {
    const base = new Date("2026-11-30T10:00:00.000Z");
    const plus60 = computeNextRunAt(60, null, base);
    expect(plus60).toBe("2026-11-30T11:00:00.000Z");

    const w = createWatcher({
      name: "Sony Price Watch",
      prompt: "Check Sony WH-1000XM6 prices",
      intervalMinutes: 360,
      onlyAlertIf: "price drops under $320",
      notifyChannel: "both",
      nextRunAt: "2026-11-30T09:00:00.000Z",
    });

    expect(listWatchers()).toHaveLength(1);
    expect(listDueWatchers("2026-11-30T10:00:00.000Z")).toHaveLength(1);

    expect(
      evaluateWatcherAlert("[NO_ALERT] Lowest price is still $348.", w.onlyAlertIf)
    ).toEqual({
      shouldAlert: false,
      cleanText: "Lowest price is still $348.",
    });

    expect(
      evaluateWatcherAlert("[ALERT] Dropped to $299 at Best Buy!", w.onlyAlertIf)
    ).toEqual({
      shouldAlert: true,
      cleanText: "Dropped to $299 at Best Buy!",
    });

    expect(deleteWatcher(w.id)).toBe(true);
    expect(listWatchers()).toHaveLength(0);
  });

  it("returns the newest N messages in chronological order when history exceeds limit", () => {
    const s = createSession({ channel: "telegram", externalChatId: "555" });
    for (let i = 1; i <= 10; i++) {
      addMessage({
        sessionId: s.id,
        role: i % 2 === 1 ? "user" : "assistant",
        channel: "telegram",
        content: `msg-${i}`,
      });
    }
    const recent3 = listMessages(s.id, 3);
    expect(recent3.map((m) => m.content)).toEqual(["msg-8", "msg-9", "msg-10"]);
  });

  it("recovers stale state on boot, resolves Telegram chat fallback, splits long replies, and parses natural voice approvals", async () => {
    const s = createSession({ channel: "telegram", externalChatId: "888777" });
    expect(getLatestChannelChatId("telegram")).toBe("888777");

    const task = createTask(s.id, "Long task interrupted by reboot");
    const w = createWatcher({
      name: "Stuck Watcher",
      prompt: "Check price",
      intervalMinutes: 60,
      nextRunAt: "2026-11-30T09:00:00.000Z",
    });
    updateWatcher(w.id, { lastStatus: "running" });

    // Simulate natural spoken approval first ("Yeah, go for it")
    const approvalPromise = requestUserApproval({
      taskId: task.id,
      sessionId: s.id,
      actionType: "confirmation",
      summary: "Confirm action",
      riskReason: "Test",
      timeoutMs: 10000,
    });
    const voiceHandled = tryResolveApprovalFromMessage(s.id, "Yeah, go for it");
    expect(voiceHandled.handled).toBe(true);
    const voiceDecision = await approvalPromise;
    expect(voiceDecision.approved).toBe(true);

    // Now create an orphaned pending approval and run boot recovery
    void requestUserApproval({
      taskId: task.id,
      sessionId: s.id,
      actionType: "confirmation",
      summary: "Orphaned approval",
      riskReason: "Test reboot",
      timeoutMs: 10000,
    });
    const pendingBefore = listPendingApprovals(s.id);
    expect(pendingBefore).toHaveLength(1);

    const recovered = recoverStaleStateOnBoot();
    expect(recovered.expiredApprovals).toBe(1);
    expect(recovered.failedTasks).toBe(1);
    expect(recovered.resetWatchers).toBe(1);
    expect(getApproval(pendingBefore[0].id)?.status).toBe("expired");
    expect(getWatcher(w.id)?.lastStatus).toBe("idle");

    // Verify long Telegram message chunking preserves all text without truncation
    const longMsg = Array.from({ length: 120 }, (_, i) => `Paragraph ${i + 1}: ${"x".repeat(45)}`).join("\n\n");
    const chunks = splitTelegramMessage(longMsg, 1000);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.length <= 1000)).toBe(true);
    expect(chunks.join("\n\n")).toContain("Paragraph 120");
  });

  it("encrypts vault with AES-256-GCM + scrypt, detects tampering, and enforces anti-phishing domain rules", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-vault-test-"));
    const tmpVault = path.join(tmpDir, "vault.enc");
    process.env.CONCIERGE_VAULT_PATH = tmpVault;
    lockVault();

    try {
      expect(getVaultStatus().initialized).toBe(false);
      initializeVault("cobalt-velvet-mango-prism-42");
      expect(getVaultStatus().unlocked).toBe(true);

      const generated = generateStrongPassword(20);
      expect(generated.length).toBe(20);

      const meta = addVaultEntry({
        label: "OpenTable",
        domain: "https://www.opentable.com/login",
        username: "alex@example.com",
        password: generated,
        notes: "Personal account",
      });

      expect(meta.domain).toBe("opentable.com");
      // Metadata exposed to LLM must NEVER contain password
      expect("password" in meta).toBe(false);
      expect(listVaultMetadata()).toHaveLength(1);
      expect(getVaultEntrySecret(meta.id)?.password).toBe(generated);

      // Raw disk file must NOT contain plaintext password or username
      const rawFile = fs.readFileSync(tmpVault, "utf8");
      expect(rawFile).not.toContain(generated);
      expect(rawFile).not.toContain("alex@example.com");

      // Lock wipes in-memory entries
      lockVault();
      expect(getVaultStatus().unlocked).toBe(false);
      expect(listVaultMetadata()).toHaveLength(0);
      expect(getVaultEntrySecret(meta.id)).toBeNull();

      // Wrong master password rejected
      expect(() => unlockVault("wrong-master-password-123")).toThrow();

      // Correct master password unlocks and restores secret
      unlockVault("cobalt-velvet-mango-prism-42");
      expect(getVaultEntrySecret(meta.id)?.password).toBe(generated);

      // Tampering with 1 byte of ciphertext fails GCM auth tag
      lockVault();
      const parsed = JSON.parse(fs.readFileSync(tmpVault, "utf8"));
      const ctBuf = Buffer.from(parsed.ciphertextBase64, "base64");
      ctBuf[0] ^= 0xff;
      parsed.ciphertextBase64 = ctBuf.toString("base64");
      fs.writeFileSync(tmpVault, JSON.stringify(parsed));
      expect(() => unlockVault("cobalt-velvet-mango-prism-42")).toThrow();

      // Anti-phishing domain checks
      expect(
        isDomainAllowedForAutofill("https://login.opentable.com/auth", "opentable.com").allowed
      ).toBe(true);
      expect(
        isDomainAllowedForAutofill("https://evil-opentable.com/login", "opentable.com").allowed
      ).toBe(false);
      expect(
        isDomainAllowedForAutofill("http://opentable.com/login", "opentable.com").allowed
      ).toBe(false);
    } finally {
      lockVault();
      delete process.env.CONCIERGE_VAULT_PATH;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("discovers ArtCraft catalog, classifies read-only CLI args, and blocks workspace path traversal", () => {
    const apps = discoverArtCraftApps();
    expect(apps.length).toBeGreaterThanOrEqual(19);
    expect(apps.some((a) => a.id === "pdfcraft")).toBe(true);
    expect(apps.some((a) => a.id === "mailcraft")).toBe(true);
    expect(apps.some((a) => a.id === "wordcraft")).toBe(true);

    expect(isReadOnlyArtCraftArgs(["--help"])).toBe(true);
    expect(isReadOnlyArtCraftArgs(["info", "sample.pdf"])).toBe(true);
    expect(isReadOnlyArtCraftArgs(["combine", "a.pdf", "b.pdf"])).toBe(false);

    const safe = resolveSafeWorkspacePath("demo-pitch/brief.md");
    expect(safe.toLowerCase()).toContain("artcraft-projects");
    expect(() => resolveSafeWorkspacePath("../../Windows/System32")).toThrow(
      /Security block/
    );
  });
});
