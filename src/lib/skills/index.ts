import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanSkillSecurity } from "@/lib/agent/policy";

export interface SkillMetadata {
  name: string;
  description: string;
  filePath: string;
  source?: "local" | "global";
}

export interface ListSkillsOptions {
  includeGlobal?: boolean;
  globalSkillsDir?: string;
}

const DEFAULT_SKILLS_DIR = path.join(process.cwd(), "skills");

export function getGlobalSkillsDir(): string {
  const configured = process.env.AURA_GLOBAL_SKILLS_DIR;
  if (configured && configured.trim()) {
    return path.resolve(configured.trim());
  }
  return path.join(os.homedir(), ".agents", "skills");
}

export function parseSkillFrontmatter(
  raw: string,
  fallbackName: string
): { name: string; description: string; body: string } {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!fmMatch) {
    return {
      name: fallbackName,
      description: "Custom Aura skill playbook.",
      body: raw.trim(),
    };
  }

  const header = fmMatch[1];
  const body = fmMatch[2].trim();
  let name = fallbackName;
  let description = "Custom Aura skill playbook.";

  for (const line of header.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim().replace(/^["']|["']$/g, "");
    if (key === "name" && val) name = val;
    if (key === "description" && val) description = val;
  }

  return { name, description, body };
}

function scanSkillsInDir(
  skillsDir: string,
  source: "local" | "global"
): SkillMetadata[] {
  if (!fs.existsSync(skillsDir)) return [];

  const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  const skills: SkillMetadata[] = [];

  for (const entry of entries) {
    let filePath: string | null = null;
    let fallbackName = entry.name;

    if (entry.isDirectory()) {
      const candidate = path.join(skillsDir, entry.name, "SKILL.md");
      if (fs.existsSync(candidate)) {
        filePath = candidate;
      }
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      filePath = path.join(skillsDir, entry.name);
      fallbackName = entry.name.replace(/\.md$/i, "");
    }

    if (!filePath) continue;
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = parseSkillFrontmatter(raw, fallbackName);
      skills.push({
        name: parsed.name,
        description: parsed.description,
        filePath,
        source,
      });
    } catch {
      // Skip unreadable skill files
    }
  }

  return skills;
}

export function listSkills(
  skillsDir = DEFAULT_SKILLS_DIR,
  options?: ListSkillsOptions
): SkillMetadata[] {
  const localSkills = scanSkillsInDir(skillsDir, "local");
  const shouldIncludeGlobal =
    options?.includeGlobal ?? skillsDir === DEFAULT_SKILLS_DIR;

  if (!shouldIncludeGlobal) {
    return localSkills.sort((a, b) => a.name.localeCompare(b.name));
  }

  const globalDir = options?.globalSkillsDir ?? getGlobalSkillsDir();
  if (path.resolve(globalDir) === path.resolve(skillsDir)) {
    return localSkills.sort((a, b) => a.name.localeCompare(b.name));
  }

  const byName = new Map<string, SkillMetadata>();
  for (const skill of localSkills) {
    byName.set(skill.name.toLowerCase(), skill);
  }
  for (const skill of scanSkillsInDir(globalDir, "global")) {
    const key = skill.name.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, skill);
    }
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function readSkillContent(
  skillName: string,
  skillsDir = DEFAULT_SKILLS_DIR,
  options?: ListSkillsOptions
): { ok: boolean; name: string; content: string; source?: "local" | "global" } {
  const normalized = skillName.trim().toLowerCase();
  const skills = listSkills(skillsDir, options);
  const match = skills.find((s) => s.name.toLowerCase() === normalized);
  if (!match) {
    const available =
      skills.length > 0 ? skills.map((s) => s.name).join(", ") : "none";
    return {
      ok: false,
      name: skillName,
      content: `Skill "${skillName}" not found. Available skills: ${available}.`,
    };
  }

  const raw = fs.readFileSync(match.filePath, "utf8");
  if (match.source === "global") {
    const security = scanSkillSecurity(raw);
    if (!security.safe) {
      return {
        ok: false,
        name: match.name,
        source: "global",
        content: `Global skill "${match.name}" was blocked by security scanner: ${security.issues.join(" ")}`,
      };
    }
  }
  const parsed = parseSkillFrontmatter(raw, match.name);
  return {
    ok: true,
    name: match.name,
    content: parsed.body,
    source: match.source,
  };
}

export function formatSkillsForPrompt(skillsDir = DEFAULT_SKILLS_DIR): string {
  const skills = listSkills(skillsDir);
  if (skills.length === 0) return "";
  const lines = skills.map((s) => `- **${s.name}**: ${s.description}`);
  return [
    "## Available On-Demand Skills",
    "When a request matches one of these skills, call `read_skill` with its exact name before proceeding:",
    ...lines,
  ].join("\n");
}

export function formatSkillCandidatesForPrompt(
  recurringTopics: Array<{ category: string; count: number; keys: string[] }>,
  skillsDir = DEFAULT_SKILLS_DIR
): string {
  if (recurringTopics.length === 0) return "";
  const existing = listSkills(skillsDir);
  const unmatched = recurringTopics.filter((topic) => {
    const cat = topic.category.toLowerCase();
    return !existing.some(
      (s) =>
        s.name.toLowerCase().includes(cat) ||
        s.description.toLowerCase().includes(cat)
    );
  });
  if (unmatched.length === 0) return "";

  const lines = unmatched.map(
    (t) =>
      `- **${t.category}** (${t.count} saved memories: ${t.keys.slice(0, 5).join(", ")})`
  );
  return [
    "## Recurring Memory Topics Without a Skill Yet",
    "When the user's request touches one of these recurring topics, briefly offer once at the end of your reply to write a reusable Skill playbook via `create_skill`:",
    ...lines,
  ].join("\n");
}

export function saveSkill(
  params: { name: string; description: string; body: string },
  skillsDir = DEFAULT_SKILLS_DIR
): SkillMetadata {
  const security = scanSkillSecurity(
    `${params.name}\n${params.description}\n${params.body}`
  );
  if (!security.safe) {
    throw new Error(`Skill rejected by security scanner: ${security.issues.join(" ")}`);
  }

  const slug = params.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) {
    throw new Error("Skill name must contain letters or numbers.");
  }

  const folder = path.join(skillsDir, slug);
  fs.mkdirSync(folder, { recursive: true });
  const filePath = path.join(folder, "SKILL.md");
  const cleanDesc = params.description.trim().replace(/\r?\n/g, " ");
  const content = [
    "---",
    `name: ${slug}`,
    `description: ${cleanDesc || "Custom Aura skill playbook."}`,
    "---",
    "",
    params.body.trim(),
    "",
  ].join("\n");
  fs.writeFileSync(filePath, content, "utf8");
  return {
    name: slug,
    description: cleanDesc || "Custom Aura skill playbook.",
    filePath,
  };
}

export function deleteSkill(
  skillName: string,
  skillsDir = DEFAULT_SKILLS_DIR
): boolean {
  const normalized = skillName.trim().toLowerCase();
  const match = listSkills(skillsDir).find(
    (s) => s.name.toLowerCase() === normalized
  );
  if (!match) return false;
  const resolvedRoot = path.resolve(skillsDir);
  const resolvedFile = path.resolve(match.filePath);
  if (!resolvedFile.startsWith(resolvedRoot)) return false;

  const parentDir = path.dirname(resolvedFile);
  if (parentDir !== resolvedRoot && path.basename(resolvedFile) === "SKILL.md") {
    fs.rmSync(parentDir, { recursive: true, force: true });
  } else {
    fs.rmSync(resolvedFile, { force: true });
  }
  return true;
}
