import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

test("inventory keeps one app-session snapshot and isolates callers", async () => {
  let probes = 0;
  const registry = new RuntimeRegistry({ inspect: async () => {
    probes++;
    return { runtimes: [] };
  } });
  const first = await registry.inspectAll();
  first.runtimes.push({ id: "codex" } as RuntimeInventory["runtimes"][number]);
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(await registry.inspectAll(), { runtimes: [] });
  }
  assert.equal(probes, 1);
});

test("concurrent inventory requests share the startup probe", async () => {
  let complete!: (inventory: RuntimeInventory) => void;
  let probes = 0;
  const registry = new RuntimeRegistry({ inspect: () => {
    probes++;
    return new Promise((resolve) => { complete = resolve; });
  } });
  const first = registry.inspectAll();
  const second = registry.inspectAll();
  assert.equal(probes, 1);
  complete({ runtimes: [] });
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.notEqual(a.runtimes, b.runtimes);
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

test("cached installations report missing executables at actual startup for every runtime", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "ctx-missing-runtime-"));
  const ids = ["codex", "pi", "omp", "dsh", "opencode"] as const;
  let probes = 0;
  const registry = new RuntimeRegistry({ inspect: async () => {
    probes++;
    return { runtimes: ids.map((id) => ({
      id, label: id, installed: true, compatible: true,
      expectedVersion: "1.0.0", version: "1.0.0",
      binaryPath: path.join(cwd, id), issue: null, profiles: [],
    })) };
  } });
  try {
    await registry.inspectAll(); // Previously discovered CLI paths no longer exist.
    for (const runtimeId of ids) {
      const target: RuntimeTarget = { runtimeId, profileId: null, model: null, reasoningEffort: null };
      const service = registry.createService(target);
      await assert.rejects(service.start({ cwd, target }),
        runtimeId === "opencode" ? /exited before becoming healthy|ENOENT/ : /ENOENT/, runtimeId);
      await service.stop();
    }
    assert.equal(probes, 1);
  } finally {
    await registry.shutdown();
    await rm(cwd, { recursive: true, force: true });
  }
});
