import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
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

test("RunEventStore coalesces consecutive streamed text on write", async () => {
  let index = 0;
  const store = new RunEventStore({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-coalesce-")),
    maxEvents: 5,
    maxBytes: 1024 * 1024,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  });
  const first = await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "Hel" },
  });
  const second = await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "lo" },
  });
  await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "tool",
    payload: { sessionId: "session", tool: "read", status: "completed" },
  });
  const resumed = await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: " world" },
  });
  const otherSession = await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "other", text: "nope" },
  });

  assert.equal(second.id, first.id);
  assert.equal(second.sequence, first.sequence);
  assert.equal(second.payload.text, "Hello");
  assert.notEqual(resumed.id, first.id);
  assert.notEqual(otherSession.id, resumed.id);
  const events = await store.list("agent_run_one");
  assert.deepEqual(events.map((event) => event.kind), ["text", "tool", "text", "text"]);
  assert.equal(events[0]?.payload.text, "Hello");
  assert.equal(events[2]?.payload.text, " world");
  const raw = await readFile(store.eventsFile("agent_run_one"), "utf8");
  assert.equal(raw.trim().split("\n").length, 5);
});

test("RunEventStore does not compact while streamed text stays one record", async () => {
  let index = 0;
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-stream-"));
  const store = new RunEventStore({
    stateRoot,
    maxEvents: 8,
    maxBytes: 64 * 1024,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  });
  await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "followup",
    payload: { messageId: "m1", message: "Go", status: "sent", source: "followup" },
  });
  for (let event = 0; event < 40; event += 1) {
    await store.append({
      runId: "agent_run_one",
      taskId: "task_one",
      kind: "text",
      payload: { sessionId: "session", text: `chunk-${event}.` },
    });
  }
  const events = await store.list("agent_run_one");
  assert.equal(events.length, 2);
  assert.equal(events[0]?.kind, "followup");
  assert.equal(events[1]?.kind, "text");
  const streamed = Array.from({ length: 40 }, (_, event) => `chunk-${event}.`).join("");
  assert.equal(String(events[1]?.payload.text), streamed);
  const resumed = await new RunEventStore({
    stateRoot,
    maxEvents: 8,
    maxBytes: 64 * 1024,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
  }).append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "tail" },
  });
  assert.equal(resumed.id, events[1]?.id);
  assert.equal(resumed.payload.text, `${streamed}tail`);
  const raw = await readFile(store.eventsFile("agent_run_one"), "utf8");
  assert.equal(raw.trim().split("\n").length, 42);
  await store.compact("agent_run_one");
  const compacted = await readFile(store.eventsFile("agent_run_one"), "utf8");
  assert.equal(compacted.trim().split("\n").length, 2);
});

test("RunEventStore does not merge through a torn last line", async () => {
  let index = 0;
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-torn-"));
  const options = {
    stateRoot,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  };
  const first = await new RunEventStore(options).append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "Hel" },
  });
  const filePath = new RunEventStore(options).eventsFile("agent_run_one");
  await appendFile(filePath, '{"id":"event_torn","kind":"text"');
  const second = await new RunEventStore(options).append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "lo" },
  });

  assert.notEqual(second.id, first.id);
  const events = await new RunEventStore(options).list("agent_run_one");
  assert.deepEqual(events.map((event) => event.id), [first.id, second.id]);
  assert.deepEqual(events.map((event) => event.payload.text), ["Hel", "lo"]);
  const raw = await readFile(filePath, "utf8");
  assert.match(raw, /event_torn/);
});

test("RunEventStore does not truncate bytes appended by another writer", async () => {
  let index = 0;
  const store = new RunEventStore({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-stale-")),
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  });
  const first = await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "Hel" },
  });
  const foreign = {
    id: "event_foreign",
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "status",
    payload: { status: "running" },
    createdAt: "2026-08-26T08:00:00.000Z",
  };
  await appendFile(store.eventsFile("agent_run_one"), `${JSON.stringify(foreign)}\n`);
  const second = await store.append({
    runId: "agent_run_one",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "lo" },
  });

  assert.notEqual(second.id, first.id);
  const events = await store.list("agent_run_one");
  assert.deepEqual(events.map((event) => event.id), [first.id, "event_foreign", second.id]);
  assert.deepEqual(events.map((event) => event.payload.text ?? event.payload.status), ["Hel", "running", "lo"]);
});

test("RunEventStore compact keeps the user question when streaming text and tools overflow", async () => {
  let index = 0;
  const store = new RunEventStore({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-run-events-")),
    maxEvents: 8,
    maxBytes: 8_000,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  });
  await store.append({
    runId: "agent_run_side",
    taskId: "task_one",
    kind: "followup",
    payload: { messageId: "m1", message: "Please review the voice path.", status: "sent", source: "followup" },
  });
  for (let event = 0; event < 20; event += 1) {
    await store.append({
      runId: "agent_run_side",
      taskId: "task_one",
      kind: "tool",
      payload: { sessionId: "session", tool: "read", status: "completed", detail: `file-${event}-${"x".repeat(80)}` },
    });
  }
  await store.append({
    runId: "agent_run_side",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "Finding one. " },
  });
  await store.append({
    runId: "agent_run_side",
    taskId: "task_one",
    kind: "text",
    payload: { sessionId: "session", text: "Finding two." },
  });
  await store.append({
    runId: "agent_run_side",
    taskId: "task_one",
    kind: "side-chat-summary",
    payload: { summary: "Keep the voice lookup on the managed path." },
  });

  const events = await store.list("agent_run_side");
  assert.equal(events.some((event) => event.kind === "followup" && event.payload.message === "Please review the voice path."), true);
  assert.equal(events.filter((event) => event.kind === "text").map((event) => event.payload.text).join(""), "Finding one. Finding two.");
  assert.equal(events.some((event) => event.kind === "side-chat-summary" && event.payload.summary === "Keep the voice lookup on the managed path."), true);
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

test("RunEventStore reads legacy cumulative format byte-for-byte identical", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-legacy-"));
  const store = new RunEventStore({ stateRoot });
  const runId = "run_legacy";
  const filePath = store.eventsFile(runId);
  await mkdir(path.dirname(filePath), { recursive: true });

  const legacyRecords = [
    {
      id: "event_legacy_1",
      sequence: 1,
      runId,
      taskId: "task_legacy",
      kind: "followup",
      payload: { messageId: "m1", message: "Initial prompt", status: "sent", source: "followup" },
      createdAt: "2026-08-26T08:00:00.000Z",
    },
    {
      id: "event_legacy_2",
      sequence: 2,
      runId,
      taskId: "task_legacy",
      kind: "text",
      payload: { sessionId: "session_legacy", text: "Legacy cumulative text reply. Byte-for-byte exact." },
      createdAt: "2026-08-26T08:00:01.000Z",
    },
    {
      id: "event_legacy_3",
      sequence: 3,
      runId,
      taskId: "task_legacy",
      kind: "tool",
      payload: { sessionId: "session_legacy", tool: "read", status: "completed" },
      createdAt: "2026-08-26T08:00:02.000Z",
    },
  ];

  await writeFile(filePath, legacyRecords.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const events = await store.list(runId);
  assert.equal(events.length, 3);
  assert.equal(events[1]?.id, "event_legacy_2");
  assert.equal(events[1]?.payload.text, "Legacy cumulative text reply. Byte-for-byte exact.");
  assert.deepEqual(events[1]?.payload, {
    sessionId: "session_legacy",
    text: "Legacy cumulative text reply. Byte-for-byte exact.",
  });
});

test("RunEventStore compactIfNeeded consolidates chunks when exceeding size threshold", async () => {
  let index = 0;
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-compact-size-"));
  // Set small maxBytes so 10 chunks exceed maxBytes
  const store = new RunEventStore({
    stateRoot,
    maxEvents: 100,
    maxBytes: 1_200,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  });

  const payload = "y".repeat(150);
  for (let i = 0; i < 15; i += 1) {
    await store.append({
      runId: "run_compact",
      taskId: "task_compact",
      kind: "text",
      payload: { sessionId: "session", text: payload },
    });
  }

  const events = await store.list("run_compact");
  assert.equal(events.length, 1);
  assert.equal(events[0]?.payload.text, payload.repeat(15));

  // Because total size exceeded 1,200 bytes, compactIfNeeded consolidated the chunks
  const raw = await readFile(store.eventsFile("run_compact"), "utf8");
  assert.equal(raw.trim().split("\n").length, 1);
});

test("RunEventStore assembles chunks strictly in partIndex order", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-order-"));
  const store = new RunEventStore({ stateRoot });
  const runId = "run_order";
  const filePath = store.eventsFile(runId);
  await mkdir(path.dirname(filePath), { recursive: true });

  // Write chunk 0 first, then out-of-order subsequent chunks 2 and 1
  const chunks = [
    {
      id: "event_part_0",
      sequence: 10,
      runId,
      taskId: "task_order",
      kind: "text",
      payload: { sessionId: "session_order", text: "[one]", partIndex: 0, streamId: "event_part_0" },
      createdAt: "2026-08-26T08:00:00.000Z",
    },
    {
      id: "event_part_2",
      sequence: 10,
      runId,
      taskId: "task_order",
      kind: "text",
      payload: { sessionId: "session_order", text: "[three]", partIndex: 2, streamId: "event_part_0" },
      createdAt: "2026-08-26T08:00:02.000Z",
    },
    {
      id: "event_part_1",
      sequence: 10,
      runId,
      taskId: "task_order",
      kind: "text",
      payload: { sessionId: "session_order", text: "[two]", partIndex: 1, streamId: "event_part_0" },
      createdAt: "2026-08-26T08:00:01.000Z",
    },
  ];

  await writeFile(filePath, chunks.map((c) => JSON.stringify(c)).join("\n") + "\n", "utf8");

  const events = await store.list(runId);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.id, "event_part_0");
  assert.equal(events[0]?.payload.text, "[one][two][three]");
});

test("RunEventStore handles crash and torn tail during chunk streaming without duplicate IDs", async () => {
  let index = 0;
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-crash-"));
  const options = {
    stateRoot,
    now: () => new Date("2026-08-26T08:00:00.000Z"),
    idGenerator: () => String(++index),
  };
  const store = new RunEventStore(options);
  const runId = "run_crash";

  await store.append({
    runId,
    taskId: "task_crash",
    kind: "text",
    payload: { sessionId: "session_crash", text: "chunk-0-" },
  });
  await store.append({
    runId,
    taskId: "task_crash",
    kind: "text",
    payload: { sessionId: "session_crash", text: "chunk-1-" },
  });

  // Simulate process crash during a write leaving a torn line without newline
  const filePath = store.eventsFile(runId);
  await appendFile(filePath, '{"id":"event_torn","kind":"text","payload":{"sessionId":"session_crash","text":"torn');

  // New store instance after restart
  const restartedStore = new RunEventStore(options);

  // Appending after restart cleanly seals the torn tail and starts a new turn
  const nextEvent = await restartedStore.append({
    runId,
    taskId: "task_crash",
    kind: "text",
    payload: { sessionId: "session_crash", text: "next-turn" },
  });

  const events = await restartedStore.list(runId);
  assert.equal(events.length, 2);
  assert.equal(events[0]?.payload.text, "chunk-0-chunk-1-");
  assert.equal(events[1]?.payload.text, "next-turn");
  assert.notEqual(events[0]?.id, events[1]?.id);

  // Ensure all record ids are distinct
  const ids = events.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});
