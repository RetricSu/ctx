import assert from "node:assert/strict";
import test from "node:test";
import type { SavedProject, TaskRecord } from "../../../shared/ipc.js";
import { searchOpenTasks, taskStatusDotClass, taskStatusPresentation } from "./TaskSearchDialog.js";

function makeProject(repoId: string, name: string): SavedProject {
  return {
    repoId,
    name,
    repoRoot: `/projects/${name}`,
    branch: "main",
    head: "abc",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "clean",
    ctxSummary: "",
    canCreateTask: true,
    issue: null,
    checkedAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    kind: "repo",
    acceptCheck: "",
    acceptCheckTimeoutMs: 120_000,
  };
}

function makeTask(
  id: string,
  repoId: string,
  title: string,
  status: TaskRecord["status"],
  extra: Partial<TaskRecord> = {},
): TaskRecord {
  return {
    id,
    repoId,
    title,
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: "agent-default",
    agentSnapshot: null,
    status,
    ctxInit: "initialized",
    branchName: `ctx/${id}`,
    baseHead: "abc1234",
    worktreePath: `/tmp/${id}`,
    createdAt: "2026-09-01T10:00:00.000Z",
    updatedAt: "2026-09-01T10:00:00.000Z",
    issue: null,
    ...extra,
  };
}

test("searchOpenTasks returns only unfinished tasks belonging to sidebar projects when query is empty", () => {
  const p1 = makeProject("repo-1", "ctx-core");
  const p2 = makeProject("repo-2", "ctx-desktop");

  const openTask1 = makeTask("t1", "repo-1", "Add search indexing", "running");
  const openTask2 = makeTask("t2", "repo-2", "Refactor palette", "ready_to_run");
  const acceptedTask = makeTask("t3", "repo-1", "Old accepted task", "accepted");
  const abandonedTask = makeTask("t4", "repo-2", "Old abandoned task", "abandoned");
  const foreignProjectTask = makeTask("t5", "repo-foreign", "Foreign task", "running");

  const allTasks = [openTask1, openTask2, acceptedTask, abandonedTask, foreignProjectTask];
  const results = searchOpenTasks(allTasks, [p1, p2], "");

  assert.equal(results.length, 2);
  const resultIds = results.map((r) => r.task.id);
  assert.ok(resultIds.includes("t1"));
  assert.ok(resultIds.includes("t2"));
  assert.equal(resultIds.includes("t3"), false);
  assert.equal(resultIds.includes("t4"), false);
  assert.equal(resultIds.includes("t5"), false);
});

test("searchOpenTasks includes finished tasks when querying", () => {
  const p1 = makeProject("repo-1", "ctx-core");
  const p2 = makeProject("repo-2", "ctx-desktop");

  const openTask = makeTask("t1", "repo-1", "Add search indexing", "running");
  const acceptedTask = makeTask("t3", "repo-1", "Old accepted search", "accepted");
  const abandonedTask = makeTask("t4", "repo-2", "Old abandoned search", "abandoned");
  const foreignProjectTask = makeTask("t5", "repo-foreign", "Foreign search", "accepted");
  const unrelated = makeTask("t6", "repo-1", "Unrelated finished", "accepted");

  const results = searchOpenTasks(
    [openTask, acceptedTask, abandonedTask, foreignProjectTask, unrelated],
    [p1, p2],
    "search",
  );

  assert.deepEqual(results.map((r) => r.task.id), ["t1", "t3", "t4"]);
});

test("searchOpenTasks ranks open matches ahead of finished matches with the same score", () => {
  const p = makeProject("repo-1", "ctx");
  const finished = makeTask("t-fin", "repo-1", "Fix navigation", "accepted", {
    updatedAt: "2026-09-10T10:00:00.000Z",
    statusChangedAt: "2026-09-10T10:00:00.000Z",
  });
  const open = makeTask("t-open", "repo-1", "Fix navigation", "ready_to_run", {
    updatedAt: "2026-09-01T10:00:00.000Z",
  });

  const results = searchOpenTasks([finished, open], [p], "navigation");
  assert.deepEqual(results.map((r) => r.task.id), ["t-open", "t-fin"]);
});

test("searchOpenTasks sorts open tasks by recency when query is empty", () => {
  const p1 = makeProject("repo-1", "ctx");
  const t1 = makeTask("t1", "repo-1", "Older task", "ready_to_run", {
    createdAt: "2026-09-01T10:00:00.000Z",
    updatedAt: "2026-09-01T10:00:00.000Z",
  });
  const t2 = makeTask("t2", "repo-1", "Newer task", "running", {
    createdAt: "2026-09-02T10:00:00.000Z",
    updatedAt: "2026-09-02T10:00:00.000Z",
  });
  const t3 = makeTask("t3", "repo-1", "Latest status changed task", "needs_attention", {
    createdAt: "2026-09-01T09:00:00.000Z",
    updatedAt: "2026-09-01T09:00:00.000Z",
    statusChangedAt: "2026-09-03T10:00:00.000Z",
  });

  const results = searchOpenTasks([t1, t2, t3], [p1], "");
  assert.deepEqual(results.map((r) => r.task.id), ["t3", "t2", "t1"]);
});

test("searchOpenTasks filters by title query (case-insensitive, multi-token)", () => {
  const p1 = makeProject("repo-1", "ctx");
  const t1 = makeTask("t1", "repo-1", "Search tasks via Cmd+K", "running");
  const t2 = makeTask("t2", "repo-1", "Refactor agent manager", "ready_to_run");
  const t3 = makeTask("t3", "repo-1", "Quick search bar polish", "needs_input");

  const results = searchOpenTasks([t1, t2, t3], [p1], "cmd+k search");
  assert.equal(results.length, 1);
  assert.equal(results[0]?.task.id, "t1");
  assert.equal(results[0]?.project.name, "ctx");
});

test("searchOpenTasks matches by project name or branch name", () => {
  const p1 = makeProject("repo-1", "desktop-app");
  const p2 = makeProject("repo-2", "server-api");

  const t1 = makeTask("t1", "repo-1", "Fix navigation button", "running");
  const t2 = makeTask("t2", "repo-2", "Fix navigation button", "ready_to_run");

  const resultsDesktop = searchOpenTasks([t1, t2], [p1, p2], "desktop navigation");
  assert.equal(resultsDesktop.length, 1);
  assert.equal(resultsDesktop[0]?.task.id, "t1");

  const resultsServer = searchOpenTasks([t1, t2], [p1, p2], "server navigation");
  assert.equal(resultsServer.length, 1);
  assert.equal(resultsServer[0]?.task.id, "t2");
});

test("searchOpenTasks ranks exact and prefix matches higher", () => {
  const p = makeProject("repo-1", "ctx");
  const exact = makeTask("t1", "repo-1", "build", "ready_to_run");
  const prefix = makeTask("t2", "repo-1", "build and test desktop", "running");
  const suffix = makeTask("t3", "repo-1", "rebuild the app", "ready_to_run");

  const results = searchOpenTasks([suffix, prefix, exact], [p], "build");
  assert.equal(results[0]?.task.id, "t1");
  assert.equal(results[1]?.task.id, "t2");
  assert.equal(results[2]?.task.id, "t3");
});

test("searchOpenTasks returns empty array when nothing matches", () => {
  const p = makeProject("repo-1", "ctx");
  const t = makeTask("t1", "repo-1", "Task one", "running");

  const results = searchOpenTasks([t], [p], "xyz999");
  assert.equal(results.length, 0);
});

test("taskStatusPresentation maps task statuses correctly", () => {
  assert.deepEqual(taskStatusPresentation("running"), { label: "Working", tone: "working" });
  assert.deepEqual(taskStatusPresentation("checking"), { label: "Checking", tone: "working" });
  assert.deepEqual(taskStatusPresentation("needs_permission"), { label: "Needs approval", tone: "attention" });
  assert.deepEqual(taskStatusPresentation("needs_input"), { label: "Waiting for answer", tone: "attention" });
  assert.deepEqual(taskStatusPresentation("needs_attention"), { label: "Needs attention", tone: "attention" });
  assert.deepEqual(taskStatusPresentation("delivery_review"), { label: "Ready to finish", tone: "attention" });
  assert.deepEqual(taskStatusPresentation("ready_to_run"), { label: "Queued", tone: "idle" });
  assert.deepEqual(taskStatusPresentation("accepted"), { label: "Finished", tone: "complete" });
  assert.deepEqual(taskStatusPresentation("abandoned"), { label: "Abandoned", tone: "complete" });

  assert.equal(taskStatusDotClass("working"), "is-working");
  assert.equal(taskStatusDotClass("attention"), "is-attention");
  assert.equal(taskStatusDotClass("complete"), "is-ready");
  assert.equal(taskStatusDotClass("idle"), "is-idle");
});
