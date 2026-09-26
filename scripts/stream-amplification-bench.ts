// Synthetic slow-stream probe; no Electron, provider calls, or user state access.
// Run: pnpm exec tsx scripts/stream-amplification-bench.ts
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunEventStore } from "../desktop/main/run-event-store.js";

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch }));

const DELTA_BYTES = 100;

/** Median of a small sample, rounded. */
function median(samples: number[]): number {
  const sorted = [...samples].sort((left, right) => left - right);
  return Math.round((sorted[Math.floor(sorted.length / 2)] ?? 0) * 100) / 100;
}

for (const deltas of [200, 1_000, 4_000]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-slow-stream-"));
  try {
    const store = new RunEventStore({ stateRoot });
    const timings: number[] = [];
    const payload = "x".repeat(DELTA_BYTES);
    const total = performance.now();
    for (let index = 0; index < deltas; index += 1) {
      const start = performance.now();
      await store.append({
        runId: "run_bench", taskId: "task_bench", kind: "text",
        payload: { sessionId: "session_bench", text: payload },
      });
      timings.push(performance.now() - start);
    }
    const elapsed = performance.now() - total;
    const records = await store.list("run_bench");
    const finalBytes = Buffer.byteLength(String(records[0]!.payload.text));
    const tenth = Math.max(1, Math.floor(deltas / 10));
    console.log(JSON.stringify({
      probe: "slow-stream", deltas,
      // Each delta rewrites the whole tail record, so payload written grows as n(n+1)/2.
      finalTextBytes: finalBytes,
      cumulativePayloadBytes: DELTA_BYTES * (deltas * (deltas + 1)) / 2,
      amplification: Math.round((DELTA_BYTES * (deltas * (deltas + 1)) / 2) / finalBytes),
      records: records.length,
      fileBytes: (await stat(store.eventsFile("run_bench"))).size,
      elapsedMs: Math.round(elapsed),
      firstDecileMs: median(timings.slice(0, tenth)),
      lastDecileMs: median(timings.slice(-tenth)),
      maxAppendMs: Math.round(Math.max(...timings) * 100) / 100,
    }));
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
}
