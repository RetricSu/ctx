import assert from "node:assert/strict";
import test from "node:test";
import { isActiveTask, isFinishedTask, isTodoTask, nextSidebarTaskCount, orderSidebarTasks } from "./task-list.js";
import { taskStatusLabel, taskStatusTone } from "./task-status.js";

test("sidebar puts active tasks before todo tasks, and todo tasks before finished tasks", () => {
  const tasks = [
    { id: "todo-1", status: "ready_to_run" as const },
    { id: "accepted-1", status: "accepted" as const },
    { id: "running-1", status: "running" as const },
    { id: "abandoned-1", status: "abandoned" as const },
    { id: "todo-2", status: "ready_to_run" as const },
    { id: "review-1", status: "delivery_review" as const },
  ];

  assert.deepEqual(orderSidebarTasks(tasks).map((task) => task.id), [
    "running-1",
    "review-1",
    "todo-1",
    "todo-2",
    "accepted-1",
    "abandoned-1",
  ]);
  assert.deepEqual(tasks.map((task) => task.id), [
    "todo-1",
    "accepted-1",
    "running-1",
    "abandoned-1",
    "todo-2",
    "review-1",
  ]);
});

test("sidebar orders active tasks ahead of newer todo tasks, sorting each tier by recency", () => {
  const tasks = [
    // Newer todo task created after the running task started
    { id: "todo-new", status: "ready_to_run" as const, createdAt: "2026-09-02T12:00:00.000Z", updatedAt: "2026-09-02T12:00:00.000Z" },
    // Earlier running task
    { id: "running-1", status: "running" as const, createdAt: "2026-09-02T09:00:00.000Z", updatedAt: "2026-09-02T10:00:00.000Z" },
    // More recently active running task
    { id: "running-2", status: "running" as const, createdAt: "2026-09-02T08:00:00.000Z", updatedAt: "2026-09-02T11:00:00.000Z" },
    // Older todo task
    { id: "todo-old", status: "ready_to_run" as const, createdAt: "2026-09-02T07:00:00.000Z", updatedAt: "2026-09-02T07:00:00.000Z" },
    // Completed task
    { id: "done-1", status: "accepted" as const, createdAt: "2026-09-02T06:00:00.000Z", updatedAt: "2026-09-02T09:30:00.000Z" },
  ];

  assert.deepEqual(orderSidebarTasks(tasks).map((task) => task.id), [
    "running-2",
    "running-1",
    "todo-new",
    "todo-old",
    "done-1",
  ]);
});

test("when a todo task starts running, it jumps to the front ahead of other todo tasks", () => {
  const initialTodoTasks = [
    { id: "task-1", status: "ready_to_run" as const, createdAt: "2026-09-02T10:00:00.000Z", updatedAt: "2026-09-02T10:00:00.000Z" },
    { id: "task-2", status: "ready_to_run" as const, createdAt: "2026-09-02T10:05:00.000Z", updatedAt: "2026-09-02T10:05:00.000Z" },
    { id: "task-3", status: "ready_to_run" as const, createdAt: "2026-09-02T10:10:00.000Z", updatedAt: "2026-09-02T10:10:00.000Z" },
  ];

  // Before start: all todo, newest first
  assert.deepEqual(orderSidebarTasks(initialTodoTasks).map((t) => t.id), [
    "task-3",
    "task-2",
    "task-1",
  ]);

  // User starts task-1 at 10:15: status becomes running, updatedAt advances
  const afterStart = [
    initialTodoTasks[2]!, // task-3
    initialTodoTasks[1]!, // task-2
    { ...initialTodoTasks[0]!, status: "running" as const, updatedAt: "2026-09-02T10:15:00.000Z" },
  ];

  // task-1 jumps to the front!
  assert.deepEqual(orderSidebarTasks(afterStart).map((t) => t.id), [
    "task-1",
    "task-3",
    "task-2",
  ]);
});

test("only terminal task statuses are finished", () => {
  assert.equal(isFinishedTask({ status: "accepted" }), true);
  assert.equal(isFinishedTask({ status: "abandoned" }), true);
  assert.equal(isFinishedTask({ status: "delivery_review" }), false);
  assert.equal(isFinishedTask({ status: "needs_attention" }), false);
  assert.equal(isFinishedTask({ status: "ready_to_run" }), false);
});

test("only ready_to_run is todo", () => {
  assert.equal(isTodoTask({ status: "ready_to_run" }), true);
  assert.equal(isTodoTask({ status: "running" }), false);
  assert.equal(isTodoTask({ status: "checking" }), false);
  assert.equal(isTodoTask({ status: "delivery_review" }), false);
  assert.equal(isTodoTask({ status: "accepted" }), false);
  assert.equal(isTodoTask({ status: "abandoned" }), false);
});

test("active tasks exclude finished and todo statuses", () => {
  assert.equal(isActiveTask({ status: "running" }), true);
  assert.equal(isActiveTask({ status: "checking" }), true);
  assert.equal(isActiveTask({ status: "needs_permission" }), true);
  assert.equal(isActiveTask({ status: "needs_input" }), true);
  assert.equal(isActiveTask({ status: "needs_attention" }), true);
  assert.equal(isActiveTask({ status: "delivery_review" }), true);
  assert.equal(isActiveTask({ status: "context_review" }), true);
  assert.equal(isActiveTask({ status: "ready_to_run" }), false);
  assert.equal(isActiveTask({ status: "accepted" }), false);
  assert.equal(isActiveTask({ status: "abandoned" }), false);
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

test("pinned tasks float to the top of the sidebar list, sorted by recency", () => {
  const tasks = [
    { id: "running-1", status: "running" as const, updatedAt: "2026-09-02T12:00:00.000Z", pinnedAt: "2026-09-01T08:00:00.000Z" },
    { id: "todo-1", status: "ready_to_run" as const, updatedAt: "2026-09-02T10:00:00.000Z", pinnedAt: "2026-09-02T09:00:00.000Z" },
    { id: "review-1", status: "delivery_review" as const, updatedAt: "2026-09-02T11:00:00.000Z" },
    { id: "todo-2", status: "ready_to_run" as const, updatedAt: "2026-09-02T10:30:00.000Z" },
  ];

  assert.deepEqual(orderSidebarTasks(tasks).map((task) => task.id), [
    "running-1",
    "todo-1",
    "review-1",
    "todo-2",
  ]);
  // Unpinning falls back to the tiered recency order.
  const unpinned = tasks.map((task) => task.id === "todo-1" ? { ...task, pinnedAt: null } : task);
  assert.deepEqual(orderSidebarTasks(unpinned).map((task) => task.id), [
    "running-1",
    "review-1",
    "todo-2",
    "todo-1",
  ]);
});

test("sidebar reveals one task page at a time and caps at the total", () => {
  assert.equal(nextSidebarTaskCount(undefined, 20), 12);
  assert.equal(nextSidebarTaskCount(12, 20), 18);
  assert.equal(nextSidebarTaskCount(18, 20), 20);
  assert.equal(nextSidebarTaskCount(undefined, 4), 4);
});
