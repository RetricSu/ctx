import assert from "node:assert/strict";
import test from "node:test";
import {
  assertRunnableTask,
  boundedAppend,
  continuityReasonMessage,
  ownerFollowupPromptText,
  errorMessage,
  imageMimeTypeForPath,
  isMissingDirectoryError,
  isMutatingPermissionAction,
  isRecord,
  memberAssignmentCardFromStructured,
  persistedKind,
  runtimeIdLabel,
  runtimeLabel,
} from "./run-helpers.js";
import type { TaskRecord, TaskRunEvent } from "../shared/ipc.js";

test("read-like permission actions are not mutating", () => {
  assert.equal(isMutatingPermissionAction("read"), false);
  assert.equal(isMutatingPermissionAction("Grep"), false);
  assert.equal(isMutatingPermissionAction("websearch"), false);
  assert.equal(isMutatingPermissionAction("edit"), true);
  assert.equal(isMutatingPermissionAction("bash"), true);
});

test("runtime labels match the product names", () => {
  assert.equal(runtimeIdLabel("codex"), "Codex");
  assert.equal(runtimeIdLabel("pi"), "Pi");
  assert.equal(runtimeIdLabel("omp"), "Oh My Pi");
  assert.equal(runtimeIdLabel("dsh"), "DeepSeek Harness");
  assert.equal(runtimeIdLabel("opencode"), "OpenCode");
  assert.equal(runtimeLabel({ runtimeId: "codex", profileId: "personal", model: null, reasoningEffort: null }), "Codex (personal)");
  assert.equal(runtimeLabel({ runtimeId: "pi", profileId: null, model: null, reasoningEffort: null }), "Pi");
});

test("owner follow-up prompts keep Pair and Manager distinct from user messages", () => {
  assert.equal(ownerFollowupPromptText({ message: "Please continue." }), "Please continue.");
  assert.match(
    ownerFollowupPromptText({ message: "Is this tested?", source: "pair-question", pairAgentName: "Reviewer" }),
    /\[Advisory question from Pair \(Reviewer\)\]/,
  );
  const manager = ownerFollowupPromptText({
    message: "Stay on the data path.",
    source: "manager-intervention",
    reason: "Unrelated restyle.",
  });
  assert.match(manager, /\[Intervention from Manager\]/);
  assert.match(manager, /Reason: Unrelated restyle/);
  assert.match(manager, /not a user order/);
  assert.doesNotMatch(manager, /\[Advisory question from Pair/);
});

test("continuity copy distinguishes resume, runtime, and briefing changes", () => {
  assert.match(continuityReasonMessage("runtime-no-resume"), /cannot resume/);
  assert.match(continuityReasonMessage("runtime-changed"), /runtime changed/);
  assert.match(continuityReasonMessage("briefing-changed"), /Context briefing changed/);
});

test("directory-read errors get a recoverable agent-facing message", () => {
  assert.equal(errorMessage(new Error("EISDIR: illegal operation on a directory, read")), "The Agent tried to read a folder as a file. List the folder first, then read an individual file.");
  assert.equal(errorMessage(new Error("boom")), "boom");
  assert.equal(isMissingDirectoryError(new Error("Directory does not exist: /tmp/missing")), true);
  assert.equal(isMissingDirectoryError(new Error("ENOENT")), false);
});

test("persistedKind drops delivery-review and idle events", () => {
  assert.equal(persistedKind({ taskId: "t", kind: "idle" } as TaskRunEvent), null);
  assert.equal(persistedKind({ taskId: "t", kind: "delivery-review" } as TaskRunEvent), null);
  assert.equal(persistedKind({ taskId: "t", kind: "text", sessionId: "s", text: "hi" } as TaskRunEvent), "text");
});

test("image mime types follow the attachment path extension", () => {
  assert.equal(imageMimeTypeForPath("/tmp/a.PNG"), "image/png");
  assert.equal(imageMimeTypeForPath("/tmp/a.jpeg"), "image/jpeg");
  assert.equal(imageMimeTypeForPath("/tmp/a.txt"), null);
});

test("boundedAppend keeps the tail when over the limit", () => {
  assert.equal(boundedAppend("abc", "de", 10), "abcde");
  assert.equal(boundedAppend("abcdef", "ghij", 6), "efghij");
});

test("structured member cards require conclusions", () => {
  assert.equal(memberAssignmentCardFromStructured({ evidence: "x" }), null);
  const card = memberAssignmentCardFromStructured({
    conclusions: "Done",
    evidence: "tests",
    risks: "",
    nextStep: "ship",
  });
  assert.match(card ?? "", /Conclusions:\nDone/);
  assert.match(card ?? "", /Next step:\nship/);
});

test("assertRunnableTask blocks finished work", () => {
  const task = { status: "accepted" } as TaskRecord;
  assert.throws(() => assertRunnableTask(task, true), /Task is accepted/);
  assert.doesNotThrow(() => assertRunnableTask({ status: "ready_to_run" } as TaskRecord, false));
  assert.doesNotThrow(() => assertRunnableTask({ status: "delivery_review" } as TaskRecord, true));
  assert.throws(() => assertRunnableTask({ status: "delivery_review" } as TaskRecord, false), /cannot start another Agent Run/);
});

test("isRecord rejects arrays and primitives", () => {
  assert.equal(isRecord({ a: 1 }), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord("x"), false);
});
