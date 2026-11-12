import type { TaskRunEvent } from "./ipc.js";

type TextEvent = Extract<TaskRunEvent, { kind: "text" }>;
type TextDelta = Omit<TextEvent, "text" | "delta"> & { textDelta: string; textOffset: number };
export type TaskEventPacket = TaskRunEvent | TextDelta;
export interface TaskEventEnvelope { subscriptionId: string; event: TaskEventPacket }

/** One stream per preload, shared by all public onTaskEvent listeners. Decode
 * even while React has no listener, so mounting a new listener needs no IPC
 * handshake and cannot miss events while that handshake is in flight. */
export class TaskEventReceiver {
  private readonly decoder = new TaskEventDecoder();
  private readonly listeners = new Set<(event: TaskRunEvent) => void>();
  constructor(private readonly subscriptionId: string) {}
  receive(envelope: TaskEventEnvelope): void {
    if (envelope.subscriptionId !== this.subscriptionId) return;
    const event = this.decoder.decode(envelope.event);
    for (const listener of this.listeners) listener(event);
  }
  subscribe(listener: (event: TaskRunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}

// One latest bubble per run, with a bounded number of retained runs. Both ends
// see exactly the same subscription, so eviction and control boundaries agree.
class TextCache {
  private readonly runs = new Map<string, TextEvent>();
  get(event: { runId?: string }): TextEvent | undefined {
    return event.runId ? this.runs.get(event.runId) : undefined;
  }
  accept(event: TaskRunEvent): void {
    if (!event.runId) return;
    if (event.kind === "text" && event.recordId) {
      this.runs.delete(event.runId);
      this.runs.set(event.runId, event);
      if (this.runs.size > 128) this.runs.delete(this.runs.keys().next().value!);
    } else if (event.kind === "idle" || event.kind === "error" || event.kind === "task-deleted") {
      this.runs.delete(event.runId);
    }
  }
}

/** New subscriptions always start with a full snapshot. Encode only events that
 * are actually sent (especially for hidden/filtered tray windows). */
export class TaskEventEncoder {
  private readonly cache = new TextCache();
  encode(event: TaskRunEvent): TaskEventPacket {
    const previous = this.cache.get(event);
    this.cache.accept(event);
    if (event.kind !== "text" || !previous || !event.recordId
      || previous.recordId !== event.recordId || previous.taskId !== event.taskId
      || previous.sessionId !== event.sessionId || previous.sequence !== event.sequence
      || typeof event.delta !== "string"
      || previous.text.length + event.delta.length !== event.text.length
      || !event.text.endsWith(event.delta)) return event;
    const { text: _text, delta, ...identity } = event;
    return { ...identity, textDelta: delta, textOffset: previous.text.length };
  }
}

/** Decode before the context bridge: renderer APIs, timeline and history keep
 * their existing cumulative-text contract, without additional hydration races. */
export class TaskEventDecoder {
  private readonly cache = new TextCache();
  decode(packet: TaskEventPacket): TaskRunEvent {
    let event: TaskRunEvent;
    if (packet.kind === "text" && "textDelta" in packet) {
      const previous = this.cache.get(packet);
      if (!previous || previous.recordId !== packet.recordId || previous.taskId !== packet.taskId
        || previous.sessionId !== packet.sessionId || previous.sequence !== packet.sequence
        || previous.text.length !== packet.textOffset) {
        throw new Error("Task text delta does not follow its subscription snapshot.");
      }
      const { textDelta, textOffset: _offset, ...identity } = packet;
      event = { ...identity, text: previous.text + textDelta, delta: textDelta };
    } else {
      event = packet;
    }
    this.cache.accept(event);
    return event;
  }
}
