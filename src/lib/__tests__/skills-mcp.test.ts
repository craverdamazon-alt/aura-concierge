import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteSkill,
  formatSkillCandidatesForPrompt,
  formatSkillsForPrompt,
  listSkills,
  parseSkillFrontmatter,
  readSkillContent,
  saveSkill,
} from "@/lib/skills";
import {
  deleteMcpServer,
  getMcpStatusSummary,
  isHighImpactMcpTool,
  isPropFirmPayloadBlocked,
  loadMcpConfig,
  MCP_PRESETS,
  toggleMcpServer,
  upsertMcpServer,
} from "@/lib/mcp";
import {
  formatSubagentReport,
  SPECIALIST_SYSTEM_PROMPTS,
} from "@/lib/agent/subagent";

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("skills loader", () => {
  it("parses YAML frontmatter and body cleanly", () => {
    const parsed = parseSkillFrontmatter(
      "---\nname: travel-plan\ndescription: Plan trips cleanly.\n---\n\n# Steps\n1. Check flights.",
      "fallback"
    );
    expect(parsed.name).toBe("travel-plan");
    expect(parsed.description).toBe("Plan trips cleanly.");
    expect(parsed.body).toBe("# Steps\n1. Check flights.");
  });

  it("discovers folder SKILL.md and standalone .md skills and formats prompt block", () => {
    const dir = makeTempDir();
    fs.mkdirSync(path.join(dir, "alpha"));
    fs.writeFileSync(
      path.join(dir, "alpha", "SKILL.md"),
      "---\nname: alpha\ndescription: Alpha workflow\n---\nDo alpha.",
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "beta.md"),
      "---\nname: beta\ndescription: Beta workflow\n---\nDo beta.",
      "utf8"
    );

    const skills = listSkills(dir);
    expect(skills.map((s) => s.name)).toEqual(["alpha", "beta"]);

    const loaded = readSkillContent("alpha", dir);
    expect(loaded.ok).toBe(true);
    expect(loaded.content).toBe("Do alpha.");

    const missing = readSkillContent("gamma", dir);
    expect(missing.ok).toBe(false);
    expect(missing.content).toContain("alpha, beta");

    const prompt = formatSkillsForPrompt(dir);
    expect(prompt).toContain("Available On-Demand Skills");
    expect(prompt).toContain("**alpha**: Alpha workflow");

    const suggestionBlock = formatSkillCandidatesForPrompt(
      [
        { category: "alpha", count: 4, keys: ["k1", "k2"] },
        { category: "travel", count: 3, keys: ["airline", "seat", "hotel"] },
      ],
      dir
    );
    expect(suggestionBlock).not.toContain("**alpha**");
    expect(suggestionBlock).toContain("**travel**");
    expect(suggestionBlock).toContain("create_skill");
  });
});

describe("mcp config loader", () => {
  it("returns empty config cleanly when mcp.json does not exist", () => {
    const dir = makeTempDir();
    const res = loadMcpConfig(path.join(dir, "mcp.json"));
    expect(res.exists).toBe(false);
    expect(res.error).toBeNull();
    expect(res.config.mcpServers).toEqual({});
  });

  it("parses valid stdio and sse server definitions", () => {
    const dir = makeTempDir();
    const cfgPath = path.join(dir, "mcp.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        mcpServers: {
          docs: { transport: "sse", url: "http://localhost:9000/sse", enabled: true },
          localfs: { command: "npx", args: ["-y", "server-fs"], enabled: false },
        },
      }),
      "utf8"
    );

    const summary = getMcpStatusSummary(cfgPath);
    expect(summary.configExists).toBe(true);
    expect(summary.error).toBeNull();
    expect(summary.servers).toEqual([
      {
        name: "docs",
        transport: "sse",
        enabled: true,
        url: "http://localhost:9000/sse",
      },
      {
        name: "localfs",
        transport: "stdio",
        enabled: false,
        command: "npx",
        args: ["-y", "server-fs"],
      },
    ]);
  });

  it("supports saving/deleting skills and upserting/toggling/deleting MCP servers", () => {
    const dir = makeTempDir();
    const cfgPath = path.join(dir, "mcp.json");

    expect(MCP_PRESETS.some((p) => p.id === "gmail")).toBe(true);
    expect(MCP_PRESETS.some((p) => p.id === "gdrive")).toBe(true);

    upsertMcpServer(
      "gmail",
      { transport: "stdio", command: "npx", args: ["-y", "gmail-mcp"], enabled: true },
      cfgPath
    );
    let summary = getMcpStatusSummary(cfgPath);
    expect(summary.servers).toHaveLength(1);
    expect(summary.servers[0].enabled).toBe(true);

    toggleMcpServer("gmail", false, cfgPath);
    summary = getMcpStatusSummary(cfgPath);
    expect(summary.servers[0].enabled).toBe(false);

    deleteMcpServer("gmail", cfgPath);
    expect(getMcpStatusSummary(cfgPath).servers).toHaveLength(0);

    const saved = saveSkill(
      { name: "My Custom Skill", description: "Test skill", body: "Step 1." },
      dir
    );
    expect(saved.name).toBe("my-custom-skill");
    expect(listSkills(dir).map((s) => s.name)).toEqual(["my-custom-skill"]);
    expect(deleteSkill("my-custom-skill", dir)).toBe(true);
    expect(listSkills(dir)).toHaveLength(0);
  });

  it("formats parallel specialist reports and enforces MCP governance rules", () => {
    const presetIds = MCP_PRESETS.map((p) => p.id);
    expect(presetIds).toContain("kilo-vps");
    expect(presetIds).toContain("floot");
    expect(presetIds).toContain("n8n");
    expect(presetIds).toContain("huggingface");
    expect(presetIds).toContain("hubspot");

    expect(isHighImpactMcpTool("delegate_to_kilo")).toBe(true);
    expect(isHighImpactMcpTool("publish_app")).toBe(true);
    expect(isHighImpactMcpTool("delete_project")).toBe(true);
    expect(isHighImpactMcpTool("send_email")).toBe(true);
    expect(isHighImpactMcpTool("list_projects")).toBe(false);

    expect(isPropFirmPayloadBlocked({ broker: "TopstepX" })).toBe(true);
    expect(isPropFirmPayloadBlocked({ broker: "The Trading Pit" })).toBe(true);
    expect(isPropFirmPayloadBlocked({ app: "Todo Demo" })).toBe(false);

    expect(Object.keys(SPECIALIST_SYSTEM_PROMPTS)).toEqual([
      "research",
      "development",
      "data_analyst",
      "market_intelligence",
      "administration",
      "qa",
    ]);

    const report = formatSubagentReport([
      {
        label: "Pricing",
        role: "market_intelligence",
        ok: true,
        summary: "$49/month for Pro plan.",
        sources: [{ title: "Pricing Page", url: "https://example.com/pricing" }],
      },
    ]);
    expect(report).toContain("### Specialist [market_intelligence]: Pricing (OK)");
    expect(report).toContain("$49/month for Pro plan.");
    expect(report).toContain("https://example.com/pricing");
  });
});
