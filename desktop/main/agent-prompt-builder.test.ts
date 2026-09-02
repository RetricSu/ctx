import assert from "node:assert/strict";
import test from "node:test";
import type { AgentSnapshot, TaskBriefing, TaskRecord } from "../shared/ipc.js";
import { AgentPromptBuilder } from "./agent-prompt-builder.js";

test("AgentPromptBuilder deterministically separates Agent identity from repository Context authority", () => {
  const builder = new AgentPromptBuilder();
  const task = fakeTask();
  const briefing: TaskBriefing = {
    taskId: task.id,
    title: task.title,
    worktreePath: task.worktreePath,
    acceptedClaims: [],
    taskOnlyCandidates: [],
    prompt: "Accepted ctx claims:\n- product.boundary: Keep Context authoritative.",
    createdAt: "2026-08-26T08:00:00.000Z",
  };
  const agent: AgentSnapshot = {
    agentId: "agent_builder",
    name: "Builder",
    role: "builder",
    instructions: "Implement the smallest complete change.",
    outputContract: "Return changed files and checks.",
    workspaceMode: "read_write",
    accessCeiling: "auto",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const first = builder.build({ task, briefing, agent });
  const second = builder.build({ task, briefing, agent });

  assert.deepEqual(first, second);
  assert.match(first.system, /Name: Builder/);
  assert.match(first.system, /non-authoritative/);
  assert.match(first.system, /Only the human may authorize Context verification/);
  assert.match(first.system, /Fresh task workspaces may lack dependencies/);
  assert.match(first.system, /do not switch checkouts/);
  assert.match(first.system, /Never start long-running processes/);
  assert.match(first.prompt, /product\.boundary/);
  assert.match(first.prompt, /Required output contract/);
  assert.match(first.prompt, /rename_task/);
  assert.doesNotMatch(first.prompt, /pending candidate/i);

  const side = builder.build({
    task,
    briefing,
    agent: { ...agent, role: "builder", workspaceMode: "read_only", accessCeiling: "ask" },
    purpose: "custom",
    lane: "side",
  });
  assert.match(side.system, /advisory side chat with its own context/i);
  assert.match(side.system, /Only a summary explicitly sent by the user is relayed/i);
  assert.match(side.system, /do not rename the task/i);
  assert.doesNotMatch(side.prompt, /rename_task/);
});

function fakeTask(): TaskRecord {
  return {
    id: "task_prompt",
    repoId: "repo_prompt",
    title: "Build prompt",
    checkCommand: "",
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
    runtimeSelection: { mode: "inherit", target: null },
    accessMode: "auto",
    ownerAgentId: "agent_builder",
    workflowRunId: null,
    agentSnapshot: null,
    status: "ready_to_run",
    ctxInit: "not_needed",
    branchName: "ctx/task-prompt",
    baseHead: "abc",
    worktreePath: "/tmp/worktree",
    createdAt: "2026-08-26T08:00:00.000Z",
    updatedAt: "2026-08-26T08:00:00.000Z",
    issue: null,
  };
}
