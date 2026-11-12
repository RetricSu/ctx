// Current-source audit: synthetic input only, no Electron/providers/personal state.
// Run: node --import tsx scripts/desktop-current-perf-bench.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunEventStore } from "../desktop/main/run-event-store.js";
import { appendRunEvent, appendRunEventRecords } from "../desktop/renderer/src/task-timeline.js";
import { parseMarkdownBlocks } from "../desktop/renderer/src/components/conversation-markdown.js";
import type { RunEventRecord, TaskRunEvent } from "../desktop/shared/ipc.js";

console.log(JSON.stringify({ probe: "environment", node: process.version, platform: process.platform,
  arch: process.arch, revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() }));
const round = (value: number) => Math.round(value * 100) / 100;
function summary(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { medianMs: round(sorted[Math.floor(sorted.length / 2)]!),
    maxMs: round(sorted.at(-1)!), totalMs: round(samples.reduce((a, b) => a + b, 0)) };
}

// Await each append to model separate arrivals that the runtime burst queue cannot combine.
for (const chunks of [200, 1_000, 4_000]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-current-perf-"));
  try {
    const store = new RunEventStore({ stateRoot });
    let returnedTextBytes = 0;
    const timings: number[] = [];
    for (let i = 0; i < chunks; i++) {
      const start = performance.now();
      const record = await store.append({ taskId: "task_stream", runId: "run_stream", kind: "text",
        payload: { sessionId: "session", text: "x".repeat(100) } });
      timings.push(performance.now() - start);
      returnedTextBytes += Buffer.byteLength(String(record.payload.text));
    }
    const records = await store.list("run_stream");
    assert.equal(records.length, 1);
    assert.equal(records[0]!.payload.text, "x".repeat(chunks * 100));
    assert.equal(returnedTextBytes, 100 * chunks * (chunks + 1) / 2);
    console.log(JSON.stringify({ probe: "separate-text-arrivals", chunks, finalTextBytes: chunks * 100,
      returnedTextBytes, amplification: returnedTextBytes / (chunks * 100),
      fileBytes: (await stat(store.eventsFile("run_stream"))).size, ...summary(timings) }));
  } finally { await rm(stateRoot, { recursive: true, force: true }); }
}

// Main timeline retains events from visited/background tasks. Update a stable bubble
// amid unrelated history, then perform the selected-task filter used by App.
for (const historySize of [100, 1_000, 10_000, 50_000]) {
  const records: RunEventRecord[] = Array.from({ length: historySize }, (_, i) => ({
    id: `event_${i}`, taskId: i % 10 === 0 ? "task_visible" : "task_background",
    runId: "run_history", kind: "status", sequence: i + 1,
    createdAt: "2026-01-01T00:00:00.000Z", payload: { status: "running", message: "Working" },
  }));
  let timeline = appendRunEventRecords([], records);
  const base: TaskRunEvent = { kind: "text", taskId: "task_background", runId: "run_stream",
    recordId: "stream", sequence: historySize + 1, sessionId: "session", text: "x" };
  timeline = appendRunEvent(timeline, base, "unused");
  const timings: number[] = [];
  for (let i = 0; i < 550; i++) {
    const start = performance.now();
    timeline = appendRunEvent(timeline, { ...base, text: "x".repeat(i + 2) }, "unused");
    const visible = timeline.filter((item) => item.taskId === "task_visible");
    if (i >= 50) timings.push(performance.now() - start);
    assert.equal(visible.length, Math.ceil(historySize / 10));
  }
  assert.equal(timeline.length, historySize + 1);
  console.log(JSON.stringify({ probe: "background-text-reducer-and-visible-filter", historySize,
    updates: timings.length, ...summary(timings), boundary: "no React render/layout" }));
}

// Stable completed messages are memoized already. Measure changing text only;
// this excludes inline parsing, highlighting, React and browser layout.
for (const chars of [20_000, 100_000, 400_000]) {
  const unit = "## Progress\n\nA paragraph with **strong** text and `code`.\n\n- One\n- Two\n\n```ts\nconst value = 42;\n```\n\n";
  const text = unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);
  const timings: number[] = [];
  for (let i = 0; i < 35; i++) {
    const start = performance.now();
    const blocks = parseMarkdownBlocks(text + i);
    if (i >= 5) timings.push(performance.now() - start);
    assert.ok(blocks.length > 0);
  }
  console.log(JSON.stringify({ probe: "changing-markdown-block-parse", chars, ...summary(timings) }));
}
