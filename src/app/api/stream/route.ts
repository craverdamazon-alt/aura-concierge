import { conciergeBus } from "@/lib/events";
import type { ConciergeEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("sessionId");
  const encoder = new TextEncoder();

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (payload: string) => {
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          // Stream closed
        }
      };

      send(`event: connected\ndata: ${JSON.stringify({ ok: true, sessionId })}\n\n`);

      const onEvent = (event: ConciergeEvent) => {
        send(`event: concierge\ndata: ${JSON.stringify(event)}\n\n`);
      };

      const unsubscribe = sessionId
        ? conciergeBus.onSession(sessionId, onEvent)
        : conciergeBus.onAny(onEvent);

      const heartbeat = setInterval(() => {
        send(`: ping\n\n`);
      }, 15000);

      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };

      request.signal.addEventListener("abort", () => {
        cleanup?.();
        try {
          controller.close();
        } catch {
          // ignore
        }
      });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
