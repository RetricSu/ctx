import assert from "node:assert/strict";
import test from "node:test";
import { getComposerMode, taskRuntimeTarget } from "./composer-mode.js";
import type { SavedProject, TaskRecord } from "../../shared/ipc.js";

const project = { repoId: "repo" } as SavedProject;

test("composer mode follows memory, floor, and task status", () => {
  assert.equal(getComposerMode(null, null, "idle"), "disabled");
  assert.equal(getComposerMode(project, null, "asking"), "memory-answer");
  assert.equal(getComposerMode(project, null, "idle", true), "desk");
  assert.equal(getComposerMode(project, null, "idle"), "new-task");
  assert.equal(getComposerMode(project, { status: "running" } as TaskRecord, "idle"), "follow-up");
  assert.equal(getComposerMode(project, { status: "ready_to_run" } as TaskRecord, "idle"), "restart");
  assert.equal(getComposerMode(project, { status: "accepted" } as TaskRecord, "idle"), "disabled");
});

test("a missing task has no runtime target", () => {
  assert.equal(taskRuntimeTarget(null), null);
});
