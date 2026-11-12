import assert from "node:assert/strict";
import test from "node:test";
import type { RuntimeInventory, RuntimeTarget } from "../shared/ipc.js";
import { RuntimeRegistry } from "./runtime-registry.js";

test("RuntimeRegistry creates the shared Pi service for Oh My Pi", async () => {
  const registry = new RuntimeRegistry();
  const target: RuntimeTarget = { runtimeId: "omp", profileId: null, model: null, reasoningEffort: null };
  const service = registry.createService(target);

  assert.equal(service.runtimeId, "omp");
  await registry.shutdown();
});

test("inventory reuses recent probes, isolates callers, and expires after completion", async () => {
  let now = 0;
  let probes = 0;
  const registry = new RuntimeRegistry({
    now: () => now,
    inspect: async () => {
      probes++;
      now += 1_000;
      return { runtimes: [] };
    },
  });
  const first = await registry.inspectAll();
  first.runtimes.push({ id: "codex" } as RuntimeInventory["runtimes"][number]);
  now = 30_999;
  assert.deepEqual(await registry.inspectAll(), { runtimes: [] });
  assert.equal(probes, 1);
  now = 31_000;
  await registry.inspectAll();
  assert.equal(probes, 2);
  await registry.inspectAll({ refresh: true });
  assert.equal(probes, 3);
});

test("concurrent inventory and refresh requests share one in-flight probe", async () => {
  let complete!: (inventory: RuntimeInventory) => void;
  let probes = 0;
  const registry = new RuntimeRegistry({
    inspect: () => {
      probes++;
      return new Promise((resolve) => { complete = resolve; });
    },
  });
  const first = registry.inspectAll();
  const second = registry.inspectAll({ refresh: true });
  assert.equal(probes, 1);
  complete({ runtimes: [] });
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.notEqual(a.runtimes, b.runtimes);
});

test("failed inventory refresh does not poison subsequent probes", async () => {
  let probes = 0;
  const registry = new RuntimeRegistry({
    inspect: async () => {
      if (++probes === 1) throw new Error("probe failed");
      return { runtimes: [] };
    },
  });
  await assert.rejects(registry.inspectAll(), /probe failed/);
  assert.deepEqual(await registry.inspectAll(), { runtimes: [] });
  assert.equal(probes, 2);
});
