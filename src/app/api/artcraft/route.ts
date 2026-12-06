import { NextResponse } from "next/server";
import { z } from "zod";
import {
  discoverArtCraftApps,
  launchArtCraftGui,
  listWorkspaceFiles,
  resolveArtCraftWorkspace,
} from "@/lib/artcraft";

export const dynamic = "force-dynamic";

const ActionSchema = z.object({
  action: z.literal("open_gui"),
  appId: z.string().min(1),
  fileRelativePath: z.string().optional(),
});

export async function GET() {
  const apps = discoverArtCraftApps();
  const workspace = resolveArtCraftWorkspace();
  const files = listWorkspaceFiles("", 60);
  return NextResponse.json({
    workspace,
    installedCount: apps.filter((a) => a.installed).length,
    apps,
    files,
  });
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = ActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid ArtCraft action" }, { status: 400 });
  }
  try {
    const result = launchArtCraftGui({
      appId: parsed.data.appId,
      fileRelativePath: parsed.data.fileRelativePath,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
