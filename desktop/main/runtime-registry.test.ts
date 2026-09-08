import assert from "node:assert/strict";
import test from "node:test";
import type { RuntimeTarget } from "../shared/ipc.js";
import { RuntimeRegistry } from "./runtime-registry.js";

test("RuntimeRegistry creates the shared Pi service for Oh My Pi", async () => {
  const registry = new RuntimeRegistry();
  const target: RuntimeTarget = { runtimeId: "omp", profileId: null, model: null, reasoningEffort: null };
  const service = registry.createService(target);

  assert.equal(service.runtimeId, "omp");
  await registry.shutdown();
});
