import type { AgentRuntimeEvent } from "./agent-runtime.js";

const MAX_BATCH_CHARS = 16_384;

/** Coalesce only text already waiting for the serial handler; no debounce timer
 * or new durability window. Control events and session changes are barriers. */
export class RuntimeEventQueue {
  private pending: AgentRuntimeEvent[] = [];
  private head = 0;
  private running: Promise<void> | null = null;

  constructor(private readonly handle: (event: AgentRuntimeEvent) => Promise<void>) {}

  push(event: AgentRuntimeEvent): void {
    const last = this.pending.length > this.head ? this.pending.at(-1) : undefined;
    if (last?.kind === "text" && event.kind === "text" && last.sessionId === event.sessionId
      && (last.delta ?? last.text).length + (event.delta ?? event.text).length <= MAX_BATCH_CHARS) {
      const delta = (last.delta ?? last.text) + (event.delta ?? event.text);
      this.pending[this.pending.length - 1] = { ...event, text: delta, delta };
    } else {
      this.pending.push(event);
    }
    if (!this.running) {
      this.running = Promise.resolve().then(async () => {
        try {
          while (this.head < this.pending.length) {
            const next = this.pending[this.head++]!;
            // Release consumed payloads while a slow handler is running.
            if (this.head === this.pending.length) {
              this.pending = [];
              this.head = 0;
            } else if (this.head >= 64) {
              this.pending = this.pending.slice(this.head);
              this.head = 0;
            }
            try { await this.handle(next); } catch { /* Preserve the service's per-event failure isolation. */ }
          }
        } finally {
          this.running = null;
        }
      });
    }
  }

  drain(): Promise<void> {
    return this.running ?? Promise.resolve();
  }
}
