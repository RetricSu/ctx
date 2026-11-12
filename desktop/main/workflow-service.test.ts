import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { deskTaskId, MANAGER_AGENT_ID, type RuntimeTarget, type TaskRecord } from "../shared/ipc.js";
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
  expectedVersion: "1.18.32",
  binaryPath: "/fake/opencode",
  version: "1.18.32",
  issue: null,
  profiles: [{ id: "", label: "Default", isDefault: true }],
}] };

test("workflow queries return detached records and preserve missing-task validation without full reads", async () => {
  const { store, workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "one" });
  // A narrow query must not clone the rest of the workspace through read().
  store.read = async () => { throw new Error("Unexpected whole-store read"); };
  const selected = await workflows.getAgentRun(run.id);
  selected.agent.name = "Caller edit";
  selected.outputArtifactIds.push("caller-only");
  const [listed] = await workflows.listTaskAgentRuns("task_flow");
  assert.equal(listed?.id, run.id);
  assert.equal(listed?.agent.name, run.agent.name);
  assert.deepEqual(listed?.outputArtifactIds, []);
  assert.deepEqual(await workflows.listTaskAssignments("task_flow"), []);
  assert.equal(await workflows.latestHandoff("task_flow"), null);
  assert.deepEqual(await workflows.listTaskAgentRuns(deskTaskId("repo_flow")), []);
  await assert.rejects(workflows.listTaskAgentRuns("missing"), /Unknown task/);
  await assert.rejects(workflows.listTaskAssignments("missing"), /Unknown task/);
  await assert.rejects(workflows.getAgentRun("missing"), /Unknown Agent Run/);
});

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

test("refreshStaleness exempts a live watch while staling parked pair evidence", async () => {
  const { workflows, agents } = await setup();
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_reviewer", inventory: INVENTORY });
  const parked = await workflows.createAgentRun({
    taskId: "task_flow",
    lane: "pair",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(parked.id, { status: "idle" });
  const live = await workflows.createAgentRun({
    taskId: "task_flow",
    lane: "pair",
    prepared,
    inputFingerprint: "sha256:one",
  });
  await workflows.updateAgentRun(live.id, { status: "idle" });

  const changed = await workflows.refreshStaleness("task_flow", "sha256:two", new Set([live.id]));
  assert.deepEqual(changed.map((run) => run.id), [parked.id]);
  assert.equal((await workflows.getAgentRun(live.id)).status, "idle");
  assert.equal((await workflows.getAgentRun(parked.id)).status, "stale");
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

test("desk AgentRuns persist without a TaskRecord and stay off the floor", async () => {
  const { store, workflows } = await setup();
  const deskId = deskTaskId("repo_flow");
  const now = NOW;
  const run = await workflows.createAgentRun({
    taskId: deskId,
    prepared: {
      snapshot: {
        agentId: MANAGER_AGENT_ID,
        name: "Manager",
        instructions: "Watch the board.",
        outputContract: "Return the board summary.",
        workspaceMode: "read_only",
        accessCeiling: "auto",
        continuity: [],
        capturedAt: now,
      },
      runtimeTarget: TARGET,
      effectiveAccessMode: "auto",
    },
    inputFingerprint: "desk:repo_flow",
    baseHead: "abc",
  });
  assert.equal(run.taskId, deskId);
  assert.equal(run.agent.agentId, MANAGER_AGENT_ID);
  assert.equal(run.effectiveAccessMode, "auto");
  assert.equal((await store.read()).tasks[deskId], undefined);
  assert.deepEqual((await workflows.listTaskAgentRuns(deskId)).map((item) => item.id), [run.id]);
  assert.deepEqual((await workflows.listTaskFloorRuns("repo_flow")).map((item) => item.id), []);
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

  const listed = await workflows.listTaskFloorRuns("repo_flow");
  assert.deepEqual(listed.map((run) => run.id), [main.id]);
  assert.equal(side.lane, "side");
  assert.equal(other.taskId, "task_other");
  assert.equal("agent" in listed[0]!, false);
  assert.equal("runtimeTarget" in listed[0]!, false);
  assert.equal("instructions" in listed[0]!, false);
  assert.equal("inputFingerprint" in listed[0]!, false);
  assert.equal(listed[0]?.taskId, "task_flow");
  assert.equal(listed[0]?.lane, "main");
  assert.equal(listed[0]?.activeMs, 0);
  assert.equal(listed[0]?.busyStartedAt, null);
});

test("idle then accept does not add waiting time to activeMs", async () => {
  let nowMs = Date.parse(NOW);
  const { workflows, agents } = await setup({ now: () => new Date(nowMs) });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:one" });
  await workflows.updateAgentRun(run.id, { status: "running", sessionId: "session", startedAt: new Date(nowMs).toISOString() });

  nowMs += 10 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  let stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.activeMs, 10 * 60_000);
  assert.equal(stored.busyStartedAt, null);

  nowMs += 2 * 60 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "completed", completedAt: new Date(nowMs).toISOString() });
  stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.status, "completed");
  assert.equal(stored.activeMs, 10 * 60_000);
  assert.equal(stored.busyStartedAt, null);
});

test("follow-up only opens a new busy segment", async () => {
  let nowMs = Date.parse(NOW);
  const { workflows, agents } = await setup({ now: () => new Date(nowMs) });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:one" });
  await workflows.updateAgentRun(run.id, { status: "starting", startedAt: new Date(nowMs).toISOString() });
  nowMs += 60_000;
  await workflows.updateAgentRun(run.id, { status: "running", sessionId: "session" });
  nowMs += 9 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  assert.equal((await workflows.getAgentRun(run.id)).activeMs, 10 * 60_000);

  nowMs += 2 * 60 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "running", completedAt: null });
  let stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.activeMs, 10 * 60_000);
  assert.equal(stored.busyStartedAt, new Date(nowMs).toISOString());

  nowMs += 5 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.activeMs, 15 * 60_000);
  assert.equal(stored.busyStartedAt, null);
});

test("needs_permission settles immediately and waiting is not counted", async () => {
  let nowMs = Date.parse(NOW);
  const { workflows, agents } = await setup({ now: () => new Date(nowMs) });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:one" });
  await workflows.updateAgentRun(run.id, { status: "running", startedAt: new Date(nowMs).toISOString() });
  nowMs += 8 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "needs_permission" });
  assert.equal((await workflows.getAgentRun(run.id)).activeMs, 8 * 60_000);

  nowMs += 60 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "running", issue: null });
  nowMs += 2 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  assert.equal((await workflows.getAgentRun(run.id)).activeMs, 10 * 60_000);
});

test("recovering a busy run settles the open segment", async () => {
  let nowMs = Date.parse(NOW);
  const { workflows, agents } = await setup({ now: () => new Date(nowMs) });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:one" });
  await workflows.updateAgentRun(run.id, { status: "running", startedAt: new Date(nowMs).toISOString() });
  nowMs += 7 * 60_000;
  const recovered = await workflows.recoverInterruptedRuns();
  const stored = recovered.agentRuns.find((item) => item.id === run.id);
  assert.equal(stored?.status, "needs_attention");
  assert.equal(stored?.activeMs, 7 * 60_000);
  assert.equal(stored?.busyStartedAt, null);
});

test("legacy idle then complete freezes at idle updatedAt, not waiting", async () => {
  let nowMs = Date.parse(NOW);
  const { store, workflows, agents } = await setup({ now: () => new Date(nowMs) });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:one" });
  await workflows.updateAgentRun(run.id, { status: "running", startedAt: new Date(nowMs).toISOString() });
  nowMs += 10 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  const idle = await workflows.getAgentRun(run.id);
  assert.equal(typeof idle.startedAt, "string");
  const frozenMs = Date.parse(idle.updatedAt) - Date.parse(idle.startedAt ?? "");
  assert.equal(frozenMs, 10 * 60_000);

  await store.update((state) => {
    const stored = state.agentRuns[run.id];
    if (!stored) return;
    delete stored.activeMs;
    delete stored.busyStartedAt;
  });

  nowMs += 2 * 60 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "completed", completedAt: new Date(nowMs).toISOString() });
  const stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.activeMs, frozenMs);
  assert.equal(stored.busyStartedAt, null);
});

test("legacy idle follow-up seeds activeMs from idle duration", async () => {
  let nowMs = Date.parse(NOW);
  const { store, workflows, agents } = await setup({ now: () => new Date(nowMs) });
  const prepared = await agents.prepareAgentRun({ taskId: "task_flow", agentId: "agent_builder", inventory: INVENTORY });
  const run = await workflows.createAgentRun({ taskId: "task_flow", prepared, inputFingerprint: "sha256:one" });
  await workflows.updateAgentRun(run.id, { status: "running", startedAt: new Date(nowMs).toISOString() });
  nowMs += 10 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  const idle = await workflows.getAgentRun(run.id);
  assert.equal(typeof idle.startedAt, "string");
  const frozenMs = Date.parse(idle.updatedAt) - Date.parse(idle.startedAt ?? "");
  assert.equal(frozenMs, 10 * 60_000);

  await store.update((state) => {
    const stored = state.agentRuns[run.id];
    if (!stored) return;
    delete stored.activeMs;
    delete stored.busyStartedAt;
  });

  nowMs += 2 * 60 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "running", completedAt: null });
  let stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.activeMs, frozenMs);
  assert.equal(stored.busyStartedAt, new Date(nowMs).toISOString());

  nowMs += 5 * 60_000;
  await workflows.updateAgentRun(run.id, { status: "idle" });
  stored = await workflows.getAgentRun(run.id);
  assert.equal(stored.activeMs, frozenMs + 5 * 60_000);
  assert.equal(stored.busyStartedAt, null);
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

async function setup(options: { now?: () => Date } = {}) {
  const now = options.now ?? (() => new Date(NOW));
  const store = new DesktopStateStore({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-workflow-")), now });
  const workflows = new WorkflowService(store, { now, idGenerator: (() => { let index = 0; return () => String(++index); })() });
  const agents = new AgentService(store, { now });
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
