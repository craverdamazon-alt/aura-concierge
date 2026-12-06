import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteVaultEntry,
  getVaultEntrySecret,
  getVaultStatus,
} from "@/lib/vault";

export const dynamic = "force-dynamic";

const RevealSchema = z.object({
  action: z.literal("reveal"),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const raw = await request.json().catch(() => null);
  const parsed = RevealSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  const status = getVaultStatus();
  if (!status.unlocked) {
    return NextResponse.json({ error: "Vault is locked" }, { status: 403 });
  }

  const secret = getVaultEntrySecret(id);
  if (!secret) {
    return NextResponse.json({ error: "Vault entry not found" }, { status: 404 });
  }

  return NextResponse.json(
    { password: secret.password },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  try {
    const deleted = deleteVaultEntry(id);
    if (!deleted) {
      return NextResponse.json({ error: "Vault entry not found" }, { status: 404 });
    }
    return NextResponse.json({ deleted: true, vault: getVaultStatus() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 403 }
    );
  }
}
