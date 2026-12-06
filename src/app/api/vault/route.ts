import { NextResponse } from "next/server";
import { z } from "zod";
import {
  addVaultEntry,
  generateStrongPassword,
  getVaultStatus,
  initializeVault,
  lockVault,
  unlockVault,
} from "@/lib/vault";

export const dynamic = "force-dynamic";

const VaultActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("init"),
    masterPassword: z.string().min(10, "Master password must be at least 10 characters"),
  }),
  z.object({
    action: z.literal("unlock"),
    masterPassword: z.string().min(1),
  }),
  z.object({
    action: z.literal("lock"),
  }),
  z.object({
    action: z.literal("add"),
    label: z.string().min(1).max(120),
    domain: z.string().min(1).max(200),
    username: z.string().max(200).optional().default(""),
    password: z.string().min(1).max(1000),
    notes: z.string().max(1000).optional().default(""),
  }),
  z.object({
    action: z.literal("generate_password"),
    length: z.number().int().min(12).max(64).optional().default(20),
  }),
]);

export async function GET() {
  return NextResponse.json({ vault: getVaultStatus() });
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = VaultActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid vault request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const data = parsed.data;
    if (data.action === "init") {
      const vault = initializeVault(data.masterPassword);
      return NextResponse.json({ vault }, { status: 201 });
    }
    if (data.action === "unlock") {
      const vault = unlockVault(data.masterPassword);
      return NextResponse.json({ vault });
    }
    if (data.action === "lock") {
      const vault = lockVault();
      return NextResponse.json({ vault });
    }
    if (data.action === "generate_password") {
      return NextResponse.json({ password: generateStrongPassword(data.length) });
    }

    const entry = addVaultEntry({
      label: data.label,
      domain: data.domain,
      username: data.username,
      password: data.password,
      notes: data.notes,
    });
    return NextResponse.json({ entry, vault: getVaultStatus() }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = /invalid master password/i.test(message) ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
