import assert from "node:assert/strict";
import test from "node:test";
import { TaskEventDecoder, TaskEventEncoder, TaskEventReceiver, type TaskEventPacket } from "./task-event-transport.js";
import type { TaskRunEvent } from "./ipc.js";
import { appendRunEvent, appendRunEventRecords } from "../renderer/src/task-timeline.js";

function text(value: string, delta?: string, recordId = "record", runId = "run"): Extract<TaskRunEvent, { kind: "text" }> {
  return { kind: "text", taskId: "task", runId, sessionId: "session", recordId,
    sequence: 10, occurredAt: "2026-01-01T00:00:00.000Z", text: value, ...(delta === undefined ? {} : { delta }) };
}

test("preload stream keeps its base across listener mount/unmount and filters stale subscriptions", () => {
  const encoder = new TaskEventEncoder();
  const receiver = new TaskEventReceiver("new-preload");
  const send = (event: TaskRunEvent) => receiver.receive({ subscriptionId: "new-preload", event: encoder.encode(event) });
  send(text("before mount", "before mount"));
  const first: TaskRunEvent[] = [], second: TaskRunEvent[] = [];
  const stop = receiver.subscribe((event) => first.push(event));
  receiver.subscribe((event) => second.push(event));
  send(text("before mount + next", " + next"));
  assert.deepEqual(first, [text("before mount + next", " + next")]);
  assert.deepEqual(second, first);
  stop();
  send(text("before mount + next + end", " + end"));
  assert.equal(first.length, 1);
  assert.equal(second.length, 2);
  receiver.receive({ subscriptionId: "old-preload", event: text("stale") });
  assert.equal(second.length, 2);
});

test("text transport sends each chunk once and preserves cumulative text and identity", () => {
  const encoder = new TaskEventEncoder();
  const decoder = new TaskEventDecoder();
  let transmittedTextBytes = 0;
  for (let i = 1; i <= 4_000; i++) {
    const event = text("x".repeat(i * 100), "x".repeat(100));
    const packet = structuredClone(encoder.encode(event));
    if (packet.kind !== "text") assert.fail("Expected text packet");
    transmittedTextBytes += Buffer.byteLength("textDelta" in packet ? packet.textDelta : packet.text);
    if (i > 1) {
      assert.equal("text" in packet, false);
      assert.equal("delta" in packet, false);
    }
    assert.deepEqual(decoder.decode(packet), event);
  }
  assert.equal(transmittedTextBytes, 400_000);
});

test("new subscriptions and skipped tray updates start with a complete snapshot", () => {
  const encoder = new TaskEventEncoder();
  const first = new TaskEventDecoder();
  assert.deepEqual(first.decode(encoder.encode(text("one", "one"))), text("one", "one"));
  // Two chunks arrive while a filtered window is hidden and are not encoded/sent.
  const latest = text("one two three four", " four");
  const packet = encoder.encode(latest);
  assert.equal("text" in packet, true);
  assert.deepEqual(first.decode(packet), latest);
  // A reloaded preload/new listener receives its own fresh encoder, never a delta base
  // from the previous subscription. Old packets are filtered by subscription ID.
  const secondEncoder = new TaskEventEncoder();
  const second = new TaskEventDecoder();
  assert.deepEqual(second.decode(secondEncoder.encode(latest)), latest);
  const next = text("one two three four 🐻", " 🐻");
  assert.deepEqual(second.decode(structuredClone(secondEncoder.encode(next))), next);
});

test("interleaved runs, control events and replacement records keep exact event order", () => {
  const encoder = new TaskEventEncoder();
  const decoder = new TaskEventDecoder();
  const tool: TaskRunEvent = { kind: "tool", taskId: "task", runId: "run", sessionId: "session", tool: "read", status: "done", title: null };
  const idle: TaskRunEvent = { kind: "idle", taskId: "task", runId: "run", sessionId: "session" };
  const events: TaskRunEvent[] = [text("a", "a"), text("b", "b", "other", "run2"),
    text("ab", "b"), tool, text("after tool", "after tool", "next"),
    text("bc", "c", "other", "run2"), idle, text("after tool!", "!", "next")];
  assert.deepEqual(events.map((event) => decoder.decode(structuredClone(encoder.encode(event)))), events);
  assert.equal("text" in encoder.encode(text("reset without delta")), true);
});

test("cache eviction falls back to snapshots and mismatched deltas are rejected", () => {
  const encoder = new TaskEventEncoder();
  const decoder = new TaskEventDecoder();
  for (let i = 0; i < 140; i++) decoder.decode(encoder.encode(text("a", "a", `record${i}`, `run${i}`)));
  const packet = encoder.encode(text("ab", "b", "record0", "run0"));
  assert.equal("text" in packet, true);
  assert.deepEqual(decoder.decode(packet), text("ab", "b", "record0", "run0"));
  const delta = encoder.encode(text("abc", "c", "record0", "run0"));
  assert.throws(() => new TaskEventDecoder().decode(delta), /subscription snapshot/);
  assert.throws(() => decoder.decode({ ...delta, textOffset: 999 } as TaskEventPacket), /subscription snapshot/);
});

test("decoded live text and persisted history hydrate without duplicate or stale bubbles", () => {
  const encoder = new TaskEventEncoder();
  const decoder = new TaskEventDecoder();
  let timeline = appendRunEvent([], decoder.decode(encoder.encode(text("a", "a"))), "live");
  // History can finish before or after a live delta; the existing stable record
  // contract stays the same on both sides of the new transport.
  timeline = appendRunEventRecords(timeline, [{ id: "record", runId: "run", taskId: "task", kind: "text",
    sequence: 10, createdAt: "2026-01-01T00:00:00.000Z", payload: { sessionId: "session", text: "ab" } }]);
  timeline = appendRunEvent(timeline, decoder.decode(encoder.encode(text("ab", "b"))), "live");
  timeline = appendRunEvent(timeline, decoder.decode(encoder.encode(text("abc", "c"))), "live");
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "text" && timeline[0].event.text, "abc");
});
