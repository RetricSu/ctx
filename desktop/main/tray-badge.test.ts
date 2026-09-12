import assert from "node:assert/strict";
import test from "node:test";
import { TrayBadgeTracker, type TrayBadgeTask } from "./tray-badge.js";

const now = "2026-09-08T10:00:00.000Z";
const later = "2026-09-08T10:05:00.000Z";

function makeTask(id: string, status: TrayBadgeTask["status"], updatedAt = now): TrayBadgeTask {
  return { id, status, updatedAt };
}

test("TrayBadgeTracker starts clean with no unseen reminders", () => {
  const tracker = new TrayBadgeTracker();
  assert.equal(tracker.hasUnseenReminders([]), false);
});

test("TrayBadgeTracker ignores non-waiting task statuses", () => {
  const tracker = new TrayBadgeTracker();
  const tasks: TrayBadgeTask[] = [
    makeTask("t1", "running"),
    makeTask("t2", "ready_to_run"),
    makeTask("t3", "accepted"),
    makeTask("t4", "abandoned"),
    makeTask("t5", "checking"),
  ];
  assert.equal(tracker.hasUnseenReminders(tasks), false);
});

test("TrayBadgeTracker flags each waiting status as an unseen reminder", () => {
  for (const status of ["needs_permission", "needs_input", "delivery_review", "needs_attention"] as const) {
    const tracker = new TrayBadgeTracker();
    assert.equal(tracker.hasUnseenReminders([makeTask("t1", status)]), true);
  }
});

test("TrayBadgeTracker clears unseen status after markSeen", () => {
  const tracker = new TrayBadgeTracker();
  const tasks = [
    makeTask("t1", "needs_input"),
    makeTask("t2", "delivery_review"),
  ];
  assert.equal(tracker.hasUnseenReminders(tasks), true);

  tracker.markSeen(tasks);
  assert.equal(tracker.hasUnseenReminders(tasks), false);
});

test("TrayBadgeTracker flags a newly arrived waiting task even if previous ones were seen", () => {
  const tracker = new TrayBadgeTracker();
  const task1 = makeTask("t1", "delivery_review");
  assert.equal(tracker.hasUnseenReminders([task1]), true);

  tracker.markSeen([task1]);
  assert.equal(tracker.hasUnseenReminders([task1]), false);

  const task2 = makeTask("t2", "needs_permission");
  assert.equal(tracker.hasUnseenReminders([task1, task2]), true);

  tracker.markSeen([task1, task2]);
  assert.equal(tracker.hasUnseenReminders([task1, task2]), false);
});

test("TrayBadgeTracker flags a task when its waiting status or updatedAt changes", () => {
  const tracker = new TrayBadgeTracker();
  const task = makeTask("t1", "needs_input", now);
  tracker.markSeen([task]);
  assert.equal(tracker.hasUnseenReminders([task]), false);

  // Status transitions to delivery_review with a new updatedAt
  const updatedTask = makeTask("t1", "delivery_review", later);
  assert.equal(tracker.hasUnseenReminders([updatedTask]), true);

  tracker.markSeen([updatedTask]);
  assert.equal(tracker.hasUnseenReminders([updatedTask]), false);
});

test("TrayBadgeTracker markTaskSeen marks a specific task seen", () => {
  const tracker = new TrayBadgeTracker();
  const task1 = makeTask("t1", "needs_input");
  const task2 = makeTask("t2", "delivery_review");

  tracker.markTaskSeen(task1);
  // task2 is still unseen
  assert.equal(tracker.hasUnseenReminders([task1, task2]), true);

  tracker.markTaskSeen(task2);
  assert.equal(tracker.hasUnseenReminders([task1, task2]), false);
});

test("TrayBadgeTracker markTaskIdsSeen marks tasks matching provided IDs", () => {
  const tracker = new TrayBadgeTracker();
  const task1 = makeTask("t1", "needs_input");
  const task2 = makeTask("t2", "delivery_review");

  tracker.markTaskIdsSeen([task1, task2], ["t1"]);
  assert.equal(tracker.hasUnseenReminders([task1, task2]), true);

  tracker.markTaskIdsSeen([task1, task2], ["t2"]);
  assert.equal(tracker.hasUnseenReminders([task1, task2]), false);
});

test("TrayBadgeTracker prune clears stale keys when tasks are no longer waiting", () => {
  const tracker = new TrayBadgeTracker();
  const task = makeTask("t1", "needs_input", now);
  tracker.markSeen([task]);
  assert.equal(tracker.hasUnseenReminders([task]), false);

  // Task becomes running, so it's no longer waiting
  const runningTask = makeTask("t1", "running", later);
  tracker.prune([runningTask]);

  // Later, task needs input again: it should be detected as unseen because stale key was pruned
  const againTask = makeTask("t1", "needs_input", now);
  assert.equal(tracker.hasUnseenReminders([againTask]), true);
});

test("TrayBadgeTracker clear resets all state", () => {
  const tracker = new TrayBadgeTracker();
  const task = makeTask("t1", "needs_input");
  tracker.markSeen([task]);
  assert.equal(tracker.hasUnseenReminders([task]), false);

  tracker.clear();
  assert.equal(tracker.hasUnseenReminders([task]), true);
});
