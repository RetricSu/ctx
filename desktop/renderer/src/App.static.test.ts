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

test("delivery impacts stay hidden until a provisional decision is recorded", () => {
  assert.match(appSource, /const deliveryImpactsRevealed = Boolean\(deliveryReview\?\.provisionalDecision\);/);
  assert.match(appSource, /Record a provisional decision to reveal ctx diagnostics and impacts\./);
  assert.doesNotMatch(appSource, /impact\.policy === "blocking" \? \(/);
  assert.match(appSource, /delivery review captured; provisional decision required/);
  assert.match(appSource, /Delivery review is ready\. Record a provisional decision to reveal ctx results\./);
});

test("candidate generation is bound to a visible OpenCode source preview", () => {
  assert.match(appSource, /api\.generateCandidates\(\{ taskId, inventoryHash, previewToken \}\)/);
  assert.match(appSource, /sourceInventory\?\.taskId === selectedTask\?\.id \? sourceInventory : null/);
  assert.match(appSource, /selectedTaskIdentityRef\.current !== taskId/);
  assert.match(appSource, /disabled=\{busyAction === "generate-candidates" \|\| !canStartTask \|\| !currentSourceInventory\}/);
  assert.match(appSource, /Provider: OpenCode\. Candidate generation sends only the exact excerpts shown below\./);
  assert.match(appSource, /source-card__excerpt/);
});

test("terminal and active task states cannot start or re-review from the UI", () => {
  assert.match(appSource, /\["ready_to_run", "needs_attention"\]\.includes\(selectedTask\.status\)/);
  assert.match(appSource, /\["ready_to_run", "needs_attention", "delivery_review"\]\.includes\(selectedTask\.status\)/);
  assert.match(appSource, /const canResolveDelivery = selectedTask\?\.status === "delivery_review";/);
  assert.match(appSource, /disabled=\{busyAction === "run-task" \|\| !canStartTask\}/);
  assert.match(appSource, /disabled=\{busyAction === "delivery-review" \|\| !canReviewTask\}/);
  assert.match(appSource, /disabled=\{busyAction === "accept-delivery" \|\| !canResolveDelivery/);
  assert.match(appSource, /disabled=\{busyAction === impact\.claimId \|\| !canResolveDelivery\}/);
});

test("terminal tasks cannot mutate candidate context from the UI", () => {
  assert.match(appSource, /label: "Build task briefing",[\s\S]*?disabled: !selectedTask \|\| !canStartTask/);
  assert.match(appSource, /disabled=\{busyAction === "build-briefing" \|\| !canStartTask\}/);
  assert.match(appSource, /onClick=\{\(\) => void decideCandidate\(candidate\.id, "protect"\)\}[\s\S]*?disabled=\{busyAction === candidate\.id \|\| !canStartTask\}/);
  assert.match(appSource, /onClick=\{\(\) => void decideCandidate\(candidate\.id, "task"\)\}[\s\S]*?disabled=\{busyAction === candidate\.id \|\| !canStartTask\}/);
  assert.match(appSource, /onClick=\{\(\) => void decideCandidate\(candidate\.id, "ignore"\)\}[\s\S]*?disabled=\{busyAction === candidate\.id\}/);
});

test("task composer exposes the project-scoped OpenCode model catalog", () => {
  assert.match(appSource, /api\.listRuntimeModels\(repoId\)/);
  assert.match(appSource, /<optgroup key=\{providerName\} label=\{providerName\}>/);
  assert.match(appSource, /model: modelRefFromKey\(selectedModelKey\)/);
  assert.match(appSource, /What should OpenCode build\?/);
});
