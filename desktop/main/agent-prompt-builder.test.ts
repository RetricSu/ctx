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
  assert.match(first.system, /Workspace mode: read_write/);
  assert.match(first.system, /^Instructions:/m);
  assert.doesNotMatch(first.system, /^Role:/m);
  assert.match(first.system, /non-authoritative/);
  assert.match(first.system, /Only the human may authorize Context verification/);
  assert.match(first.system, /Fresh task workspaces may lack dependencies/);
  assert.match(first.system, /do not switch checkouts/);
  assert.match(first.prompt, /product\.boundary/);
  assert.match(first.prompt, /Required output contract/);
  assert.match(first.prompt, /Complete this task within the Agent contract above/);
  assert.doesNotMatch(first.prompt, /implementation task/);
  assert.match(first.prompt, /rename_task/);
  assert.doesNotMatch(first.prompt, /pending candidate/i);

  const side = builder.build({
    task,
    briefing,
    agent: { ...agent, workspaceMode: "read_only", accessCeiling: "ask" },
    lane: "side",
  });
  assert.match(side.system, /advisory side chat with its own context/i);
  assert.match(side.system, /Only a summary explicitly sent by the user is relayed/i);
  assert.match(side.system, /do not rename the task/i);
  assert.doesNotMatch(side.prompt, /rename_task/);
});

test("AgentPromptBuilder keeps rename_task available and asks later turns to name the whole conversation", () => {
  const builder = new AgentPromptBuilder();
  const briefing: TaskBriefing = {
    taskId: "task_prompt",
    title: "Build prompt",
    worktreePath: "/tmp/worktree",
    acceptedClaims: [],
    taskOnlyCandidates: [],
    prompt: "Accepted ctx claims:\n- product.boundary: Keep Context authoritative.",
    createdAt: "2026-08-26T08:00:00.000Z",
  };
  const agent: AgentSnapshot = {
    agentId: "agent_builder",
    name: "Builder",
    instructions: "Implement the smallest complete change.",
    outputContract: "Return changed files and checks.",
    workspaceMode: "read_write",
    accessCeiling: "auto",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const unnamed = builder.build({
    task: { ...fakeTask(), title: "Long first message", initialMessage: "Long first message" },
    briefing,
    agent,
  });
  assert.match(unnamed.prompt, /rename_task/);
  assert.match(unnamed.prompt, /truncated first user message/);
  assert.match(unnamed.prompt, /required label \(feat, bug, idea, docs, chore\)/);
  assert.match(unnamed.prompt, /whole conversation/);
  assert.match(unnamed.prompt, /not just the latest follow-up/);

  const namedUnlabeled = builder.build({
    task: { ...fakeTask(), title: "Fix sidebar", initialMessage: "Long first message" },
    briefing,
    agent,
  });
  assert.match(namedUnlabeled.prompt, /rename_task/);
  assert.match(namedUnlabeled.prompt, /already a short name/);
  assert.match(namedUnlabeled.prompt, /lacks a category label/);
  assert.match(namedUnlabeled.prompt, /Call the rename_task tool once/);
  assert.match(namedUnlabeled.prompt, /required label \(feat, bug, idea, docs, chore\)/);
  assert.match(namedUnlabeled.prompt, /current short title/);
  assert.match(namedUnlabeled.prompt, /do not paste the first message; do not invent a new title unless work shifted/);
  assert.match(namedUnlabeled.prompt, /not just this follow-up/);

  const namedLabeled = builder.build({
    task: { ...fakeTask(), title: "Fix sidebar", initialMessage: "Long first message", label: "feat" },
    briefing,
    agent,
  });
  assert.match(namedLabeled.prompt, /rename_task/);
  assert.match(namedLabeled.prompt, /already a short name/);
  assert.match(namedLabeled.prompt, /overall work has genuinely shifted/);
  assert.match(namedLabeled.prompt, /not just this follow-up/);
  assert.doesNotMatch(namedLabeled.prompt, /Do not rename it based on this turn/);
  assert.doesNotMatch(namedLabeled.prompt, /Call the rename_task tool once/);

  const legacy = builder.build({ task: fakeTask(), briefing, agent });
  assert.match(legacy.prompt, /rename_task/);
});

test("AgentPromptBuilder adds a squad leader contract and isolated member assignment", () => {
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
    instructions: "Implement the smallest complete change.",
    outputContract: "Return changed files and checks.",
    workspaceMode: "read_write",
    accessCeiling: "auto",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };
  const squad = {
    squadId: "squad_core",
    name: "Delivery",
    leaderAgentId: "agent_builder",
    protocol: "leader_dispatch" as const,
    capturedAt: "2026-08-26T08:00:00.000Z",
    members: [
      { agentId: "agent_builder", name: "Builder", workspaceMode: "read_write" as const },
      { agentId: "agent_reviewer", name: "Reviewer", workspaceMode: "read_only" as const },
    ],
  };
  const leader = builder.build({ task, briefing, agent, squad });
  assert.match(leader.system, /leader of squad Delivery/);
  assert.match(leader.system, /Builder \(read_write, agent_builder\)/);
  assert.match(leader.system, /Reviewer \(read_only, agent_reviewer\)/);
  assert.match(leader.system, /assign_agent_work/);
  assert.match(leader.system, /steer_assignment/);
  assert.match(leader.system, /resume_assignment/);
  assert.match(leader.system, /User messages arrive while members run/);
  assert.match(leader.system, /short slice of work/);
  assert.match(leader.system, /Do not paste the user message/);
  assert.match(leader.prompt, /rename_task/);

  const member = builder.build({
    task,
    briefing,
    agent: { ...agent, agentId: "agent_reviewer", name: "Reviewer", workspaceMode: "read_only" },
    lane: "member",
    squad,
    assignment: {
      id: "assign_one",
      taskId: task.id,
      squadId: squad.squadId,
      fromRunId: "run_leader",
      toAgentId: "agent_reviewer",
      memberRunId: "run_member",
      goal: "Review the diff",
      successCriteria: ["Cite evidence"],
      inputFingerprint: "abc",
      outputFingerprint: null,
      resultSummary: null,
      status: "running",
      createdAt: "2026-08-26T08:00:00.000Z",
      completedAt: null,
    },
  });
  assert.match(member.system, /squad member assignment/);
  assert.match(member.prompt, /Review the diff/);
  assert.doesNotMatch(member.prompt, /rename_task/);
  assert.doesNotMatch(member.system, /assign_agent_work|steer_assignment|resume_assignment/);

  const side = builder.build({ task, briefing, agent, squad, lane: "side" });
  assert.doesNotMatch(side.system, /leader of squad/);
  assert.doesNotMatch(side.system, /assign_agent_work/);
  assert.doesNotMatch(side.system, /steer_assignment/);
  assert.doesNotMatch(side.system, /resume_assignment/);
  assert.match(side.system, /advisory side chat/i);
});

test("AgentPromptBuilder offers ad-hoc teaming to a solo Agent and describes an assembled ad-hoc team", () => {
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
    instructions: "Implement the smallest complete change.",
    outputContract: "Return changed files and checks.",
    workspaceMode: "read_write",
    accessCeiling: "auto",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const solo = builder.build({ task, briefing, agent });
  assert.match(solo.system, /lead this task solo/);
  assert.match(solo.system, /pull any roster Agent into an ad-hoc team with assign_agent_work/);
  assert.match(solo.system, /user keeps talking only to you/);
  assert.doesNotMatch(solo.system, /leader of squad/);

  const adHocSquad = {
    squadId: `adhoc_${task.id}`,
    name: "Ad-hoc team",
    leaderAgentId: "agent_builder",
    protocol: "leader_dispatch" as const,
    capturedAt: "2026-08-26T08:00:00.000Z",
    members: [
      { agentId: "agent_builder", name: "Builder", workspaceMode: "read_write" as const },
      { agentId: "agent_reviewer", name: "Reviewer", workspaceMode: "read_only" as const },
    ],
  };
  const teamed = builder.build({ task, briefing, agent, squad: adHocSquad });
  assert.match(teamed.system, /leader of an ad-hoc team/);
  assert.match(teamed.system, /assembled on the fly/);
  assert.match(teamed.system, /invite additional roster Agents/);
  assert.doesNotMatch(teamed.system, /lead this task solo/);

  const member = builder.build({
    task,
    briefing,
    agent: { ...agent, agentId: "agent_reviewer", name: "Reviewer", workspaceMode: "read_only" },
    lane: "member",
    squad: adHocSquad,
  });
  assert.match(member.system, /squad member assignment/);
  assert.doesNotMatch(member.system, /ad-hoc team/);
  assert.doesNotMatch(member.system, /lead this task solo/);

  const side = builder.build({ task, briefing, agent, lane: "side" });
  assert.doesNotMatch(side.system, /lead this task solo/);
});

test("desk prompt positions Manager around project outcomes rather than board narration", () => {
  const builder = new AgentPromptBuilder();
  const prompt = builder.buildDesk({
    agent: {
      agentId: "agent_manager",
      name: "Manager",
      instructions: "Manage the project for outcomes. Coordinate owners and follow work through delivery. Do not write code.",
      outputContract: "Return the current judgment, actions, resulting state, and what needs the human.",
      workspaceMode: "read_only",
      accessCeiling: "auto",
      continuity: [{ id: "c1", kind: "working_pattern", text: "Ask before splitting large work." }],
      capturedAt: "2026-08-26T08:00:00.000Z",
    },
    stageInstructions: "What's stuck?",
  });
  assert.match(prompt.system, /Name: Manager/);
  assert.match(prompt.system, /Workspace mode: read_only/);
  assert.match(prompt.system, /project's Manager/);
  assert.match(prompt.system, /Manage for project outcomes, not for the task board/);
  assert.match(prompt.system, /task floor is one management instrument, not the boundary of your role/);
  assert.match(prompt.system, /do not inspect the board by default/i);
  assert.match(prompt.system, /inspect_floor/);
  assert.match(prompt.system, /read_task_transcript/);
  assert.match(prompt.system, /message_task_owner/);
  assert.match(prompt.system, /mention_task_agent/);
  assert.match(prompt.system, /manager-supervisor turn carries a persisted follow-up/);
  assert.match(prompt.system, /You do not own construction work/);
  assert.match(prompt.system, /Do not write code/);
  assert.match(prompt.system, /Only the human may authorize Context verification and final delivery acceptance/);
  assert.match(prompt.system, /do not treat every question, idea, or discussion as a task/i);
  assert.match(prompt.system, /ask the user before calling create_task/i);
  assert.match(prompt.system, /default construction owner/);
  assert.match(prompt.system, /update_task/);
  assert.match(prompt.system, /update_task_owner/);
  assert.match(prompt.system, /start_task/);
  assert.match(prompt.system, /delete_task/);
  assert.match(prompt.system, /Ask before splitting large work/);
  assert.doesNotMatch(prompt.system, /squad member assignment/);
  assert.match(prompt.prompt, /What's stuck\?/);
  assert.match(prompt.prompt, /management tools when they are relevant/);
  assert.doesNotMatch(prompt.prompt, /Inspect the floor before acting/);
  assert.doesNotMatch(prompt.prompt, /rename_task/);
  assert.doesNotMatch(prompt.prompt, /Accepted ctx claims/);
});

test("AgentPromptBuilder exposes Context tools to main lane only and keeps side/member/desk isolated", () => {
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
    instructions: "Implement the smallest complete change.",
    outputContract: "Return changed files and checks.",
    workspaceMode: "read_write",
    accessCeiling: "auto",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const main = builder.build({ task, briefing, agent, lane: "main" });
  assert.match(main.prompt, /list_context/);
  assert.match(main.prompt, /protect_candidate/);
  assert.match(main.prompt, /verify_claim/);

  const side = builder.build({ task, briefing, agent, lane: "side" });
  assert.doesNotMatch(side.prompt, /list_context/);
  assert.doesNotMatch(side.prompt, /protect_candidate/);
  assert.doesNotMatch(side.prompt, /verify_claim/);

  const member = builder.build({ task, briefing, agent, lane: "member" });
  assert.doesNotMatch(member.prompt, /list_context/);
  assert.doesNotMatch(member.prompt, /protect_candidate/);
  assert.doesNotMatch(member.prompt, /verify_claim/);

  const desk = builder.buildDesk({ agent, stageInstructions: "Manage project." });
  assert.doesNotMatch(desk.prompt, /list_context/);
  assert.doesNotMatch(desk.prompt, /protect_candidate/);
  assert.doesNotMatch(desk.prompt, /verify_claim/);
});

test("AgentPromptBuilder gives direct @ conversations a read-only reply contract without dispatch tools", () => {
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
    agentId: "agent_designer",
    name: "Designer",
    instructions: "Answer with a visual point of view.",
    outputContract: "Return a direct reply.",
    workspaceMode: "read_only",
    accessCeiling: "ask",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const direct = builder.build({
    task,
    briefing,
    agent,
    lane: "direct",
    stageInstructions: "The user mentioned you.\n\nMentioning message:\n@Designer what do you think?",
  });
  assert.match(direct.system, /direct @ conversation/i);
  assert.match(direct.system, /read-only/i);
  assert.match(direct.system, /read_parent_transcript/);
  assert.match(direct.system, /never visible/i);
  // Dispatch, rename, and Context-mutation tools stay out of the direct contract.
  assert.doesNotMatch(direct.system, /assign_agent_work/);
  assert.doesNotMatch(direct.system, /steer_assignment/);
  assert.doesNotMatch(direct.system, /resume_assignment/);
  assert.doesNotMatch(direct.system, /leader of squad|lead this task solo/);
  assert.doesNotMatch(direct.prompt, /rename_task/);
  assert.doesNotMatch(direct.prompt, /verify_claim/);
  assert.match(direct.prompt, /@Designer what do you think\?/);
});

test("AgentPromptBuilder builds a read-only pair sidecar contract without mutation or assignment tools", () => {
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
    agentId: "agent_reviewer",
    name: "Reviewer",
    instructions: "Review carefully.",
    outputContract: "Return observations.",
    workspaceMode: "read_only",
    accessCeiling: "ask",
    continuity: [],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const pair = builder.build({
    task,
    briefing,
    agent,
    lane: "pair",
    stageInstructions: "You are a read-only navigator sitting with the main Agent (driver).",
  });
  assert.match(pair.system, /pair sidecar watch/i);
  assert.match(pair.system, /read-only navigator sitting with the main Agent/i);
  assert.match(pair.system, /ask_main_agent/);
  assert.match(pair.system, /read_parent_transcript/);
  assert.match(pair.system, /never interrupt; you only run at turn boundaries/i);
  assert.match(pair.system, /visible scope is the main lane only/i);
  assert.doesNotMatch(pair.system, /assign_agent_work/);
  assert.doesNotMatch(pair.system, /steer_assignment/);
  assert.doesNotMatch(pair.system, /resume_assignment/);
  assert.doesNotMatch(pair.prompt, /rename_task/);
  assert.doesNotMatch(pair.prompt, /verify_claim/);
});

test("AgentPromptBuilder scopes continuity proposals to human-collaborating lanes and honors continuityEnabled", () => {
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
    agentId: "agent_generalist",
    name: "Generalist",
    instructions: "Work pragmatically.",
    outputContract: "Return summary.",
    workspaceMode: "read_write",
    accessCeiling: "full",
    continuity: [{ id: "c1", kind: "collaboration_preference", text: "Confirm layout ambiguity first." }],
    capturedAt: "2026-08-26T08:00:00.000Z",
  };

  const main = builder.build({ task, briefing, agent, lane: "main" });
  const side = builder.build({ task, briefing, agent, lane: "side" });
  const member = builder.build({ task, briefing, agent, lane: "member" });
  const direct = builder.build({ task, briefing, agent, lane: "direct" });
  const pair = builder.build({ task, briefing, agent, lane: "pair" });
  const desk = builder.buildDesk({ agent, stageInstructions: "Check progress." });

  assert.match(main.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.match(side.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.doesNotMatch(member.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.doesNotMatch(direct.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.doesNotMatch(pair.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.doesNotMatch(desk.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.match(member.system, /Confirm layout ambiguity first/);
  assert.match(desk.system, /Confirm layout ambiguity first/);

  const disabledAgent: AgentSnapshot = { ...agent, continuity: [], continuityEnabled: false };
  const disabledMain = builder.build({ task, briefing, agent: disabledAgent, lane: "main" });
  const disabledDesk = builder.buildDesk({ agent: disabledDeskAgent(disabledAgent), stageInstructions: "Check progress." });
  assert.doesNotMatch(disabledMain.system, /Retained Agent continuity/);
  assert.doesNotMatch(disabledMain.prompt, /AGENT_CONTINUITY_CANDIDATES/);
  assert.doesNotMatch(disabledDesk.system, /Retained Agent continuity/);
  assert.doesNotMatch(disabledDesk.prompt, /AGENT_CONTINUITY_CANDIDATES/);
});

function disabledDeskAgent(agent: AgentSnapshot): AgentSnapshot {
  return { ...agent, workspaceMode: "read_only", accessCeiling: "auto" };
}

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
