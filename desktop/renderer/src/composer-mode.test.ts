import assert from "node:assert/strict";
import test from "node:test";
import { composerPlaceholder, getComposerMode, taskRuntimeTarget } from "./composer-mode.js";
import { runtimeDisplayName } from "../../shared/runtime-labels.js";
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

test("restart placeholder explains resume vs rebuilt contract", () => {
  const resumable = {
    status: "ready_to_run",
    conversation: { runtimeId: "pi" },
    runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  } as TaskRecord;
  const inventory = { runtimes: [{ id: "pi", supportsConversationResume: true }] } as unknown as Parameters<typeof composerPlaceholder>[4];
  assert.equal(
    composerPlaceholder("restart", null, "ready", resumable, inventory),
    "Continue the conversation — your message goes to the same Agent session",
  );

  const switched = {
    ...resumable,
    runtimeTarget: { runtimeId: "codex", profileId: "personal", model: null, reasoningEffort: null },
  } as TaskRecord;
  assert.equal(
    composerPlaceholder("restart", null, "ready", switched, inventory),
    "Start a new run — the task contract will be rebuilt with a context brief from the previous conversation",
  );
});

test("runtime display names stay stable for composer copy", () => {
  assert.equal(runtimeDisplayName("dsh"), "DeepSeek Harness");
  assert.equal(taskRuntimeTarget(null), null);
});
