import { NextResponse } from "next/server";
import { z } from "zod";
import { listMemories, upsertMemory } from "@/lib/db";
import { conciergeBus } from "@/lib/events";

export const dynamic = "force-dynamic";

const UpsertMemorySchema = z.object({
  category: z.string().min(1).default("general"),
  key: z.string().min(1),
  value: z.string().min(1),
});

export async function GET() {
  return NextResponse.json({ memories: listMemories() });
}

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = UpsertMemorySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid memory payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const memory = upsertMemory({
    ...parsed.data,
    source: "user",
  });

  conciergeBus.emitEvent({ type: "memory_updated", memory });
  return NextResponse.json({ memory }, { status: 201 });
}
