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

test("project memory interview keeps preview and answer validation in main", () => {
  assert.match(ipcSource, /projectService\.startMemoryInterview\(/);
  assert.match(ipcSource, /function assertStartMemoryInterviewInput/);
  assert.match(ipcSource, /input\.locale\.trim\(\)\.slice\(0, 32\)/);
  assert.match(ipcSource, /const parsed = assertAnswerMemoryInterviewInput\(input\);/);
  assert.match(ipcSource, /projectService\.answerMemoryInterview\(/);
  assert.match(ipcSource, /const parsed = assertCompleteMemoryInterviewInput\(input\);/);
  assert.match(ipcSource, /projectService\.completeMemoryInterview\(/);
  assert.match(ipcSource, /assertString\(input\.questionId, "questionId"\)/);
  assert.match(ipcSource, /input\.answer\.length > 4_000/);
});

test("task result IPC transitions are owned by TaskRunService", () => {
  assert.match(ipcSource, /return runService\.runDeliveryReview\(taskId\);/);
  assert.match(ipcSource, /return runService\.verifyImpactedClaim\(parsed\.taskId, parsed\.claimId\);/);
  assert.match(ipcSource, /return runService\.acceptDelivery\(taskId\);/);
  assert.doesNotMatch(ipcSource, /return projectService\.(runDeliveryReview|verifyImpactedClaim|acceptDelivery)/);
  assert.doesNotMatch(ipcSource, /recordProvisionalDecision/);
});

test("model catalog and selected model stay behind validated IPC", () => {
  assert.match(ipcSource, /return runService\.listModels\(repoId\);/);
  assert.match(ipcSource, /return runService\.updateTaskModel\(assertUpdateTaskModelInput\(input\)\);/);
  assert.match(ipcSource, /model: assertOptionalModelRef\(input\.model\)/);
  assert.match(ipcSource, /assertString\(model\.providerId, "model\.providerId"\);/);
  assert.match(ipcSource, /assertString\(model\.modelId, "model\.modelId"\);/);
});

test("local speech audio stays behind validated size, type, and sender checks", () => {
  assert.match(ipcSource, /return speechService\.transcribe\(assertTranscribeSpeechInput\(input\)\);/);
  assert.match(ipcSource, /input\.audio\.byteLength > 16 \* 1024 \* 1024/);
  assert.match(ipcSource, /input\.mimeType !== "audio\/wav"/);
  assert.match(ipcSource, /speechService\.synthesize\(parsed\.text, parsed\.language\)/);
  assert.match(ipcSource, /text\.length > 1_200/);
});

test("saved project navigation is exposed through a narrow read-only IPC", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.listProjects/);
  assert.match(ipcSource, /return projectService\.listProjects\(\);/);
});
