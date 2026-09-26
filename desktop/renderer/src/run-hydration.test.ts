import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, AgentRunLane } from "../../shared/ipc.js";
import { createRunHydration } from "./run-hydration.js";

function run(id: string, lane: AgentRunLane = "main", taskId = "task_1"): AgentRun {
  return { id, taskId, lane } as AgentRun;
}

test("a task fetches each run once and only picks up runs that are new", () => {
  const hydration = createRunHydration();
  const first = hydration.pendingFor("task_1", [run("run_1"), run("run_2", "side")]);
  assert.deepEqual(first.map((entry) => entry.id), ["run_1", "run_2"]);
  // A status change re-runs the effect with the same runs plus one new run.
  const second = hydration.pendingFor("task_1", [run("run_1"), run("run_2", "side"), run("run_3")]);
  assert.deepEqual(second.map((entry) => entry.id), ["run_3"]);
  assert.deepEqual(hydration.pendingFor("task_1", [run("run_1"), run("run_2", "side"), run("run_3")]), []);
  assert.equal(hydration.hydratedCount(), 3);
});

test("switching tasks keeps main-lane history and refetches cleared lanes", () => {
  const hydration = createRunHydration();
  hydration.pendingFor("task_1", [run("run_main"), run("run_side", "side"), run("run_pair", "pair"), run("run_direct", "direct")]);
  const next = hydration.pendingFor("task_2", [run("run_other", "main", "task_2")]);
  assert.deepEqual(next.map((entry) => entry.id), ["run_other"]);
  // The side, pair, and direct timelines were cleared on selection change.
  const back = hydration.pendingFor("task_1", [run("run_main"), run("run_side", "side"), run("run_pair", "pair"), run("run_direct", "direct")]);
  assert.deepEqual(back.map((entry) => entry.id), ["run_side", "run_pair", "run_direct"]);
});

test("forget and reset force a refetch without disturbing other runs", () => {
  const hydration = createRunHydration();
  hydration.pendingFor("task_1", [run("run_1"), run("run_2")]);
  hydration.forget("run_1");
  assert.deepEqual(hydration.pendingFor("task_1", [run("run_1"), run("run_2")]).map((entry) => entry.id), ["run_1"]);
  hydration.reset();
  assert.deepEqual(hydration.pendingFor("task_1", [run("run_1"), run("run_2")]).map((entry) => entry.id), ["run_1", "run_2"]);
  assert.equal(hydration.hydratedCount(), 2);
});
