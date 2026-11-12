// Synthetic state-store write probe; no Electron, provider calls, or user state access.
// Run: pnpm exec tsx scripts/state-write-bench.ts
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { assertDesktopStateV4, DesktopStateStore, GENERALIST_AGENT_ID } from "../desktop/main/desktop-state-store.js";
import type { DesktopStateV4 } from "../desktop/main/desktop-state-store.js";

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
  revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sourceHash: createHash("sha256").update(readFileSync(new URL("../desktop/main/desktop-state-store.ts", import.meta.url))).digest("hex"),
}));

const NOW = "2026-01-01T00:00:00.000Z";

function task(id: string, index: number) {
  return {
    id, repoId: "repo_bench", title: `Task ${index}`, checkCommand: "",
    initialMessage: "x".repeat(256), runtimeSelection: { mode: "inherit" as const, target: null },
    ownerAgentId: GENERALIST_AGENT_ID, owner: { type: "agent" as const, id: GENERALIST_AGENT_ID },
    agentSnapshot: null, squadSnapshot: null, handedOffToTaskId: null, handedOffFromTaskId: null,
    status: "accepted" as const, ctxInit: "not_needed" as const, branchName: `ctx/${id}`, baseHead: "abc",
    worktreePath: "/tmp/synthetic-unused", createdAt: NOW, updatedAt: NOW, issue: null,
  };
}

function median(samples: number[]): number {
  return Math.round(samples.sort((left, right) => left - right)[Math.floor(samples.length / 2)] ?? 0);
}

for (const count of [100, 1_000, 10_000]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-state-write-"));
  try {
    const store = new DesktopStateStore({ stateRoot });
    await store.update((state) => {
      for (let index = 0; index < count; index += 1) {
        const id = `task_${index}`;
        state.tasks[id] = task(id, index);
      }
    });

    // One small mutation through the public write path.
    const updateSamples: number[] = [];
    for (let repeat = 0; repeat < 4; repeat += 1) {
      const start = performance.now();
      await store.update((state) => { state.tasks.task_1!.title = `Task 1 edited ${repeat}`; });
      updateSamples.push(performance.now() - start);
    }

    // Components of the same write, measured on the loaded state.
    const state = await store.read() as DesktopStateV4;
    const cloneSamples: number[] = [];
    const validateSamples: number[] = [];
    const stringifySamples: number[] = [];
    const compactSamples: number[] = [];
    for (let repeat = 0; repeat < 3; repeat += 1) {
      let start = performance.now();
      const cloned = structuredClone(state);
      cloneSamples.push(performance.now() - start);
      start = performance.now();
      assertDesktopStateV4(cloned);
      validateSamples.push(performance.now() - start);
      start = performance.now();
      const pretty = JSON.stringify(cloned, null, 2);
      stringifySamples.push(performance.now() - start);
      start = performance.now();
      JSON.stringify(cloned);
      compactSamples.push(performance.now() - start);
      if (repeat === 0) {
        console.log(JSON.stringify({
          probe: "state-size", tasks: count,
          prettyBytes: pretty.length, compactBytes: JSON.stringify(cloned).length,
        }));
      }
    }

    // The legacy shape ProjectService still uses: read() registers a baseline,
    // commit() deep-diffs it against the current store before writing.
    const commitSamples: number[] = [];
    const readSamples: number[] = [];
    for (let repeat = 0; repeat < 4; repeat += 1) {
      const readStart = performance.now();
      const snapshot = await store.read();
      readSamples.push(performance.now() - readStart);
      snapshot.tasks.task_2!.title = `Task 2 committed ${repeat}`;
      const commitStart = performance.now();
      await store.commit(snapshot);
      commitSamples.push(performance.now() - commitStart);
    }

    // Same single-record read used by narrow workflow queries, independent of
    // unrelated workspace size. read() above remains the full-copy comparator.
    const querySamples: number[] = [];
    for (let repeat = 0; repeat < 25; repeat++) {
      const queryStart = performance.now();
      const selected = await store.query((snapshot) => snapshot.tasks.task_2);
      if (repeat >= 5) querySamples.push(performance.now() - queryStart);
      if (selected?.title !== "Task 2 committed 3") throw new Error("Unexpected selected record");
    }
    querySamples.sort((a, b) => a - b);

    console.log(JSON.stringify({
      probe: "state-write", tasks: count,
      updateMs: median([...updateSamples].slice(1)),
      commitMs: median([...commitSamples].slice(1)),
      readMs: median([...readSamples].slice(1)),
      selectedTaskReadMs: Math.round(querySamples[Math.floor(querySamples.length / 2)]! * 1_000) / 1_000,
      structuredCloneMs: median(cloneSamples),
      validateMs: median(validateSamples),
      stringifyPrettyMs: median(stringifySamples),
      stringifyCompactMs: median(compactSamples),
    }));
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
}
