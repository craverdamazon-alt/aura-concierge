import { EventEmitter } from "node:events";
import type { ConciergeEvent } from "./types";

class ConciergeEventBus extends EventEmitter {
  emitEvent(event: ConciergeEvent) {
    this.emit("event", event);
    if ("sessionId" in event && event.sessionId) {
      this.emit(`session:${event.sessionId}`, event);
    }
  }

  onAny(listener: (event: ConciergeEvent) => void): () => void {
    this.on("event", listener);
    return () => this.off("event", listener);
  }

  onSession(
    sessionId: string,
    listener: (event: ConciergeEvent) => void
  ): () => void {
    const channel = `session:${sessionId}`;
    this.on(channel, listener);
    return () => this.off(channel, listener);
  }
}

declare global {
  var __conciergeBus: ConciergeEventBus | undefined;
}

export const conciergeBus: ConciergeEventBus =
  globalThis.__conciergeBus ?? (globalThis.__conciergeBus = new ConciergeEventBus());

conciergeBus.setMaxListeners(100);
