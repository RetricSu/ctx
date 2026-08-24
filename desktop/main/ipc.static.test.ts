import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ipcSource = readFileSync(path.join(process.cwd(), "desktop", "main", "ipc.ts"), "utf8");

test("candidate generation IPC requires a preview inventory hash", () => {
  assert.match(ipcSource, /const parsed = assertGenerateCandidatesInput\(input\);/);
  assert.match(ipcSource, /projectService\.generateCandidates\(parsed\.taskId, parsed\.inventoryHash, parsed\.previewToken\)/);
  assert.match(ipcSource, /assertString\(input\.previewToken, "previewToken"\);/);
});

test("delivery IPC transitions are owned by TaskRunService", () => {
  assert.match(ipcSource, /return runService\.runDeliveryReview\(taskId\);/);
  assert.match(ipcSource, /return runService\.recordProvisionalDecision\(parsed\.taskId, parsed\.decision\);/);
  assert.match(ipcSource, /return runService\.verifyImpactedClaim\(parsed\.taskId, parsed\.claimId\);/);
  assert.match(ipcSource, /return runService\.acceptDelivery\(taskId\);/);
  assert.doesNotMatch(ipcSource, /return projectService\.(runDeliveryReview|recordProvisionalDecision|verifyImpactedClaim|acceptDelivery)/);
});

test("model catalog and selected model stay behind validated IPC", () => {
  assert.match(ipcSource, /return runService\.listModels\(repoId\);/);
  assert.match(ipcSource, /model: assertOptionalModelRef\(input\.model\)/);
  assert.match(ipcSource, /assertString\(model\.providerId, "model\.providerId"\);/);
  assert.match(ipcSource, /assertString\(model\.modelId, "model\.modelId"\);/);
});
