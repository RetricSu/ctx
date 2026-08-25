import assert from "node:assert/strict";
import test from "node:test";
import { sha256Text } from "../../src/core.js";
import type { ProjectOverview, SourceInventory, TaskRecord } from "../shared/ipc.js";
import {
  parseCandidateDrafts,
  parseMemoryQuestions,
  renderMemoryQuestionsPrompt,
  renderMemorySynthesisPrompt,
} from "./candidates.js";

const sourceText = "# Project rules\nPlayback state must stay serializable.\n";
const task: TaskRecord = {
  id: "task_memory",
  repoId: "repo_memory",
  title: "Improve playback",
  checkCommand: "",
  status: "ready_to_run",
  ctxInit: "pending",
  branchName: "ctx/task-memory",
  baseHead: "abc123",
  worktreePath: "/tmp/memory",
  createdAt: "2026-08-24T00:00:00.000Z",
  updatedAt: "2026-08-24T00:00:00.000Z",
  issue: null,
};
const inventory: SourceInventory = {
  taskId: task.id,
  worktreePath: task.worktreePath,
  inventoryHash: "inventory",
  previewToken: "preview",
  sources: [{
    path: "AGENTS.md",
    kind: "agent_rules",
    reason: "rules",
    bytes: Buffer.byteLength(sourceText),
    lineCount: 2,
    sha256: sha256Text(sourceText),
    excerpt: sourceText,
    excerptTruncated: false,
  }],
};
const overview: ProjectOverview = {
  entries: ["AGENTS.md", "src/", "src/player.ts"],
  sourceCount: 1,
  excerptChars: sourceText.length,
  limits: { maxSources: 10, maxExcerptCharsPerSource: 2_400, maxQuestions: 5 },
};
const input = { task, inventory, overview, sources: [{ ...inventory.sources[0]!, content: sourceText }] };

test("memory question parsing is bounded and de-duplicates ids", () => {
  const questions = parseMemoryQuestions(JSON.stringify({
    questions: [
      { id: "q1", question: "Who owns recovery?", why: "It changes a boundary." },
      { id: "q1", question: "Duplicate", why: "Duplicate id." },
      ...Array.from({ length: 8 }, (_, index) => ({ id: `q${index + 2}`, question: `Question ${index + 2}`, why: "Reason" })),
    ],
  }));
  assert.equal(questions.length, 5);
  assert.equal(questions.filter((question) => question.id === "q1").length, 1);
});

test("memory prompts expose the bounded overview and allow a signal-driven claim count", () => {
  const questionPrompt = renderMemoryQuestionsPrompt(input);
  assert.match(questionPrompt, /between 0 and 5 questions/);
  assert.match(questionPrompt, /src\/player\.ts/);
  assert.match(questionPrompt, /Playback state must stay serializable/);

  const synthesisPrompt = renderMemorySynthesisPrompt({
    ...input,
    questions: [{ id: "q1", question: "Who owns recovery?", why: "It changes a boundary." }],
    answers: [{ questionId: "q1", answer: "The serialized player store." }],
  });
  assert.match(synthesisPrompt, /There is no target count/);
  assert.match(synthesisPrompt, /The serialized player store/);

  const rawCandidates = Array.from({ length: 6 }, (_, index) => ({
    claim: `Claim ${index + 1}`,
    risk: "Risk",
    evidence: {
      path: "AGENTS.md",
      line_start: 2,
      line_end: 2,
      quote: "Playback state must stay serializable.",
      file_sha256: sha256Text(sourceText),
    },
  }));
  assert.equal(parseCandidateDrafts(JSON.stringify({ candidates: rawCandidates })).length, 6);
});
