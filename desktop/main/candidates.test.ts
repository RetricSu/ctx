import assert from "node:assert/strict";
import test from "node:test";
import { sha256Text } from "../../src/core.js";
import type { ProjectOverview, SourceInventory, TaskRecord } from "../shared/ipc.js";
import {
  parseCandidateDrafts,
  parseMemoryInterviewPlan,
  parseMemoryInterviewStep,
  renderMemoryInterviewPlanPrompt,
  renderMemoryInterviewStepPrompt,
  renderMemorySynthesisPrompt,
} from "./candidates.js";

const sourceText = "# Project rules\nPlayback state must stay serializable.\n";
const task: TaskRecord = {
  id: "task_memory",
  repoId: "repo_memory",
  title: "Improve playback",
  checkCommand: "",
  runtimeSelection: { mode: "inherit", target: null },
  ownerAgentId: "agent_generalist",
  workflowRunId: null,
  agentSnapshot: null,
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
  repoId: task.repoId,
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
  limits: { maxSources: 10, maxExcerptCharsPerSource: 2_400, maxQuestions: 6 },
};
const input = { task, inventory, overview, sources: [{ ...inventory.sources[0]!, content: sourceText }] };

test("kickoff planning is bounded, de-duplicates topics, and emits one opening question", () => {
  const plan = parseMemoryInterviewPlan(JSON.stringify({
    opening: "Let's clarify the boundaries that are not in the repo.",
    outline: [
      { id: "ownership", title: "Ownership", uncertainty: "Who owns recovery?", why: "It changes a boundary." },
      { id: "ownership", title: "Duplicate", uncertainty: "Duplicate", why: "Duplicate id." },
      ...Array.from({ length: 8 }, (_, index) => ({ id: `topic-${index + 2}`, title: `Topic ${index + 2}`, uncertainty: "Unknown", why: "Reason" })),
    ],
    next: { decision: "ask", topic_id: "ownership", question: "Who owns playback recovery?", why: "It sets the state boundary." },
  }));
  assert.equal(plan.outline.length, 4);
  assert.equal(plan.outline.filter((topic) => topic.id === "ownership").length, 1);
  assert.equal(plan.firstQuestion?.id, "q1");
  assert.equal(plan.firstQuestion?.topicId, "ownership");

  const followUp = parseMemoryInterviewStep(
    { next: { decision: "ask", topic_id: "ownership", question: "What must survive a restart?", why: "It sharpens recovery." } },
    plan.outline,
    new Set(["who owns playback recovery?"]),
    new Set(["ownership"]),
  );
  assert.equal(followUp.question?.kind, "follow_up");
});

test("kickoff prompts expose locale, bounded overview, transcript, and allow a signal-driven claim count", () => {
  const questionPrompt = renderMemoryInterviewPlanPrompt({ ...input, locale: "zh-CN" });
  assert.match(questionPrompt, /single most valuable opening question/);
  assert.match(questionPrompt, /primary user and problem/);
  assert.doesNotMatch(questionPrompt, /current task is|Improve playback/i);
  assert.match(questionPrompt, /key code excerpts/);
  assert.match(questionPrompt, /in zh-CN/);
  assert.match(questionPrompt, /src\/player\.ts/);
  assert.match(questionPrompt, /Playback state must stay serializable/);

  const outline = [{ id: "ownership", title: "Ownership", uncertainty: "Who owns recovery?", why: "It changes a boundary." }];
  const turns = [{
    id: "q1",
    topicId: "ownership",
    question: "Who owns recovery?",
    why: "It changes a boundary.",
    kind: "topic" as const,
    answer: "The serialized player store.",
  }];
  const stepPrompt = renderMemoryInterviewStepPrompt({ ...input, outline, turns });
  assert.match(stepPrompt, /ask one next question or finish/);
  assert.match(stepPrompt, /The serialized player store/);

  const synthesisPrompt = renderMemorySynthesisPrompt({
    ...input,
    outline,
    turns,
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
