import { describe, expect, it } from "vitest";
import {
  checkGovernanceSelfTest,
  formatAuditReportForAgent,
  type IntegrityAuditReport,
} from "@/lib/scheduler/integrity-audit";

describe("integrity audit", () => {
  it("passes governance self-test for HITL, prop-firm block, skill scanner, and .gitignore", () => {
    const check = checkGovernanceSelfTest();
    expect(check.status).toBe("ok");
  });

  it("formats audit report cleanly for agent/Telegram delivery", () => {
    const sample: IntegrityAuditReport = {
      timestamp: "2026-12-06T14:00:00.000Z",
      overall: "warn",
      summary: { ok: 2, warn: 1, fail: 0 },
      checks: [
        { id: "governance", label: "Governance", status: "ok", detail: "All verified" },
        { id: "ollama", label: "Ollama", status: "warn", detail: "Offline" },
      ],
    };
    const text = formatAuditReportForAgent(sample);
    expect(text).toContain("Overall: WARN (2 ok, 1 warn, 0 fail)");
    expect(text).toContain("[OK] Governance: All verified");
    expect(text).toContain("[WARN] Ollama: Offline");
  });
});
