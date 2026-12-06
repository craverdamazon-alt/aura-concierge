import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteMcpServer,
  getMcpStatusSummary,
  MCP_PRESETS,
  testMcpServerConnection,
  toggleMcpServer,
  upsertMcpServer,
} from "@/lib/mcp";
import { deleteSkill, listSkills, saveSkill } from "@/lib/skills";

export const dynamic = "force-dynamic";

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("upsert_mcp"),
    name: z.string().min(1),
    transport: z.enum(["stdio", "sse"]).default("stdio"),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    url: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
    enabled: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal("toggle_mcp"),
    name: z.string().min(1),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("delete_mcp"),
    name: z.string().min(1),
  }),
  z.object({
    action: z.literal("test_mcp"),
    name: z.string().min(1),
  }),
  z.object({
    action: z.literal("save_skill"),
    name: z.string().min(1),
    description: z.string().min(1),
    body: z.string().min(1),
  }),
  z.object({
    action: z.literal("delete_skill"),
    name: z.string().min(1),
  }),
]);

function buildPayload() {
  const mcp = getMcpStatusSummary();
  const skills = listSkills().map((s) => ({
    name: s.name,
    description: s.description,
  }));
  return {
    presets: MCP_PRESETS,
    mcp,
    skills,
  };
}

export async function GET() {
  return NextResponse.json(buildPayload());
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = ActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const cmd = parsed.data;
    if (cmd.action === "upsert_mcp") {
      if (cmd.transport === "sse") {
        if (!cmd.url) {
          return NextResponse.json(
            { error: "SSE transport requires a valid URL." },
            { status: 400 }
          );
        }
        upsertMcpServer(cmd.name, {
          transport: "sse",
          url: cmd.url,
          enabled: cmd.enabled,
        });
      } else {
        if (!cmd.command) {
          return NextResponse.json(
            { error: "Stdio transport requires a command." },
            { status: 400 }
          );
        }
        upsertMcpServer(cmd.name, {
          transport: "stdio",
          command: cmd.command,
          args: cmd.args ?? [],
          env: cmd.env,
          enabled: cmd.enabled,
        });
      }
      return NextResponse.json(buildPayload());
    }

    if (cmd.action === "toggle_mcp") {
      toggleMcpServer(cmd.name, cmd.enabled);
      return NextResponse.json(buildPayload());
    }

    if (cmd.action === "delete_mcp") {
      deleteMcpServer(cmd.name);
      return NextResponse.json(buildPayload());
    }

    if (cmd.action === "test_mcp") {
      const result = await testMcpServerConnection(cmd.name);
      return NextResponse.json({ test: result, ...buildPayload() });
    }

    if (cmd.action === "save_skill") {
      saveSkill({
        name: cmd.name,
        description: cmd.description,
        body: cmd.body,
      });
      return NextResponse.json(buildPayload());
    }

    deleteSkill(cmd.name);
    return NextResponse.json(buildPayload());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
