import assert from "node:assert/strict";
import test from "node:test";
import { mergeSidebarProjects, moveProjectId, projectAttentionLabel, projectStatusSummary } from "./project-list.js";

test("first load keeps the incoming project order", () => {
  const next = [
    { repoId: "inbox", kind: "inbox" },
    { repoId: "newer", kind: "repo" },
    { repoId: "older", kind: "repo" },
  ];
  assert.deepEqual(mergeSidebarProjects([], next).map((project) => project.repoId), [
    "inbox",
    "newer",
    "older",
  ]);
});

test("workspace refresh keeps the visible project order even when recency changes", () => {
  const current = [
    { repoId: "inbox", kind: "inbox", updatedAt: "1" },
    { repoId: "ctx", kind: "repo", updatedAt: "2" },
    { repoId: "other", kind: "repo", updatedAt: "3" },
  ];
  const next = [
    { repoId: "inbox", kind: "inbox", updatedAt: "1" },
    { repoId: "other", kind: "repo", updatedAt: "9" },
    { repoId: "ctx", kind: "repo", updatedAt: "8" },
  ];
  assert.deepEqual(mergeSidebarProjects(current, next).map((project) => project.repoId), [
    "inbox",
    "ctx",
    "other",
  ]);
  assert.equal(mergeSidebarProjects(current, next)[2]?.updatedAt, "9");
});

test("new projects appear after inbox without shuffling the rest", () => {
  const current = [
    { repoId: "inbox", kind: "inbox" },
    { repoId: "ctx", kind: "repo" },
  ];
  const next = [
    { repoId: "inbox", kind: "inbox" },
    { repoId: "fresh", kind: "repo" },
    { repoId: "ctx", kind: "repo" },
  ];
  assert.deepEqual(mergeSidebarProjects(current, next).map((project) => project.repoId), [
    "inbox",
    "fresh",
    "ctx",
  ]);
});

test("removed projects drop out and a late inbox still pins to the top", () => {
  const current = [
    { repoId: "ctx", kind: "repo" },
    { repoId: "gone", kind: "repo" },
  ];
  const next = [
    { repoId: "inbox", kind: "inbox" },
    { repoId: "ctx", kind: "repo" },
  ];
  assert.deepEqual(mergeSidebarProjects(current, next).map((project) => project.repoId), [
    "inbox",
    "ctx",
  ]);
});

test("moveProjectId inserts the dragged project before or after its target", () => {
  assert.deepEqual(moveProjectId(["a", "b", "c"], "c", "a", "before"), ["c", "a", "b"]);
  assert.deepEqual(moveProjectId(["a", "b", "c"], "a", "c", "after"), ["b", "c", "a"]);
  assert.deepEqual(moveProjectId(["a", "b", "c"], "b", "a", "after"), null);
});

test("moveProjectId returns null for no-op and invalid drops", () => {
  assert.equal(moveProjectId(["a", "b"], "a", "a", "before"), null);
  assert.equal(moveProjectId(["a", "b"], "b", "a", "after"), null);
  assert.equal(moveProjectId(["a", "b"], "missing", "a", "before"), null);
  assert.equal(moveProjectId(["a", "b"], "a", "missing", "before"), null);
});

test("projectAttentionLabel returns null when project has no attention tasks and clean ctx", () => {
  const project = { ctxStatus: null };
  const tasks = [
    { status: "ready_to_run" },
    { status: "running" },
    { status: "checking" },
    { status: "accepted" },
    { status: "abandoned" },
  ];
  assert.equal(projectAttentionLabel(project, tasks), null);
  assert.equal(projectAttentionLabel(project, []), null);
});

test("projectAttentionLabel flags single and multiple delivery_review tasks", () => {
  const project = { ctxStatus: null };
  assert.equal(
    projectAttentionLabel(project, [{ status: "delivery_review" }, { status: "running" }]),
    "1 task ready for delivery review",
  );
  assert.equal(
    projectAttentionLabel(project, [
      { status: "delivery_review" },
      { status: "delivery_review" },
      { status: "ready_to_run" },
    ]),
    "2 tasks ready for delivery review",
  );
});

test("projectAttentionLabel flags other attention tasks and ctx status", () => {
  assert.equal(
    projectAttentionLabel({ ctxStatus: null }, [{ status: "needs_attention" }]),
    "1 task needs attention",
  );
  assert.equal(
    projectAttentionLabel({ ctxStatus: null }, [{ status: "needs_permission" }, { status: "needs_input" }]),
    "2 tasks need attention",
  );
  assert.equal(
    projectAttentionLabel({ ctxStatus: "needs_attention" }, []),
    "ctx needs attention",
  );
  assert.equal(
    projectAttentionLabel({ ctxStatus: "needs_attention" }, [{ status: "delivery_review" }]),
    "1 task ready for delivery review · ctx needs attention",
  );
});

test("projectStatusSummary returns null when project has no tasks or only finished tasks", () => {
  const project = { ctxStatus: null };
  assert.equal(projectStatusSummary(project, []), null);
  assert.equal(
    projectStatusSummary(project, [{ status: "accepted" }, { status: "abandoned" }]),
    null,
  );
});

test("projectStatusSummary flags attention status with red tone", () => {
  const project = { ctxStatus: null };
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "delivery_review" }, { status: "running" }]),
    { tone: "attention", label: "1 task ready for delivery review" },
  );
  assert.deepEqual(
    projectStatusSummary({ ctxStatus: "needs_attention" }, [{ status: "ready_to_run" }]),
    { tone: "attention", label: "ctx needs attention" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "context_review" }]),
    { tone: "attention", label: "1 task needs attention" },
  );
});

test("projectStatusSummary flags working status with green tone for running and checking tasks", () => {
  const project = { ctxStatus: null };
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "running" }]),
    { tone: "working", label: "1 task running" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "running" }, { status: "running" }]),
    { tone: "working", label: "2 tasks running" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "checking" }]),
    { tone: "working", label: "1 task checking" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "running" }, { status: "checking" }]),
    { tone: "working", label: "1 task running · 1 task checking" },
  );
  // Working tone precedes queued todo tasks
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "running" }, { status: "ready_to_run" }]),
    { tone: "working", label: "1 task running" },
  );
});

test("projectStatusSummary flags todo status with blue tone for queued tasks", () => {
  const project = { ctxStatus: null };
  assert.deepEqual(
    projectStatusSummary(project, [{ status: "ready_to_run" }]),
    { tone: "todo", label: "1 todo task" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [
      { status: "ready_to_run" },
      { status: "ready_to_run" },
      { status: "ready_to_run" },
      { status: "accepted" },
    ]),
    { tone: "todo", label: "3 todo tasks" },
  );
});

test("projectStatusSummary respects tone priority: attention > working > todo", () => {
  const project = { ctxStatus: null };
  assert.deepEqual(
    projectStatusSummary(project, [
      { status: "delivery_review" },
      { status: "running" },
      { status: "ready_to_run" },
    ]),
    { tone: "attention", label: "1 task ready for delivery review" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [
      { status: "running" },
      { status: "ready_to_run" },
      { status: "accepted" },
    ]),
    { tone: "working", label: "1 task running" },
  );
  assert.deepEqual(
    projectStatusSummary(project, [
      { status: "ready_to_run" },
      { status: "accepted" },
    ]),
    { tone: "todo", label: "1 todo task" },
  );
});


