import { NextResponse } from "next/server";
import {
  getSession,
  listMessages,
  listPendingApprovals,
  listTasks,
  listTaskSteps,
} from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const session = getSession(id);
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  const messages = listMessages(id, 100);
  const tasks = listTasks(id, 20);
  const latestTask = tasks[0] ?? null;
  const steps = latestTask ? listTaskSteps(latestTask.id, 150) : [];
  const pendingApprovals = listPendingApprovals(id);

  return NextResponse.json({
    session,
    messages,
    tasks,
    steps,
    pendingApprovals,
  });
}
