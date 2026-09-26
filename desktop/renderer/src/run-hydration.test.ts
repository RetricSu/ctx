import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, AgentRunLane } from "../../shared/ipc.js";
import { createRunHydration } from "./run-hydration.js";

function run(id: string, lane: AgentRunLane = "main", taskId = "task_1"): AgentRun {
  return { id, taskId, lane } as AgentRun;
}

test("a task fetches each run once and only picks up runs that are new", () => {
  const hydration = createRunHydration();
  const first = hydration.claim("task_1", [run("run_1"), run("run_2", "side")]);
  assert.deepEqual(first.runs.map((entry) => entry.id), ["run_1", "run_2"]);
  // A status change re-runs the effect with the same runs plus one new run.
  const second = hydration.claim("task_1", [run("run_1"), run("run_2", "side"), run("run_3")]);
  assert.deepEqual(second.runs.map((entry) => entry.id), ["run_3"]);
  assert.deepEqual(hydration.claim("task_1", [run("run_1"), run("run_2", "side"), run("run_3")]).runs, []);
});

test("a dropped hydration pass releases its reservation so the history is fetched again", () => {
  const hydration = createRunHydration();
  const runs = [run("run_1"), run("run_2", "side")];
  const dropped = hydration.claim("task_1", runs);
  assert.deepEqual(dropped.runs.map((entry) => entry.id), ["run_1", "run_2"]);
  // The effect was superseded before the fetched history could be merged.
  dropped.release();
  const retry = hydration.claim("task_1", runs);
  assert.deepEqual(retry.runs.map((entry) => entry.id), ["run_1", "run_2"], "released runs must be fetched again");
  // A merged pass keeps its reservation.
  assert.deepEqual(hydration.claim("task_1", runs).runs, []);
});

test("switching tasks keeps main-lane history and releases cleared lanes", () => {
  const hydration = createRunHydration();
  hydration.claim("task_1", [run("run_main"), run("run_side", "side"), run("run_pair", "pair"), run("run_direct", "direct")]);
  const next = hydration.claim("task_2", [run("run_other", "main", "task_2")]);
  assert.deepEqual(next.runs.map((entry) => entry.id), ["run_other"]);
  // The side, pair, and direct timelines were cleared on selection change.
  const back = hydration.claim("task_1", [run("run_main"), run("run_side", "side"), run("run_pair", "pair"), run("run_direct", "direct")]);
  assert.deepEqual(back.runs.map((entry) => entry.id), ["run_side", "run_pair", "run_direct"]);
});
