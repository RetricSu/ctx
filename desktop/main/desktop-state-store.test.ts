import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DesktopStateStore, GENERALIST_AGENT_ID } from "./desktop-state-store.js";

const NOW = "2026-08-26T08:00:00.000Z";

test("DesktopStateStore migrates schema v1 to v5 once without losing records", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-migration-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  writeFileSync(statePath, JSON.stringify({
    schemaVersion: 1,
    repos: { repo_one: { id: "repo_one", custom: "preserved" } },
    tasks: {
      task_one: {
        id: "task_one",
        repoId: "repo_one",
        title: "Legacy task",
        checkCommand: "",
        runtimeTarget: { runtimeId: "codex", profileId: "review", model: null, reasoningEffort: "high" },
        accessMode: "auto",
        status: "ready_to_run",
        ctxInit: "not_needed",
        branchName: "ctx/task-one",
        baseHead: "abc",
        worktreePath: "/tmp/worktree",
        createdAt: NOW,
        updatedAt: NOW,
        issue: null,
        custom: "preserved",
      },
    },
    candidates: {},
    briefings: {},
    deliveryReviews: {},
    deliveryReceipts: {},
  }));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });

  const first = await store.read();
  const second = await store.read();
  const persisted = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;

  assert.equal(first.schemaVersion, 5);
  assert.deepEqual(first.preferences.defaultOwner, { type: "agent", id: GENERALIST_AGENT_ID });
  assert.deepEqual(first.agentSquads, {});
  assert.deepEqual(first.squadAssignments, {});
  assert.deepEqual(first.tasks.task_one?.owner, { type: "agent", id: GENERALIST_AGENT_ID });
  assert.equal(first.tasks.task_one?.squadSnapshot, null);
  assert.equal("workflows" in first, false);
  assert.equal("workflowRunId" in (first.tasks.task_one ?? {}), false);
  assert.equal(first.tasks.task_one?.handedOffToTaskId, null);
  assert.equal(first.tasks.task_one?.handedOffFromTaskId, null);
  assert.equal(first.tasks.task_one?.ownerAgentId, GENERALIST_AGENT_ID);
  assert.deepEqual(first.tasks.task_one?.runtimeSelection, {
    mode: "override",
    target: { runtimeId: "codex", profileId: "review", model: null, reasoningEffort: "high" },
  });
  assert.equal((first.tasks.task_one as unknown as { custom: string }).custom, "preserved");
  assert.equal((first.repos.repo_one as unknown as { custom: string }).custom, "preserved");
  assert.equal(Object.keys(first.agents).length, 4);
  assert.deepEqual(second.agents, first.agents);
  assert.equal(persisted.schemaVersion, 5);
  assert.equal("workflows" in persisted, false);
});

test("DesktopStateStore migrates schema v3 by dropping playbook fields", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-v3-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  writeFileSync(path.join(stateRoot, "desktop-state.json"), `${JSON.stringify({
    ...seeded,
    schemaVersion: 3,
    workflows: { workflow_protected_delivery: { id: "workflow_protected_delivery", name: "Protected delivery" } },
    workflowRuns: {},
    preferences: { defaultAgentId: GENERALIST_AGENT_ID, defaultWorkflowId: "workflow_protected_delivery" },
  })}\n`);
  const next = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const migrated = await next.read();
  assert.equal(migrated.schemaVersion, 5);
  assert.deepEqual(migrated.preferences.defaultOwner, { type: "agent", id: GENERALIST_AGENT_ID });
  assert.deepEqual(migrated.agentSquads, {});
  assert.equal("workflows" in migrated, false);
  assert.equal("workflowRuns" in migrated, false);
  assert.equal("defaultWorkflowId" in migrated.preferences, false);
});

test("DesktopStateStore migrates schema v4 by adding empty squads and defaultOwner", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-v4-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  const v4 = {
    ...seeded,
    schemaVersion: 4,
    preferences: { defaultAgentId: GENERALIST_AGENT_ID },
  } as Record<string, unknown>;
  delete v4.agentSquads;
  delete v4.squadAssignments;
  writeFileSync(path.join(stateRoot, "desktop-state.json"), `${JSON.stringify(v4)}\n`);
  const next = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const migrated = await next.read();
  assert.equal(migrated.schemaVersion, 5);
  assert.deepEqual(migrated.preferences.defaultOwner, { type: "agent", id: GENERALIST_AGENT_ID });
  assert.equal(Object.keys(migrated.agentSquads).length, 0);
  assert.equal(Object.keys(migrated.squadAssignments).length, 0);
});

test("DesktopStateStore serializes updates and merges commits from concurrent snapshots", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-concurrent-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  await store.read();
  await Promise.all(Array.from({ length: 20 }, (_, index) => store.update((state) => {
    const source = state.agents[GENERALIST_AGENT_ID]!;
    const id = `agent_concurrent_${index}`;
    state.agents[id] = { ...source, id, name: `Concurrent ${index}` };
  })));
  const left = await store.read();
  const right = await store.read();
  left.agents.agent_builder = { ...left.agents.agent_builder!, description: "left" };
  right.agents.agent_reviewer = { ...right.agents.agent_reviewer!, description: "right" };
  await Promise.all([store.commit(left), store.commit(right)]);

  const current = await store.read();
  assert.equal(Object.keys(current.agents).length, 24);
  assert.equal(current.agents.agent_builder?.description, "left");
  assert.equal(current.agents.agent_reviewer?.description, "right");
});

test("DesktopStateStore keeps the previous valid file when an atomic rename fails", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-failure-"));
  const healthy = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  await healthy.update((state) => { state.agents.agent_builder = { ...state.agents.agent_builder!, description: "stable" }; });
  const before = readFileSync(path.join(stateRoot, "desktop-state.json"), "utf8");
  const failing = new DesktopStateStore({
    stateRoot,
    now: () => new Date(NOW),
    rename: async () => { throw new Error("simulated rename failure"); },
  });

  await assert.rejects(() => failing.update((state) => { state.agents.agent_builder = { ...state.agents.agent_builder!, description: "lost" }; }), /rename failure/);
  assert.equal(readFileSync(path.join(stateRoot, "desktop-state.json"), "utf8"), before);
});
