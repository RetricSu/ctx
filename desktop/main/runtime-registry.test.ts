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

test("inventory reuses recent probes, isolates callers, and refreshes after expiry", async () => {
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
  await registry.inspectAll({ refresh: true }); // Join the background probe.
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

test("stale sends return immediately while a shared background refresh updates inventory", async () => {
  let now = 0;
  let probes = 0;
  let complete!: (value: RuntimeInventory) => void;
  const updated: RuntimeInventory = { runtimes: [{
    id: "codex", label: "Codex CLI", installed: true, compatible: true,
    expectedVersion: "1.0.0", binaryPath: "/fake/codex", version: "1.0.0",
    issue: null, profiles: [],
  }] };
  const registry = new RuntimeRegistry({
    now: () => now,
    inspect: async () => {
      if (++probes === 1) return { runtimes: [] };
      return new Promise((resolve) => { complete = resolve; });
    },
  });
  await registry.inspectAll(); // App startup preload.
  now = 60_000;
  // These must settle even though the background probe has not completed.
  assert.deepEqual(await registry.inspectAll(), { runtimes: [] });
  assert.deepEqual(await registry.inspectAll(), { runtimes: [] });
  assert.equal(probes, 2);
  const explicitRefresh = registry.inspectAll({ refresh: true });
  complete(updated);
  assert.deepEqual(await explicitRefresh, updated);
  assert.deepEqual(await registry.inspectAll(), updated);
  assert.equal(probes, 2);
});

test("background refresh failure keeps inventory usable and allows retry", async () => {
  let now = 0;
  let probes = 0;
  const registry = new RuntimeRegistry({
    now: () => now,
    inspect: async () => {
      if (++probes === 2) throw new Error("background probe failed");
      return { runtimes: [] };
    },
  });
  await registry.inspectAll();
  now = 60_000;
  assert.deepEqual(await registry.inspectAll(), { runtimes: [] });
  await assert.rejects(registry.inspectAll({ refresh: true }), /background probe failed/);
  assert.deepEqual(await registry.inspectAll({ refresh: true }), { runtimes: [] });
  assert.equal(probes, 3);
});

test("shutdown prevents new inventory probes", async () => {
  let probes = 0;
  const registry = new RuntimeRegistry({ inspect: async () => {
    probes++;
    return { runtimes: [] };
  } });
  await registry.shutdown();
  await assert.rejects(registry.inspectAll(), /shutting down/);
  assert.equal(probes, 0);
});
