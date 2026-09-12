import assert from "node:assert/strict";
import test from "node:test";
import { isFinishedTask, nextSidebarTaskCount, orderSidebarTasks } from "./task-list.js";
import { taskStatusLabel, taskStatusTone } from "./task-status.js";

test("sidebar puts unfinished tasks first and preserves order within each group", () => {
  const tasks = [
    { id: "accepted-1", status: "accepted" as const },
    { id: "running-1", status: "running" as const },
    { id: "abandoned-1", status: "abandoned" as const },
    { id: "review-1", status: "delivery_review" as const },
  ];

  assert.deepEqual(orderSidebarTasks(tasks).map((task) => task.id), [
    "running-1",
    "review-1",
    "accepted-1",
    "abandoned-1",
  ]);
  assert.deepEqual(tasks.map((task) => task.id), ["accepted-1", "running-1", "abandoned-1", "review-1"]);
});

test("only terminal task statuses are finished", () => {
  assert.equal(isFinishedTask({ status: "accepted" }), true);
  assert.equal(isFinishedTask({ status: "abandoned" }), true);
  assert.equal(isFinishedTask({ status: "delivery_review" }), false);
  assert.equal(isFinishedTask({ status: "needs_attention" }), false);
});

test("task status presentation separates todo, working, completed, and abandoned work", () => {
  assert.equal(taskStatusTone("ready_to_run"), "todo");
  assert.equal(taskStatusTone("running"), "working");
  assert.equal(taskStatusTone("delivery_review"), "attention");
  assert.equal(taskStatusTone("accepted"), "completed");
  assert.equal(taskStatusTone("abandoned"), "abandoned");
  assert.equal(taskStatusLabel("ready_to_run"), "Todo");
  assert.equal(taskStatusLabel("accepted"), "Completed");
  assert.equal(taskStatusLabel("abandoned"), "Abandoned");
});

test("sidebar reveals one task page at a time and caps at the total", () => {
  assert.equal(nextSidebarTaskCount(undefined, 20), 12);
  assert.equal(nextSidebarTaskCount(12, 20), 18);
  assert.equal(nextSidebarTaskCount(18, 20), 20);
  assert.equal(nextSidebarTaskCount(undefined, 4), 4);
});
