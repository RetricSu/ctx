// Production store/IPC codec, synthetic data only. No Electron or model requests.
// node --import tsx scripts/desktop-text-transport-bench.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RunEventStore } from "../desktop/main/run-event-store.js";
import { TaskEventDecoder, TaskEventEncoder } from "../desktop/shared/task-event-transport.js";
import type { TaskRunEvent } from "../desktop/shared/ipc.js";

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
  revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sourceHashes: Object.fromEntries(["shared/task-event-transport.ts", "main/ipc.ts", "preload/index.ts"].map((name) =>
    [name, createHash("sha256").update(readFileSync(new URL(`../desktop/${name}`, import.meta.url))).digest("hex")])),
  boundary: "production store + wire codec; JSON bytes, not Electron IPC capture" }));
for (const chunks of [200, 1_000, 4_000]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-wire-bench-"));
  try {
    const store = new RunEventStore({ stateRoot });
    const encoder = new TaskEventEncoder();
    const decoder = new TaskEventDecoder();
    const delta = "x".repeat(100);
    let fullJsonBytes = 0, wireJsonBytes = 0;
    let finalText = "";
    for (let i = 0; i < chunks; i++) {
      const record = await store.append({ taskId: "task_wire", runId: "run_wire", kind: "text",
        payload: { sessionId: "session", text: delta } });
      // Same identity/text shape as TaskRunService.recordAndEmit, after persistence.
      const event: TaskRunEvent = { taskId: record.taskId, runId: record.runId, kind: "text",
        agentId: "agent_bench", lane: "main",
        recordId: record.id, sequence: record.sequence, occurredAt: record.createdAt,
        sessionId: "session", text: String(record.payload.text), delta };
      fullJsonBytes += Buffer.byteLength(JSON.stringify(event));
      const envelope = { subscriptionId: "00000000-0000-4000-8000-000000000000", event: encoder.encode(event) };
      wireJsonBytes += Buffer.byteLength(JSON.stringify(envelope));
      const decoded = decoder.decode(structuredClone(envelope.event));
      assert.deepEqual(decoded, event);
      if (decoded.kind === "text") finalText = decoded.text;
    }
    assert.equal(finalText, delta.repeat(chunks));
    assert.equal((await store.list("run_wire"))[0]?.payload.text, finalText);
    console.log(JSON.stringify({ chunks, finalTextBytes: Buffer.byteLength(finalText), fullJsonBytes,
      wireJsonBytes, reductionPercent: Math.round((1 - wireJsonBytes / fullJsonBytes) * 10_000) / 100 }));
  } finally { await rm(stateRoot, { recursive: true, force: true }); }
}
