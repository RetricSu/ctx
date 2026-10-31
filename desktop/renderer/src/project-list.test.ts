import assert from "node:assert/strict";
import test from "node:test";
import { mergeSidebarProjects, moveProjectId } from "./project-list.js";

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
