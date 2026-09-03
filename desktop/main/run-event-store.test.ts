import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RunEventStore } from "./run-event-store.js";

test("RunEventStore persists JSONL outside metadata and trims bounded history", async () => {
  let index = 0;
  const store = new RunEventStore({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-events-")),
    maxEvents: 3,
    maxBytes: 360,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  });
  for (let event = 0; event < 8; event += 1) {
    await store.append({ runId: "agent_run_one", taskId: "task_one", kind: "text", payload: { text: `event-${event}-${"x".repeat(50)}` } });
  }
  const events = await store.list("agent_run_one");
  assert.equal(events.length <= 3, true);
  assert.match(String(events.at(-1)?.payload.text), /event-7/);
  assert.equal(events.every((event) => event.runId === "agent_run_one"), true);
  assert.equal(events.every((event, eventIndex) => eventIndex === 0 || event.sequence! > events[eventIndex - 1]!.sequence!), true);
});

test("RunEventStore keeps sequence monotonic across instances", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-sequence-"));
  const options = { stateRoot, now: () => new Date("2026-08-26T08:00:00.000Z") };
  const first = await new RunEventStore(options).append({ runId: "run_one", taskId: "task_one", kind: "status", payload: { status: "running" } });
  const second = await new RunEventStore(options).append({ runId: "run_two", taskId: "task_one", kind: "status", payload: { status: "running" } });

  assert.ok(second.sequence! > first.sequence!);
});

test("RunEventStore rejects path-like run ids", async () => {
  const store = new RunEventStore({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-events-")) });
  await assert.rejects(() => store.list("../escape"), /invalid format/);
  assert.throws(() => store.eventsFile("../escape"), /invalid format/);
});

test("RunEventStore exposes the conversation events path for a run", () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-events-"));
  const store = new RunEventStore({ stateRoot });
  assert.equal(store.eventsFile("agent_run_one"), path.join(stateRoot, "runs", "agent_run_one", "events.jsonl"));
  assert.equal(store.runDirectory("agent_run_one"), path.join(stateRoot, "runs", "agent_run_one"));
});

test("RunEventStore persists image bytes outside the bounded JSONL transcript", async () => {
  const store = new RunEventStore({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-images-")) });
  const bytes = new Uint8Array([137, 80, 78, 71]);

  const [metadata] = await store.saveImageAttachments([{ name: "shot.png", mimeType: "image/png", data: bytes }]);

  assert.match(metadata?.storageId ?? "", /^[a-f0-9]{64}$/);
  assert.deepEqual(await store.readImageAttachment(metadata!.storageId!), bytes);
  await assert.rejects(() => store.readImageAttachment("../escape"), /invalid format/);
});
