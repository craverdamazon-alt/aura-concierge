import { generateText } from "ai";
import { browserManager } from "@/lib/browser/manager";
import { runGeminiLiveSearch, runWebSearchFallback } from "./live-search";
import { getLanguageModel, getProviderStatus } from "./provider";

export type SpecialistRole =
  | "research"
  | "development"
  | "data_analyst"
  | "market_intelligence"
  | "administration"
  | "qa";

export const SPECIALIST_SYSTEM_PROMPTS: Record<SpecialistRole, string> = {
  research:
    "You are Aura's Research Specialist subagent. Fact-check claims, synthesize live web sources, and return concise bulleted findings with exact numbers, dates, and URLs.",
  development:
    "You are Aura's Software Development Specialist subagent. Turn ideas into crisp application specs, data models, API contracts, and step-by-step build instructions suitable for Floot MCP or local code.",
  data_analyst:
    "You are Aura's Data Analyst Specialist subagent. Analyze metrics, spreadsheets, financial or historical datasets, and return clear quantitative takeaways, formulas, and anomalies. Never reference or automate prop-firm trading accounts.",
  market_intelligence:
    "You are Aura's Market Intelligence Specialist subagent. Evaluate competitors, pricing tiers, demand signals, and commercial viability with concrete evidence and risks.",
  administration:
    "You are Aura's Administration Specialist subagent. Draft crisp emails, meeting agendas, project trackers, and structured summaries ready for owner review.",
  qa:
    "You are Aura's Quality Assurance Specialist subagent. Audit specifications, apps, or plans for edge cases, security gaps, missing approvals, and test checklists.",
};

export interface ResearchSubtask {
  label: string;
  question: string;
  urls?: string[];
  role?: SpecialistRole;
  context?: string;
  useLiveSearch?: boolean;
}

export interface ResearchSubagentResult {
  label: string;
  role: SpecialistRole;
  ok: boolean;
  summary: string;
  sources: Array<{ title: string; url: string }>;
}

async function executeSingleSubagent(
  task: ResearchSubtask
): Promise<ResearchSubagentResult> {
  const role: SpecialistRole = task.role ?? "research";
  const { label, question, urls, context: extraContext } = task;
  const shouldSearch =
    task.useLiveSearch ?? (role === "research" || role === "market_intelligence");
  const systemPrompt = SPECIALIST_SYSTEM_PROMPTS[role];

  try {
    const collectedSources: Array<{ title: string; url: string }> = [];
    const contextSections: string[] = [];

    if (extraContext?.trim()) {
      contextSections.push(`Provided Context:\n${extraContext.trim().slice(0, 3000)}`);
    }

    if (urls && urls.length > 0) {
      const pages = await browserManager.readUrls(urls.slice(0, 3));
      const pageBlock = pages
        .map((p, i) =>
          p.ok && p.data
            ? `[${i + 1}] ${p.data.title || p.data.url}\nURL: ${p.data.url}\nContent:\n${p.data.mainText.slice(0, 1800)}`
            : `[${i + 1}] ${p.requestedUrl}: ERROR ${p.error}`
        )
        .join("\n\n---\n\n");
      contextSections.push(`Extracted Pages:\n${pageBlock}`);
      for (const p of pages) {
        if (p.ok && p.data) {
          collectedSources.push({
            title: p.data.title || p.data.url,
            url: p.data.url,
          });
        }
      }
    } else if (shouldSearch) {
      const live = await runGeminiLiveSearch(question);
      if (live.ok && live.answer) {
        if (role === "research" && !extraContext) {
          return {
            label,
            role,
            ok: true,
            summary: live.answer,
            sources: live.sources,
          };
        }
        contextSections.push(`Live Search Findings:\n${live.answer}`);
        collectedSources.push(...live.sources);
      } else {
        const fallback = await runWebSearchFallback(question);
        if (fallback.ok && fallback.answer) {
          if (role === "research" && !extraContext) {
            return {
              label,
              role,
              ok: true,
              summary: fallback.answer,
              sources: fallback.sources,
            };
          }
          contextSections.push(`Live Search Findings:\n${fallback.answer}`);
          collectedSources.push(...fallback.sources);
        } else if (role === "research") {
          return {
            label,
            role,
            ok: false,
            summary: fallback.error || live.error || "Subagent search failed.",
            sources: [],
          };
        }
      }
    }

    const status = getProviderStatus();
    if (!status.isConfigured) {
      return {
        label,
        role,
        ok: true,
        summary: contextSections.join("\n\n").slice(0, 1400) || "(no LLM configured)",
        sources: collectedSources,
      };
    }

    const { model } = getLanguageModel();
    const synth = await generateText({
      model,
      maxRetries: 1,
      system: `${systemPrompt} Be concise, concrete, and structured (max 8 bullets).`,
      prompt: [
        `Assigned Task (${label}): ${question}`,
        ...contextSections,
      ].join("\n\n"),
    });

    return {
      label,
      role,
      ok: true,
      summary: synth.text.trim() || "(no summary)",
      sources: collectedSources,
    };
  } catch (err) {
    return {
      label,
      role,
      ok: false,
      summary: err instanceof Error ? err.message : String(err),
      sources: [],
    };
  }
}

export async function runParallelResearchSubagents(
  tasks: ResearchSubtask[]
): Promise<ResearchSubagentResult[]> {
  const capped = tasks.slice(0, 4);
  return Promise.all(capped.map((t) => executeSingleSubagent(t)));
}

export function formatSubagentReport(
  results: ResearchSubagentResult[]
): string {
  return results
    .map((r) => {
      const srcLines = r.sources
        .slice(0, 4)
        .map((s) => `  - ${s.title}: ${s.url}`)
        .join("\n");
      return [
        `### Specialist [${r.role}]: ${r.label} (${r.ok ? "OK" : "ERROR"})`,
        r.summary,
        srcLines ? `Sources:\n${srcLines}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n---\n\n");
}
