import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { RuntimeTarget, TaskRecord } from "../shared/ipc.js";
import { AgentService } from "./agent-service.js";
import { DesktopStateStore } from "./desktop-state-store.js";
import {
  aggregateTaskStatus,
  BUILTIN_PROTECTED_WORKFLOW_ID,
  validateWorkflowDefinition,
  WorkflowService,
} from "./workflow-service.js";

const NOW = "2026-08-26T08:00:00.000Z";
const TARGET: RuntimeTarget = { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null };
const INVENTORY = { runtimes: [{
  id: "opencode" as const,
  label: "OpenCode",
  installed: true,
  compatible: true,
  expectedVersion: "1.17.15",
  binaryPath: "/fake/opencode",
  version: "1.17.15",
  issue: null,
  profiles: [{ id: "", label: "Default", isDefault: true }],
}] };

test("protected workflow validation rejects missing authority stages and snapshots edits by version", async () => {
  const { store, workflows } = await setup();
  const builtIn = await workflows.ensureBuiltInWorkflow();
  assert.equal(builtIn.id, BUILTIN_PROTECTED_WORKFLOW_ID);
  const state = await store.read();
  assert.throws(() => validateWorkflowDefinition({ ...builtIn, steps: builtIn.steps.slice(0, -1) }, state.agents), /delivery gate|Protected workflows/);
  assert.throws(() => validateWorkflowDefinition({
    ...builtIn,
    steps: builtIn.steps.map((step) => step.kind === "agent" && step.purpose === "implement"
      ? { ...step, maxAttempts: 4 }
      : step),
  }, state.agents), /maxAttempts must be 1 to 3/);

  const run = await workflows.startWorkflow("task_flow", builtIn.id);
  const edited = await workflows.saveWorkflow({
    id: builtIn.id,
    name: "Protected delivery edited",
    description: builtIn.description,
    trigger: builtIn.trigger,
    steps: builtIn.steps.map((step) => step.kind === "agent" && step.purpose === "review" ? { ...step, instructions: "New review instructions." } : step),
    maxTransitions: builtIn.maxTransitions,
  });
  assert.equal(edited.version, 2);
  assert.equal(run.definitionVersion, 1);
  assert.equal(run.definitionSnapshot.name, "Protected delivery");
});

test("workflow retries cannot exceed the snapshotted Agent step bound", async () => {
  const { workflows, agents } = await setup();
  const definition = await workflows.ensureBuiltInWorkflow();
  const workflow = await workflows.startWorkflow("task_flow", definition.id);
  for (const step of definition.steps.slice(0, 7)) {
    await workflows.advanceWorkflowStep(workflow.id, step.id);
  }
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await workflows.createAgentRun({
      taskId: "task_flow",
      workflowRunId: workflow.id,
      stepId: "builder",
      purpose: "implement",
      prepared,
      inputFingerprint: `sha256:${attempt}`,
    });
  }
  await assert.rejects(() => workflows.returnWorkflowToStep(workflow.id, "builder"), /retry limit/);
});

test("Agent Runs recover conservatively and exact-fingerprint review evidence becomes stale", async () => {
  const { store, workflows, agents } = await setup();
  await workflows.ensureBuiltInWorkflow();
  const workflow = await workflows.startWorkflow("task_flow", BUILTIN_PROTECTED_WORKFLOW_ID);
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_reviewer", inventory: INVENTORY });
  const run = await workflows.createAgentRun({
    taskId: "task_flow",
    workflowRunId: workflow.id,
    stepId: "reviewer",
    purpose: "review",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(run.id, { status: "completed", completedAt: NOW, outputFingerprint: "sha256:out" });
  const [stale] = await workflows.refreshStaleness("task_flow", "sha256:two");
  assert.equal(stale?.status, "stale");

  const second = await workflows.createAgentRun({
    taskId: "task_flow",
    workflowRunId: workflow.id,
    stepId: "reviewer",
    purpose: "review",
    prepared,
    inputFingerprint: "sha256:two",
  });
  await workflows.updateAgentRun(second.id, { status: "running", sessionId: "session", startedAt: NOW });
  const recovered = await workflows.recoverInterruptedRuns();
  assert.equal(recovered.agentRuns.some((item) => item.id === second.id && item.status === "needs_attention"), true);
  assert.equal(recovered.workflowRuns[0]?.status, "needs_attention");
  assert.equal((await store.read()).tasks.task_flow?.status, "needs_attention");
});

test("idle Agent Runs are not interrupted by restart recovery", async () => {
  const { workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({
    taskId: "task_flow",
    workflowRunId: null,
    stepId: null,
    purpose: "implement",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(run.id, { status: "idle" });
  const recovered = await workflows.recoverInterruptedRuns();
  assert.equal(recovered.agentRuns.length, 0);
  assert.equal((await workflows.getAgentRun(run.id)).status, "idle");
});

test("task Agent Runs keep start order when an older run is updated later", async () => {
  const { store, workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const first = await workflows.createAgentRun({
    taskId: "task_flow",
    workflowRunId: null,
    stepId: null,
    purpose: "implement",
    prepared,
    inputFingerprint: "sha256:first",
  });
  const second = await workflows.createAgentRun({
    taskId: "task_flow",
    workflowRunId: null,
    stepId: null,
    purpose: "implement",
    prepared,
    inputFingerprint: "sha256:second",
  });
  await store.update((state) => {
    state.agentRuns[first.id] = { ...state.agentRuns[first.id]!, startedAt: "2026-08-26T08:00:01.000Z", updatedAt: "2026-08-26T08:00:03.000Z" };
    state.agentRuns[second.id] = { ...state.agentRuns[second.id]!, startedAt: "2026-08-26T08:00:02.000Z", updatedAt: "2026-08-26T08:00:02.000Z" };
  });

  assert.deepEqual((await workflows.listTaskAgentRuns("task_flow")).map((run) => run.id), [first.id, second.id]);
});

test("task aggregation keeps permission, human gate, and human acceptance distinct", () => {
  const task = fakeTask();
  assert.equal(aggregateTaskStatus(task, null, [{ status: "needs_permission", updatedAt: NOW } as never]).status, "needs_permission");
  assert.equal(aggregateTaskStatus(task, null, [{ status: "needs_input", updatedAt: NOW } as never]).status, "needs_input");
  assert.equal(aggregateTaskStatus(task, { status: "waiting_human", issue: "gate" } as never, []).status, "delivery_review");
  assert.equal(aggregateTaskStatus({ ...task, status: "accepted" }, { status: "running" } as never, [{ status: "running" } as never]).status, "accepted");
});

async function setup() {
  const store = new DesktopStateStore({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-workflow-")), now: () => new Date(NOW) });
  const workflows = new WorkflowService(store, { now: () => new Date(NOW), idGenerator: (() => { let index = 0; return () => String(++index); })() });
  const agents = new AgentService(store, { now: () => new Date(NOW) });
  await store.update((state) => { state.tasks.task_flow = fakeTask(); });
  return { store, workflows, agents };
}

function fakeTask(): TaskRecord {
  return {
    id: "task_flow",
    repoId: "repo_flow",
    title: "Protected task",
    checkCommand: "",
    runtimeTarget: TARGET,
    runtimeSelection: { mode: "override", target: TARGET },
    accessMode: "full",
    ownerAgentId: "agent_builder",
    workflowRunId: null,
    agentSnapshot: null,
    status: "ready_to_run",
    ctxInit: "not_needed",
    branchName: "ctx/task-flow",
    baseHead: "abc",
    worktreePath: "/tmp/worktree",
    createdAt: NOW,
    updatedAt: NOW,
    issue: null,
  };
}
