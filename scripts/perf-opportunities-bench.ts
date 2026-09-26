// Synthetic audit probe; no Electron, provider calls, or user state access.
// Run: pnpm exec tsx scripts/perf-opportunities-bench.ts
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunEventStore } from "../desktop/main/run-event-store.js";
import { appendRunEventRecords } from "../desktop/renderer/src/task-timeline.js";
import type { RunEventRecord } from "../desktop/shared/ipc.js";

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch }));

function history(count: number): RunEventRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `event_${index}`,
    runId: `run_${Math.floor(index / 1_000)}`,
    taskId: "task_bench",
    kind: "status",
    sequence: index + 1,
    createdAt: new Date(1_700_000_000_000 + index).toISOString(),
    payload: { status: "running", message: `Step ${index}` },
  }));
}

appendRunEventRecords([], history(100));
for (const count of [1_000, 5_000, 10_000]) {
  const records = history(count);
  const samples = [];
  for (let repeat = 0; repeat < 3; repeat += 1) {
    const start = performance.now();
    const result = appendRunEventRecords([], records);
    samples.push(performance.now() - start);
    assert.equal(result.length, count);
  }
  samples.sort((a, b) => a - b);
  console.log(JSON.stringify({ probe: "history-hydration", records: count, medianMs: Math.round(samples[1]!), samplesMs: samples.map(Math.round) }));
}

for (const chunks of [128, 256, 512]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-perf-audit-"));
  try {
    const store = new RunEventStore({ stateRoot });
    let cumulativeReturnedTextBytes = 0;
    const start = performance.now();
    for (let index = 0; index < chunks; index += 1) {
      const record = await store.append({
        runId: "run_bench", taskId: "task_bench", kind: "text",
        payload: { sessionId: "session_bench", text: "x".repeat(64) },
      });
      cumulativeReturnedTextBytes += Buffer.byteLength(String(record.payload.text));
    }
    const elapsedMs = Math.round(performance.now() - start);
    const records = await store.list("run_bench");
    assert.equal(records.length, 1);
    assert.equal(String(records[0]!.payload.text).length, chunks * 64);
    console.log(JSON.stringify({
      probe: "stream-store", chunks, elapsedMs, finalTextBytes: chunks * 64,
      cumulativeReturnedTextBytes,
      textAmplification: cumulativeReturnedTextBytes / (chunks * 64),
      finalFileBytes: (await stat(store.eventsFile("run_bench"))).size,
    }));
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
}
