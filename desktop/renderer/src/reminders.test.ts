import assert from "node:assert/strict";
import test from "node:test";
import { buildReminders, taskReminderDetail } from "./reminders.js";
import type { TaskRecord, SavedProject } from "../../shared/ipc.js";

function makeProject(partial: Partial<SavedProject>): SavedProject {
  return {
    repoId: "repo-1",
    repoRoot: "/repos/proj1",
    name: "Project One",
    kind: "repo",
    branch: "main",
    head: "abc",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "clean",
    ctxSummary: "",
    canCreateTask: true,
    issue: null,
    checkedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    acceptCheck: "",
    acceptCheckTimeoutMs: 30_000,
    ...partial,
  };
}

function makeTask(partial: Partial<TaskRecord>): TaskRecord {
  return {
    id: "task-1",
    repoId: "repo-1",
    title: "Implement auth flow",
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: "agent-1",
    agentSnapshot: null,
    status: "running",
    ctxInit: "initialized",
    branchName: "ctx/task-1",
    baseHead: "abc",
    worktreePath: "/worktree/1",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    issue: null,
    ...partial,
  };
}

test("buildReminders tags destinations with task+taskId, runtime, and context+repoId", () => {
  const projects = [
    makeProject({ repoId: "repo-attention", name: "Ctx Alert Repo", ctxStatus: "needs_attention", ctxSummary: "Unresolved claims" }),
  ];
  const tasks = [
    makeTask({ id: "task-wait", title: "Wait on question", status: "needs_input", issue: "Which port to bind?" }),
  ];
  const runtime = {
    status: "blocked" as const,
    inspection: { runtimes: [{ issue: "No engine found", compatible: false }] },
  };

  const reminders = buildReminders({ projects, tasks, runtime });

  assert.equal(reminders.length, 3);

  const runtimeReminder = reminders.find((r) => r.id === "runtime");
  assert.ok(runtimeReminder);
  assert.deepEqual(runtimeReminder.destination, { kind: "runtime" });
  assert.match(runtimeReminder.detail, /No engine found/);
  assert.equal(runtimeReminder.tone, "danger");

  const ctxReminder = reminders.find((r) => r.id === "ctx:repo-attention");
  assert.ok(ctxReminder);
  assert.deepEqual(ctxReminder.destination, { kind: "context", repoId: "repo-attention" });
  assert.equal(ctxReminder.title, "Ctx Alert Repo needs review");
  assert.equal(ctxReminder.detail, "Unresolved claims");
  assert.equal(ctxReminder.tone, "warning");

  const taskReminder = reminders.find((r) => r.id === "task:task-wait");
  assert.ok(taskReminder);
  assert.deepEqual(taskReminder.destination, { kind: "task", taskId: "task-wait" });
  assert.equal(taskReminder.title, "Wait on question");
  assert.equal(taskReminder.detail, "Which port to bind?");
  assert.equal(taskReminder.tone, "info");
});

test("needs_input detail shows question preview from task.issue with fallback to Waiting for an answer", () => {
  const taskWithQuestion = makeTask({
    id: "task-q1",
    status: "needs_input",
    issue: "Should we migrate to TypeScript 5?",
  });
  assert.equal(taskReminderDetail(taskWithQuestion), "Should we migrate to TypeScript 5?");

  const taskEmptyIssue = makeTask({
    id: "task-q2",
    status: "needs_input",
    issue: "",
  });
  assert.equal(taskReminderDetail(taskEmptyIssue), "Waiting for an answer");

  const taskNullIssue = makeTask({
    id: "task-q3",
    status: "needs_input",
    issue: null,
  });
  assert.equal(taskReminderDetail(taskNullIssue), "Waiting for an answer");

  const taskWhitespaceIssue = makeTask({
    id: "task-q4",
    status: "needs_input",
    issue: "   ",
  });
  assert.equal(taskReminderDetail(taskWhitespaceIssue), "Waiting for an answer");
});

test("check-failure detail shows why it failed, not a status-only line", () => {
  const checkFailedTask = makeTask({
    id: "task-fail-1",
    status: "delivery_review",
    issue: "Check command exited 1.",
  });
  assert.equal(taskReminderDetail(checkFailedTask), "Check command exited 1.");

  const checkTimedOutTask = makeTask({
    id: "task-fail-2",
    status: "delivery_review",
    issue: "Check command timed out after 30s.",
  });
  assert.equal(taskReminderDetail(checkTimedOutTask), "Check command timed out after 30s.");

  const cleanReviewTask = makeTask({
    id: "task-clean",
    status: "delivery_review",
    issue: null,
  });
  assert.equal(taskReminderDetail(cleanReviewTask), "Ready for delivery review");
});

test("buildReminders orders waiting tasks by recency and ignores non-waiting statuses", () => {
  const tasks = [
    makeTask({ id: "t-done", status: "accepted", updatedAt: "2025-01-03T00:00:00.000Z" }),
    makeTask({ id: "t-running", status: "running", updatedAt: "2025-01-03T00:00:00.000Z" }),
    makeTask({ id: "t-perm", title: "Permission", status: "needs_permission", updatedAt: "2025-01-01T00:00:00.000Z" }),
    makeTask({ id: "t-input", title: "Input", status: "needs_input", issue: "Pick one", updatedAt: "2025-01-02T00:00:00.000Z" }),
  ];

  const reminders = buildReminders({
    projects: [],
    tasks,
    runtime: { status: "ready" },
  });

  assert.deepEqual(reminders.map((r) => r.id), ["task:t-input", "task:t-perm"]);
  assert.equal(reminders[0]?.detail, "Pick one");
  assert.equal(reminders[0]?.tone, "info");
  assert.equal(reminders[1]?.detail, "Waiting for permission");
  assert.equal(reminders[1]?.tone, "warning");
});
