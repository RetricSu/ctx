// Local CLI probes only: no model requests, Electron, or task state access.
// Run: node --import tsx scripts/runtime-inspection-bench.ts
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { RuntimeRegistry } from "../desktop/main/runtime-registry.js";

for (let round = 0; round < 3; round++) {
  const registry = new RuntimeRegistry();
  for (const mode of ["startup-probes", "cached-send"]) {
    const start = performance.now();
    const inventory = await registry.inspectAll();
    console.log(JSON.stringify({
      round, mode,
      elapsedMs: Number((performance.now() - start).toFixed(2)),
      runtimes: inventory.runtimes.length,
    }));
    assert.equal(inventory.runtimes.length, 5);
  }
}
