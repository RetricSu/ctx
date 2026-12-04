import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { rename } from "node:fs/promises";
import type { AgentDefinition, DeliveryReview, SquadAssignment, TaskRecord } from "../shared/ipc.js";
import {
  DesktopStateStore,
  GENERALIST_AGENT_ID,
  MANAGER_AGENT_ID,
  handoffDiffPath,
  reviewArchivePath,
  reviewCheckLogPath,
  reviewDiffPath,
} from "./desktop-state-store.js";

const NOW = "2026-08-26T08:00:00.000Z";

test("selectors copy only their result, serialize with writes and grant no commit authority", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-query-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const agent = await store.query<AgentDefinition | undefined>((state) => state.agents[GENERALIST_AGENT_ID]);
  assert.ok(agent);
  assert.ok(existsSync(store.statePath));
  agent.name = "Detached";
  assert.equal((await store.query((state) => state.agents[GENERALIST_AGENT_ID]?.name)), "Generalist");
  assert.throws(() => store.commit(agent as never), /must be read from this store/);
  await assert.rejects(store.query(() => { throw new Error("selector failed"); }), /selector failed/);
  const update = store.update((state) => { state.agents[GENERALIST_AGENT_ID]!.name = "Updated"; });
  const query = store.query((state) => state.agents[GENERALIST_AGENT_ID]?.name);
  await update;
  assert.equal(await query, "Updated");
  assert.equal(await store.query((state) => state.agentRuns.absent), undefined);
});

test("repeated and concurrent commits keep immutable baselines detached from caller edits", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-baselines-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const left = await store.read();
  const right = await store.read();
  left.agents[GENERALIST_AGENT_ID]!.description = "First description";
  await store.commit(left);
  left.agents[GENERALIST_AGENT_ID]!.name = "Second name";
  assert.equal(await store.query((state) => state.agents[GENERALIST_AGENT_ID]?.name), "Generalist");
  right.agents.agent_builder!.name = "Concurrent builder";
  delete right.agents.agent_qa;
  await store.commit(right);
  await store.commit(left);
  const current = await store.read();
  assert.equal(current.agents[GENERALIST_AGENT_ID]?.name, "Second name");
  assert.equal(current.agents[GENERALIST_AGENT_ID]?.description, "First description");
  assert.equal(current.agents.agent_builder?.name, "Concurrent builder");
  assert.equal(current.agents.agent_qa, undefined);
  // Mutating a post-commit snapshot, including untouched nested branches, must
  // neither change persisted data nor poison another snapshot's merge baseline.
  left.preferences.defaultOwner!.id = "caller-only";
  const reopened = new DesktopStateStore({ stateRoot });
  assert.equal((await reopened.read()).preferences.defaultOwner?.id, GENERALIST_AGENT_ID);
  assert.equal((await store.read()).preferences.defaultOwner?.id, GENERALIST_AGENT_ID);
});

test("failed commits can retry without losing an intervening write", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-retry-"));
  let fail = false;
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW), rename: async (from, to) => {
    if (fail) throw new Error("commit rename failed");
    return rename(from, to);
  } });
  const original = await store.read();
  original.agents[GENERALIST_AGENT_ID]!.description = "Retry this edit";
  fail = true;
  await assert.rejects(store.commit(original), /commit rename failed/);
  fail = false;
  const intervening = await store.read();
  assert.notEqual(intervening.agents[GENERALIST_AGENT_ID]?.description, "Retry this edit");
  intervening.agents.agent_builder!.description = "Keep concurrent edit";
  await store.commit(intervening);
  await store.commit(original);
  const reopened = await new DesktopStateStore({ stateRoot }).read();
  assert.equal(reopened.agents[GENERALIST_AGENT_ID]?.description, "Retry this edit");
  assert.equal(reopened.agents.agent_builder?.description, "Keep concurrent edit");
});

test("section reads initialize storage and return detached data without commit authority", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-section-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const agents = await store.readSection("agents");
  assert.ok(existsSync(path.join(stateRoot, "desktop-state.json")));
  const name = agents[GENERALIST_AGENT_ID]!.name;
  agents[GENERALIST_AGENT_ID]!.name = "Mutated query result";
  assert.equal((await store.readSection("agents"))[GENERALIST_AGENT_ID]!.name, name);
  assert.throws(() => store.commit(agents as never), /must be read from this store/);
  const baseline = await store.read();
  baseline.agents[GENERALIST_AGENT_ID]!.description = "Changed via commit";
  const update = store.update((state) => { state.agents[GENERALIST_AGENT_ID]!.name = "Concurrent update"; });
  const queuedRead = store.readSection("agents");
  await update;
  assert.equal((await queuedRead)[GENERALIST_AGENT_ID]!.name, "Concurrent update");
  await store.commit(baseline);
  const result = (await store.readSection("agents"))[GENERALIST_AGENT_ID]!;
  assert.equal(result.name, "Concurrent update");
  assert.equal(result.description, "Changed via commit");
});

test("reviewCheckLogPath sits beside the review diff sidecar", () => {
  assert.equal(reviewCheckLogPath("/tmp/state", "task_1"), path.join("/tmp/state", "reviews", "task_1", "check.log"));
  assert.throws(() => reviewCheckLogPath("/tmp/state", "../x"), /invalid format/);
});

test("DesktopStateStore migrates schema v1 to v7 once without losing records", async () => {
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

  assert.equal(first.schemaVersion, 10);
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
  assert.equal(Object.keys(first.agents).length, 5);
  assert.equal(first.agents[MANAGER_AGENT_ID]?.name, "Manager");
  assert.equal(first.agents[MANAGER_AGENT_ID]?.workspaceMode, "read_write");
  assert.equal(first.agents[MANAGER_AGENT_ID]?.accessCeiling, "full");
  assert.equal(first.preferences.defaultAgentId, GENERALIST_AGENT_ID);
  assert.deepEqual(second.agents, first.agents);
  assert.equal(persisted.schemaVersion, 10);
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
  assert.equal(migrated.schemaVersion, 10);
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
  assert.equal(migrated.schemaVersion, 10);
  assert.deepEqual(migrated.preferences.defaultOwner, { type: "agent", id: GENERALIST_AGENT_ID });
  assert.equal(Object.keys(migrated.agentSquads).length, 0);
  assert.equal(Object.keys(migrated.squadAssignments).length, 0);
});

test("DesktopStateStore adds a missing Manager without overwriting a custom one or changing defaults", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-manager-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  assert.equal(seeded.agents[MANAGER_AGENT_ID]?.name, "Manager");
  assert.equal(seeded.preferences.defaultAgentId, GENERALIST_AGENT_ID);

  const missing = structuredClone(seeded) as { agents: Record<string, unknown>; preferences: { defaultAgentId: string } };
  delete missing.agents[MANAGER_AGENT_ID];
  writeFileSync(statePath, `${JSON.stringify(missing)}\n`);
  const restored = await new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read();
  assert.equal(restored.agents[MANAGER_AGENT_ID]?.name, "Manager");
  assert.equal(restored.agents[MANAGER_AGENT_ID]?.workspaceMode, "read_write");
  assert.equal(restored.agents[MANAGER_AGENT_ID]?.accessCeiling, "full");
  assert.equal(restored.preferences.defaultAgentId, GENERALIST_AGENT_ID);
  assert.deepEqual(restored.preferences.defaultOwner, { type: "agent", id: GENERALIST_AGENT_ID });

  const customized = structuredClone(restored);
  customized.agents[MANAGER_AGENT_ID] = {
    ...customized.agents[MANAGER_AGENT_ID]!,
    name: "Custom Manager",
    instructions: "Stay custom.",
  };
  writeFileSync(statePath, `${JSON.stringify(customized)}\n`);
  const kept = await new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read();
  assert.equal(kept.agents[MANAGER_AGENT_ID]?.name, "Custom Manager");
  assert.equal(kept.agents[MANAGER_AGENT_ID]?.instructions, "Stay custom.");
  assert.equal(kept.preferences.defaultAgentId, GENERALIST_AGENT_ID);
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
  assert.equal(Object.keys(current.agents).length, 25);
  assert.equal(current.agents.agent_builder?.description, "left");
  assert.equal(current.agents.agent_reviewer?.description, "right");
});

test("DesktopStateStore safely merges concurrent commits when one snapshot archives a delivery review", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-review-race-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const initial = await store.read();
  initial.tasks.task_a = sampleTask("task_a", "delivery_review");
  initial.tasks.task_b = sampleTask("task_b", "delivery_review");
  initial.deliveryReviews.task_a = sampleReview("task_a", "diff_a");
  initial.deliveryReviews.task_b = sampleReview("task_b", "diff_b");
  await store.commit(initial);

  // Snapshot 1 reads state while both tasks are in delivery_review.
  const snap1 = await store.read();
  // Snapshot 2 reads state while both tasks are in delivery_review.
  const snap2 = await store.read();

  // Snapshot 2 accepts task_b, which sets status to accepted and archives task_b's review.
  snap2.tasks.task_b!.status = "accepted";
  await store.commit(snap2);

  // Snapshot 1 accepts task_a, without modifying task_b's review.
  // Before the fix, this commit threw:
  // TypeError: Cannot read properties of undefined (reading 'diffText')
  snap1.tasks.task_a!.status = "accepted";
  await store.commit(snap1);

  const reloaded = await store.read();
  assert.equal(reloaded.tasks.task_a?.status, "accepted");
  assert.equal(reloaded.tasks.task_b?.status, "accepted");
  assert.equal(reloaded.deliveryReviews.task_a, undefined);
  assert.equal(reloaded.deliveryReviews.task_b, undefined);
  assert.equal("task_a" in reloaded.deliveryReviews, false);
  assert.equal("task_b" in reloaded.deliveryReviews, false);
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

test("DesktopStateStore serves later reads from cache and invalidates after a failed write", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-cache-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  let fail = false;
  const store = new DesktopStateStore({
    stateRoot,
    now: () => new Date(NOW),
    rename: async (from, to) => {
      if (fail) throw new Error("simulated rename failure");
      return rename(from, to);
    },
  });
  await store.update((state) => { state.agents.agent_builder = { ...state.agents.agent_builder!, description: "stable" }; });
  const valid = readFileSync(statePath, "utf8");

  writeFileSync(statePath, "not-json");
  const cached = await store.read();
  assert.equal(cached.agents.agent_builder?.description, "stable");
  writeFileSync(statePath, valid);

  fail = true;
  await assert.rejects(() => store.update((state) => { state.agents.agent_builder = { ...state.agents.agent_builder!, description: "lost" }; }), /rename failure/);
  const onDisk = JSON.parse(readFileSync(statePath, "utf8")) as { agents: { agent_builder: { description: string } } };
  onDisk.agents.agent_builder.description = "from-disk";
  writeFileSync(statePath, `${JSON.stringify(onDisk)}\n`);
  fail = false;
  const reloaded = await store.read();
  assert.equal(reloaded.agents.agent_builder?.description, "from-disk");
});

test("DesktopStateStore externalizes diffs, archives cold reviews, and lazy-loads them", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-blobs-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  const hotDiff = "diff --git a/hot.ts b/hot.ts\n+hot\n";
  const coldDiff = "diff --git a/README.md b/README.md\n+hello\n";
  const exactDiff = "diff --git a/foo.ts b/foo.ts\n+export const n = 1;\n";
  writeFileSync(statePath, `${JSON.stringify({
    ...seeded,
    schemaVersion: 5,
    tasks: {
      task_hot: sampleTask("task_hot", "delivery_review"),
      task_cold: sampleTask("task_cold", "accepted"),
    },
    deliveryReviews: {
      task_hot: sampleReview("task_hot", hotDiff),
      task_cold: sampleReview("task_cold", coldDiff),
    },
    handoffs: {
      handoff_1: sampleHandoff("handoff_1", "task_hot", exactDiff),
    },
  })}\n`);

  const next = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const migrated = await next.read();
  const persisted = JSON.parse(readFileSync(statePath, "utf8")) as {
    schemaVersion: number;
    deliveryReviews: Record<string, { diffText: string }>;
    handoffs: Record<string, { exactDiff: string }>;
  };

  assert.equal(migrated.schemaVersion, 10);
  assert.equal(migrated.deliveryReviews.task_hot?.diffText, "");
  assert.equal(migrated.deliveryReviews.task_cold, undefined);
  assert.equal(migrated.handoffs.handoff_1?.exactDiff, "");
  assert.equal(persisted.schemaVersion, 10);
  assert.equal(persisted.deliveryReviews.task_hot?.diffText, "");
  assert.equal("task_cold" in persisted.deliveryReviews, false);
  assert.equal(persisted.handoffs.handoff_1?.exactDiff, "");
  assert.equal(readFileSync(reviewDiffPath(stateRoot, "task_hot"), "utf8"), hotDiff);
  assert.equal(readFileSync(reviewDiffPath(stateRoot, "task_cold"), "utf8"), coldDiff);
  assert.equal(existsSync(reviewArchivePath(stateRoot, "task_cold")), true);
  assert.equal(existsSync(reviewArchivePath(stateRoot, "task_hot")), false);
  assert.equal(readFileSync(handoffDiffPath(stateRoot, "handoff_1"), "utf8"), exactDiff);

  const hotReview = await next.getDeliveryReview("task_hot");
  const coldReview = await next.getDeliveryReview("task_cold");
  const hydrated = await next.hydrateHandoff(migrated.handoffs.handoff_1!);
  assert.equal(hotReview?.diffText, hotDiff);
  assert.equal(coldReview?.diffText, coldDiff);
  assert.equal(coldReview?.id, "review_task_cold");
  assert.match(hydrated.exactDiff, /foo\.ts/);
});

test("DesktopStateStore loads legacy Agent fields and omits them on write", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-role-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  const withRole = structuredClone(seeded) as unknown as {
    schemaVersion: number;
    agents: Record<string, Record<string, unknown>>;
    tasks: Record<string, Record<string, unknown>>;
    agentRuns: Record<string, Record<string, unknown>>;
  };
  withRole.schemaVersion = 6;
  for (const agent of Object.values(withRole.agents)) {
    agent.role = "generalist";
  }
  withRole.tasks.task_legacy = {
    ...sampleTask("task_legacy", "delivery_review"),
    agentSnapshot: {
      agentId: GENERALIST_AGENT_ID,
      name: "Generalist",
      role: "generalist",
      instructions: "Work carefully.",
      outputContract: "Return results.",
      workspaceMode: "read_write",
      accessCeiling: "full",
      continuity: [],
      capturedAt: NOW,
    },
    squadSnapshot: {
      squadId: "squad_legacy",
      name: "Legacy",
      leaderAgentId: GENERALIST_AGENT_ID,
      protocol: "leader_dispatch",
      capturedAt: NOW,
      members: [
        { agentId: GENERALIST_AGENT_ID, name: "Generalist", role: "generalist" },
        { agentId: "agent_reviewer", name: "Reviewer", role: "reviewer" },
      ],
    },
  };
  withRole.agentRuns.run_legacy = {
    id: "run_legacy",
    taskId: "task_legacy",
    attempt: 1,
    purpose: "review",
    lane: "main",
    agent: {
      agentId: GENERALIST_AGENT_ID,
      name: "Generalist",
      role: "generalist",
      instructions: "Work carefully.",
      outputContract: "Return results.",
      workspaceMode: "read_write",
      accessCeiling: "full",
      continuity: [],
      capturedAt: NOW,
    },
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
    effectiveAccessMode: "ask",
    status: "completed",
    sessionId: null,
    baseHead: "abc",
    inputFingerprint: "in",
    outputFingerprint: "out",
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: NOW,
    updatedAt: NOW,
    completedAt: NOW,
    issue: null,
  };
  writeFileSync(statePath, `${JSON.stringify(withRole)}\n`);

  const next = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const loaded = await next.read();
  assert.equal("role" in (loaded.agents[GENERALIST_AGENT_ID] ?? {}), false);
  assert.equal("role" in (loaded.tasks.task_legacy?.agentSnapshot ?? {}), false);
  assert.deepEqual(loaded.tasks.task_legacy?.squadSnapshot?.members, [
    { agentId: GENERALIST_AGENT_ID, name: "Generalist", workspaceMode: "read_write" },
    { agentId: "agent_reviewer", name: "Reviewer", workspaceMode: "read_only" },
  ]);
  assert.equal("role" in (loaded.agentRuns.run_legacy?.agent ?? {}), false);
  assert.equal(loaded.agentRuns.run_legacy?.agent.workspaceMode, "read_only");
  assert.equal("purpose" in (loaded.agentRuns.run_legacy ?? {}), false);

  const persisted = JSON.parse(readFileSync(statePath, "utf8")) as {
    agents: Record<string, Record<string, unknown>>;
    tasks: Record<string, { agentSnapshot?: Record<string, unknown>; squadSnapshot?: { members: Array<Record<string, unknown>> } }>;
    agentRuns: Record<string, { agent: Record<string, unknown>; purpose?: unknown }>;
  };
  assert.equal("role" in (persisted.agents[GENERALIST_AGENT_ID] ?? {}), false);
  assert.equal("role" in (persisted.tasks.task_legacy?.agentSnapshot ?? {}), false);
  assert.equal("role" in (persisted.tasks.task_legacy?.squadSnapshot?.members[0] ?? {}), false);
  assert.equal("role" in (persisted.agentRuns.run_legacy?.agent ?? {}), false);
  assert.equal("purpose" in (persisted.agentRuns.run_legacy ?? {}), false);
  assert.equal(persisted.tasks.task_legacy?.squadSnapshot?.members[1]?.workspaceMode, "read_only");
});

test("DesktopStateStore accepts missing or null Agent avatars and rejects garbage refs", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-avatar-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  // Seeded Agents have no avatar field, which reads as null.
  assert.equal(seeded.agents[GENERALIST_AGENT_ID]?.avatar ?? null, null);

  await store.update((state) => {
    state.agents[GENERALIST_AGENT_ID]!.avatar = null;
  });
  const withNull = JSON.parse(readFileSync(statePath, "utf8")) as { agents: Record<string, { avatar: unknown }> };
  assert.equal(withNull.agents[GENERALIST_AGENT_ID]?.avatar, null);

  const moveAvatar = (agentId: string, avatar: unknown): Record<string, unknown> => ({ ...seeded, agents: { ...seeded.agents, [agentId]: { ...seeded.agents[agentId], avatar } } });
  for (const bad of ["avatar.png", { storageId: "nope", mimeType: "image/png" }, { storageId: "a".repeat(64), mimeType: "image/tiff" }, { storageId: "a".repeat(64) }]) {
    writeFileSync(statePath, `${JSON.stringify(moveAvatar("agent_builder", bad))}\n`);
    await assert.rejects(
      () => new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read(),
      /Invalid Agent definition/,
    );
  }

  writeFileSync(statePath, `${JSON.stringify(moveAvatar(GENERALIST_AGENT_ID, { storageId: "a".repeat(64), mimeType: "image/png" }))}\n`);
  const valid = await new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read();
  assert.deepEqual(valid.agents[GENERALIST_AGENT_ID]?.avatar, { storageId: "a".repeat(64), mimeType: "image/png" });
});

test("DesktopStateStore accepts lane 'pair' and rejects unknown lanes", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pair-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  await store.update((state) => {
    state.tasks.task_one = sampleTask("task_one", "delivery_review");
    state.agentRuns.run_pair = {
      id: "run_pair",
      taskId: "task_one",
      attempt: 1,
      lane: "pair",
      agent: {
        agentId: "agent_reviewer",
        name: "Reviewer",
        instructions: "Work carefully.",
        outputContract: "Return results.",
        workspaceMode: "read_only",
        accessCeiling: "ask",
        continuity: [],
        capturedAt: NOW,
      },
      runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
      effectiveAccessMode: "ask",
      status: "running",
      sessionId: "session_pair",
      baseHead: "abc",
      inputFingerprint: "fp",
      outputFingerprint: null,
      inputArtifactIds: [],
      outputArtifactIds: [],
      startedAt: NOW,
      updatedAt: NOW,
      completedAt: null,
      issue: null,
    };
  });
  const valid = await new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read();
  assert.equal(valid.agentRuns.run_pair?.lane, "pair");

  const badState = {
    ...seeded,
    tasks: {
      ...seeded.tasks,
      task_one: sampleTask("task_one", "delivery_review"),
    },
    agentRuns: {
      ...seeded.agentRuns,
      run_bad: {
        ...valid.agentRuns.run_pair,
        id: "run_bad",
        lane: "unknown_lane",
      },
    },
  };
  writeFileSync(statePath, `${JSON.stringify(badState)}\n`);
  await assert.rejects(
    () => new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read(),
    /Invalid Agent run: run_bad/,
  );
});

test("DesktopStateStore accepts optional pending initial attachments and rejects garbage refs", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pending-"));
  const statePath = path.join(stateRoot, "desktop-state.json");
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();
  await store.update((state) => {
    state.tasks.task_legacy = {
      ...sampleTask("task_legacy", "delivery_review"),
      pendingInitialAttachments: [{ name: "shot.png", mimeType: "image/png", size: 3, storageId: "a".repeat(64) }],
    } as unknown as TaskRecord;
  });
  const valid = await new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read();
  assert.deepEqual(valid.tasks.task_legacy?.pendingInitialAttachments, [{ name: "shot.png", mimeType: "image/png", size: 3, storageId: "a".repeat(64) }]);

  const movePending = (value: unknown): Record<string, unknown> => ({
    ...seeded,
    tasks: { ...seeded.tasks, task_legacy: { ...sampleTask("task_legacy", "delivery_review"), pendingInitialAttachments: value } },
  });
  for (const bad of ["shot.png", ["nope"], [{ name: "", mimeType: "image/png", size: 1 }], [{ name: "shot.png", mimeType: "image/tiff", size: 1 }], [{ name: "shot.png", mimeType: "image/png", size: -1 }], [{ name: "shot.png", mimeType: "image/png", size: 1, storageId: "nope" }]]) {
    writeFileSync(statePath, `${JSON.stringify(movePending(bad))}\n`);
    await assert.rejects(
      () => new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read(),
      /invalid pending initial attachments/,
    );
  }
});

test("DesktopStateStore loads legacy squad assignments and validates runtimeOverride", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-assignment-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const seeded = await store.read();

  const task = sampleTask("task_squad", "delivery_review");
  seeded.tasks.task_squad = task;

  const legacyAssignment: SquadAssignment = {
    id: "assign_legacy",
    taskId: "task_squad",
    squadId: "squad_test",
    fromRunId: "run_leader",
    toAgentId: "agent_reviewer",
    memberRunId: null,
    goal: "Review changes",
    successCriteria: [],
    inputFingerprint: "fp",
    outputFingerprint: null,
    resultSummary: null,
    status: "pending",
    createdAt: NOW,
    completedAt: null,
  };

  const overrideAssignment: SquadAssignment = {
    id: "assign_override",
    taskId: "task_squad",
    squadId: "squad_test",
    fromRunId: "run_leader",
    toAgentId: "agent_builder",
    memberRunId: null,
    runtimeOverride: {
      runtimeId: "omp",
      profileId: null,
      model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
      reasoningEffort: null,
    },
    goal: "Implement on OMP",
    successCriteria: ["all tests pass"],
    inputFingerprint: "fp",
    outputFingerprint: null,
    resultSummary: null,
    status: "pending",
    createdAt: NOW,
    completedAt: null,
  };

  seeded.squadAssignments = {
    assign_legacy: legacyAssignment,
    assign_override: overrideAssignment,
  };

  const statePath = path.join(stateRoot, "desktop-state.json");
  writeFileSync(statePath, `${JSON.stringify(seeded)}\n`);

  const reloaded = await new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read();
  assert.equal(reloaded.squadAssignments.assign_legacy?.id, "assign_legacy");
  assert.equal(reloaded.squadAssignments.assign_legacy?.runtimeOverride, undefined);
  assert.deepEqual(reloaded.squadAssignments.assign_override?.runtimeOverride, {
    runtimeId: "omp",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
    reasoningEffort: null,
  });

  const invalid = structuredClone(seeded) as unknown as Record<string, unknown>;
  (invalid.squadAssignments as Record<string, unknown>).assign_bad = {
    ...legacyAssignment,
    id: "assign_bad",
    runtimeOverride: { runtimeId: "invalid_runtime" },
  };
  writeFileSync(statePath, `${JSON.stringify(invalid)}\n`);
  await assert.rejects(
    () => new DesktopStateStore({ stateRoot, now: () => new Date(NOW) }).read(),
    /Invalid squad assignment: assign_bad/,
  );
});

function sampleTask(id: string, status: "delivery_review" | "accepted"): TaskRecord {
  return {
    id,
    repoId: "repo_one",
    title: id,
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: GENERALIST_AGENT_ID,
    owner: { type: "agent", id: GENERALIST_AGENT_ID },
    agentSnapshot: null,
    squadSnapshot: null,
    handedOffToTaskId: null,
    handedOffFromTaskId: null,
    status,
    ctxInit: "not_needed",
    branchName: `ctx/${id}`,
    baseHead: "abc",
    worktreePath: "/tmp/worktree",
    createdAt: NOW,
    updatedAt: NOW,
    issue: null,
  };
}

function sampleReview(taskId: string, diffText: string): DeliveryReview {
  return {
    id: `review_${taskId}`,
    taskId,
    baseHead: "abc",
    worktreePath: "/tmp/worktree",
    check: { command: "", ran: false, exitCode: 0, timedOut: false, stdout: "", stderr: "", startedAt: NOW, completedAt: NOW, durationMs: 0 },
    changedFiles: [],
    diffStat: "1 file",
    diffText,
    impacts: [],
    ctxDiagnostics: [],
    worktreeFingerprint: "fp",
    snapshotStable: true,
    resolutions: [],
    provisionalDecision: null,
    canAccept: true,
    acceptBlockers: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function sampleHandoff(id: string, taskId: string, exactDiff: string) {
  return {
    id,
    taskId,
    fromRunId: null,
    toAgentId: GENERALIST_AGENT_ID,
    goal: "Go",
    successCriteria: [],
    summaryDocument: null,
    baseHead: "abc",
    repositoryHead: null,
    worktreeFingerprint: "fp",
    ctxBriefingHash: "hash",
    changedFiles: [],
    checkResultIds: [],
    impactedClaimIds: [],
    findings: [],
    unresolved: [],
    exactDiff,
    createdAt: NOW,
  };
}
