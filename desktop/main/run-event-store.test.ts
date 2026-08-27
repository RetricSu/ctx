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
});

test("RunEventStore rejects path-like run ids", async () => {
  const store = new RunEventStore({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-events-")) });
  await assert.rejects(() => store.list("../escape"), /invalid format/);
});
