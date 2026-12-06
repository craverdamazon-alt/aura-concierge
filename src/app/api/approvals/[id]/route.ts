import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveUserApproval } from "@/lib/agent/approval-gate";

export const dynamic = "force-dynamic";

const ResolveSchema = z.object({
  approved: z.boolean(),
  note: z.string().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const raw = await request.json().catch(() => null);
  const parsed = ResolveSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid approval resolution payload" },
      { status: 400 }
    );
  }

  const resolved = resolveUserApproval({
    approvalId: id,
    approved: parsed.data.approved,
    note: parsed.data.note,
  });

  if (!resolved) {
    return NextResponse.json({ error: "Approval not found" }, { status: 404 });
  }

  return NextResponse.json({ approval: resolved });
}
