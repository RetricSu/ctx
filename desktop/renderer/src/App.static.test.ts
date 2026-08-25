import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const rendererRoot = path.join(process.cwd(), "desktop", "renderer", "src");
const appSource = readFileSync(path.join(rendererRoot, "App.tsx"), "utf8");
const composerSource = readFileSync(path.join(rendererRoot, "components", "Composer.tsx"), "utf8");
const sidebarSource = readFileSync(path.join(rendererRoot, "components", "Sidebar.tsx"), "utf8");
const conversationSource = readFileSync(path.join(rendererRoot, "components", "Conversation.tsx"), "utf8");
const voiceSource = readFileSync(path.join(rendererRoot, "hooks", "useVoiceInput.ts"), "utf8");
const speechPlaybackSource = readFileSync(path.join(rendererRoot, "hooks", "useSpeechPlayback.ts"), "utf8");

test("Codex-style shell is project-first and keeps one composer for tasks and follow-ups", () => {
  assert.match(appSource, /<Sidebar/);
  assert.match(appSource, /<ProjectHome/);
  assert.match(appSource, /<TaskThread/);
  assert.match(appSource, /<Composer/);
  assert.match(appSource, /What should we build in/);
  assert.match(composerSource, /event\.key !== "Enter"/);
  assert.match(composerSource, /event\.shiftKey/);
  assert.match(sidebarSource, /New task/);
  assert.match(sidebarSource, /Projects/);
});

test("saved projects and tasks drive the sidebar instead of a single transient project", () => {
  assert.match(appSource, /Promise\.all\(\[api\.listProjects\(\), api\.listTasks\(\)\]\)/);
  assert.match(sidebarSource, /props\.projects\.map/);
  assert.match(sidebarSource, /props\.tasks\.filter\(\(task\) => task\.repoId === project\.repoId\)/);
  assert.match(appSource, /ctx-desktop:last-project/);
});

test("normal task submission starts OpenCode immediately while memory learning remains opt-in", () => {
  assert.match(appSource, /if \(learnBeforeRun\) \{[\s\S]*?await beginMemoryLearning\(task\);[\s\S]*?\} else \{[\s\S]*?await startTask\(task\);/);
  assert.match(appSource, /Let ctx learn this project first/);
  assert.match(appSource, /Start without ctx|Skip and start/);
  assert.doesNotMatch(appSource, /Setup required|Initialize ctx in worktree/);
});

test("the one-active-task v0 boundary is enforced before a second worktree is created", () => {
  assert.match(appSource, /const activeRunTask = tasks\.find/);
  assert.match(appSource, /Boolean\(!selectedTask && activeRunTask\)/);
  assert.match(appSource, /Finish or stop/);
});

test("project kickoff is bounded, visible, adaptive, sequential, and skippable", () => {
  assert.match(appSource, /api\.startMemoryInterview\(\{/);
  assert.match(appSource, /locale: navigator\.languages\.find\(Boolean\)/);
  assert.match(appSource, /api\.answerMemoryInterview\(\{/);
  assert.match(appSource, /api\.completeMemoryInterview\(\{/);
  assert.match(appSource, /Review exactly what will be sent/);
  assert.match(appSource, /I will not browse the source tree/);
  assert.match(appSource, /Kickoff outline/);
  assert.match(appSource, /one at a time/);
  assert.match(appSource, /Follow-up/);
  assert.match(appSource, /onSkipQuestion/);
  assert.match(appSource, /onFinishInterview/);
  assert.match(appSource, /Read questions aloud/);
  assert.match(appSource, /speakKickoffQuestion\(question\.question\)/);
  assert.match(speechPlaybackSource, /voice\.localService/);
  assert.match(speechPlaybackSource, /window\.speechSynthesis\.cancel\(\)/);
});

test("candidate decisions remain explicit and immutable after the task starts", () => {
  assert.match(conversationSource, /"protect" \| "task" \| "ignore"/);
  assert.match(conversationSource, />Remember</);
  assert.match(conversationSource, />This task only</);
  assert.match(conversationSource, />Ignore</);
  assert.match(conversationSource, /disabled=\{props\.busy \|\| !props\.mutable\}/);
  assert.match(appSource, /mutable=\{props\.canStartTask\}/);
});

test("permission, stop, and follow-up remain part of the conversation loop", () => {
  assert.match(appSource, /api\.respondTaskPermission/);
  assert.match(appSource, /api\.stopTask/);
  assert.match(appSource, /api\.sendTaskFollowup/);
  assert.match(appSource, /<PermissionPrompt/);
  assert.match(composerSource, /showStop \? props\.onStop : props\.onSubmit/);
});

test("task result exposes only change counts and actionable ctx impacts", () => {
  assert.match(appSource, /<strong>\{props\.deliveryReview\.changedFiles\.length\}<\/strong> files changed/);
  assert.match(appSource, /<strong>\{props\.deliveryReview\.impacts\.length\}<\/strong> ctx impacts/);
  assert.match(conversationSource, /Confirm still true/);
  assert.doesNotMatch(appSource, /deliveryReview\.diffText|deliveryReview\.diffStat|deliveryReview\.check\./);
  assert.doesNotMatch(appSource, /Run delivery review|Accept delivery/);
});

test("model catalog remains project-scoped and the conversation model stays switchable", () => {
  assert.match(appSource, /api\.listRuntimeModels\(activeRepoId\)/);
  assert.match(appSource, /model: modelRefFromKey\(selectedModelKey\)/);
  assert.match(appSource, /api\.updateTaskModel\(\{ taskId: selectedTask\.id, model \}\)/);
  assert.match(composerSource, /aria-label="Model for this conversation"/);
  assert.doesNotMatch(composerSource, /selected-model/);
  assert.match(composerSource, /<optgroup key=\{providerName\} label=\{providerName\}>/);
});

test("voice input records locally, normalizes audio, and uses the speech IPC boundary", () => {
  assert.match(composerSource, /Dictate with local speech recognition/);
  assert.match(voiceSource, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(voiceSource, /new OfflineAudioContext\(1, frameCount, TARGET_SAMPLE_RATE\)/);
  assert.match(voiceSource, /api\.transcribeSpeech\(\{/);
  assert.match(voiceSource, /language: preferredSpeechLanguage\(\)/);
});
