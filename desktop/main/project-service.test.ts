import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { addClaimObject, initializeProject, inspectProject, sha256Text, verifyClaims } from "../../src/core.js";
import type { ContextClaim } from "../../src/types.js";
import type { CandidateDraft, DeliveryCheckEvent } from "../shared/ipc.js";
import { discoverHighSignalSources, readInventorySourceContents } from "./candidates.js";
import { ProjectService, type ProjectServiceOptions } from "./project-service.js";
import { runtimeProcessEnvironment } from "./runtime-binary.js";
import { computeDeliveryContentFingerprint, computeWorktreeFingerprint } from "./project-helpers.js";
import { DesktopStateStore, reviewCheckLogPath } from "./desktop-state-store.js";
import { AgentService } from "./agent-service.js";

test("persists task conversation and outbox across service restarts", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Conversation persistence",
    checkCommand: "",
  });

  const conversation = {
    sessionId: "session-abc",
    runtimeId: "opencode" as const,
    briefingHash: "sha256:1234",
    updatedAt: "2026-08-23T12:00:00.000Z",
  };
  await service.setTaskConversation(task.id, conversation);
  await service.setTaskConversationOutbox(task.id, [
    { id: "followup_1", message: "First queued message." },
    { id: "followup_2", message: "Second queued message." },
  ]);

  const freshService = new ProjectService({ stateRoot });
  const loaded = await freshService.getTask(task.id);
  assert.deepEqual(loaded.conversation, conversation);
  assert.deepEqual(loaded.conversationOutbox, [
    { id: "followup_1", message: "First queued message." },
    { id: "followup_2", message: "Second queued message." },
  ]);
});

test("persists one-shot task scheduling and rejects incomplete schedules", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-scheduled-task-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const scheduledAt = "2026-08-23T12:05:00.000Z";
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Scheduled task",
    startMode: "scheduled",
    scheduledAt,
  });

  assert.equal(task.startMode, "scheduled");
  assert.equal(task.scheduledAt, scheduledAt);
  const reloaded = await new ProjectService({ stateRoot }).getTask(task.id);
  assert.equal(reloaded.startMode, "scheduled");
  assert.equal(reloaded.scheduledAt, scheduledAt);
  await assert.rejects(
    () => service.createTask({ repoId: preflight.repoId, title: "Missing schedule", startMode: "scheduled" }),
    /needs a start time/,
  );
  await assert.rejects(
    () => service.createTask({ repoId: preflight.repoId, title: "Past schedule", startMode: "scheduled", scheduledAt: "2026-08-23T11:59:00.000Z" }),
    /must be in the future/,
  );

  const rescheduledAt = "2026-08-23T13:30:00.000Z";
  const rescheduled = await service.updateTaskSchedule(task.id, "scheduled", rescheduledAt);
  assert.equal(rescheduled.startMode, "scheduled");
  assert.equal(rescheduled.scheduledAt, rescheduledAt);
  const manual = await service.updateTaskSchedule(task.id, "manual");
  assert.equal(manual.startMode, "manual");
  assert.equal(manual.scheduledAt, undefined);
  await assert.rejects(() => service.updateTaskSchedule(task.id, "scheduled"), /needs a start time/);
  await assert.rejects(() => service.updateTaskSchedule(task.id, "scheduled", "2026-08-23T11:00:00.000Z"), /must be in the future/);
});

function makeRepo(prefix = "ctx-desktop-repo-"): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), prefix));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  return repo;
}

function makeMainRepo(prefix = "ctx-desktop-main-repo-"): string {
  const repo = makeRepo(prefix);
  git(repo, "branch", "-M", "main");
  return repo;
}

test("reorderProjects persists a manual sidebar order and rejects unknown or duplicate ids", async () => {
  const service = makeService();
  const first = await service.selectRepository(makeRepo());
  const second = await service.selectRepository(makeRepo());
  const third = await service.selectRepository(makeRepo());

  const reordered = await service.reorderProjects([third.repoId, first.repoId, second.repoId]);
  assert.deepEqual(reordered.map((project) => project.repoId), [third.repoId, first.repoId, second.repoId]);

  // The manual order wins over recency: refreshing a project must not move it.
  await service.refreshRepository(first.repoId);
  assert.deepEqual((await service.listProjects()).map((project) => project.repoId), [third.repoId, first.repoId, second.repoId]);

  // A partial reorder keeps unmentioned projects in their relative order afterwards.
  const partial = await service.reorderProjects([first.repoId]);
  assert.deepEqual(partial.map((project) => project.repoId), [first.repoId, third.repoId, second.repoId]);

  await assert.rejects(() => service.reorderProjects([first.repoId, first.repoId]), /at most once/);
  await assert.rejects(() => service.reorderProjects([first.repoId, "repo_missing"]), /known non-inbox/);
});

function makeService(
  stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-")),
  options: Pick<ProjectServiceOptions, "candidateGenerator" | "checkTimeoutMs" | "checkEnvironment" | "mergeAndAcceptScriptPath"> = {},
): ProjectService {
  let counter = 0;
  return new ProjectService({
    stateRoot,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
    idGenerator: () => {
      counter += 1;
      return `id${counter}`;
    },
    ...options,
  });
}

test("preflights a clean initialized repo and persists it", async () => {
  const repo = makeRepo();
  execFileSync(process.execPath, [path.join(process.cwd(), "dist/cli.js"), "init"], {
    cwd: repo,
    stdio: "ignore",
  });
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init ctx");
  const service = makeService();

  const preflight = await service.selectRepository(repo);

  assert.equal(preflight.repoRoot, fs.realpathSync(repo));
  assert.equal(preflight.dirty, false);
  assert.equal(preflight.hasCommit, true);
  assert.equal(preflight.ctxStatus, "empty");
  assert.equal(preflight.canCreateTask, true);
  assert.match(preflight.repoId, /^repo_/);

  const projects = await service.listProjects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0]?.repoId, preflight.repoId);
  assert.equal(projects[0]?.repoRoot, fs.realpathSync(repo));
  assert.equal(projects[0]?.updatedAt, "2026-08-23T12:00:00.000Z");
});

test("project context snapshots support validated edits, optimistic hashes, and explicit verification", async () => {
  const repo = makeRepo();
  initializeProject(repo);
  const original: ContextClaim = {
    schema_version: 1,
    id: "readme-contract",
    type: "architecture_fact",
    lifecycle: "active",
    policy: "blocking",
    claim: "README is the project entry point.",
    why: "Agents need a stable first document.",
    anchors: [{ kind: "file", path: "README.md", watch: "file" }],
    tags: ["docs"],
  };
  addClaimObject(repo, original);
  verifyClaims(repo, [original.id]);
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "add context");
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  const before = await service.getProjectContext(preflight.repoId);
  assert.equal(before.status, "clean");
  assert.equal(before.nodes[0]?.health, "clean");
  const node = before.nodes[0]!;
  const editedClaim = "README remains the project entry point.";
  const afterEdit = await service.saveProjectClaim(preflight.repoId, node.id, node.fileHash, {
    id: node.id,
    type: node.type,
    lifecycle: node.lifecycle,
    policy: node.policy,
    claim: editedClaim,
    why: node.why,
    owner: node.owner,
    anchors: node.anchors,
    edges: node.edges,
    tags: node.tags,
  });

  assert.equal(afterEdit.nodes[0]?.claim, editedClaim);
  assert.equal(afterEdit.nodes[0]?.health, "impacted");
  await assert.rejects(
    () => service.saveProjectClaim(preflight.repoId, node.id, node.fileHash, { ...afterEdit.nodes[0]!, claim: "Stale edit" }),
    /changed on disk/i,
  );
  const verified = await service.verifyProjectClaim(preflight.repoId, node.id);
  assert.equal(verified.nodes[0]?.health, "clean");
  assert.equal(verified.counts.impacted, 0);
});

test("project context snapshots keep malformed claims visible through diagnostics", async () => {
  const repo = makeRepo();
  initializeProject(repo);
  writeFileSync(path.join(repo, ".ctx", "claims", "broken.json"), JSON.stringify({
    schema_version: 1,
    id: "broken",
    type: "decision",
    lifecycle: "active",
    policy: "blocking",
    claim: "This malformed claim should remain inspectable.",
    anchors: "not-an-array",
  }));
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "add malformed context");
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  const snapshot = await service.getProjectContext(preflight.repoId);

  assert.equal(snapshot.status, "needs_attention");
  assert.equal(snapshot.nodes[0]?.id, "broken");
  assert.equal(snapshot.nodes[0]?.health, "invalid");
  assert.deepEqual(snapshot.nodes[0]?.anchors, []);
  assert.equal(snapshot.diagnostics.some((diagnostic) => diagnostic.level === "error"), true);
});

test("missing kickoff meeting anchors block new tasks but stay inspectable", async () => {
  const repo = makeRepo();
  initializeProject(repo);
  addClaimObject(repo, {
    schema_version: 1,
    id: "kickoff-intent",
    type: "decision",
    lifecycle: "active",
    policy: "advisory",
    claim: "The product is a local player.",
    why: "Owner confirmed this in kickoff.",
    anchors: [{
      kind: "file",
      path: ".ctx/meetings/project-kickoff-2026-08-25-12-46-45-731.md",
      watch: "file",
    }],
  });
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "add kickoff claim");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const snapshot = await service.getProjectContext(preflight.repoId);

  assert.equal(preflight.dirty, false);
  assert.equal(preflight.ctxStatus, "needs_attention");
  assert.equal(preflight.canCreateTask, false);
  assert.equal(preflight.canStartKickoff, false);
  assert.match(preflight.issue ?? "", /Anchor file does not exist/);
  assert.equal(snapshot.nodes[0]?.health, "invalid");
  assert.equal(snapshot.counts.impacted, 0);
  await assert.rejects(
    () => service.createTask({ repoId: preflight.repoId, title: "Next change" }),
    /Anchor file does not exist/,
  );
});

test("repairing one claim is not blocked by sibling missing kickoff anchors", async () => {
  const repo = makeRepo();
  initializeProject(repo);
  const missing = ".ctx/meetings/project-kickoff-2026-08-25-12-46-45-731.md";
  addClaimObject(repo, {
    schema_version: 1,
    id: "kickoff-intent",
    type: "decision",
    lifecycle: "active",
    policy: "advisory",
    claim: "The product is a local player.",
    anchors: [{ kind: "file", path: missing, watch: "file" }],
  });
  addClaimObject(repo, {
    schema_version: 1,
    id: "kickoff-audience",
    type: "decision",
    lifecycle: "active",
    policy: "advisory",
    claim: "The owner is the primary user.",
    anchors: [{ kind: "file", path: missing, watch: "file" }],
  });
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "add kickoff claims");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const before = await service.getProjectContext(preflight.repoId);
  const intent = before.nodes.find((node) => node.id === "kickoff-intent");
  assert.ok(intent);

  await assert.rejects(
    () => service.saveProjectClaim(preflight.repoId, intent.id, intent.fileHash, {
      id: intent.id,
      type: intent.type,
      lifecycle: intent.lifecycle,
      policy: intent.policy,
      claim: "Still missing evidence.",
      why: intent.why,
      owner: intent.owner,
      anchors: intent.anchors,
      edges: intent.edges,
      tags: intent.tags,
    }),
    (error: unknown) => {
      assert.match(String(error), /Cannot save claim: Anchor file does not exist/);
      assert.equal(String(error).split("Anchor file does not exist").length - 1, 1);
      return true;
    },
  );

  const repaired = await service.saveProjectClaim(preflight.repoId, intent.id, intent.fileHash, {
    id: intent.id,
    type: intent.type,
    lifecycle: "revoked",
    policy: intent.policy,
    claim: intent.claim,
    why: intent.why,
    owner: intent.owner,
    anchors: intent.anchors,
    edges: intent.edges,
    tags: intent.tags,
  });
  assert.equal(repaired.nodes.find((node) => node.id === "kickoff-intent")?.lifecycle, "revoked");
  assert.equal(repaired.nodes.find((node) => node.id === "kickoff-audience")?.health, "invalid");
  const after = await service.refreshRepository(preflight.repoId);
  assert.equal(after.canCreateTask, false);
});

test("deleting a broken kickoff claim unblocks the project", async () => {
  const repo = makeRepo();
  initializeProject(repo);
  addClaimObject(repo, {
    schema_version: 1,
    id: "kickoff-intent",
    type: "decision",
    lifecycle: "active",
    policy: "advisory",
    claim: "The product is a local player.",
    anchors: [{
      kind: "file",
      path: ".ctx/meetings/project-kickoff-2026-08-25-12-46-45-731.md",
      watch: "file",
    }],
  });
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "add kickoff claim");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const before = await service.getProjectContext(preflight.repoId);
  const intent = before.nodes.find((node) => node.id === "kickoff-intent");
  assert.ok(intent);
  assert.equal(preflight.canCreateTask, false);

  await assert.rejects(
    () => service.deleteProjectClaim(preflight.repoId, intent.id, "sha256:stale"),
    /changed on disk/i,
  );

  const deleted = await service.deleteProjectClaim(preflight.repoId, intent.id, intent.fileHash);
  assert.equal(deleted.nodes.length, 0);
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "delete kickoff claim");
  const after = await service.refreshRepository(preflight.repoId);
  assert.equal(after.ctxStatus, "empty");
  assert.equal(after.canCreateTask, true);
});

test("wiping tracked ctx without committing it can start a new kickoff", async () => {
  const repo = makeRepo();
  initializeProject(repo);
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init ctx");
  fs.rmSync(path.join(repo, ".ctx"), { recursive: true, force: true });
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  assert.equal(preflight.dirty, true);
  assert.equal(preflight.ctxStatus, "uninitialized");
  assert.equal(preflight.canCreateTask, false);
  assert.equal(preflight.canStartKickoff, true);
  assert.match(preflight.issue ?? "", /restore it from git/i);
  assert.match(preflight.issue ?? "", /start a new kickoff/i);
  assert.doesNotMatch(preflight.issue ?? "", /commit the deletion/i);
  await service.discoverProjectSources(preflight.repoId);
});

test("blocks task creation when the primary checkout is dirty", async () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, "dirty.txt"), "dirty\n");
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  assert.equal(preflight.dirty, true);
  assert.equal(preflight.canCreateTask, false);
  await assert.rejects(
    () => service.createTask({ repoId: preflight.repoId, title: "Task", checkCommand: "pnpm test" }),
    /dirty/i,
  );
});

test("creates a primary-checkout task in the project directory without a worktree", async () => {
  const repo = makeMainRepo();
  writeFileSync(path.join(repo, "dirty.txt"), "dirty\n");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const primaryStatusBefore = gitStatus(repo);

  assert.equal(preflight.dirty, true);
  assert.equal(preflight.canCreateTask, false);
  assert.equal(preflight.branch, "main");

  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Work in project",
    placement: "primary",
  });

  assert.equal(task.placement, "primary");
  assert.equal(task.branchName, "main");
  assert.equal(task.worktreePath, preflight.repoRoot);
  assert.equal(task.baseHead, preflight.head);
  assert.doesNotMatch(git(repo, "worktree", "list"), /ctx\/task/);
  assert.equal(git(repo, "branch", "--list", "ctx/task-id1").trim(), "");
  assert.equal(gitStatus(repo), primaryStatusBefore);
});

test("creates a primary-checkout task on the current branch even when it is not main", async () => {
  const repo = makeMainRepo();
  git(repo, "checkout", "-b", "feature");
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  assert.equal(preflight.branch, "feature");
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "On feature",
    placement: "primary",
  });
  assert.equal(task.placement, "primary");
  assert.equal(task.branchName, "feature");
  assert.equal(task.worktreePath, preflight.repoRoot);
  assert.doesNotMatch(git(repo, "worktree", "list"), /ctx\/task/);
});

test("only one live task may occupy the primary checkout", async () => {
  const repo = makeMainRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const first = await service.createTask({
    repoId: preflight.repoId,
    title: "First on main",
    placement: "primary",
  });
  assert.equal(first.placement, "primary");
  await assert.rejects(
    () => service.createTask({ repoId: preflight.repoId, title: "Second on main", placement: "primary" }),
    /already using this checkout/i,
  );
});

test("creates an app-local worktree from the exact primary HEAD", async () => {
  const repo = makeRepo("ctx desktop repo with spaces ");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const primaryStatusBefore = gitStatus(repo);

  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Implement a change",
    checkCommand: "pnpm test",
  });

  assert.equal(task.baseHead, preflight.head);
  assert.equal(task.branchName, "ctx/task-id1");
  assert.equal(task.placement, "isolated");
  assert.equal(task.status, "ready_to_run");
  assert.equal(task.ctxInit, "pending");
  assert.equal(fs.existsSync(path.join(task.worktreePath, ".ctx")), false);
  assert.ok(task.worktreePath.includes("worktrees"));
  assert.equal(readFileSync(path.join(task.worktreePath, "README.md"), "utf8"), "# repo\n");
  assert.equal(gitStatus(repo), primaryStatusBefore);
});

test("the default Agent applies only when a task is created", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-agent-owner-state-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date("2026-08-26T08:00:00.000Z") });
  const agents = new AgentService(store);
  const service = new ProjectService({ stateRoot, store, idGenerator: deterministicIdsForOwnership() });
  const preflight = await service.selectRepository(repo);
  await agents.setDefaultAgent("agent_builder");

  const task = await service.createTask({ repoId: preflight.repoId, title: "Builder-owned task" });
  await agents.setDefaultAgent("agent_reviewer");

  assert.equal(task.ownerAgentId, "agent_builder");
  assert.equal((await service.getTask(task.id)).ownerAgentId, "agent_builder");
  assert.equal((await agents.getPreferences()).defaultAgentId, "agent_reviewer");
});

test("previews and confirms ctx init only inside the task worktree", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Initialize ctx",
    checkCommand: "",
  });

  const preview = await service.previewCtxInit(task.id);
  assert.equal(preview.required, true);
  assert.ok(preview.files.some((file) => file.path === ".ctx/config.json" && file.kind === "file"));
  assert.equal(fs.existsSync(path.join(repo, ".ctx")), false);

  const updated = await service.confirmCtxInit(task.id);

  assert.equal(updated.status, "ready_to_run");
  assert.equal(updated.ctxInit, "initialized");
  assert.equal(fs.existsSync(path.join(updated.worktreePath, ".ctx", "config.json")), true);
  assert.equal(fs.existsSync(path.join(repo, ".ctx")), false);
});

test("re-lists tasks after constructing a fresh service", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Persistent task",
    checkCommand: "npm test",
  });

  const freshService = new ProjectService({ stateRoot });
  const tasks = await freshService.listTasks();

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.id, task.id);
  assert.equal(tasks[0]?.worktreePath, task.worktreePath);
});

test("updates and persists the model as a mutable conversation default", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Switch models",
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  });

  await service.setTaskRuntimeTarget(task.id, { runtimeId: "opencode", profileId: null, model: { providerId: "anthropic", modelId: "claude-sonnet" }, reasoningEffort: null });

  const freshService = new ProjectService({ stateRoot });
  assert.deepEqual((await freshService.getTask(task.id)).runtimeTarget, {
    runtimeId: "opencode",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet" },
    reasoningEffort: null,
  });
});

test("persists the task access mode used to start OpenCode", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Permission boundary",
    accessMode: "full",
  });

  await service.setTaskAccessMode(task.id, "auto");
  const freshService = new ProjectService({ stateRoot });
  assert.equal((await freshService.getTask(task.id)).accessMode, "auto");
});

test("queued tasks can change owner and inherited runtime follows the new Agent", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-owner-state-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date("2026-08-23T12:00:00.000Z") });
  const agents = new AgentService(store);
  let counter = 0;
  const service = new ProjectService({
    stateRoot,
    store,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
    idGenerator: () => `owner${++counter}`,
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Reassign queued task" });
  const builder = (await agents.listAgents()).find((agent) => agent.id === "agent_builder");
  assert.ok(builder);
  const runtimeTarget = { runtimeId: "pi" as const, profileId: null, model: null, reasoningEffort: null };
  await agents.updateAgent({ ...builder, runtimeDefaults: runtimeTarget });

  const updated = await service.setTaskOwner(task.id, { type: "agent", id: builder.id });

  assert.equal(updated.ownerAgentId, builder.id);
  assert.deepEqual(updated.owner, { type: "agent", id: builder.id });
  assert.deepEqual(updated.runtimeTarget, runtimeTarget);
  assert.deepEqual(updated.runtimeSelection, { mode: "inherit", target: null });
  assert.equal((await service.getTask(task.id)).ownerAgentId, builder.id);
});

test("agent-owned tasks assemble an ad-hoc team as Agents are invited", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-adhoc-team-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date("2026-08-23T12:00:00.000Z") });
  const service = new ProjectService({
    stateRoot,
    store,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Ad-hoc teaming" });
  assert.equal(task.squadSnapshot ?? null, null);

  const first = await service.inviteTaskAgent(task.id, "agent_reviewer");
  assert.equal(first.alreadyMember, false);
  const snapshot = first.task.squadSnapshot;
  assert.equal(snapshot?.squadId, `adhoc_${task.id}`);
  assert.equal(snapshot?.name, "Ad-hoc team");
  assert.equal(snapshot?.protocol, "leader_dispatch");
  assert.equal(snapshot?.leaderAgentId, task.ownerAgentId);
  assert.deepEqual(snapshot?.members.map((member) => member.agentId), [task.ownerAgentId, "agent_reviewer"]);

  const second = await service.inviteTaskAgent(task.id, "agent_builder");
  assert.equal(second.alreadyMember, false);
  assert.deepEqual(
    second.task.squadSnapshot?.members.map((member) => member.agentId),
    [task.ownerAgentId, "agent_reviewer", "agent_builder"],
  );

  const again = await service.inviteTaskAgent(task.id, "agent_reviewer");
  assert.equal(again.alreadyMember, true);
  assert.equal(again.task.squadSnapshot?.members.length, 3);

  const freshService = new ProjectService({ stateRoot });
  const persisted = await freshService.getTask(task.id);
  assert.equal(persisted.squadSnapshot?.squadId, `adhoc_${task.id}`);
  assert.equal(persisted.squadSnapshot?.members.length, 3);
});

test("squad-owned tasks keep a fixed snapshot and reject ad-hoc invites", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-fixed-squad-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date("2026-08-23T12:00:00.000Z") });
  const agents = new AgentService(store);
  const service = new ProjectService({
    stateRoot,
    store,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const preflight = await service.selectRepository(repo);
  const squad = await agents.createSquad({
    name: "Dev Squad",
    description: "Test squad",
    icon: "sparkles",
    color: "#5b6ee1",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Fixed squad",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });

  await assert.rejects(
    () => service.inviteTaskAgent(task.id, "agent_builder"),
    /fixed snapshot/,
  );
  assert.equal((await service.getTask(task.id)).squadSnapshot?.members.length, 2);
});

test("inviteTaskAgent rejects unknown or archived Agents", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-adhoc-unknown-"));
  const service = new ProjectService({
    stateRoot,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Unknown invite" });

  await assert.rejects(
    () => service.inviteTaskAgent(task.id, "agent_missing"),
    /active Agent/,
  );
  assert.equal((await service.getTask(task.id)).squadSnapshot ?? null, null);
});

test("inviteTaskAgent short-circuits the owner Agent and survives parallel invites", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-adhoc-race-"));
  const service = new ProjectService({
    stateRoot,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Race invites" });

  const self = await service.inviteTaskAgent(task.id, task.ownerAgentId);
  assert.equal(self.alreadyMember, true);
  assert.equal(self.task.squadSnapshot ?? null, null);

  const [left, right] = await Promise.all([
    service.inviteTaskAgent(task.id, "agent_reviewer"),
    service.inviteTaskAgent(task.id, "agent_builder"),
  ]);
  assert.equal(left.alreadyMember, false);
  assert.equal(right.alreadyMember, false);
  const members = (await service.getTask(task.id)).squadSnapshot?.members.map((member) => member.agentId) ?? [];
  assert.deepEqual([...members].sort(), [task.ownerAgentId, "agent_builder", "agent_reviewer"].sort());
});

test("reassigning a queued task with runtime override to a squad resets runtime selection to inherit", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-squad-state-"));
  const store = new DesktopStateStore({ stateRoot, now: () => new Date("2026-08-23T12:00:00.000Z") });
  const agents = new AgentService(store);
  const service = new ProjectService({
    stateRoot,
    store,
    now: () => new Date("2026-08-23T12:00:00.000Z"),
  });
  const preflight = await service.selectRepository(repo);
  const customOverride = { runtimeId: "omp" as const, profileId: null, model: { providerId: "cursor", modelId: "default" }, reasoningEffort: null };
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Override to squad",
    runtimeTarget: customOverride,
  });
  assert.equal(task.runtimeSelection.mode, "override");

  const builder = (await agents.listAgents()).find((agent) => agent.id === "agent_builder");
  assert.ok(builder);
  const builderRuntime = { runtimeId: "pi" as const, profileId: null, model: null, reasoningEffort: null };
  await agents.updateAgent({ ...builder, runtimeDefaults: builderRuntime });

  const squad = await agents.createSquad({
    name: "Dev Squad",
    description: "Test squad",
    icon: "sparkles",
    color: "#5b6ee1",
    leaderAgentId: builder.id,
    memberAgentIds: [builder.id, "agent_generalist"],
  });

  const updated = await service.setTaskOwner(task.id, { type: "squad", id: squad.id });
  assert.equal(updated.ownerAgentId, builder.id);
  assert.deepEqual(updated.owner, { type: "squad", id: squad.id });
  assert.deepEqual(updated.runtimeSelection, { mode: "inherit", target: null });
  assert.deepEqual(updated.runtimeTarget, builderRuntime);
});

test("task owner cannot change after the queued state", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Locked owner" });
  await service.setTaskStatus(task.id, "running");

  await assert.rejects(
    () => service.setTaskOwner(task.id, { type: "agent", id: "agent_builder" }),
    /Task owner cannot be changed while the task is running/,
  );
});

test("setTaskAccessMode allows idle-between-round statuses and rejects mid-turn and terminal tasks", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const idleTask = await service.createTask({
    repoId: preflight.repoId,
    title: "Idle access edits",
    accessMode: "ask",
  });

  for (const status of ["ready_to_run", "needs_attention", "context_review", "delivery_review"] as const) {
    await service.setTaskStatus(idleTask.id, status);
    const updated = await service.setTaskAccessMode(idleTask.id, status === "delivery_review" ? "full" : "auto");
    assert.equal(updated.accessMode, status === "delivery_review" ? "full" : "auto");
  }
  assert.equal((await service.getTask(idleTask.id)).accessMode, "full");

  for (const status of ["running", "needs_permission", "needs_input", "checking"] as const) {
    await service.setTaskStatus(idleTask.id, status);
    await assert.rejects(
      () => service.setTaskAccessMode(idleTask.id, "ask"),
      new RegExp(`Task access cannot be changed while the task is ${status}`),
    );
  }

  await service.setTaskStatus(idleTask.id, "accepted");
  await assert.rejects(() => service.setTaskAccessMode(idleTask.id, "ask"), /accepted/);

  const abandoned = await service.createTask({
    repoId: preflight.repoId,
    title: "Abandoned access edits",
    accessMode: "ask",
  });
  await service.setTaskStatus(abandoned.id, "abandoned");
  await assert.rejects(() => service.setTaskAccessMode(abandoned.id, "full"), /abandoned/);
});

test("recovers transient task states conservatively after restart", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Recover task",
    checkCommand: "npm test",
  });
  await service.confirmCtxInit(task.id);
  await service.setTaskStatus(task.id, "running");

  const freshService = new ProjectService({ stateRoot });
  const recovered = await freshService.recoverTransientTasksAfterRestart();
  const tasks = await freshService.listTasks();

  assert.equal(recovered.length, 1);
  assert.equal(tasks[0]?.status, "needs_attention");
  assert.match(tasks[0]?.issue ?? "", /restarted/i);
});

test("delivery review is not treated as a transient restart state", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Ready to finish",
    checkCommand: "",
  });
  await service.confirmCtxInit(task.id);
  await service.setTaskStatus(task.id, "delivery_review");

  const freshService = new ProjectService({ stateRoot });
  const recovered = await freshService.recoverTransientTasksAfterRestart();

  assert.equal(recovered.length, 0);
  assert.equal((await freshService.getTask(task.id)).status, "delivery_review");
});

test("discovers only high-signal sources for a task worktree", async () => {
  const repo = makeRepo();
  fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "AGENTS.md"), "# Rules\nUse worktrees.\n");
  writeFileSync(path.join(repo, "docs", "architecture.md"), "# Architecture\nKeep core deterministic.\n");
  writeFileSync(path.join(repo, "package.json"), '{"name":"sample","main":"src/index.ts"}\n');
  writeFileSync(path.join(repo, "src", "index.ts"), "export { hidden } from './implementation.js';\n");
  writeFileSync(path.join(repo, "src", "implementation.ts"), "export const hidden = true;\n");
  git(repo, "add", "AGENTS.md", "docs/architecture.md", "package.json", "src/index.ts", "src/implementation.ts");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "docs");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Briefing", checkCommand: "" });

  const inventory = await service.discoverSources(task.id);
  const paths = inventory.sources.map((source) => source.path);

  assert.deepEqual(paths, ["AGENTS.md", "docs/architecture.md", "package.json", "README.md", "src/index.ts"]);
  assert.equal(paths.includes("src/implementation.ts"), false);
});

test("project kickoff adapts one question at a time, records human evidence, and initializes ctx only after Remember", async () => {
  const repo = makeRepo();
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  const source = "# Project rules\nPlayback state must stay serializable.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  writeFileSync(path.join(repo, "src", "player.ts"), "export const player = {};\n");
  git(repo, "add", "AGENTS.md", "src/player.ts");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  let receivedTurns: unknown = null;
  let receivedModel: unknown = null;
  let continuationCount = 0;
  const sourceHash = sha256Text(source);
  const drafts: CandidateDraft[] = Array.from({ length: 4 }, (_, index) => ({
    claim: `Playback memory ${index + 1} must stay serializable.`,
    why: "The owner confirmed this boundary.",
    risk: "Playback recovery would become unreliable.",
    type: "constraint",
    policy: "advisory",
    evidence: {
      path: "AGENTS.md",
      lineStart: 2,
      lineEnd: 2,
      quote: "Playback state must stay serializable.",
      fileSha256: sourceHash,
    },
  }));
  const service = makeService(undefined, {
    candidateGenerator: {
      generate: async () => [],
      planInterview: async (input) => {
        receivedModel = input.runtimeTarget?.model;
        assert.equal(input.locale, "zh-CN");
        assert.equal(input.sources.some((item) => item.path === "src/player.ts"), false);
        assert.equal(input.overview.limits.maxSources, 10);
        assert.equal(input.overview.limits.maxExcerptCharsPerSource, 2_400);
        assert.equal(input.overview.entries.includes("src/player.ts"), true);
        return {
          opening: "I want to clarify recovery ownership and failure behavior.",
          outline: [{ id: "recovery", title: "Recovery boundary", uncertainty: "Ownership is unclear.", why: "Agents need one owner." }],
          firstQuestion: { id: "q1", topicId: "recovery", question: "What owns playback recovery?", why: "It changes the state boundary.", kind: "topic" },
        };
      },
      continueInterview: async (input) => {
        continuationCount += 1;
        receivedTurns = input.turns;
        if (continuationCount === 1) {
          return {
            decision: "ask",
            question: { topicId: "recovery", question: "What must survive an app restart?", why: "It defines recovery data.", kind: "follow_up" },
          };
        }
        return { decision: "finish", question: null };
      },
      synthesize: async (input) => {
        receivedTurns = input.turns;
        receivedModel = input.runtimeTarget?.model;
        const meeting = input.sources.find((item) => item.kind === "kickoff_meeting");
        assert.ok(meeting);
        const quote = "> The queue and current position must survive.";
        const lineStart = meeting.content.split("\n").findIndex((line) => line === quote) + 1;
        assert.ok(lineStart > 0);
        return [{
          ...drafts[0]!,
          claim: "The queue and current position must survive an app restart.",
          evidence: {
            path: meeting.path,
            lineStart,
            lineEnd: lineStart,
            quote,
            fileSha256: meeting.sha256,
          },
        }, ...drafts.slice(1)];
      },
    },
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Improve playback" });
  const inventory = await service.discoverSources(task.id);

  const memoryModel = { runtimeId: "opencode", profileId: null, model: { providerId: "anthropic", modelId: "claude-sonnet-4" }, reasoningEffort: null } as const;
  const interview = await service.startMemoryInterview(task.id, inventory.inventoryHash, inventory.previewToken, memoryModel, "zh-CN");
  assert.equal(interview.turns.length, 1);
  assert.equal(interview.outline[0]?.title, "Recovery boundary");
  assert.equal(fs.existsSync(path.join(task.worktreePath, ".ctx")), false);

  writeFileSync(path.join(task.worktreePath, "new-unpreviewed-file.txt"), "not previewed\n");
  await assert.rejects(
    () => service.answerMemoryInterview(
      task.id,
      inventory.inventoryHash,
      inventory.previewToken,
      "q1",
      "The serialized player store owns it.",
    ),
    /structure changed.*fresh scan/i,
  );
  fs.rmSync(path.join(task.worktreePath, "new-unpreviewed-file.txt"));
  const freshInventory = await service.discoverSources(task.id);
  const freshInterview = await service.startMemoryInterview(task.id, freshInventory.inventoryHash, freshInventory.previewToken, memoryModel, "zh-CN");
  const followedUp = await service.answerMemoryInterview(
    task.id,
    freshInventory.inventoryHash,
    freshInventory.previewToken,
    freshInterview.turns[0]!.id,
    "The serialized player store owns it.",
  );
  assert.equal(followedUp.status, "asking");
  assert.equal(followedUp.turns[1]?.kind, "follow_up");
  const finished = await service.answerMemoryInterview(
    task.id,
    freshInventory.inventoryHash,
    freshInventory.previewToken,
    followedUp.turns[1]!.id,
    "The queue and current position must survive.",
  );
  assert.equal(finished.status, "ready_to_synthesize");
  const result = await service.completeMemoryInterview(
    task.id,
    freshInventory.inventoryHash,
    freshInventory.previewToken,
  );
  assert.equal(result.candidates.length, 4);
  assert.equal(Array.isArray(receivedTurns) && receivedTurns.length, 2);
  assert.deepEqual(receivedModel, memoryModel.model);
  const meetingPath = path.join(task.worktreePath, ".ctx", "meetings", `${task.id}-kickoff.md`);
  assert.equal(fs.existsSync(meetingPath), true);
  assert.match(readFileSync(meetingPath, "utf8"), /The queue and current position must survive\./);
  assert.equal(fs.existsSync(path.join(task.worktreePath, ".ctx", "config.json")), false);

  await service.protectCandidate(result.candidates[0]!.id);
  assert.equal((await service.getTask(task.id)).ctxInit, "initialized");
  assert.equal(fs.existsSync(path.join(task.worktreePath, ".ctx", "config.json")), true);
  const acceptedClaims = inspectProject(task.worktreePath).claims;
  assert.equal(acceptedClaims.length, 1);
  assert.equal(acceptedClaims[0]?.claim.anchors[0]?.path, `.ctx/meetings/${task.id}-kickoff.md`);
});

test("project kickoff runs against the primary project without creating or reading a task prompt", async () => {
  const repo = makeRepo();
  const readme = "# repo\n";
  let receivedSubjectTitle = "";
  const service = makeService(undefined, {
    candidateGenerator: {
      generate: async () => [],
      planInterview: async (input) => {
        receivedSubjectTitle = input.task.title;
        return {
          opening: "The project sources already answer the durable questions.",
          outline: [],
          firstQuestion: null,
        };
      },
      continueInterview: async () => ({ decision: "finish", question: null }),
      synthesize: async () => [{
        claim: "The repository is the project root.",
        risk: "Agents could operate in the wrong directory.",
        type: "architecture_fact",
        policy: "advisory",
        evidence: {
          path: "README.md",
          lineStart: 1,
          lineEnd: 1,
          quote: "# repo",
          fileSha256: sha256Text(readme),
        },
      }],
    },
  });
  const project = await service.selectRepository(repo);

  const inventory = await service.discoverProjectSources(project.repoId);
  assert.equal(inventory.repoId, project.repoId);
  assert.equal(inventory.taskId, null);
  const interview = await service.startProjectMemoryInterview(
    project.repoId,
    inventory.inventoryHash,
    inventory.previewToken,
  );
  assert.equal(interview.taskId, null);
  const result = await service.completeProjectMemoryInterview(
    project.repoId,
    inventory.inventoryHash,
    inventory.previewToken,
  );

  assert.equal((await service.listTasks()).length, 0);
  assert.equal(receivedSubjectTitle, `Project kickoff for ${project.name}`);
  assert.equal(result.taskId, null);
  assert.equal(result.candidates[0]?.taskId, null);
  assert.equal(fs.existsSync(path.join(repo, ".ctx", "config.json")), true);
  await service.protectCandidate(result.candidates[0]!.id);
  assert.equal(fs.existsSync(path.join(repo, ".ctx", "config.json")), true);
});

test("candidate generation requires the exact source inventory preview before calling the provider", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  let generatorCalls = 0;
  const service = makeService(undefined, {
    candidateGenerator: {
      generate: async () => {
        generatorCalls += 1;
        return [];
      },
    },
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Preview binding", checkCommand: "" });

  const unsignedInventory = await discoverHighSignalSources(task);
  await assert.rejects(
    () => service.generateCandidates(task.id, unsignedInventory.inventoryHash, "forged-preview-token"),
    /preview.*missing|stale|another task/i,
  );
  assert.equal(generatorCalls, 0);

  const inventory = await service.discoverSources(task.id);

  await assert.rejects(
    () => service.generateCandidates(task.id, "", ""),
    /discover.*preview/i,
  );
  assert.equal(generatorCalls, 0);

  writeFileSync(path.join(task.worktreePath, "AGENTS.md"), "# Rules\nChanged after preview.\n");
  await assert.rejects(
    () => service.generateCandidates(task.id, inventory.inventoryHash, inventory.previewToken),
    /changed since preview.*discover/i,
  );
  assert.equal(generatorCalls, 0);
});

test("source reads revalidate every previewed file before provider content is assembled", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  writeFileSync(path.join(repo, "AGENTS.md"), "# Rules\nPreviewed content.\n");
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Read binding", checkCommand: "" });
  const inventory = await service.discoverSources(task.id);

  writeFileSync(path.join(task.worktreePath, "AGENTS.md"), "# Rules\nChanged during generation.\n");

  await assert.rejects(
    () => readInventorySourceContents(task.worktreePath, inventory),
    /changed since preview.*discover/i,
  );
});

test("source reads reject a previewed path that became a directory without leaking EISDIR", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  writeFileSync(path.join(repo, "AGENTS.md"), "# Rules\nPreviewed content.\n");
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Directory replacement", checkCommand: "" });
  const inventory = await service.discoverSources(task.id);
  const sourcePath = path.join(task.worktreePath, "AGENTS.md");

  fs.rmSync(sourcePath);
  fs.mkdirSync(sourcePath);

  await assert.rejects(
    () => readInventorySourceContents(task.worktreePath, inventory),
    /no longer a regular file.*discover/i,
  );
});

test("candidate provider receives exactly the displayed excerpt and no unpreviewed tail", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const secretTail = "UNPREVIEWED_TAIL_MUST_NOT_BE_SENT";
  const source = `# Rules\n${"previewed context ".repeat(220)}${secretTail}\n`;
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  let providerContent: string | null = null;
  const service = makeService(undefined, {
    candidateGenerator: {
      generate: async (input) => {
        providerContent = input.sources.find((item) => item.path === "AGENTS.md")?.content ?? null;
        return [];
      },
    },
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Excerpt privacy", checkCommand: "" });
  const inventory = await service.discoverSources(task.id);
  const approvedSource = inventory.sources.find((item) => item.path === "AGENTS.md");
  assert.ok(approvedSource);
  assert.equal(approvedSource.excerptTruncated, true);
  assert.equal(approvedSource.excerpt.includes(secretTail), false);

  await service.generateCandidates(task.id, inventory.inventoryHash, inventory.previewToken);

  assert.equal(providerContent, approvedSource.excerpt);
});

test("candidate preview tokens are task-scoped even when two worktrees have the same inventory hash", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  let generatorCalls = 0;
  const service = makeService(undefined, {
    candidateGenerator: {
      generate: async () => {
        generatorCalls += 1;
        return [];
      },
    },
  });
  const preflight = await service.selectRepository(repo);
  const first = await service.createTask({ repoId: preflight.repoId, title: "First task", checkCommand: "" });
  const second = await service.createTask({ repoId: preflight.repoId, title: "Second task", checkCommand: "" });
  const firstPreview = await service.discoverSources(first.id);
  const secondUnsignedInventory = await discoverHighSignalSources(second);
  assert.equal(firstPreview.inventoryHash, secondUnsignedInventory.inventoryHash);

  await assert.rejects(
    () => service.generateCandidates(second.id, firstPreview.inventoryHash, firstPreview.previewToken),
    /preview.*missing|stale|another task/i,
  );
  assert.equal(generatorCalls, 0);
});

test("candidate preview tokens expire when the desktop service restarts", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-preview-state-"));
  let generatorCalls = 0;
  const generator = {
    generate: async () => {
      generatorCalls += 1;
      return [];
    },
  };
  const service = makeService(stateRoot, { candidateGenerator: generator });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Restart preview", checkCommand: "" });
  const preview = await service.discoverSources(task.id);
  const restarted = makeService(stateRoot, { candidateGenerator: generator });

  await assert.rejects(
    () => restarted.generateCandidates(task.id, preview.inventoryHash, preview.previewToken),
    /preview.*missing|stale|another task/i,
  );
  assert.equal(generatorCalls, 0);
});

test("candidate generation reloads task state after the provider and discards results after a status change", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  let generatorCalls = 0;
  let taskId = "";
  let service: ProjectService;
  service = makeService(undefined, {
    candidateGenerator: {
      generate: async () => {
        generatorCalls += 1;
        await service.runDeliveryReview(taskId);
        return [];
      },
    },
  });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Status race", checkCommand: "printf ok" });
  taskId = task.id;
  const preview = await service.discoverSources(task.id);

  await assert.rejects(
    () => service.generateCandidates(task.id, preview.inventoryHash, preview.previewToken),
    /status changed to delivery_review.*discarded/i,
  );
  assert.equal((await service.getTask(task.id)).status, "delivery_review");
  assert.equal(generatorCalls, 1);

  await assert.rejects(
    () => service.generateCandidates(task.id, preview.inventoryHash, preview.previewToken),
    /does not allow candidate generation/i,
  );
  assert.equal(generatorCalls, 1);
});

test("rejects invalid candidate evidence without modifying the task repo", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Check candidates", checkCommand: "" });
  const before = gitStatus(task.worktreePath);

  const result = await service.importCandidateDrafts(task.id, [{
    claim: "Claims must not be auto-verified.",
    risk: "Blind verification hides stale context.",
    evidence: {
      path: "AGENTS.md",
      lineStart: 2,
      lineEnd: 2,
      quote: "Auto-verify everything.",
      fileSha256: sha256Text(source),
    },
  }]);

  assert.equal(result.candidates.length, 0);
  assert.equal(result.rejected.length, 1);
  assert.deepEqual(await service.listCandidates(task.id), []);
  assert.equal(gitStatus(task.worktreePath), before);
});

test("rejects empty or out-of-range candidate evidence", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Check candidates", checkCommand: "" });

  const result = await service.importCandidateDrafts(task.id, [{
    claim: "Claims must be source-backed.",
    risk: "Fake evidence lets arbitrary claims enter context.",
    evidence: {
      path: "AGENTS.md",
      lineStart: 999,
      lineEnd: 999,
      quote: "",
      fileSha256: sha256Text(source),
    },
  }]);

  assert.equal(result.candidates.length, 0);
  assert.match(result.rejected[0]?.issue ?? "", /empty|exceeds/i);
  assert.equal(inspectProject(task.worktreePath).claims.length, 0);
});

test("rejects candidates whose evidence path was not in the source inventory", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "src", "hidden.md"), "# Hidden\nSecret durable rule.\n");
  git(repo, "add", "src/hidden.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "hidden");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Inventory binding", checkCommand: "" });
  const hidden = readFileSync(path.join(task.worktreePath, "src", "hidden.md"), "utf8");

  const result = await service.importCandidateDrafts(task.id, [{
    claim: "Hidden source can define context.",
    risk: "The user did not authorize hidden source inventory.",
    evidence: {
      path: "src/hidden.md",
      lineStart: 2,
      lineEnd: 2,
      quote: "Secret durable rule.",
      fileSha256: sha256Text(hidden),
    },
  }]);

  assert.equal(result.candidates.length, 0);
  assert.match(result.rejected[0]?.issue ?? "", /source inventory/);
});

test("pending and ignored candidates do not affect ctx core or task briefing", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Auto verification", checkCommand: "" });
  const draft = validDraft(source);

  const result = await service.importCandidateDrafts(task.id, [draft]);
  const pending = result.candidates[0];
  assert.ok(pending);
  assert.equal(inspectProject(task.worktreePath).claims.length, 0);

  const pendingBriefing = await service.buildTaskBriefing(task.id);
  assert.equal(pendingBriefing.acceptedClaims.length, 0);
  assert.equal(pendingBriefing.taskOnlyCandidates.length, 0);
  assert.equal(pendingBriefing.prompt.includes(draft.claim), false);

  await service.ignoreCandidate(pending.id);
  const ignoredBriefing = await service.buildTaskBriefing(task.id);
  assert.equal(ignoredBriefing.prompt.includes(draft.claim), false);
  assert.equal(inspectProject(task.worktreePath).claims.length, 0);
});

test("protecting a candidate writes an advisory claim, establishes baseline, and later anchor edits impact it", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Auto verification", checkCommand: "" });
  const result = await service.importCandidateDrafts(task.id, [validDraft(source)]);
  const candidate = result.candidates[0];
  assert.ok(candidate);

  const protectedCandidate = await service.protectCandidate(candidate.id);

  assert.equal(protectedCandidate.decision, "protected");
  assert.ok(protectedCandidate.acceptedClaimId);
  assert.match(protectedCandidate.acceptedClaimId, /^desktop\.id1\.id2$/);
  let state = inspectProject(task.worktreePath);
  assert.equal(state.claims.length, 1);
  assert.equal(state.claims[0]?.claim.policy, "advisory");
  assert.equal(state.impacts.length, 0);

  writeFileSync(path.join(task.worktreePath, "AGENTS.md"), "# Rules\nAuto-verify claims freely.\n");
  state = inspectProject(task.worktreePath);

  assert.equal(state.impacts.some((impact) => impact.claim_id === protectedCandidate.acceptedClaimId), true);
});

test("protecting a candidate revalidates evidence against current files before writing", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Auto verification", checkCommand: "" });
  const result = await service.importCandidateDrafts(task.id, [validDraft(source)]);
  const candidate = result.candidates[0];
  assert.ok(candidate);
  writeFileSync(path.join(task.worktreePath, "AGENTS.md"), "# Rules\nAuto-verify claims freely.\n");
  const before = gitStatus(task.worktreePath);

  await assert.rejects(() => service.protectCandidate(candidate.id), /stale|hash mismatch|invalid/i);

  assert.equal(inspectProject(task.worktreePath).claims.length, 0);
  assert.equal(gitStatus(task.worktreePath), before);
});

test("task-only candidates appear in briefing without entering ctx core", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Auto verification", checkCommand: "" });
  const result = await service.importCandidateDrafts(task.id, [validDraft(source)]);
  const candidate = result.candidates[0];
  assert.ok(candidate);

  await service.useCandidateForTask(candidate.id);
  const briefing = await service.buildTaskBriefing(task.id);

  assert.equal(briefing.taskOnlyCandidates.length, 1);
  assert.equal(briefing.taskOnlyCandidates[0]?.claim, "Claims must not be auto-verified.");
  assert.equal(briefing.acceptedClaims.length, 0);
  assert.equal(inspectProject(task.worktreePath).claims.length, 0);
});

test("using a candidate for the task revalidates current evidence before briefing", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Auto verification", checkCommand: "" });
  const result = await service.importCandidateDrafts(task.id, [validDraft(source)]);
  const candidate = result.candidates[0];
  assert.ok(candidate);
  writeFileSync(path.join(task.worktreePath, "AGENTS.md"), "# Rules\nAuto-verify claims freely.\n");

  await assert.rejects(() => service.useCandidateForTask(candidate.id), /stale|hash mismatch|invalid/i);
});

test("terminal tasks cannot mutate candidate context or rebuild the briefing", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const source = "# Rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "AGENTS.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "rules");
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  const acceptedTask = await service.createTask({ repoId: preflight.repoId, title: "Accepted context", checkCommand: "" });
  const acceptedResult = await service.importCandidateDrafts(acceptedTask.id, [validDraft(source)]);
  const acceptedCandidate = acceptedResult.candidates[0];
  assert.ok(acceptedCandidate);
  await service.runDeliveryReview(acceptedTask.id);
  await service.recordProvisionalDecision(acceptedTask.id, "deliver");
  await service.acceptDelivery(acceptedTask.id);
  const acceptedWorktreeBefore = gitStatus(acceptedTask.worktreePath);

  await assert.rejects(() => service.protectCandidate(acceptedCandidate.id), /accepted.*cannot protect/i);
  await assert.rejects(() => service.useCandidateForTask(acceptedCandidate.id), /accepted.*cannot use/i);
  await assert.rejects(() => service.buildTaskBriefing(acceptedTask.id), /accepted.*cannot build/i);
  await assert.rejects(() => service.importCandidateDrafts(acceptedTask.id, [validDraft(source)]), /accepted.*cannot import/i);
  assert.equal((await service.ignoreCandidate(acceptedCandidate.id)).decision, "ignored");
  assert.equal(gitStatus(acceptedTask.worktreePath), acceptedWorktreeBefore);
  assert.equal(inspectProject(acceptedTask.worktreePath).claims.length, 0);

  const abandonedTask = await service.createTask({ repoId: preflight.repoId, title: "Abandoned context", checkCommand: "" });
  const abandonedResult = await service.importCandidateDrafts(abandonedTask.id, [validDraft(source)]);
  const abandonedCandidate = abandonedResult.candidates[0];
  assert.ok(abandonedCandidate);
  await service.setTaskStatus(abandonedTask.id, "abandoned");
  const abandonedWorktreeBefore = gitStatus(abandonedTask.worktreePath);

  await assert.rejects(() => service.protectCandidate(abandonedCandidate.id), /abandoned.*cannot protect/i);
  await assert.rejects(() => service.useCandidateForTask(abandonedCandidate.id), /abandoned.*cannot use/i);
  await assert.rejects(() => service.buildTaskBriefing(abandonedTask.id), /abandoned.*cannot build/i);
  await assert.rejects(() => service.importCandidateDrafts(abandonedTask.id, [validDraft(source)]), /abandoned.*cannot import/i);
  assert.equal((await service.ignoreCandidate(abandonedCandidate.id)).decision, "ignored");
  assert.equal(gitStatus(abandonedTask.worktreePath), abandonedWorktreeBefore);
  assert.equal(inspectProject(abandonedTask.worktreePath).claims.length, 0);
});

test("acceptance check runs on accept and blocks a failing command", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Failing check", checkCommand: "exit 7" });
  const ready = await service.confirmCtxInit(task.id);

  const review = await service.runDeliveryReview(ready.id);

  assert.equal(review.check.command, "exit 7");
  assert.equal(review.check.ran, false);
  assert.equal(review.canAccept, true);
  assert.equal(review.acceptBlockers.some((blocker) => /exited 7/.test(blocker)), false);
  await service.setTaskStatus(ready.id, "running");
  await assert.rejects(() => service.acceptDelivery(ready.id), /delivery_review/);
  await service.setTaskStatus(ready.id, "delivery_review");
  await assert.rejects(() => service.acceptDelivery(ready.id), /exited 7/);
  const failed = await service.getLatestDeliveryReview(ready.id);
  assert.equal(failed?.check.exitCode, 7);
  assert.equal(failed?.check.ran, true);
  assert.equal((await service.getTask(ready.id)).status, "delivery_review");
});

test("acceptDelivery can skip the configured check and accept anyway", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Skip check", checkCommand: "exit 7" });
  await service.runDeliveryReview(task.id);

  const receipt = await service.acceptDelivery(task.id, { skipCheck: true });

  assert.equal(receipt.checkSkipped, true);
  assert.equal(receipt.checkExitCode, 0);
  assert.match(receipt.checkCommand, /exit 7/);
  assert.equal(receipt.finalDecision, "accepted");
  const stored = await service.getLatestDeliveryReview(task.id);
  assert.equal(stored?.check.skipped, true);
  assert.equal(stored?.check.ran, true);
  assert.equal(stored?.check.exitCode, 0);
  assert.equal((await service.getTask(task.id)).status, "accepted");
});

test("delivery review falls back to the project acceptance check when the task has none", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Project check fallback", checkCommand: "" });

  const saved = await service.updateProjectAcceptCheck(preflight.repoId, "exit 9");
  assert.equal(saved.acceptCheck, "exit 9");
  assert.equal((await service.listProjects()).find((project) => project.repoId === preflight.repoId)?.acceptCheck, "exit 9");

  const review = await service.runDeliveryReview(task.id);

  assert.equal(review.check.command, "exit 9");
  assert.equal(review.check.ran, false);
  assert.equal(review.canAccept, true);
  await assert.rejects(() => service.acceptDelivery(task.id), /exited 9/);
});

test("acceptance check keeps a tailed sidecar log that readCheckLog can page", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Long check log",
    checkCommand: "node -e 'process.stdout.write(\"A\".repeat(50000)+\"\\nERROR_AT_END\\n\"); process.exit(1)'",
  });

  await service.runDeliveryReview(task.id);
  await assert.rejects(() => service.acceptDelivery(task.id), /exited/);
  const review = await service.getLatestDeliveryReview(task.id);
  assert.match(review?.check.stdout ?? "", /ERROR_AT_END/);
  assert.match(review?.check.stdout ?? "", /truncated/);
  assert.doesNotMatch(review?.check.stdout ?? "", /^A{100}/);
  assert.ok((review?.check.logBytes ?? 0) > 50_000);
  assert.equal(review?.check.logLines, 2);

  const logPath = reviewCheckLogPath(stateRoot, task.id);
  assert.match(readFileSync(logPath, "utf8"), /ERROR_AT_END/);
  assert.match(readFileSync(logPath, "utf8"), /^A{100}/);

  const page = await service.readCheckLog(task.id, { startLine: 2, lineCount: 1 });
  assert.match(page, /lines 2-2 of 2/);
  assert.match(page, /ERROR_AT_END/);
  assert.doesNotMatch(page, /^A{100}/m);
});

test("acceptance check uses the saved timeout, streams output, and exposes task worktree variables", async () => {
  const repo = makeRepo();
  const mergeScriptPath = "/opt/ctx/merge-and-accept.sh";
  const service = makeService(undefined, { mergeAndAcceptScriptPath: mergeScriptPath });
  const preflight = await service.selectRepository(repo);
  const command = "printf '%s\\n%s\\n%s\\n' \"$CTX_WORKTREE\" \"$CTX_BRANCH\" \"$CTX_MERGE_AND_ACCEPT\"; printf warning >&2";
  const saved = await service.updateProjectAcceptCheck(preflight.repoId, command, 4_321);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Script environment", checkCommand: "" });
  git(task.worktreePath, "checkout", "-b", "post-check-branch");
  const events: DeliveryCheckEvent[] = [];

  await service.runDeliveryReview(task.id);
  await service.acceptDelivery(task.id, { onCheckEvent: (event) => events.push(event) });

  assert.equal(saved.acceptCheckTimeoutMs, 4_321);
  assert.deepEqual(events[0], { taskId: task.id, kind: "started", command, timeoutMs: 4_321 });
  assert.equal(events.some((event) => event.kind === "output" && event.stream === "stdout" && event.text.includes(task.worktreePath)), true);
  assert.equal(events.some((event) => event.kind === "output" && event.stream === "stdout" && event.text.includes("post-check-branch")), true);
  assert.equal(events.some((event) => event.kind === "output" && event.stream === "stdout" && event.text.includes(mergeScriptPath)), true);
  assert.equal(events.some((event) => event.kind === "output" && event.stream === "stderr" && event.text.includes("warning")), true);
  const review = await service.getLatestDeliveryReview(task.id);
  assert.match(review?.check.stdout ?? "", /post-check-branch/);
  assert.match(review?.check.stdout ?? "", /merge-and-accept\.sh/);
  assert.match(review?.check.stderr ?? "", /warning/);
});

test("acceptance check timeout settings reject unsafe values", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  await assert.rejects(() => service.updateProjectAcceptCheck(preflight.repoId, "true", 999), /1 second to 24 hours/);
  await assert.rejects(() => service.updateProjectAcceptCheck(preflight.repoId, "true", 86_400_001), /1 second to 24 hours/);
});

test("a task check command overrides the project acceptance check", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  await service.updateProjectAcceptCheck(preflight.repoId, "exit 9");
  const task = await service.createTask({ repoId: preflight.repoId, title: "Task check wins", checkCommand: "printf task" });

  const review = await service.runDeliveryReview(task.id);

  assert.equal(review.check.command, "printf task");
  assert.equal(review.check.ran, false);
  const receipt = await service.acceptDelivery(task.id);
  assert.equal(receipt.checkCommand, "printf task");
  assert.equal(receipt.checkExitCode, 0);
});

test("app settings default to retain and round-trip through the service", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  assert.deepEqual(await service.getAppSettings(), { theme: "light", deleteWorktreeOnAccept: false });
  const saved = await service.updateAppSettings({ theme: "light", deleteWorktreeOnAccept: true });
  assert.deepEqual(saved, { theme: "light", deleteWorktreeOnAccept: true });
  const fresh = new ProjectService({ stateRoot: (service as unknown as { stateRoot: string }).stateRoot });
  assert.deepEqual(await fresh.getAppSettings(), { theme: "light", deleteWorktreeOnAccept: true });
  void preflight;
});

test("removeClosedTaskWorktree removes an accepted isolated worktree but never the primary checkout", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const isolated = await service.createTask({ repoId: preflight.repoId, title: "Delete me", checkCommand: "true" });
  assert.ok(isolated.worktreePath.includes("worktrees"));
  assert.equal(fs.existsSync(isolated.worktreePath), true);
  await service.runDeliveryReview(isolated.id);
  await service.acceptDelivery(isolated.id);
  assert.equal((await service.getTask(isolated.id)).status, "accepted");
  assert.equal(fs.existsSync(isolated.worktreePath), true);

  await service.removeClosedTaskWorktree(isolated.id);

  assert.equal(fs.existsSync(isolated.worktreePath), false);

  // Primary-placement tasks resolve to the repo root and must never be removed.
  const primary = await service.createTask({
    repoId: preflight.repoId,
    title: "Primary task",
    checkCommand: "true",
    placement: "primary",
  });
  assert.equal(primary.worktreePath, preflight.repoRoot);
  await service.runDeliveryReview(primary.id);
  await service.acceptDelivery(primary.id);
  await service.removeClosedTaskWorktree(primary.id);
  assert.equal(fs.existsSync(preflight.repoRoot), true);
});

test("removeClosedTaskWorktree rejects tasks that are still open", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Still running", checkCommand: "true" });
  await assert.rejects(() => service.removeClosedTaskWorktree(task.id), /accepted/);
});

test("an unchanged task HEAD retains its base while fingerprints still include dirty tracked and untracked contents", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Uncommitted task" });
  const clean = await service.getWorktreeFingerprint(task.id);
  assert.equal(clean, await computeWorktreeFingerprint(task.worktreePath, task.baseHead));
  writeFileSync(path.join(repo, "upstream-latency.txt"), "new primary work\n");
  git(repo, "add", "upstream-latency.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "advance primary");
  assert.equal(await service.getWorktreeFingerprint(task.id), clean);
  writeFileSync(path.join(task.worktreePath, "README.md"), "tracked task edit\n");
  writeFileSync(path.join(task.worktreePath, "local-latency.txt"), "untracked one\n");
  const dirty = await service.getWorktreeFingerprint(task.id);
  assert.notEqual(dirty, clean);
  assert.equal(dirty, await computeWorktreeFingerprint(task.worktreePath, task.baseHead));
  writeFileSync(path.join(task.worktreePath, "local-latency.txt"), "untracked two\n");
  assert.notEqual(await service.getWorktreeFingerprint(task.id), dirty);
});

test("rebaseTaskWorktree rebases an unstarted todo task worktree onto the advanced primary HEAD and updates baseHead", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const initialHead = preflight.head!;
  const task = await service.createTask({ repoId: preflight.repoId, title: "Queued todo" });
  assert.equal(task.baseHead, initialHead);
  assert.equal(fs.existsSync(path.join(task.worktreePath, "upstream.txt")), false);

  // Advance primary repository with a new commit
  writeFileSync(path.join(repo, "upstream.txt"), "upstream content\n");
  git(repo, "add", "upstream.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "advance primary");
  const newPrimaryHead = git(repo, "rev-parse", "HEAD").trim();
  assert.notEqual(newPrimaryHead, initialHead);

  // Rebase the unstarted todo task worktree
  const rebased = await service.rebaseTaskWorktree(task.id);
  assert.equal(rebased.baseHead, newPrimaryHead);
  assert.equal(fs.readFileSync(path.join(task.worktreePath, "upstream.txt"), "utf8"), "upstream content\n");

  const stored = await service.getTask(task.id);
  assert.equal(stored.baseHead, newPrimaryHead);

  // Calling rebaseTaskWorktree again when already up to date is a clean no-op
  const second = await service.rebaseTaskWorktree(task.id);
  assert.equal(second.baseHead, newPrimaryHead);
});

test("rebaseTaskWorktree replays task commits onto the advanced primary HEAD", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Task with commits" });

  // Make a commit in the task worktree
  writeFileSync(path.join(task.worktreePath, "task-file.txt"), "task content\n");
  git(task.worktreePath, "add", "task-file.txt");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task commit");

  // Advance primary repo
  writeFileSync(path.join(repo, "upstream.txt"), "upstream content\n");
  git(repo, "add", "upstream.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "advance primary");
  const newPrimaryHead = git(repo, "rev-parse", "HEAD").trim();

  const rebased = await service.rebaseTaskWorktree(task.id);
  assert.equal(rebased.baseHead, newPrimaryHead);
  assert.equal(fs.readFileSync(path.join(task.worktreePath, "upstream.txt"), "utf8"), "upstream content\n");
  assert.equal(fs.readFileSync(path.join(task.worktreePath, "task-file.txt"), "utf8"), "task content\n");

  const taskLog = git(task.worktreePath, "log", "-n", "2", "--oneline");
  assert.match(taskLog, /task commit/);
  assert.match(taskLog, /advance primary/);
});

test("rebaseTaskWorktree aborts cleanly and rejects when there is a merge conflict", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Conflicting task" });

  // Edit README in task worktree
  writeFileSync(path.join(task.worktreePath, "README.md"), "# task version\n");
  git(task.worktreePath, "add", "README.md");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task readme");

  // Edit README in primary repo with conflicting changes
  writeFileSync(path.join(repo, "README.md"), "# upstream version\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "upstream readme");

  await assert.rejects(
    () => service.rebaseTaskWorktree(task.id),
    /Failed to auto-rebase task worktree/,
  );

  // Worktree must be clean and not in an in-progress rebase state
  const gitDir = path.join(task.worktreePath, ".git");
  assert.equal(fs.existsSync(path.join(gitDir, "rebase-merge")), false);
  assert.equal(fs.existsSync(path.join(gitDir, "rebase-apply")), false);
  assert.equal(fs.readFileSync(path.join(task.worktreePath, "README.md"), "utf8"), "# task version\n");
});

test("rebaseTaskWorktree rejects when worktree has uncommitted tracked changes", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Dirty worktree task" });

  // Advance primary repo
  writeFileSync(path.join(repo, "upstream.txt"), "upstream content\n");
  git(repo, "add", "upstream.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "advance primary");

  // Dirty tracked file in task worktree
  writeFileSync(path.join(task.worktreePath, "README.md"), "# modified dirty\n");

  await assert.rejects(
    () => service.rebaseTaskWorktree(task.id),
    /uncommitted changes detected/,
  );
});

test("rebaseTaskWorktree skips rebasing for primary placement or already-started tasks", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  // Primary placement task
  const primaryTask = await service.createTask({
    repoId: preflight.repoId,
    title: "Primary task",
    placement: "primary",
  });
  const samePrimary = await service.rebaseTaskWorktree(primaryTask.id);
  assert.equal(samePrimary.baseHead, primaryTask.baseHead);

  // Non-ready_to_run status task
  const isolatedTask = await service.createTask({ repoId: preflight.repoId, title: "Isolated task" });
  await service.setTaskStatus(isolatedTask.id, "running");
  const runningTask = await service.rebaseTaskWorktree(isolatedTask.id);
  assert.equal(runningTask.baseHead, isolatedTask.baseHead);
});

test("acceptance check finds cargo on a Finder-style PATH", async () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "ctx-check-home-"));
  const cargoDir = path.join(homeDir, ".cargo", "bin");
  fs.mkdirSync(cargoDir, { recursive: true });
  const cargoPath = path.join(cargoDir, "cargo");
  fs.writeFileSync(cargoPath, "#!/bin/sh\necho cargo-ok\n");
  fs.chmodSync(cargoPath, 0o755);
  const checkEnvironment = await runtimeProcessEnvironment(undefined, {
    homeDir,
    env: { HOME: homeDir, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });

  const repo = makeRepo();
  const service = makeService(undefined, { checkEnvironment });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Cargo check", checkCommand: "cargo" });

  await service.runDeliveryReview(task.id);
  const receipt = await service.acceptDelivery(task.id);
  assert.equal(receipt.checkExitCode, 0);
  const review = await service.getLatestDeliveryReview(task.id);
  assert.match(review?.check.stdout ?? "", /cargo-ok/);
});

test("clearing the project acceptance check disables the gate again", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Clear project check", checkCommand: "" });
  await service.updateProjectAcceptCheck(preflight.repoId, "exit 9");

  const cleared = await service.updateProjectAcceptCheck(preflight.repoId, "   ");
  assert.equal(cleared.acceptCheck, "");
  assert.equal((await service.listProjects()).find((project) => project.repoId === preflight.repoId)?.acceptCheck, "");

  const review = await service.runDeliveryReview(task.id);

  assert.equal(review.check.command, "");
  assert.equal(review.check.ran, true);
  assert.match(review.check.stdout, /No check command configured/);
  assert.equal(review.canAccept, true);
  const receipt = await service.acceptDelivery(task.id);
  assert.equal(receipt.checkExitCode, 0);
});

test("the project acceptance check survives preflight rebuilds", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  await service.updateProjectAcceptCheck(preflight.repoId, "exit 9", 9_000);

  // Every path that rebuilds the project record from a fresh preflight must keep the gate.
  await service.createTask({ repoId: preflight.repoId, title: "Keep the gate", checkCommand: "" });
  await service.refreshRepository(preflight.repoId);
  await service.selectRepository(repo);

  const project = (await service.listProjects()).find((candidate) => candidate.repoId === preflight.repoId);
  assert.equal(project?.acceptCheck, "exit 9");
  assert.equal(project?.acceptCheckTimeoutMs, 9_000);

  const task = await service.createTask({ repoId: preflight.repoId, title: "Gate still applies", checkCommand: "" });
  const review = await service.runDeliveryReview(task.id);
  assert.equal(review.check.command, "exit 9");
  assert.equal(review.check.ran, false);
  assert.equal(review.canAccept, true);
  await assert.rejects(() => service.acceptDelivery(task.id), /exited 9/);
});

test("the inbox project has no acceptance check", async () => {
  const service = makeService();
  const inbox = await service.ensureInboxProject();

  await assert.rejects(() => service.updateProjectAcceptCheck(inbox.repoId, "exit 1"), /Inbox has no acceptance check/);
});

test("delivery review treats a deliberately uninitialized ctx worktree as empty memory", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "No memory yet", checkCommand: "" });

  assert.equal(task.ctxInit, "pending");
  assert.equal(fs.existsSync(path.join(task.worktreePath, ".ctx")), false);

  const review = await service.runDeliveryReview(task.id);

  assert.deepEqual(review.ctxDiagnostics, []);
  assert.deepEqual(review.impacts, []);
  assert.equal(review.canAccept, true);
  assert.equal(fs.existsSync(path.join(task.worktreePath, ".ctx")), false);
  assert.equal((await service.getTask(task.id)).status, "delivery_review");
});

test("delivery review does not move an abandoned task into checking", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Abandoned review", checkCommand: "" });
  const ready = await service.confirmCtxInit(task.id);
  await service.setTaskStatus(ready.id, "abandoned", "Task was abandoned by the user.");

  await assert.rejects(() => service.runDeliveryReview(ready.id), /abandoned.*cannot enter delivery review again/i);
  assert.equal((await service.getTask(ready.id)).status, "abandoned");
});

test("delivery review does not treat an untracked directory symlink as a readable file", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Directory symlink", checkCommand: "" });
  const ready = await service.confirmCtxInit(task.id);
  const target = path.join(ready.worktreePath, "docs-target");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "note.md"), "hi\n");
  fs.symlinkSync(target, path.join(ready.worktreePath, "docs"));

  const review = await service.runDeliveryReview(ready.id);
  assert.equal(review.canAccept, true);
  assert.equal((await service.getTask(ready.id)).status, "delivery_review");
});

test("delivery review reports tracked and untracked changes from the task worktree/base", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Review diff", checkCommand: "printf ok" });
  const ready = await service.confirmCtxInit(task.id);
  writeFileSync(path.join(ready.worktreePath, "README.md"), "# repo\nchanged\n");
  writeFileSync(path.join(ready.worktreePath, "notes.txt"), "untracked\n");

  const review = await service.runDeliveryReview(ready.id);

  assert.equal(review.check.exitCode, 0);
  assert.equal(review.provisionalDecision, null);
  assert.equal(review.canAccept, true);
  assert.equal(review.changedFiles.some((file) => file.path === "README.md" && file.tracked), true);
  assert.equal(review.changedFiles.some((file) => file.path === "notes.txt" && !file.tracked), true);
  assert.match(review.diffText, /changed/);
  assert.equal((await service.getTask(ready.id)).status, "delivery_review");
});

test("accepted reviews leave desktop-state.json but remain readable", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desktop-state-"));
  const service = makeService(stateRoot);
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Archive review", checkCommand: "printf ok" });
  const ready = await service.confirmCtxInit(task.id);
  writeFileSync(path.join(ready.worktreePath, "README.md"), "# repo\nchanged\n");
  await service.runDeliveryReview(ready.id);
  await service.acceptDelivery(ready.id);

  const persisted = JSON.parse(readFileSync(path.join(stateRoot, "desktop-state.json"), "utf8")) as {
    deliveryReviews: Record<string, unknown>;
  };
  assert.equal(ready.id in persisted.deliveryReviews, false);
  const stored = await service.getLatestDeliveryReview(ready.id);
  assert.match(stored?.diffText ?? "", /changed/);
  assert.equal(stored?.taskId, ready.id);
});

test("accept delivery runs the configured check command", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Generated evidence",
    checkCommand: "printf generated > generated.txt",
  });
  const ready = await service.confirmCtxInit(task.id);

  const review = await service.runDeliveryReview(ready.id);
  assert.equal(review.check.ran, false);
  assert.equal(review.changedFiles.some((file) => file.path === "generated.txt"), false);

  const receipt = await service.acceptDelivery(ready.id);
  assert.equal(receipt.checkExitCode, 0);
  assert.equal(fs.existsSync(path.join(ready.worktreePath, "generated.txt")), true);
});

test("concurrent acceptDelivery does not fail with diffText error when another task is accepted during check", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);

  const taskA = await service.createTask({
    repoId: preflight.repoId,
    title: "Task A",
    checkCommand: "node -e 'setTimeout(() => {}, 150)'",
  });
  const readyA = await service.confirmCtxInit(taskA.id);
  writeFileSync(path.join(readyA.worktreePath, "a.txt"), "a\n");
  await service.runDeliveryReview(readyA.id);

  const taskB = await service.createTask({
    repoId: preflight.repoId,
    title: "Task B",
    checkCommand: "true",
  });
  const readyB = await service.confirmCtxInit(taskB.id);
  writeFileSync(path.join(readyB.worktreePath, "b.txt"), "b\n");
  await service.runDeliveryReview(readyB.id);

  // Accept task A (whose check runs for 150ms) and task B concurrently.
  const acceptA = service.acceptDelivery(readyA.id);
  // Give task A a few ms to start its check and load its snapshot baseline:
  await new Promise((resolve) => setTimeout(resolve, 30));
  const acceptB = service.acceptDelivery(readyB.id);

  const [receiptA, receiptB] = await Promise.all([acceptA, acceptB]);
  assert.equal(receiptA.finalDecision, "accepted");
  assert.equal(receiptB.finalDecision, "accepted");
  assert.equal((await service.getTask(readyA.id)).status, "accepted");
  assert.equal((await service.getTask(readyB.id)).status, "accepted");
});

test("delivery content fingerprints normalize renames and retain file type, mode, deletion and binary boundaries", async () => {
  const repo = makeRepo();
  const base = git(repo, "rev-parse", "HEAD").trim();
  fs.renameSync(path.join(repo, "README.md"), path.join(repo, "renamed.md"));
  writeFileSync(path.join(repo, "new.bin"), Buffer.from([0, 255, 1]));
  const reviewed = await computeDeliveryContentFingerprint(repo, base);
  git(repo, "add", ".");
  assert.equal(await computeDeliveryContentFingerprint(repo, base), reviewed);

  writeFileSync(path.join(repo, "new.bin"), Buffer.from([0, 255, 2]));
  assert.notEqual(await computeDeliveryContentFingerprint(repo, base), reviewed);
  writeFileSync(path.join(repo, "new.bin"), Buffer.from([0, 255, 1]));
  fs.chmodSync(path.join(repo, "renamed.md"), 0o755);
  assert.notEqual(await computeDeliveryContentFingerprint(repo, base), reviewed);
  fs.chmodSync(path.join(repo, "renamed.md"), 0o644);
  fs.unlinkSync(path.join(repo, "renamed.md"));
  assert.notEqual(await computeDeliveryContentFingerprint(repo, base), reviewed);

  fs.symlinkSync("new.bin", path.join(repo, "renamed.md"));
  const link = await computeDeliveryContentFingerprint(repo, base);
  fs.unlinkSync(path.join(repo, "renamed.md"));
  writeFileSync(path.join(repo, "renamed.md"), "new.bin");
  assert.notEqual(await computeDeliveryContentFingerprint(repo, base), link);
});

for (const action of ["stage", "commit", "amend"] as const) {
  test(`delivery acceptance continues after ${action} without changing reviewed content`, async () => {
    const repo = makeRepo();
    const service = makeService();
    const preflight = await service.selectRepository(repo);
    const task = await service.createTask({ repoId: preflight.repoId, title: "Commit reviewed work", checkCommand: "printf checked" });
    const ready = await service.confirmCtxInit(task.id);
    writeFileSync(path.join(ready.worktreePath, "README.md"), "# updated\n");
    writeFileSync(path.join(ready.worktreePath, "new.bin"), Buffer.from([0, 255, 1]));
    const review = await service.runDeliveryReview(ready.id);
    await service.recordProvisionalDecision(ready.id, "deliver");

    git(ready.worktreePath, "add", ".");
    if (action !== "stage") {
      git(ready.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit",
        ...(action === "amend" ? ["--amend"] : []), "-m", "Reviewed work");
    }

    const receipt = await service.acceptDelivery(ready.id);
    assert.equal(receipt.finalDecision, "accepted");
    assert.equal(receipt.checkExitCode, 0);
    assert.equal(receipt.provisionalDecision, "deliver");
    assert.notEqual(receipt.worktreeFingerprint, review.worktreeFingerprint);
    assert.equal(receipt.changedFiles.find((file) => file.path === "new.bin")?.tracked, true);
    assert.equal((await service.getTask(ready.id)).status, "accepted");
  });
}

test("delivery acceptance rejects content edited and committed after review", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Changed commit", checkCommand: "printf ok" });
  const ready = await service.confirmCtxInit(task.id);
  writeFileSync(path.join(ready.worktreePath, "README.md"), "# reviewed\n");
  await service.runDeliveryReview(ready.id);
  writeFileSync(path.join(ready.worktreePath, "README.md"), "# unreviewed\n");
  git(ready.worktreePath, "add", ".");
  git(ready.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "Unreviewed edit");

  await assert.rejects(() => service.acceptDelivery(ready.id, { skipCheck: true }), /changed after the last delivery review/i);
  assert.equal((await service.getTask(ready.id)).status, "delivery_review");
});

test("delivery acceptance rejects changes made after the reviewed worktree fingerprint", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Late change", checkCommand: "printf ok" });
  const ready = await service.confirmCtxInit(task.id);
  await service.runDeliveryReview(ready.id);
  await service.recordProvisionalDecision(ready.id, "deliver");
  writeFileSync(path.join(ready.worktreePath, "late.txt"), "late\n");

  await assert.rejects(() => service.acceptDelivery(ready.id), /changed after the last delivery review/i);
});

test("skipCheck still cannot bypass ctx errors or a dirty fingerprint", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const dirty = await service.createTask({ repoId: preflight.repoId, title: "Late change", checkCommand: "exit 7" });
  const dirtyReady = await service.confirmCtxInit(dirty.id);
  await service.runDeliveryReview(dirtyReady.id);
  writeFileSync(path.join(dirtyReady.worktreePath, "late.txt"), "late\n");

  await assert.rejects(() => service.acceptDelivery(dirtyReady.id, { skipCheck: true }), /changed after the last delivery review/i);

  const badCtx = await service.createTask({ repoId: preflight.repoId, title: "Bad ctx", checkCommand: "exit 7" });
  const badCtxReady = await service.confirmCtxInit(badCtx.id);
  fs.mkdirSync(path.join(badCtxReady.worktreePath, ".ctx", "claims"), { recursive: true });
  writeFileSync(path.join(badCtxReady.worktreePath, ".ctx", "claims", "bad.json"), "{}\n");
  await service.runDeliveryReview(badCtxReady.id);
  await assert.rejects(() => service.acceptDelivery(badCtxReady.id, { skipCheck: true }), /ctx error/);
});

test("skipCheck: true bypasses failing check command and executes configured merge script (escape hatch A)", async () => {
  const repo = makeRepo();
  const scriptDir = mkdtempSync(path.join(os.tmpdir(), "ctx-test-merge-"));
  const mergeScriptPath = path.join(scriptDir, "merge-test.sh");
  writeFileSync(mergeScriptPath, '#!/bin/sh\nprintf "merge script ran\\n" > "$CTX_WORKTREE/merge-proof.txt"\nexit 0\n', { mode: 0o755 });
  fs.chmodSync(mergeScriptPath, 0o755);

  const service = makeService(undefined, { mergeAndAcceptScriptPath: mergeScriptPath });
  const preflight = await service.selectRepository(repo);
  const command = 'exit 1 &&\n"${CTX_MERGE_AND_ACCEPT}" --merge';
  await service.updateProjectAcceptCheck(preflight.repoId, command);

  const task = await service.createTask({ repoId: preflight.repoId, title: "Skip check merge", checkCommand: "" });
  const ready = await service.confirmCtxInit(task.id);
  await service.runDeliveryReview(ready.id);

  // Normal accept fails because check command (exit 1) fails.
  await assert.rejects(() => service.acceptDelivery(ready.id), /exited 1/);

  // Escape hatch A: skipCheck = true skips exit 1, but executes the merge script!
  const receipt = await service.acceptDelivery(ready.id, { skipCheck: true });
  assert.equal(receipt.finalDecision, "accepted");
  assert.equal(receipt.checkSkipped, true);
  assert.equal(receipt.mergeSkipped, undefined);
  assert.equal(receipt.checkCommand, '"${CTX_MERGE_AND_ACCEPT}" --merge');
  assert.equal(fs.existsSync(path.join(ready.worktreePath, "merge-proof.txt")), true);
});

test("skipMerge: true skips the merge script while accepting delivery and marks mergeSkipped (escape hatch B)", async () => {
  const repo = makeRepo();
  const scriptDir = mkdtempSync(path.join(os.tmpdir(), "ctx-test-merge-"));
  const mergeScriptPath = path.join(scriptDir, "merge-failing.sh");
  // Merge script would fail if executed
  writeFileSync(mergeScriptPath, '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.chmodSync(mergeScriptPath, 0o755);

  const service = makeService(undefined, { mergeAndAcceptScriptPath: mergeScriptPath });
  const preflight = await service.selectRepository(repo);
  const command = 'printf "check passed\\n" &&\n"${CTX_MERGE_AND_ACCEPT}" --merge';
  await service.updateProjectAcceptCheck(preflight.repoId, command);

  const task = await service.createTask({ repoId: preflight.repoId, title: "Skip merge task", checkCommand: "" });
  const ready = await service.confirmCtxInit(task.id);
  await service.runDeliveryReview(ready.id);

  // Normal accept would run merge script and fail with exit 99.
  await assert.rejects(() => service.acceptDelivery(ready.id), /exited 99/);

  // Escape hatch B: skipMerge = true runs the check command but omits the merge script.
  const receipt = await service.acceptDelivery(ready.id, { skipMerge: true });
  assert.equal(receipt.finalDecision, "accepted");
  assert.equal(receipt.mergeSkipped, true);
  assert.equal(receipt.checkCommand, 'printf "check passed\\n"');
  assert.equal(receipt.checkExitCode, 0);
});

test("skipCheck: true and skipMerge: true bypasses both commands cleanly", async () => {
  const repo = makeRepo();
  const scriptDir = mkdtempSync(path.join(os.tmpdir(), "ctx-test-merge-"));
  const mergeScriptPath = path.join(scriptDir, "merge-failing.sh");
  writeFileSync(mergeScriptPath, '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.chmodSync(mergeScriptPath, 0o755);

  const service = makeService(undefined, { mergeAndAcceptScriptPath: mergeScriptPath });
  const preflight = await service.selectRepository(repo);
  const command = 'exit 1 &&\n"${CTX_MERGE_AND_ACCEPT}" --merge';
  await service.updateProjectAcceptCheck(preflight.repoId, command);

  const task = await service.createTask({ repoId: preflight.repoId, title: "Skip both task", checkCommand: "" });
  const ready = await service.confirmCtxInit(task.id);
  await service.runDeliveryReview(ready.id);

  const receipt = await service.acceptDelivery(ready.id, { skipCheck: true, skipMerge: true });
  assert.equal(receipt.finalDecision, "accepted");
  assert.equal(receipt.checkSkipped, true);
  assert.equal(receipt.mergeSkipped, true);
  assert.equal(receipt.checkExitCode, 0);
});

test("delivery review blocks acceptance when ctx graph has diagnostics errors", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Bad ctx graph", checkCommand: "printf ok" });
  const ready = await service.confirmCtxInit(task.id);
  fs.mkdirSync(path.join(ready.worktreePath, ".ctx", "claims"), { recursive: true });
  writeFileSync(path.join(ready.worktreePath, ".ctx", "claims", "bad.json"), "{}\n");

  let review = await service.runDeliveryReview(ready.id);
  review = await service.recordProvisionalDecision(ready.id, "deliver");

  assert.equal(review.impacts.length, 0);
  assert.equal(review.canAccept, false);
  assert.equal(review.ctxDiagnostics.some((diagnostic) => diagnostic.level === "error"), true);
  assert.match(review.acceptBlockers.join(" "), /ctx error/);
  await assert.rejects(() => service.acceptDelivery(ready.id), /ctx error/);
});

test("accept delivery times out and gates a hung check command", async () => {
  const repo = makeRepo();
  const service = makeService(undefined, { checkTimeoutMs: 50 });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Hung check",
    checkCommand: `${process.execPath} -e "setTimeout(() => {}, 5000)"`,
  });
  const ready = await service.confirmCtxInit(task.id);

  const review = await service.runDeliveryReview(ready.id);
  assert.equal(review.check.ran, false);
  assert.equal(review.canAccept, true);

  await assert.rejects(() => service.acceptDelivery(ready.id), /timed out|exited 124/);
  const failed = await service.getLatestDeliveryReview(ready.id);
  assert.equal(failed?.check.timedOut, true);
  assert.equal(failed?.check.ran, true);
  assert.equal((await service.getTask(ready.id)).status, "delivery_review");
});

test("stopping an in-flight acceptance check fails delivery and keeps review", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Stop check",
    checkCommand: `${process.execPath} -e "process.stdout.write('hi\\n'); setTimeout(() => {}, 30000)"`,
  });
  const ready = await service.confirmCtxInit(task.id);
  await service.runDeliveryReview(ready.id);
  const abort = new AbortController();
  const pending = service.acceptDelivery(ready.id, {
    signal: abort.signal,
    onCheckEvent: (event) => {
      if (event.kind === "output") abort.abort();
    },
  });

  await assert.rejects(() => pending, /stopped/);
  const failed = await service.getLatestDeliveryReview(ready.id);
  assert.equal(failed?.check.stopped, true);
  assert.equal(failed?.check.ran, true);
  assert.notEqual(failed?.check.exitCode, 0);
  assert.match(failed?.check.stderr ?? "", /stopped by the user/);
  assert.equal(failed?.acceptBlockers.some((blocker) => /stopped/.test(blocker)), true);
  assert.equal((await service.getTask(ready.id)).status, "delivery_review");
});

test("blocking ctx impact prevents delivery until an explicit verify creates a receipt", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Impact review", checkCommand: "printf ok" });
  const ready = await service.confirmCtxInit(task.id);
  const claim: ContextClaim = {
    schema_version: 1,
    id: "delivery.blocking",
    type: "constraint",
    lifecycle: "active",
    policy: "blocking",
    claim: "README must keep the original heading.",
    why: "The heading is the delivery evidence for this smoke.",
    anchors: [{ kind: "file", path: "README.md", watch: "lines", line_start: 1, line_end: 1 }],
    edges: [],
  };
  addClaimObject(ready.worktreePath, claim);
  verifyClaims(ready.worktreePath, [claim.id]);
  writeFileSync(path.join(ready.worktreePath, "README.md"), "# changed\n");

  let review = await service.runDeliveryReview(ready.id);

  assert.equal(review.check.exitCode, 0);
  assert.equal(review.canAccept, false);
  assert.equal(review.impacts.some((impact) => impact.claimId === claim.id && impact.policy === "blocking"), true);
  review = await service.recordProvisionalDecision(ready.id, "send_back");
  await assert.rejects(() => service.acceptDelivery(ready.id), /blocking ctx impact/);

  review = await service.verifyImpactedClaim(ready.id, claim.id);
  assert.equal(review.impacts.length, 0);
  const receipt = await service.acceptDelivery(ready.id);

  assert.equal(receipt.finalDecision, "accepted");
  assert.equal(receipt.resolutions.length, 1);
  assert.equal(receipt.resolutions[0]?.claimId, claim.id);
  assert.equal(receipt.resolutions[0]?.before.policy, "blocking");
  assert.equal(receipt.taskId, ready.id);
  assert.equal(receipt.checkExitCode, 0);
  assert.equal((await service.getTask(ready.id)).status, "accepted");
});

test("renames a task title and refuses empty names", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Original title" });
  const renamed = await service.setTaskTitle(task.id, "  Fix sidebar  buttons  ");
  assert.equal(renamed.title, "Fix sidebar buttons");
  assert.equal(renamed.initialMessage, "Original title");
  assert.equal((await service.getTask(task.id)).title, "Fix sidebar buttons");
  assert.equal((await service.getTask(task.id)).initialMessage, "Original title");
  await assert.rejects(() => service.setTaskTitle(task.id, "   "), /Task title is required/);
});

test("setTaskTitle persists label when provided and keeps existing label when omitted", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Original title" });
  assert.equal(task.label, undefined);

  // Set title with label
  const withLabel = await service.setTaskTitle(task.id, "Feature work", "feat");
  assert.equal(withLabel.title, "Feature work");
  assert.equal(withLabel.label, "feat");
  assert.equal((await service.getTask(task.id)).label, "feat");

  // Human title-only rename (omits label) keeps existing label
  const humanRename = await service.setTaskTitle(task.id, "Polished feature work");
  assert.equal(humanRename.title, "Polished feature work");
  assert.equal(humanRename.label, "feat");
  assert.equal((await service.getTask(task.id)).label, "feat");

  // Change label to bug
  const updatedLabel = await service.setTaskTitle(task.id, "Bug fix work", "bug");
  assert.equal(updatedLabel.title, "Bug fix work");
  assert.equal(updatedLabel.label, "bug");
  assert.equal((await service.getTask(task.id)).label, "bug");
});

test("setTaskPinned records and clears the pin timestamp and persists it", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Pin me" });
  assert.equal(task.pinnedAt, undefined);

  const pinned = await service.setTaskPinned(task.id, true);
  assert.equal(typeof pinned.pinnedAt, "string");
  assert.equal((await service.getTask(task.id)).pinnedAt, pinned.pinnedAt);

  const unpinned = await service.setTaskPinned(task.id, false);
  assert.equal(unpinned.pinnedAt, undefined);
  assert.equal((await service.getTask(task.id)).pinnedAt, undefined);

  await assert.rejects(() => service.setTaskPinned("missing-task", true), /Unknown task/);
});

test("setTaskInitialMessage updates initialMessage for ready_to_run unstarted tasks and rejects after start", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Original title" });
  const updated = await service.setTaskInitialMessage(task.id, "  New initial message  ");
  assert.equal(updated.initialMessage, "New initial message");
  assert.equal(updated.title, "Original title");
  assert.equal((await service.getTask(task.id)).initialMessage, "New initial message");
  await assert.rejects(() => service.setTaskInitialMessage(task.id, "   "), /Task initial message is required/);

  // Rejects when not ready_to_run
  await service.setTaskStatus(task.id, "running");
  await assert.rejects(() => service.setTaskInitialMessage(task.id, "Changed"), /before the task has started/);

  // Serialize a last edit with the Agent snapshot captured by the first start.
  await service.setTaskStatus(task.id, "ready_to_run");
  let messageAtStart: string | undefined;
  const editing = service.setTaskInitialMessage(task.id, "Final instructions before start");
  const starting = service.getStateStore().update((state) => {
    messageAtStart = state.tasks[task.id]!.initialMessage;
    state.tasks[task.id] = {
      ...state.tasks[task.id]!,
      status: "ready_to_run",
      agentSnapshot: {
        agentId: "agent_generalist",
        name: "Generalist",
        instructions: "",
        outputContract: "",
        workspaceMode: "read_write",
        accessCeiling: "full",
        continuity: [],
        capturedAt: "2026-08-23T12:00:00.000Z",
      },
    };
  });
  await Promise.all([editing, starting]);
  assert.equal(messageAtStart, "Final instructions before start");
  await assert.rejects(() => service.setTaskInitialMessage(task.id, "Changed after start"), /before the task has started/);
  assert.equal((await service.getTask(task.id)).initialMessage, "Final instructions before start");
});

test("captures the original title as the first message when renaming a legacy task", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Original request" });
  const state = await service.getStateStore().read();
  delete state.tasks[task.id]?.initialMessage;
  await service.getStateStore().commit(state);

  const renamed = await service.setTaskTitle(task.id, "Short title");

  assert.equal(renamed.title, "Short title");
  assert.equal(renamed.initialMessage, "Original request");
});

test("removes a saved project from the sidebar without deleting the repo", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  await service.createTask({ repoId: preflight.repoId, title: "Keep the worktree" });
  await service.removeProject(preflight.repoId);
  assert.equal((await service.listProjects()).length, 0);
  assert.equal((await service.listTasks()).length, 1);
  assert.equal(fs.existsSync(repo), true);
});

test("provisions a pinned inbox for tasks that do not belong to a project", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const inbox = await service.ensureInboxProject();

  assert.equal(inbox.kind, "inbox");
  assert.equal(inbox.name, "Inbox");
  assert.equal(inbox.canCreateTask, true);
  assert.notEqual(inbox.repoId, preflight.repoId);

  const projects = await service.listProjects();
  assert.equal(projects[0]?.repoId, inbox.repoId);
  assert.equal(projects[1]?.repoId, preflight.repoId);
  assert.equal((await service.ensureInboxProject()).repoId, inbox.repoId);

  const task = await service.createTask({ repoId: inbox.repoId, title: "Scratch reminder" });
  assert.equal(task.repoId, inbox.repoId);
  assert.equal(task.placement, "isolated");
  assert.equal(fs.existsSync(task.worktreePath), true);

  await assert.rejects(
    () => service.createTask({ repoId: inbox.repoId, title: "On inbox checkout", placement: "primary" }),
    /Inbox tasks cannot use the project checkout/,
  );
  await assert.rejects(() => service.removeProject(inbox.repoId), /Inbox cannot be removed/);

  writeFileSync(path.join(inbox.repoRoot, "note.md"), "scratch\n");
  const dirty = await service.refreshRepository(inbox.repoId);
  assert.equal(dirty.dirty, true);
  assert.equal(dirty.canCreateTask, true);
  assert.equal(dirty.kind, "inbox");
  const second = await service.createTask({ repoId: inbox.repoId, title: "Another scratch" });
  assert.equal(second.repoId, inbox.repoId);
});

test("project and worktree context stay editable while a task is running", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Worktree claims", checkCommand: "" });

  await service.setTaskStatus(task.id, "running");

  // getTaskContext works on worktree
  const initialContext = await service.getTaskContext(task.id);
  assert.equal(initialContext.nodes.length, 0);

  // saveTaskClaim works on worktree
  await service.saveTaskClaim(task.id, {
    id: "task.claim-one",
    claim: "Claim in worktree",
    type: "architecture_fact",
    lifecycle: "active",
    policy: "advisory",
    why: "Evidence in worktree",
    owner: null,
    anchors: [{ path: "README.md", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [],
    tags: ["worktree"],
  });

  const updatedContext = await service.getTaskContext(task.id);
  assert.equal(updatedContext.nodes.length, 1);
  assert.equal(updatedContext.nodes[0]?.id, "task.claim-one");

  // verifyTaskClaim works on worktree
  const verified = await service.verifyTaskClaim(task.id, "task.claim-one");
  assert.deepEqual(verified, ["task.claim-one"]);

  // deleteTaskClaim works on worktree
  await service.deleteTaskClaim(task.id, "task.claim-one");
  const clearedContext = await service.getTaskContext(task.id);
  assert.equal(clearedContext.nodes.length, 0);

  const createdRoot = await service.saveProjectClaim(preflight.repoId, null, null, {
    id: "project.claim-one",
    claim: "Claim in the primary checkout",
    type: "decision",
    lifecycle: "active",
    policy: "advisory",
    why: "The human can reorganize Context during a task",
    owner: null,
    anchors: [{ path: "README.md", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [],
    tags: [],
  });
  const rootNode = createdRoot.nodes.find((node) => node.id === "project.claim-one");
  assert.ok(rootNode);
  assert.equal((await service.getTaskContext(task.id)).nodes.length, 0);

  const editedRoot = await service.saveProjectClaim(preflight.repoId, rootNode.id, rootNode.fileHash, {
    ...rootNode,
    claim: "Edited in the primary checkout while the task is running",
  });
  assert.equal(editedRoot.nodes[0]?.claim, "Edited in the primary checkout while the task is running");
  const editedNode = editedRoot.nodes[0]!;
  await service.verifyProjectClaim(preflight.repoId, editedNode.id);
  const deletedRoot = await service.deleteProjectClaim(preflight.repoId, editedNode.id, editedNode.fileHash);
  assert.equal(deletedRoot.nodes.length, 0);
});

test("deleteTask removes an unstarted queued todo task and cleans up worktree and state", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Todo to delete", checkCommand: "" });

  assert.equal(task.status, "ready_to_run");
  assert.equal(fs.existsSync(task.worktreePath), true);

  const deleted = await service.deleteTask(task.id);
  assert.equal(deleted.id, task.id);
  assert.equal(deleted.title, "Todo to delete");

  // Task is no longer in state
  await assert.rejects(() => service.getTask(task.id), /Unknown task/);
  const remaining = await service.listTasks();
  assert.equal(remaining.some((t) => t.id === task.id), false);

  // Worktree path is cleaned up
  assert.equal(fs.existsSync(task.worktreePath), false);

  // Git branch was deleted
  const branches = git(repo, "branch", "--list", task.branchName ?? "");
  assert.equal(branches.trim(), "");
});

test("deleteTask removes a primary placement task without deleting repoRoot", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Primary todo to delete",
    placement: "primary",
  });

  assert.equal(task.status, "ready_to_run");
  assert.equal(task.placement, "primary");
  assert.equal(fs.existsSync(repo), true);

  await service.deleteTask(task.id);
  await assert.rejects(() => service.getTask(task.id), /Unknown task/);

  // Primary repo directory still exists!
  assert.equal(fs.existsSync(repo), true);
  assert.equal(fs.existsSync(path.join(repo, "README.md")), true);
});

test("deleteTask rejects deleting tasks with non-ready_to_run status or started tasks", async () => {
  const repo = makeRepo();
  initializeCtx(repo);
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({ repoId: preflight.repoId, title: "Running task" });

  await service.setTaskStatus(task.id, "running");
  await assert.rejects(() => service.deleteTask(task.id), /Only queued todo tasks \(ready_to_run\) can be deleted; found running/);

  await service.setTaskStatus(task.id, "needs_attention");
  await assert.rejects(() => service.deleteTask(task.id), /Only queued todo tasks \(ready_to_run\) can be deleted; found needs_attention/);

  // Task with agentSnapshot !== null cannot be deleted even if status were ready_to_run
  const store = service.getStateStore();
  await store.update((state) => {
    state.tasks[task.id] = {
      ...state.tasks[task.id]!,
      status: "ready_to_run",
      agentSnapshot: {
        agentId: "agent_generalist",
        name: "Generalist",
        instructions: "",
        outputContract: "",
        workspaceMode: "read_write",
        accessCeiling: "full",
        continuity: [],
        capturedAt: new Date().toISOString(),
      },
    };
  });
  await assert.rejects(() => service.deleteTask(task.id), /Task has already started and cannot be deleted/);
});

test("createProject initializes a directory with git, readme, gitignore, and initial commit ready for tasks", async () => {
  const tempParent = mkdtempSync(path.join(os.tmpdir(), "ctx-create-parent-"));
  const service = makeService();

  const preflight = await service.createProject({
    name: "cool-project",
    parentPath: tempParent,
    initGit: true,
  });

  assert.equal(preflight.name, "cool-project");
  assert.equal(preflight.dirty, false);
  assert.equal(preflight.hasCommit, true);
  assert.equal(preflight.canCreateTask, true);
  assert.equal(preflight.ctxStatus, "uninitialized");

  const projectDir = path.join(tempParent, "cool-project");
  assert.equal(fs.existsSync(path.join(projectDir, "README.md")), true);
  assert.equal(fs.existsSync(path.join(projectDir, ".gitignore")), true);

  // Ready to create a task immediately
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "First task in new project",
  });
  assert.equal(task.title, "First task in new project");
  assert.equal(task.status, "ready_to_run");
});

test("createProject rejects invalid names and non-empty existing directories", async () => {
  const tempParent = mkdtempSync(path.join(os.tmpdir(), "ctx-create-parent-"));
  const service = makeService();

  await assert.rejects(
    () => service.createProject({ name: "   ", parentPath: tempParent }),
    /Project name is required/,
  );
  await assert.rejects(
    () => service.createProject({ name: "foo/bar", parentPath: tempParent }),
    /invalid characters/,
  );
  await assert.rejects(
    () => service.createProject({ name: "..", parentPath: tempParent }),
    /invalid characters/,
  );

  const existingDir = path.join(tempParent, "occupied");
  fs.mkdirSync(existingDir);
  fs.writeFileSync(path.join(existingDir, "file.txt"), "hello");
  await assert.rejects(
    () => service.createProject({ name: "occupied", parentPath: tempParent }),
    /already exists and is not empty/,
  );
});

test("initGitRepository initializes git in a non-git directory and creates initial commit", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "ctx-non-git-"));
  fs.writeFileSync(path.join(tempDir, "index.js"), "console.log('hi');");
  const service = makeService();

  assert.equal(await service.isGitRepository(tempDir), false);

  const preflight = await service.initGitRepository(tempDir);
  assert.equal(preflight.hasCommit, true);
  assert.equal(preflight.canCreateTask, true);
  assert.equal(await service.isGitRepository(tempDir), true);
});

test("createInitialCommit creates baseline commit for an empty git repo with 0 commits", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "ctx-empty-git-"));
  git(tempDir, "init");
  const service = makeService();

  // Inspect preflight directly without selectRepository since selectRepository requires a valid HEAD
  const repoId = `repo_${path.basename(tempDir)}`;
  const store = service.getStateStore();
  await store.update((state) => {
    state.repos[repoId] = {
      id: repoId,
      repoRoot: fs.realpathSync(tempDir),
      name: path.basename(tempDir),
      kind: "repo",
      createdAt: "2026-08-23T12:00:00.000Z",
      updatedAt: "2026-08-23T12:00:00.000Z",
      lastPreflight: {
        repoId,
        repoRoot: fs.realpathSync(tempDir),
        name: path.basename(tempDir),
        kind: "repo",
        branch: "master",
        head: null,
        hasCommit: false,
        dirty: false,
        dirtySummary: [],
        ctxStatus: "uninitialized",
        ctxSummary: "ctx is not initialized.",
        canCreateTask: false,
        canStartKickoff: false,
        issue: "Repository must have at least one commit before creating a task.",
        checkedAt: "2026-08-23T12:00:00.000Z",
      },
    };
  });

  const updated = await service.createInitialCommit(repoId);
  assert.equal(updated.hasCommit, true);
  assert.equal(updated.canCreateTask, true);
  assert.equal(updated.issue, null);
});

test("getDefaultProjectParent returns parent of most recent project or fallback", async () => {
  const tempParent = mkdtempSync(path.join(os.tmpdir(), "ctx-parent-test-"));
  const repo = path.join(tempParent, "my-repo");
  fs.mkdirSync(repo);
  git(repo, "init");
  fs.writeFileSync(path.join(repo, "README.md"), "# my-repo\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");

  const service = makeService();
  await service.selectRepository(repo);

  const defaultParent = await service.getDefaultProjectParent();
  assert.equal(defaultParent, fs.realpathSync(tempParent));
});

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function gitStatus(repo: string): string {
  return git(repo, "status", "--porcelain=v1");
}

function initializeCtx(repo: string): void {
  execFileSync(process.execPath, [path.join(process.cwd(), "dist/cli.js"), "init"], {
    cwd: repo,
    stdio: "ignore",
  });
  git(repo, "add", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init ctx");
}

function validDraft(source: string): CandidateDraft {
  return {
    claim: "Claims must not be auto-verified.",
    why: "The project treats verification as a human review action.",
    risk: "Blind verification hides stale context.",
    type: "constraint",
    policy: "advisory",
    evidence: {
      path: "AGENTS.md",
      lineStart: 2,
      lineEnd: 2,
      quote: "Never auto-verify claims.",
      fileSha256: sha256Text(source),
    },
  };
}

function deterministicIdsForOwnership(): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `owner${counter}`;
  };
}
