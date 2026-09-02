import assert from "node:assert/strict";
import test from "node:test";
import { clearTaskBusy, markTaskBusy, taskBusyAction } from "./task-busy.js";

test("task busy actions remain independent across tasks", () => {
  const first = markTaskBusy({}, "task-a", "finish-task");
  const both = markTaskBusy(first, "task-b", "finish-task");

  assert.equal(taskBusyAction(both, "task-a"), "finish-task");
  assert.equal(taskBusyAction(both, "task-b"), "finish-task");

  const onlySecond = clearTaskBusy(both, "task-a", "finish-task");
  assert.equal(taskBusyAction(onlySecond, "task-a"), null);
  assert.equal(taskBusyAction(onlySecond, "task-b"), "finish-task");
});

test("stale task completions cannot clear a newer action", () => {
  const first = markTaskBusy({}, "task-a", "finish-task");
  const newer = markTaskBusy(first, "task-a", "rerun-delivery-review");

  assert.equal(taskBusyAction(clearTaskBusy(newer, "task-a", "finish-task"), "task-a"), "rerun-delivery-review");
  assert.equal(taskBusyAction(clearTaskBusy(newer, "task-a", "rerun-delivery-review"), "task-a"), null);
});
