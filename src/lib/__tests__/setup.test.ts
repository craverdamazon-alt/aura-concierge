import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getSetupStatus,
  mergeEnvLocalContent,
  saveSetupKeys,
} from "@/lib/setup";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Setup Wizard .env.local merge & status helpers", () => {
  it("merges allowed keys in place, preserves comments, and ignores disallowed keys", () => {
    const existing = [
      "# Aura config",
      "CONCIERGE_LLM_PROVIDER=siliconflow",
      "SILICONFLOW_API_KEY=old-key",
      "",
    ].join("\n");

    const merged = mergeEnvLocalContent(existing, {
      CONCIERGE_LLM_PROVIDER: "gemini",
      GOOGLE_GENERATIVE_AI_API_KEY: "AIza-test-key",
      DISALLOWED_KEY: "should-not-appear",
      OPENAI_API_KEY: "   ",
    });

    expect(merged).toContain("# Aura config");
    expect(merged).toContain("CONCIERGE_LLM_PROVIDER=gemini");
    expect(merged).toContain("SILICONFLOW_API_KEY=old-key");
    expect(merged).toContain("GOOGLE_GENERATIVE_AI_API_KEY=AIza-test-key");
    expect(merged).not.toContain("DISALLOWED_KEY");
    expect(merged).not.toContain("OPENAI_API_KEY");
  });

  it("writes merged keys to a custom env file and never leaks raw secrets in status", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-setup-"));
    tempDirs.push(dir);
    const envPath = path.join(dir, ".env.local");

    const res = saveSetupKeys(
      {
        CONCIERGE_LLM_PROVIDER: "gemini",
        GOOGLE_GENERATIVE_AI_API_KEY: "AIza-secret-value-12345",
      },
      envPath
    );

    expect(res.savedKeys).toEqual([
      "CONCIERGE_LLM_PROVIDER",
      "GOOGLE_GENERATIVE_AI_API_KEY",
    ]);
    expect(fs.existsSync(envPath)).toBe(true);

    const status = getSetupStatus();
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain("AIza-secret-value-12345");
    expect(status.configuredKeys.GOOGLE_GENERATIVE_AI_API_KEY).toBe(true);
  });
});
