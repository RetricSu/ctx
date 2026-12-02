import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MANAGER_AGENT_ID, type AgentEditableFields, type ImageAttachmentMimeType, type RuntimeInventory, type TaskRecord } from "../shared/ipc.js";
import { AgentService, agentAvatarPath, avatarMagicMatches, resolveRuntimeTarget } from "./agent-service.js";
import { DesktopStateStore, GENERALIST_AGENT_ID } from "./desktop-state-store.js";

const NOW = "2026-08-26T08:00:00.000Z";
const OPENCODE_INVENTORY: RuntimeInventory = { runtimes: [{
  id: "opencode",
  label: "OpenCode",
  installed: true,
  compatible: true,
  expectedVersion: "1.18.32",
  binaryPath: "/fake/opencode",
  version: "1.18.32",
  issue: null,
  profiles: [{ id: "", label: "Default", isDefault: true }],
}] };
const DSH_TARGET = {
  runtimeId: "dsh" as const,
  profileId: "web",
  model: null,
  reasoningEffort: null,
};
const DSH_INVENTORY: RuntimeInventory = {
  runtimes: [
    ...OPENCODE_INVENTORY.runtimes,
    {
      id: "dsh",
      label: "DeepSeek Harness",
      installed: true,
      compatible: true,
      expectedVersion: "0.1.1-rc.2",
      binaryPath: "/fake/dsh",
      version: "0.1.1-rc.2",
      issue: null,
      profiles: [{ id: "web", label: "Web", isDefault: true }],
    },
  ],
};

test("AgentService creates, edits, archives, and replaces an archived default atomically", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW), idGenerator: () => "custom" });
  const created = await service.createAgent(agentFields("Researcher"));
  assert.equal(created.id, "agent_custom");
  await service.setDefaultAgent(created.id);
  const updated = await service.updateAgent({ ...agentFields("Research partner"), id: created.id });
  assert.equal(updated.name, "Research partner");

  const archived = await service.archiveAgent(created.id);
  assert.equal(archived.status, "archived");
  assert.notEqual((await service.getPreferences()).defaultAgentId, created.id);
  assert.equal((await service.listAgents()).some((agent) => agent.id === created.id && agent.status === "archived"), true);
});

test("AgentService snapshots identity, intersects access, and rejects incompatible runtimes", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW) });
  const task = fakeTask();
  await store.update((state) => { state.tasks[task.id] = task; });

  const prepared = await service.prepareTaskRun(task.id, OPENCODE_INVENTORY);
  assert.equal(prepared.snapshot.agentId, GENERALIST_AGENT_ID);
  assert.equal(prepared.effectiveAccessMode, "full");
  assert.equal(prepared.task.agentSnapshot?.capturedAt, NOW);

  const generalist = (await service.listAgents()).find((agent) => agent.id === GENERALIST_AGENT_ID)!;
  await service.updateAgent({ ...generalist, instructions: "Changed after the first run." });
  const preparedAgain = await service.prepareTaskRun(task.id, OPENCODE_INVENTORY);
  assert.equal(preparedAgain.snapshot.instructions, prepared.snapshot.instructions);

  await store.update((state) => {
    state.tasks[task.id] = {
      ...state.tasks[task.id]!,
      agentSnapshot: null,
      runtimeSelection: { mode: "override", target: { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null } },
    };
  });
  await assert.rejects(() => service.prepareTaskRun(task.id, OPENCODE_INVENTORY), /Runtime codex is not available/);
});

test("prepareDeskRun always uses Manager on the repo root without a TaskRecord", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW) });
  await store.update((state) => {
    state.repos.repo_desk = {
      id: "repo_desk",
      repoRoot: "/tmp/repo-desk",
      name: "desk",
      kind: "repo",
      createdAt: NOW,
      updatedAt: NOW,
      lastPreflight: {
        repoId: "repo_desk",
        repoRoot: "/tmp/repo-desk",
        name: "desk",
        kind: "repo",
        branch: "main",
        head: "abc",
        hasCommit: true,
        dirty: false,
        dirtySummary: [],
        ctxStatus: "clean",
        ctxSummary: "clean",
        canCreateTask: true,
        issue: null,
        checkedAt: NOW,
      },
    };
  });
  const prepared = await service.prepareDeskRun({ repoId: "repo_desk", inventory: OPENCODE_INVENTORY });
  assert.equal(prepared.agent.id, MANAGER_AGENT_ID);
  assert.equal(prepared.snapshot.agentId, MANAGER_AGENT_ID);
  assert.equal(prepared.cwd, "/tmp/repo-desk");
  assert.equal(prepared.baseHead, "abc");
  assert.equal(prepared.effectiveAccessMode, "full");
  assert.equal(prepared.snapshot.workspaceMode, "read_write");
  assert.equal((await store.read()).tasks["desk:repo_desk"], undefined);
});

test("changing Agent runtime defaults does not retarget existing inherited tasks", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW) });
  const task = fakeTask();
  await store.update((state) => { state.tasks[task.id] = task; });
  const generalist = (await service.listAgents()).find((agent) => agent.id === GENERALIST_AGENT_ID)!;
  await service.updateAgent({
    ...generalist,
    runtimeDefaults: { runtimeId: "opencode", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  });
  const prepared = await service.prepareTaskRun(task.id, OPENCODE_INVENTORY);
  assert.deepEqual(prepared.runtimeTarget, {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  });
});

test("inherited runtime resolution prefers the stored task target over a later Agent default", () => {
  const task = fakeTask();
  const agent = {
    ...agentFields("Generalist"),
    id: GENERALIST_AGENT_ID,
    status: "active" as const,
    runtimeDefaults: { runtimeId: "opencode" as const, profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
    createdAt: NOW,
    updatedAt: NOW,
  };
  assert.deepEqual(resolveRuntimeTarget({
    task,
    agent,
    workspaceDefault: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
  }, OPENCODE_INVENTORY), task.runtimeTarget);
});

test("squad members inherit their own runtime default instead of the leader task target", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW) });
  const task = {
    ...fakeTask(),
    owner: { type: "squad" as const, id: "squad_iron" },
    squadSnapshot: {
      squadId: "squad_iron",
      name: "Iron Triangle",
      leaderAgentId: GENERALIST_AGENT_ID,
      members: [
        { agentId: GENERALIST_AGENT_ID, name: "Generalist", workspaceMode: "read_write" as const },
        { agentId: "agent_builder", name: "Forge", workspaceMode: "read_write" as const },
      ],
      protocol: "leader_dispatch" as const,
      capturedAt: NOW,
    },
  };
  await store.update((state) => { state.tasks[task.id] = task; });
  const builder = (await service.listAgents()).find((agent) => agent.id === "agent_builder");
  assert.ok(builder);
  await service.updateAgent({ ...builder, runtimeDefaults: DSH_TARGET });

  const prepared = await service.prepareAgentRun({
    taskId: task.id,
    agentId: "agent_builder",
    inventory: DSH_INVENTORY,
  });

  assert.deepEqual(prepared.runtimeTarget, DSH_TARGET);
});

test("squad members inherit their own runtime default even if the task has an override", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW) });
  const task = {
    ...fakeTask(),
    owner: { type: "squad" as const, id: "squad_iron" },
    runtimeSelection: {
      mode: "override" as const,
      target: { runtimeId: "omp" as const, profileId: null, model: { providerId: "cursor", modelId: "default" }, reasoningEffort: null },
    },
    squadSnapshot: {
      squadId: "squad_iron",
      name: "Iron Triangle",
      leaderAgentId: GENERALIST_AGENT_ID,
      members: [
        { agentId: GENERALIST_AGENT_ID, name: "Generalist", workspaceMode: "read_write" as const },
        { agentId: "agent_builder", name: "Forge", workspaceMode: "read_write" as const },
      ],
      protocol: "leader_dispatch" as const,
      capturedAt: NOW,
    },
  };
  await store.update((state) => { state.tasks[task.id] = task; });
  const builder = (await service.listAgents()).find((agent) => agent.id === "agent_builder");
  assert.ok(builder);
  await service.updateAgent({ ...builder, runtimeDefaults: DSH_TARGET });

  const preparedMember = await service.prepareAgentRun({
    taskId: task.id,
    agentId: "agent_builder",
    inventory: DSH_INVENTORY,
  });
  assert.deepEqual(preparedMember.runtimeTarget, DSH_TARGET);

  const preparedLeader = await service.prepareAgentRun({
    taskId: task.id,
    agentId: GENERALIST_AGENT_ID,
    inventory: OPENCODE_INVENTORY,
  });
  // Squad leader also uses agent defaults instead of the stale task override
  assert.deepEqual(preparedLeader.runtimeTarget, { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null });
});

test("ad-hoc teammates inherit their own runtime default while the leader keeps the task target", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW) });
  const task = {
    ...fakeTask(),
    squadSnapshot: {
      squadId: "adhoc_task_agent",
      name: "Ad-hoc team",
      leaderAgentId: GENERALIST_AGENT_ID,
      members: [
        { agentId: GENERALIST_AGENT_ID, name: "Generalist", workspaceMode: "read_write" as const },
        { agentId: "agent_builder", name: "Forge", workspaceMode: "read_write" as const },
      ],
      protocol: "leader_dispatch" as const,
      capturedAt: NOW,
    },
  };
  await store.update((state) => { state.tasks[task.id] = task; });
  const builder = (await service.listAgents()).find((agent) => agent.id === "agent_builder");
  assert.ok(builder);
  await service.updateAgent({ ...builder, runtimeDefaults: DSH_TARGET });

  const preparedMember = await service.prepareAgentRun({
    taskId: task.id,
    agentId: "agent_builder",
    inventory: DSH_INVENTORY,
  });
  assert.deepEqual(preparedMember.runtimeTarget, DSH_TARGET);

  const preparedLeader = await service.prepareAgentRun({
    taskId: task.id,
    agentId: GENERALIST_AGENT_ID,
    inventory: OPENCODE_INVENTORY,
  });
  assert.deepEqual(preparedLeader.runtimeTarget, task.runtimeTarget);
});

test("Agent continuity stays candidate-only until retained and is bounded in future snapshots", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW), idGenerator: () => "lesson" });
  const task = fakeTask();
  await store.update((state) => { state.tasks[task.id] = task; });
  const prepared = await service.prepareAgentRun({
    taskId: task.id,
    agentId: GENERALIST_AGENT_ID,
    inventory: OPENCODE_INVENTORY,
  });
  await store.update((state) => {
    state.agentRuns.run_complete = {
      id: "run_complete",
      taskId: task.id,
      attempt: 1,
      lane: "main",
      agent: prepared.snapshot,
      runtimeTarget: prepared.runtimeTarget,
      effectiveAccessMode: prepared.effectiveAccessMode,
      status: "completed",
      sessionId: "session",
      baseHead: task.baseHead,
      inputFingerprint: "sha256:before",
      outputFingerprint: "sha256:after",
      inputArtifactIds: [],
      outputArtifactIds: [],
      startedAt: NOW,
      updatedAt: NOW,
      completedAt: NOW,
      issue: null,
    };
  });

  await assert.rejects(
    () => service.proposeContinuityCandidates("agent_builder", task.id, "run_complete", [{
      kind: "working_pattern",
      text: "Prefer a short verification summary.",
    }]),
    /provenance does not match/,
  );

  const [candidate] = await service.proposeContinuityCandidates(GENERALIST_AGENT_ID, task.id, "run_complete", [{
    kind: "collaboration_preference",
    text: "Prefer short progress updates before a risky change.",
  }]);
  assert.equal(candidate?.status, "candidate");
  assert.equal((await service.prepareAgentRun({ taskId: task.id, agentId: GENERALIST_AGENT_ID, inventory: OPENCODE_INVENTORY })).snapshot.continuity.length, 0);
  await assert.rejects(
    () => service.updateContinuity({ id: candidate!.id, text: "Prefer concise progress updates." }),
    /Only retained/,
  );

  await service.retainContinuity(candidate!.id);
  await assert.rejects(() => service.retainContinuity(candidate!.id), /already retained/);
  const future = await service.prepareAgentRun({ taskId: task.id, agentId: GENERALIST_AGENT_ID, inventory: OPENCODE_INVENTORY });
  assert.deepEqual(future.snapshot.continuity, [{ id: candidate!.id, kind: candidate!.kind, text: candidate!.text }]);
  assert.equal((await service.listContinuity(GENERALIST_AGENT_ID))[0]?.sourceRunId, "run_complete");

  await assert.rejects(() => service.updateContinuity({ id: candidate!.id, text: "Remember desktop/main/run-service.ts in this repository." }), /Project-specific facts/);
  await service.dismissContinuity(candidate!.id);
  await assert.rejects(() => service.retainContinuity(candidate!.id), /already dismissed/);
  assert.equal((await service.prepareAgentRun({ taskId: task.id, agentId: GENERALIST_AGENT_ID, inventory: OPENCODE_INVENTORY })).snapshot.continuity.length, 0);
});

test("AgentService treats squads as first-class roster entries with a leader", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW), idGenerator: () => "core" });
  const created = await service.createSquad({
    name: "Delivery",
    description: "Leader plus reviewer",
    icon: "sparkles",
    color: "#27856F",
    leaderAgentId: GENERALIST_AGENT_ID,
    memberAgentIds: [GENERALIST_AGENT_ID, "agent_reviewer"],
  });
  assert.equal(created.id, "squad_core");
  assert.equal(created.protocol, "leader_dispatch");
  assert.equal(created.leaderAgentId, GENERALIST_AGENT_ID);
  await service.setDefaultOwner({ type: "squad", id: created.id });
  assert.deepEqual((await service.getPreferences()).defaultOwner, { type: "squad", id: created.id });
  assert.equal((await service.getPreferences()).defaultAgentId, GENERALIST_AGENT_ID);

  await assert.rejects(() => service.createSquad({
    name: "Solo",
    description: "",
    icon: "sparkles",
    color: "#123456",
    leaderAgentId: GENERALIST_AGENT_ID,
    memberAgentIds: [GENERALIST_AGENT_ID],
  }), /at least two/i);

  await service.archiveSquad(created.id);
  assert.equal((await service.listSquads())[0]?.status, "archived");
  assert.equal((await service.getPreferences()).defaultOwner.type, "agent");
});

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00]);
const WEBP_BYTES = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const GIF_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00, 0x00]);

test("avatarMagicMatches verifies container magic bytes per declared type", () => {
  assert.equal(avatarMagicMatches(PNG_BYTES, "image/png"), true);
  assert.equal(avatarMagicMatches(JPEG_BYTES, "image/jpeg"), true);
  assert.equal(avatarMagicMatches(WEBP_BYTES, "image/webp"), true);
  assert.equal(avatarMagicMatches(GIF_BYTES, "image/gif"), true);
  assert.equal(avatarMagicMatches(PNG_BYTES, "image/jpeg"), false);
  assert.equal(avatarMagicMatches(new Uint8Array([0x89, 0x50]), "image/png"), false);
  assert.equal(avatarMagicMatches(new Uint8Array([]), "image/png"), false);
});

test("AgentService stores avatars by sha256 outside the state file and replaces or clears them", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-agent-avatar-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date(NOW) });
  const service = new AgentService(store, { now: () => new Date(NOW) });

  const set = await service.setAgentAvatar({
    agentId: GENERALIST_AGENT_ID,
    mimeType: "image/png",
    data: PNG_BYTES,
  });
  const pngId = sha256(PNG_BYTES);
  assert.deepEqual(set.avatar, { storageId: pngId, mimeType: "image/png" });
  assert.deepEqual(await service.readAgentAvatar(pngId), PNG_BYTES);
  assert.equal(existsSync(agentAvatarPath(stateRoot, pngId)), true);

  const persisted = JSON.parse(readFileSync(path.join(stateRoot, "desktop-state.json"), "utf8")) as {
    agents: Record<string, { avatar: { storageId: string; mimeType: string } | null }>;
  };
  assert.deepEqual(persisted.agents[GENERALIST_AGENT_ID]?.avatar, { storageId: pngId, mimeType: "image/png" });
  const avatarEntry = persisted.agents[GENERALIST_AGENT_ID]?.avatar as Record<string, unknown> | null;
  assert.equal(avatarEntry === null ? false : "data" in avatarEntry, false);

  // updateAgent never touches the avatar, even after name changes.
  const renamed = await service.updateAgent({
    ...agentFields("Renamed"),
    id: GENERALIST_AGENT_ID,
  });
  assert.deepEqual(renamed.avatar, { storageId: pngId, mimeType: "image/png" });

  // Replacing stores a second content-addressed file and keeps the first.
  const replaced = await service.setAgentAvatar({
    agentId: GENERALIST_AGENT_ID,
    mimeType: "image/gif",
    data: GIF_BYTES,
  });
  const gifId = sha256(GIF_BYTES);
  assert.deepEqual(replaced.avatar, { storageId: gifId, mimeType: "image/gif" });
  assert.equal(existsSync(agentAvatarPath(stateRoot, pngId)), true);

  const cleared = await service.clearAgentAvatar(GENERALIST_AGENT_ID);
  assert.equal(cleared.avatar, null);
  assert.equal((await service.listAgents()).find((agent) => agent.id === GENERALIST_AGENT_ID)?.avatar, null);
});

test("AgentService createAgent starts with a null avatar and rejects invalid avatar writes", async () => {
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW), idGenerator: () => "fresh" });
  const created = await service.createAgent(agentFields("Fresh"));
  assert.equal(created.avatar, null);

  await assert.rejects(
    () => service.setAgentAvatar({ agentId: "agent_missing", mimeType: "image/png", data: PNG_BYTES }),
    /Unknown Agent/,
  );
  await assert.rejects(
    () => service.setAgentAvatar({ agentId: created.id, mimeType: "image/png", data: new Uint8Array([]) }),
    /bytes are required/,
  );
  await assert.rejects(
    () => service.setAgentAvatar({ agentId: created.id, mimeType: "image/png", data: new Uint8Array(1024 * 1024 + 1) }),
    /1 MiB or smaller/,
  );
  await assert.rejects(
    () => service.setAgentAvatar({ agentId: created.id, mimeType: "image/tiff" as unknown as ImageAttachmentMimeType, data: PNG_BYTES }),
    /not supported/,
  );
  await assert.rejects(
    () => service.setAgentAvatar({ agentId: created.id, mimeType: "image/png", data: GIF_BYTES }),
    /do not match/,
  );

  // Missing or unreadable avatar files read as null instead of crashing.
  assert.equal(await service.readAgentAvatar("a".repeat(64)), null);
  await assert.rejects(() => service.readAgentAvatar("not-a-hash"), /invalid format/);
});

test("Agent continuity supports per-Agent enable toggle, manual creation, batch dismissal, and dismissed-entry dedup", async () => {
  let seq = 0;
  const store = makeStore();
  const service = new AgentService(store, { now: () => new Date(NOW), idGenerator: () => `item_${++seq}` });
  const task = fakeTask();
  await store.update((state) => { state.tasks[task.id] = task; });

  // Manual creation stores a retained entry directly and rejects project/path facts or duplicates.
  const manual = await service.createContinuity({
    agentId: GENERALIST_AGENT_ID,
    kind: "collaboration_preference",
    text: "Confirm layout ambiguity before implementing.",
  });
  assert.equal(manual.status, "retained");
  assert.equal(manual.sourceRunId, null);
  await assert.rejects(
    () => service.createContinuity({
      agentId: GENERALIST_AGENT_ID,
      kind: "collaboration_preference",
      text: "  confirm layout ambiguity before implementing  ",
    }),
    /already retained/,
  );
  await assert.rejects(
    () => service.createContinuity({
      agentId: GENERALIST_AGENT_ID,
      kind: "working_pattern",
      text: "Merge into ~/Desktop/ctx after checking Cargo.toml.",
    }),
    /Project-specific facts/,
  );

  const prepared = await service.prepareAgentRun({
    taskId: task.id,
    agentId: GENERALIST_AGENT_ID,
    inventory: OPENCODE_INVENTORY,
  });
  assert.deepEqual(prepared.snapshot.continuity, [{ id: manual.id, kind: manual.kind, text: manual.text }]);

  await store.update((state) => {
    state.agentRuns.run_one = {
      id: "run_one",
      taskId: task.id,
      attempt: 1,
      lane: "main",
      agent: prepared.snapshot,
      runtimeTarget: prepared.runtimeTarget,
      effectiveAccessMode: prepared.effectiveAccessMode,
      status: "completed",
      sessionId: "session",
      baseHead: task.baseHead,
      inputFingerprint: "sha256:in",
      outputFingerprint: "sha256:out",
      inputArtifactIds: [],
      outputArtifactIds: [],
      startedAt: NOW,
      updatedAt: NOW,
      completedAt: NOW,
      issue: null,
    };
  });

  const proposed = await service.proposeContinuityCandidates(GENERALIST_AGENT_ID, task.id, "run_one", [
    { kind: "working_pattern", text: "Keep convenience scripts inline rather than adding helper files." },
    { kind: "role_lesson", text: "Separate environment restrictions from code regressions in test reports." },
    { kind: "working_pattern", text: "Check ctx/task-123 before merging." },
  ]);
  assert.equal(proposed.length, 2);

  // listContinuity enriches entries with the source task title without mutating Manual entries.
  const listed = await service.listContinuity(GENERALIST_AGENT_ID);
  assert.equal(listed.find((entry) => entry.id === proposed[0]!.id)?.sourceTaskTitle, task.title);
  assert.equal(listed.find((entry) => entry.id === manual.id)?.sourceTaskTitle, undefined);

  // Batch dismissal clears pending candidates while preserving retained lessons, and prevents re-proposing dismissed text.
  const dismissedCount = await service.dismissContinuityCandidates(GENERALIST_AGENT_ID);
  assert.equal(dismissedCount, 2);
  const afterDismiss = await service.listContinuity(GENERALIST_AGENT_ID);
  assert.equal(afterDismiss.filter((entry) => entry.status === "candidate").length, 0);
  assert.equal(afterDismiss.filter((entry) => entry.status === "retained").length, 1);

  const reproposed = await service.proposeContinuityCandidates(GENERALIST_AGENT_ID, task.id, "run_one", [
    { kind: "working_pattern", text: "keep convenience scripts inline rather than adding helper files" },
  ]);
  assert.equal(reproposed.length, 0);

  // Disabling continuity omits retained entries from new snapshots and suppresses new candidate proposals non-destructively.
  const generalist = (await service.listAgents()).find((agent) => agent.id === GENERALIST_AGENT_ID)!;
  const paused = await service.updateAgent({ ...generalist, continuityEnabled: false });
  assert.equal(paused.continuityEnabled, false);

  const disabledRun = await service.prepareAgentRun({
    taskId: task.id,
    agentId: GENERALIST_AGENT_ID,
    inventory: OPENCODE_INVENTORY,
  });
  assert.equal(disabledRun.snapshot.continuityEnabled, false);
  assert.deepEqual(disabledRun.snapshot.continuity, []);
  assert.deepEqual(
    await service.proposeContinuityCandidates(GENERALIST_AGENT_ID, task.id, "run_one", [
      { kind: "role_lesson", text: "Brand new lesson while paused." },
    ]),
    [],
  );

  // Re-enabling restores the stored retained lessons into future snapshots.
  await service.updateAgent({ ...paused, continuityEnabled: true });
  const restoredRun = await service.prepareAgentRun({
    taskId: task.id,
    agentId: GENERALIST_AGENT_ID,
    inventory: OPENCODE_INVENTORY,
  });
  assert.equal(restoredRun.snapshot.continuityEnabled, undefined);
  assert.deepEqual(restoredRun.snapshot.continuity, [{ id: manual.id, kind: manual.kind, text: manual.text }]);
});

function makeStore(): DesktopStateStore {
  return new DesktopStateStore({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-agent-service-")),
    now: () => new Date(NOW),
  });
}

function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function agentFields(name: string): AgentEditableFields {
  return {
    name,
    description: "A custom teammate.",
    instructions: "Inspect evidence and report clearly.",
    outputContract: "Return evidence and risks.",
    icon: "sparkles",
    color: "#123456",
    workspaceMode: "read_only",
    accessCeiling: "ask",
    runtimeDefaults: null,
  };
}

function fakeTask(): TaskRecord {
  return {
    id: "task_agent",
    repoId: "repo_agent",
    title: "Agent task",
    checkCommand: "",
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
    runtimeSelection: { mode: "inherit", target: null },
    accessMode: "full",
    ownerAgentId: GENERALIST_AGENT_ID,
    agentSnapshot: null,
    status: "ready_to_run",
    ctxInit: "not_needed",
    branchName: "ctx/task-agent",
    baseHead: "abc",
    worktreePath: "/tmp/worktree",
    createdAt: NOW,
    updatedAt: NOW,
    issue: null,
  };
}
