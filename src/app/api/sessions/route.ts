import { NextResponse } from "next/server";
import { createSession, listSessions } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const sessions = listSessions(30);
  return NextResponse.json({ sessions });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const session = createSession({
    title: typeof body.title === "string" ? body.title : undefined,
    channel: body.channel || "web",
  });
  return NextResponse.json({ session }, { status: 201 });
}
