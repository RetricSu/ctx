// Synthetic audit probe; no Electron, provider calls, or user state access.
// Run: pnpm exec tsx scripts/perf-opportunities-bench.ts
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunEventStore } from "../desktop/main/run-event-store.js";
import { RuntimeEventQueue } from "../desktop/main/runtime-event-queue.js";
import { DesktopStateStore, GENERALIST_AGENT_ID } from "../desktop/main/desktop-state-store.js";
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

// Compare a same-tick runtime burst against the unbatched store probe above.
{
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-perf-burst-"));
  try {
    const store = new RunEventStore({ stateRoot });
    let writes = 0, cumulativeReturnedTextBytes = 0;
    const queue = new RuntimeEventQueue(async (event) => {
      assert.equal(event.kind, "text");
      if (event.kind !== "text") return;
      const record = await store.append({ runId: "run_bench", taskId: "task_bench", kind: "text", payload: { sessionId: event.sessionId, text: event.delta ?? event.text } });
      writes++;
      cumulativeReturnedTextBytes += Buffer.byteLength(String(record.payload.text));
    });
    const start = performance.now();
    for (let i = 0; i < 512; i++) queue.push({ kind: "text", sessionId: "session_bench", text: "x".repeat(64) });
    await queue.drain();
    assert.equal(String((await store.list("run_bench"))[0]!.payload.text), "x".repeat(32_768));
    console.log(JSON.stringify({ probe: "stream-burst-queue", chunks: 512, writes, cumulativeReturnedTextBytes, elapsedMs: Math.round(performance.now() - start) }));
  } finally { await rm(stateRoot, { recursive: true, force: true }); }
}

// The five workspace list endpoints used to clone the whole store twice each.
for (const count of [100, 1_000, 10_000]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-perf-sections-"));
  try {
    const store = new DesktopStateStore({ stateRoot });
    const now = "2026-01-01T00:00:00.000Z";
    await store.update((state) => {
      for (let i = 0; i < count; i++) {
        const id = `task_${i}`;
        state.tasks[id] = {
          id, repoId: "repo_bench", title: id, checkCommand: "", initialMessage: "x".repeat(256),
          runtimeSelection: { mode: "inherit", target: null }, ownerAgentId: GENERALIST_AGENT_ID,
          owner: { type: "agent", id: GENERALIST_AGENT_ID }, agentSnapshot: null, squadSnapshot: null,
          handedOffToTaskId: null, handedOffFromTaskId: null, status: "accepted", ctxInit: "not_needed",
          branchName: `ctx/${id}`, baseHead: "abc", worktreePath: "/tmp/synthetic-unused",
          createdAt: now, updatedAt: now, issue: null,
        };
      }
    });
    const keys = ["repos", "tasks", "agents", "agentSquads", "preferences"] as const;
    for (const mode of ["full-read", "section-read"] as const) {
      const samples = [];
      for (let repeat = 0; repeat < 4; repeat++) {
        const start = performance.now();
        const result = await Promise.all(keys.map(async (key) => mode === "full-read" ? (await store.read())[key] : store.readSection(key)));
        const elapsed = performance.now() - start;
        assert.equal(Object.keys(result[1]!).length, count);
        if (repeat) samples.push(elapsed);
      }
      samples.sort((a, b) => a - b);
      console.log(JSON.stringify({ probe: "workspace-reads", mode, tasks: count, medianMs: Math.round(samples[1]!), samplesMs: samples.map(Math.round) }));
    }
  } finally { await rm(stateRoot, { recursive: true, force: true }); }
}
