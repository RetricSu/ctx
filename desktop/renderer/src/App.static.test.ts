import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const appSource = readFileSync(path.join(process.cwd(), "desktop", "renderer", "src", "App.tsx"), "utf8");

test("task-scoped UI state resets only when the selected task id changes", () => {
  assert.match(appSource, /const selectedTaskIdentity = selectedTask\?\.id \?\? null;/);
  assert.doesNotMatch(appSource, /setRunEvents\(\[\]\);[\s\S]*?\[loadCandidates,\s*selectedTask\]/);
  assert.match(appSource, /\[loadCandidates,\s*selectedTaskIdentity\]/);
});

test("task result exposes only change counts and actionable ctx impacts", () => {
  assert.match(appSource, /<strong>\{deliveryReview\.changedFiles\.length\}<\/strong> files changed/);
  assert.match(appSource, /<strong>\{deliveryReview\.impacts\.length\}<\/strong> ctx impacts/);
  assert.match(appSource, /Confirm still true/);
  assert.doesNotMatch(appSource, /changed-files|review-output|provisional-card|Record a provisional decision/);
  assert.doesNotMatch(appSource, /deliveryReview\.diffText|deliveryReview\.diffStat|deliveryReview\.check\./);
});

test("project memory interview is bounded, optional, and bound to a visible source preview", () => {
  assert.match(appSource, /api\.startMemoryInterview\(\{[\s\S]*?model: modelRefFromKey\(memoryModelKey\)/);
  assert.match(appSource, /api\.completeMemoryInterview\(\{/);
  assert.match(appSource, /sourceInventory\?\.taskId === selectedTask\?\.id \? sourceInventory : null/);
  assert.match(appSource, /selectedTaskIdentityRef\.current !== taskId/);
  assert.match(appSource, /Review exactly what will be sent/);
  assert.match(appSource, /It will not browse the source tree/);
  assert.match(appSource, /Let ctx learn this project/);
  assert.match(appSource, /Improve project memory/);
  assert.match(appSource, /Skipping a question is allowed/);
  assert.match(appSource, /Model for project memory/);
  assert.match(appSource, /source-card__excerpt/);
  assert.doesNotMatch(appSource, /Initialize ctx in worktree|Setup required/);
});

test("terminal and active task states keep start and finish actions gated", () => {
  assert.match(appSource, /\["ready_to_run", "needs_attention"\]\.includes\(selectedTask\.status\)/);
  assert.match(appSource, /const canResolveDelivery = selectedTask\?\.status === "delivery_review";/);
  assert.match(appSource, /disabled=\{busyAction === "run-task" \|\| !canStartTask\}/);
  assert.match(appSource, /disabled=\{busyAction === "finish-task" \|\| !canResolveDelivery \|\| !deliveryReview\.canAccept\}/);
  assert.match(appSource, /disabled=\{busyAction === impact\.claimId \|\| !canResolveDelivery\}/);
  assert.doesNotMatch(appSource, /Run delivery review|Accept delivery/);
});

test("terminal tasks cannot mutate candidate context from the UI", () => {
  assert.match(appSource, /onClick=\{\(\) => void decideCandidate\(candidate\.id, "protect"\)\}[\s\S]*?disabled=\{busyAction === candidate\.id \|\| !canStartTask\}/);
  assert.match(appSource, /onClick=\{\(\) => void decideCandidate\(candidate\.id, "task"\)\}[\s\S]*?disabled=\{busyAction === candidate\.id \|\| !canStartTask\}/);
  assert.match(appSource, /onClick=\{\(\) => void decideCandidate\(candidate\.id, "ignore"\)\}[\s\S]*?disabled=\{busyAction === candidate\.id\}/);
});

test("task composer exposes the project-scoped OpenCode model catalog", () => {
  assert.match(appSource, /api\.listRuntimeModels\(repoId\)/);
  assert.match(appSource, /<optgroup key=\{providerName\} label=\{providerName\}>/);
  assert.match(appSource, /model: modelRefFromKey\(selectedModelKey\)/);
  assert.match(appSource, /What should OpenCode build\?/);
  assert.doesNotMatch(appSource, /Saved check command|pnpm run check|composer-check/);
});
