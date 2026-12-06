import fs from "node:fs";
import path from "node:path";
import { experimental_createMCPClient, tool, type ToolSet } from "ai";
import { Experimental_StdioMCPTransport } from "ai/mcp-stdio";
import { z } from "zod";
import { requestUserApproval } from "@/lib/agent/approval-gate";
import { containsBlockedTarget, evaluateToolPolicy } from "@/lib/agent/policy";

const StdioServerSchema = z.object({
  transport: z.literal("stdio").optional().default("stdio"),
  command: z.string().min(1),
  args: z.array(z.string()).optional().default([]),
  env: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional().default(true),
});

const SseServerSchema = z.object({
  transport: z.literal("sse"),
  url: z.string().url(),
  headers: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional().default(true),
});

const McpServerEntrySchema = z.union([SseServerSchema, StdioServerSchema]);

const McpConfigSchema = z.object({
  mcpServers: z.record(z.string(), McpServerEntrySchema).default({}),
});

export type McpServerEntry = z.infer<typeof McpServerEntrySchema>;
export type McpConfig = z.infer<typeof McpConfigSchema>;

export interface McpServerSummary {
  name: string;
  transport: "stdio" | "sse";
  enabled: boolean;
  command?: string;
  args?: string[];
  url?: string;
  connected?: boolean;
  toolCount?: number;
  error?: string;
}

export interface McpPreset {
  id: string;
  label: string;
  description: string;
  docsUrl: string;
  transport: "stdio" | "sse";
  command?: string;
  args?: string[];
  url?: string;
  envKeys?: string[];
}

export const MCP_PRESETS: McpPreset[] = [
  {
    id: "mailcraft",
    label: "MailCraft (ArtCraft Email)",
    description:
      "Read inbox, search threads, draft replies, and send emails via your bespoke ArtCraft MailCraft mailbox (HITL-gated).",
    docsUrl: "https://artcraft.app",
    transport: "stdio",
    command: "C:\\Program Files\\MailCraft\\mailcraft-cli.exe",
    args: [
      "mcp",
      "--file",
      "C:\\AGTEST\\artcraft-projects\\mailcraft\\aura.mailcraft",
      "--files",
      "C:\\AGTEST\\artcraft-projects\\mailcraft",
      "--allow",
      "send",
    ],
  },
  {
    id: "kilo-vps",
    label: "Kilo (Coding & Automation Specialist)",
    description:
      "Delegate multi-file coding, terminal build/test loops, and heavy PC/VPS tasks to your Kilo MCP bridge (HITL-gated).",
    docsUrl: "https://kilocode.ai/docs",
    transport: "stdio",
    command: "C:\\Program Files\\nodejs\\node.exe",
    args: ["C:\\AgentStack\\kilo-mcp-bridge.mjs"],
    envKeys: ["KILO_SERVER_URL"],
  },
  {
    id: "floot",
    label: "Floot (App Builder)",
    description:
      "Design, build, test, and publish full-stack web & mobile apps via Floot's hosted MCP (OAuth 2.1 browser sign-in).",
    docsUrl: "https://floot.com/.well-known/mcp.json",
    transport: "stdio",
    command: "npx",
    args: ["-y", "mcp-remote", "https://mcp.floot.com/mcp"],
  },
  {
    id: "n8n",
    label: "n8n (Workflow Orchestrator)",
    description:
      "Connect Aura to your self-hosted or cloud n8n MCP workflow server to coordinate multi-step automations.",
    docsUrl: "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-langchain.mcptrigger/",
    transport: "sse",
    url: "http://localhost:5678/mcp/aura/sse",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    description:
      "Discover open-source models, Spaces, datasets, and specialist AI tools on Hugging Face via MCP.",
    docsUrl: "https://huggingface.co/mcp",
    transport: "stdio",
    command: "npx",
    args: ["-y", "mcp-remote", "https://huggingface.co/mcp"],
  },
  {
    id: "hubspot",
    label: "HubSpot CRM",
    description:
      "Manage contacts, deals, notes, and structured business records via HubSpot MCP.",
    docsUrl: "https://developers.hubspot.com/mcp",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@hubspot/mcp-server"],
    envKeys: ["PRIVATE_APP_ACCESS_TOKEN"],
  },
  {
    id: "gmail",
    label: "Gmail",
    description: "Read, search, draft, and organize Gmail messages via MCP.",
    docsUrl: "https://github.com/GongRzhe/Gmail-MCP-Server",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@gongrzhe/server-gmail-autoauth-mcp"],
  },
  {
    id: "gdrive",
    label: "Google Drive",
    description: "Search and read files stored in your Google Drive.",
    docsUrl: "https://github.com/modelcontextprotocol/servers-archived/tree/main/src/gdrive",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-gdrive"],
  },
  {
    id: "gcalendar",
    label: "Google Calendar",
    description: "List upcoming events, check availability, and create calendar entries.",
    docsUrl: "https://github.com/nspady/google-calendar-mcp",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@cocal/google-calendar-mcp"],
  },
  {
    id: "github",
    label: "GitHub",
    description: "Search repos, inspect issues/PRs, and read code via GitHub MCP.",
    docsUrl: "https://github.com/github/github-mcp-server",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envKeys: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
  },
  {
    id: "filesystem",
    label: "Local Filesystem",
    description: "Allow Aura to read and search files inside a chosen local folder.",
    docsUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "C:\\Users\\Windows\\Desktop"],
  },
];

export function isHighImpactMcpTool(toolName: string): boolean {
  return evaluateToolPolicy(toolName).tier === "confirmed";
}

export function isPropFirmPayloadBlocked(args: unknown): boolean {
  return containsBlockedTarget(args) !== null;
}

export const LAZY_MCP_TOOL_THRESHOLD = 12;

export interface McpCatalogEntry {
  server: string;
  toolName: string;
  fullName: string;
  description: string;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

export function buildLazyMcpProxyTools(catalog: McpCatalogEntry[]): ToolSet {
  const byKey = new Map<string, McpCatalogEntry>();
  for (const item of catalog) {
    byKey.set(`${item.server}:${item.toolName}`.toLowerCase(), item);
    byKey.set(item.fullName.toLowerCase(), item);
  }

  return {
    mcp_search_tools: tool({
      description: `Search ${catalog.length} connected external MCP tools on demand by keyword or server name (lazy tool loading to save context tokens). Call this before mcp_execute_tool.`,
      parameters: z.object({
        query: z
          .string()
          .min(1)
          .describe("Keyword(s) describing the capability you need, e.g. 'create page', 'email', 'drive'"),
        server: z
          .string()
          .optional()
          .describe("Optional MCP server name filter (e.g. 'floot', 'gmail', 'kilo-vps')"),
      }),
      execute: async ({ query, server }) => {
        const terms = query
          .toLowerCase()
          .split(/\s+/)
          .filter((t) => t.length >= 2);
        const srvFilter = server?.trim().toLowerCase();

        const scored = catalog
          .filter((c) => !srvFilter || c.server.toLowerCase().includes(srvFilter))
          .map((c) => {
            const hay = `${c.server} ${c.toolName} ${c.description}`.toLowerCase();
            let score = 0;
            for (const term of terms) {
              if (c.toolName.toLowerCase().includes(term)) score += 3;
              else if (hay.includes(term)) score += 1;
            }
            return { item: c, score };
          })
          .filter((x) => x.score > 0 || terms.length === 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 10);

        if (scored.length === 0) {
          const servers = Array.from(new Set(catalog.map((c) => c.server))).join(", ");
          return `No MCP tools matched "${query}". Connected servers: ${servers}.`;
        }

        return scored
          .map(
            ({ item }, i) =>
              `${i + 1}. server="${item.server}" toolName="${item.toolName}"\n   ${item.description || "(no description)"}`
          )
          .join("\n\n");
      },
    }),

    mcp_execute_tool: tool({
      description:
        "Execute a specific external MCP tool discovered via mcp_search_tools. High-impact tools automatically pause for HITL approval.",
      parameters: z.object({
        server: z.string().min(1).describe("MCP server name from mcp_search_tools"),
        toolName: z.string().min(1).describe("Exact toolName from mcp_search_tools"),
        args: z
          .record(z.string(), z.unknown())
          .optional()
          .default({})
          .describe("JSON arguments object for the target MCP tool"),
      }),
      execute: async ({ server, toolName, args }) => {
        const entry =
          byKey.get(`${server}:${toolName}`.toLowerCase()) ||
          byKey.get(toolName.toLowerCase());
        if (!entry) {
          return `MCP tool "${toolName}" on server "${server}" not found. Call mcp_search_tools first.`;
        }
        return entry.execute(args ?? {});
      },
    }),
  };
}

const DEFAULT_MCP_CONFIG_PATH = path.join(process.cwd(), "mcp.json");

export function loadMcpConfig(
  configPath = DEFAULT_MCP_CONFIG_PATH
): { config: McpConfig; exists: boolean; error: string | null } {
  if (!fs.existsSync(configPath)) {
    return { config: { mcpServers: {} }, exists: false, error: null };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const parsed = McpConfigSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        config: { mcpServers: {} },
        exists: true,
        error: `Invalid mcp.json: ${parsed.error.issues[0]?.message || "schema error"}`,
      };
    }
    return { config: parsed.data, exists: true, error: null };
  } catch (err) {
    return {
      config: { mcpServers: {} },
      exists: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function getMcpStatusSummary(
  configPath = DEFAULT_MCP_CONFIG_PATH
): {
  configExists: boolean;
  error: string | null;
  servers: McpServerSummary[];
} {
  const { config, exists, error } = loadMcpConfig(configPath);
  const servers: McpServerSummary[] = Object.entries(config.mcpServers).map(
    ([name, entry]) => ({
      name,
      transport: entry.transport,
      enabled: entry.enabled,
      ...(entry.transport === "stdio"
        ? { command: entry.command, args: entry.args }
        : { url: entry.url }),
    })
  );
  return { configExists: exists, error, servers };
}

function writeMcpConfig(config: McpConfig, configPath = DEFAULT_MCP_CONFIG_PATH) {
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
}

export function upsertMcpServer(
  name: string,
  entry: McpServerEntry,
  configPath = DEFAULT_MCP_CONFIG_PATH
): McpServerSummary[] {
  const cleanName = sanitizeToolSegment(name.trim()).toLowerCase();
  if (!cleanName) throw new Error("Server name is required.");
  const parsed = McpServerEntrySchema.parse(entry);
  const { config } = loadMcpConfig(configPath);
  config.mcpServers[cleanName] = parsed;
  writeMcpConfig(config, configPath);
  return getMcpStatusSummary(configPath).servers;
}

export function toggleMcpServer(
  name: string,
  enabled: boolean,
  configPath = DEFAULT_MCP_CONFIG_PATH
): McpServerSummary[] {
  const { config } = loadMcpConfig(configPath);
  if (!config.mcpServers[name]) {
    throw new Error(`MCP server "${name}" not found.`);
  }
  config.mcpServers[name].enabled = enabled;
  writeMcpConfig(config, configPath);
  return getMcpStatusSummary(configPath).servers;
}

export function deleteMcpServer(
  name: string,
  configPath = DEFAULT_MCP_CONFIG_PATH
): McpServerSummary[] {
  const { config } = loadMcpConfig(configPath);
  delete config.mcpServers[name];
  writeMcpConfig(config, configPath);
  return getMcpStatusSummary(configPath).servers;
}

export async function testMcpServerConnection(
  name: string,
  configPath = DEFAULT_MCP_CONFIG_PATH
): Promise<{ ok: boolean; toolNames: string[]; error?: string }> {
  const { config } = loadMcpConfig(configPath);
  const entry = config.mcpServers[name];
  if (!entry) {
    return { ok: false, toolNames: [], error: `Server "${name}" not found.` };
  }

  let client: Awaited<ReturnType<typeof experimental_createMCPClient>> | null = null;
  try {
    client =
      entry.transport === "sse"
        ? await experimental_createMCPClient({
            transport: {
              type: "sse",
              url: entry.url,
              headers: entry.headers,
            },
          })
        : await experimental_createMCPClient({
            transport: new Experimental_StdioMCPTransport({
              command: entry.command,
              args: entry.args,
              env: entry.env,
            }),
          });
    const tools = await client.tools();
    return { ok: true, toolNames: Object.keys(tools) };
  } catch (err) {
    return {
      ok: false,
      toolNames: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (client) {
      await client.close().catch(() => {});
    }
  }
}

function sanitizeToolSegment(input: string): string {
  return input.replace(/[^a-zA-Z0-9_]/g, "_").replace(/_+/g, "_");
}

export async function connectMcpTools(options?: {
  configPath?: string;
  sessionId?: string;
  taskId?: string;
}): Promise<{
  tools: ToolSet;
  servers: McpServerSummary[];
  closeAll: () => Promise<void>;
}> {
  const configPath = options?.configPath ?? DEFAULT_MCP_CONFIG_PATH;
  const sessionId = options?.sessionId;
  const taskId = options?.taskId;
  const { config } = loadMcpConfig(configPath);
  const entries = Object.entries(config.mcpServers).filter(
    ([, cfg]) => cfg.enabled
  );

  if (entries.length === 0) {
    return { tools: {}, servers: [], closeAll: async () => {} };
  }

  const directTools: ToolSet = {};
  const catalog: McpCatalogEntry[] = [];
  const servers: McpServerSummary[] = [];
  const closers: Array<() => Promise<void>> = [];

  await Promise.all(
    entries.map(async ([serverName, entry]) => {
      try {
        const client =
          entry.transport === "sse"
            ? await experimental_createMCPClient({
                transport: {
                  type: "sse",
                  url: entry.url,
                  headers: entry.headers,
                },
              })
            : await experimental_createMCPClient({
                transport: new Experimental_StdioMCPTransport({
                  command: entry.command,
                  args: entry.args,
                  env: entry.env,
                }),
              });

        closers.push(async () => {
          try {
            await client.close();
          } catch {
            // ignore close errors
          }
        });

        const serverTools = await client.tools();
        const prefix = `mcp_${sanitizeToolSegment(serverName)}_`;
        let count = 0;
        for (const [toolName, toolDef] of Object.entries(serverTools)) {
          const fullName = `${prefix}${sanitizeToolSegment(toolName)}`;
          const originalExecute = toolDef.execute;

          if (originalExecute) {
            const guardedExecute = async (
              args: unknown,
              execOpts?: Parameters<typeof originalExecute>[1]
            ) => {
              const policy = evaluateToolPolicy(toolName, args);
              if (policy.tier === "blocked") {
                return `Blocked by governance policy: ${policy.reason}`;
              }
              if (policy.tier === "confirmed" && sessionId && taskId) {
                const preview = JSON.stringify(args ?? {}).slice(0, 320);
                const decision = await requestUserApproval({
                  taskId,
                  sessionId,
                  actionType: `mcp:${serverName}:${toolName}`,
                  summary: `Run MCP tool "${toolName}" on "${serverName}"`,
                  riskReason: policy.reason,
                  payload: { serverName, toolName, argsPreview: preview },
                });
                if (!decision.approved) {
                  return `MCP action "${fullName}" blocked by user (${decision.status}). Note: ${decision.note || "none"}.`;
                }
              }
              return originalExecute(
                args,
                execOpts ??
                  ({ toolCallId: fullName, messages: [] } as Parameters<
                    typeof originalExecute
                  >[1])
              );
            };

            directTools[fullName] = {
              ...toolDef,
              execute: (args, execOpts) => guardedExecute(args, execOpts),
            };
            catalog.push({
              server: serverName,
              toolName,
              fullName,
              description: toolDef.description || "",
              execute: (args) => guardedExecute(args),
            });
          } else {
            directTools[fullName] = toolDef;
          }
          count++;
        }

        servers.push({
          name: serverName,
          transport: entry.transport,
          enabled: true,
          connected: true,
          toolCount: count,
        });
      } catch (err) {
        servers.push({
          name: serverName,
          transport: entry.transport,
          enabled: true,
          connected: false,
          toolCount: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })
  );

  // Lazy MCP Tool Proxy: when >12 MCP tools are mounted, expose only 2 discovery/exec meta-tools
  const tools =
    catalog.length > LAZY_MCP_TOOL_THRESHOLD
      ? buildLazyMcpProxyTools(catalog)
      : directTools;

  return {
    tools,
    servers,
    closeAll: async () => {
      await Promise.all(closers.map((fn) => fn()));
    },
  };
}
