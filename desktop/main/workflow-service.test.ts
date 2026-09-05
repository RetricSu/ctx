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

test("Agent Runs recover conservatively and exact-fingerprint read-only evidence becomes stale", async () => {
  const { store, workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_reviewer", inventory: INVENTORY });
  const run = await workflows.createAgentRun({
    taskId: "task_flow",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(run.id, { status: "completed", completedAt: NOW, outputFingerprint: "sha256:out" });
  const [stale] = await workflows.refreshStaleness("task_flow", "sha256:two");
  assert.equal(stale?.status, "stale");

  const second = await workflows.createAgentRun({
    taskId: "task_flow",
    prepared,
    inputFingerprint: "sha256:two",
  });
  await workflows.updateAgentRun(second.id, { status: "running", sessionId: "session", startedAt: NOW });
  const recovered = await workflows.recoverInterruptedRuns();
  assert.equal(recovered.agentRuns.some((item) => item.id === second.id && item.status === "needs_attention"), true);
  assert.equal((await store.read()).tasks.task_flow?.status, "needs_attention");
});

test("forwarded side chats stay completed when the worktree fingerprint changes", async () => {
  const { workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_reviewer", inventory: INVENTORY });
  const run = await workflows.createAgentRun({
    taskId: "task_flow",
    lane: "side",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(run.id, { status: "completed", completedAt: NOW, outputFingerprint: "sha256:out" });
  const changed = await workflows.refreshStaleness("task_flow", "sha256:two");
  assert.equal(changed.length, 0);
  assert.equal((await workflows.getAgentRun(run.id)).status, "completed");
});

test("parked side chats become stale when the worktree fingerprint changes", async () => {
  const { workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_reviewer", inventory: INVENTORY });
  const run = await workflows.createAgentRun({
    taskId: "task_flow",
    lane: "side",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(run.id, { status: "idle" });
  const [stale] = await workflows.refreshStaleness("task_flow", "sha256:two");
  assert.equal(stale?.id, run.id);
  assert.equal(stale?.status, "stale");
});

test("idle Agent Runs are not interrupted by restart recovery", async () => {
  const { workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({
    taskId: "task_flow",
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
    prepared,
    inputFingerprint: "sha256:first",
  });
  const second = await workflows.createAgentRun({
    taskId: "task_flow",
    prepared,
    inputFingerprint: "sha256:second",
  });
  await store.update((state) => {
    state.agentRuns[first.id] = { ...state.agentRuns[first.id]!, startedAt: "2026-08-26T08:00:01.000Z", updatedAt: "2026-08-26T08:00:03.000Z" };
    state.agentRuns[second.id] = { ...state.agentRuns[second.id]!, startedAt: "2026-08-26T08:00:02.000Z", updatedAt: "2026-08-26T08:00:02.000Z" };
  });

  assert.deepEqual((await workflows.listTaskAgentRuns("task_flow")).map((run) => run.id), [first.id, second.id]);
});

test("task floor runs are filtered by project and main lane in one snapshot", async () => {
  const { store, workflows, agents } = await setup();
  await store.update((state) => {
    state.tasks.task_other = { ...fakeTask(), id: "task_other", repoId: "repo_other" };
  });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_reviewer", inventory: INVENTORY });
  const main = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:main" });
  const side = await workflows.createAgentRun({ taskId: "task_flow", lane: "side", prepared, inputFingerprint: "sha256:side" });
  const otherPrepared = await agents.prepareAgentRun({ taskId: "task_other", agentId: "agent_reviewer", inventory: INVENTORY });
  const other = await workflows.createAgentRun({ taskId: "task_other", prepared: otherPrepared, inputFingerprint: "sha256:other" });

  assert.deepEqual((await workflows.listTaskFloorRuns("repo_flow")).map((run) => run.id), [main.id]);
  assert.equal(side.lane, "side");
  assert.equal(other.taskId, "task_other");
});

test("task aggregation keeps permission, input, and acceptance distinct", () => {
  const task = fakeTask();
  assert.equal(aggregateTaskStatus(task, [{ status: "needs_permission", updatedAt: NOW } as never]).status, "needs_permission");
  assert.equal(aggregateTaskStatus(task, [{ status: "needs_input", updatedAt: NOW } as never]).status, "needs_input");
  assert.equal(aggregateTaskStatus({ ...task, status: "accepted" }, [{ status: "running" } as never]).status, "accepted");
});

test("member results never become delivery until the leader transitions", () => {
  const parkedLeader = { lane: "main", status: "idle", updatedAt: NOW } as never;
  const returnedMember = { lane: "member", status: "completed", updatedAt: "2026-08-26T08:00:01.000Z" } as never;
  const runningTask = { ...fakeTask(), status: "running" as const };

  assert.equal(aggregateTaskStatus(runningTask, [parkedLeader, returnedMember]).status, "running");
  assert.equal(aggregateTaskStatus(fakeTask(), [returnedMember]).status, "ready_to_run");
  assert.equal(
    aggregateTaskStatus(runningTask, [{ lane: "main", status: "idle", updatedAt: "2026-08-26T08:00:02.000Z" } as never, returnedMember]).status,
    "delivery_review",
  );
  assert.equal(
    aggregateTaskStatus(runningTask, [
      { lane: "main", status: "idle", updatedAt: "2026-08-26T08:00:02.000Z" } as never,
      { lane: "member", status: "running", updatedAt: "2026-08-26T08:00:01.000Z" } as never,
    ]).status,
    "running",
  );
  assert.equal(
    aggregateTaskStatus(runningTask, [
      { lane: "main", status: "idle", updatedAt: "2026-08-26T08:00:02.000Z" } as never,
      { lane: "member", status: "needs_permission", updatedAt: "2026-08-26T08:00:01.000Z" } as never,
    ]).status,
    "needs_permission",
  );
});

test("a leader that speaks, parks, or completes while members run never triggers delivery", () => {
  const runningTask = { ...fakeTask(), status: "running" as const };
  const runningMember = { lane: "member", status: "running", updatedAt: "2026-08-26T08:00:01.000Z" } as never;
  const pendingMember = { lane: "member", status: "pending", updatedAt: "2026-08-26T08:00:01.000Z" } as never;
  const returnedMember = { lane: "member", status: "completed", updatedAt: "2026-08-26T08:00:01.000Z" } as never;
  const idleLeader = { lane: "main", status: "idle", updatedAt: "2026-08-26T08:00:02.000Z" } as never;
  const completedLeader = { lane: "main", status: "completed", updatedAt: "2026-08-26T08:00:03.000Z" } as never;
  const laterIdleLeader = { lane: "main", status: "idle", updatedAt: "2026-08-26T08:00:04.000Z" } as never;

  assert.equal(aggregateTaskStatus(runningTask, [idleLeader, runningMember]).status, "running");
  assert.equal(aggregateTaskStatus(runningTask, [completedLeader, pendingMember]).status, "running");
  assert.equal(aggregateTaskStatus(runningTask, [laterIdleLeader, returnedMember]).status, "delivery_review");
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
