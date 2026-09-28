import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { RuntimeEventQueue } from "./runtime-event-queue.js";

const text = (value: string, sessionId = "session"): AgentRuntimeEvent => ({ kind: "text", sessionId, text: value });

test("runtime queue batches bursts with a bounded payload and preserves all text", async () => {
  const seen: AgentRuntimeEvent[] = [];
  const queue = new RuntimeEventQueue(async (event) => { seen.push(event); });
  for (let i = 0; i < 512; i++) queue.push(text("x".repeat(64)));
  await queue.drain();
  assert.equal(seen.length, 2);
  assert.equal(seen.map((event) => event.kind === "text" ? event.delta ?? event.text : "").join(""), "x".repeat(32_768));
});

test("runtime queue never combines across control events or sessions and prefers deltas", async () => {
  const seen: AgentRuntimeEvent[] = [];
  const queue = new RuntimeEventQueue(async (event) => { seen.push(event); });
  const barriers: AgentRuntimeEvent[] = [
    { kind: "tool", sessionId: "session", tool: "bash", status: "running" },
    { kind: "permission", request: { requestId: "p", sessionId: "session", action: "shell", resources: [], metadata: {} } },
    { kind: "question", request: { requestId: "q", sessionId: "session", questions: [] } },
    { kind: "idle", sessionId: "session" },
    { kind: "error", sessionId: "session", message: "offline" },
    { kind: "server", status: "stopped" },
  ];
  for (const barrier of barriers) {
    queue.push(text("a"));
    queue.push({ kind: "text", sessionId: "session", text: "ab", delta: "b" });
    queue.push(barrier);
  }
  queue.push(text("c", "other-session"));
  queue.push(text("d"));
  await queue.drain();
  assert.deepEqual(seen.filter((event) => event.kind !== "text"), barriers);
  assert.deepEqual(seen.filter((event) => event.kind === "text").map((event) => event.text), [...barriers.map(() => "ab"), "c", "d"]);
});

test("runtime queue combines waiting work while a handler runs and survives failure", async () => {
  const seen: AgentRuntimeEvent[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const queue = new RuntimeEventQueue(async (event) => {
    seen.push(event);
    if (seen.length === 1) { await blocked; throw new Error("handler failed"); }
  });
  queue.push(text("first"));
  await Promise.resolve();
  queue.push(text("next"));
  queue.push(text(" chunk"));
  release();
  await queue.drain();
  queue.push(text("last"));
  await queue.drain();
  assert.deepEqual(seen.map((event) => event.kind === "text" ? event.text : ""), ["first", "next chunk", "last"]);
});

test("independent runtime queues cannot mix runs with the same session id", async () => {
  const left: AgentRuntimeEvent[] = [], right: AgentRuntimeEvent[] = [];
  const a = new RuntimeEventQueue(async (event) => { left.push(event); });
  const b = new RuntimeEventQueue(async (event) => { right.push(event); });
  a.push(text("a")); b.push(text("b")); a.push(text("c"));
  await Promise.all([a.drain(), b.drain()]);
  assert.deepEqual(left, [{ kind: "text", sessionId: "session", text: "ac", delta: "ac" }]);
  assert.deepEqual(right, [text("b")]);
});
