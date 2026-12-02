import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject } from "../../src/core.js";
import { deskTaskId, MANAGER_AGENT_ID, type OpenCodeModelRef, type RuntimeTarget } from "../shared/ipc.js";
import type { AgentRuntimeFactory, AgentRuntimeService } from "./agent-runtime.js";
import { type OpenCodeServiceEvent, type StartOptions } from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import { TaskRunService } from "./run-service.js";

class FakeOpenCodeRun {
  starts: StartOptions[] = [];
  prompts: Array<{ sessionId: string; prompt: string; system?: string }> = [];
  sessions: string[] = [];
  resumes: string[] = [];
  promptHook: ((sessionId: string, prompt: string) => void | Promise<void>) | null = null;
  resumeSession?: (sessionId: string) => Promise<void>;
  private listeners = new Set<(event: OpenCodeServiceEvent) => void>();
  private sessionCount = 0;

  subscribe(listener: (event: OpenCodeServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(options: StartOptions): Promise<void> {
    this.starts.push(options);
  }

  async createSession(): Promise<string> {
    this.sessionCount += 1;
    const sessionId = `session-desk-${this.sessionCount}`;
    this.sessions.push(sessionId);
    return sessionId;
  }

  async prompt(sessionId: string, prompt: string, system?: string, _model?: OpenCodeModelRef): Promise<void> {
    this.prompts.push({ sessionId, prompt, ...(system ? { system } : {}) });
    await this.promptHook?.(sessionId, prompt);
  }

  async abort(): Promise<boolean> {
    return true;
  }

  async stop(): Promise<void> {}

  emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

const DEFAULT_TARGET: RuntimeTarget = {
  runtimeId: "opencode",
  profileId: null,
  model: null,
  reasoningEffort: null,
};

const OMP_TARGET: RuntimeTarget = {
  runtimeId: "omp",
  profileId: null,
  model: { providerId: "google", modelId: "composer-2.5-fast" },
  reasoningEffort: null,
};

test("floor desk talks to Manager without creating a brick or worktree", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  const first = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "What's stuck on the floor?",
    runtimeTarget: DEFAULT_TARGET,
  });

  const deskId = deskTaskId(preflight.repoId);
  assert.equal(first.taskId, deskId);
  assert.equal(first.agent.agentId, MANAGER_AGENT_ID);
  assert.equal(first.agent.workspaceMode, "read_write");
  assert.equal(fake.starts.length, 1);
  assert.equal(fake.starts[0]?.cwd, preflight.repoRoot);
  assert.equal(fake.starts[0]?.workspaceMode, "read_write");
  assert.equal(fake.starts[0]?.cwd === (await projectService.listTasks())[0]?.worktreePath, false);
  assert.equal((await projectService.listTasks()).length, 0);
  assert.deepEqual((await runService.listTaskFloorRuns(preflight.repoId)).map((run) => run.id), []);
  assert.match(fake.prompts[0]?.system ?? "", /project's Manager/);
  assert.match(fake.prompts[0]?.system ?? "", /Manage for project outcomes, not for the task board/);
  assert.match(fake.prompts[0]?.prompt ?? "", /What's stuck on the floor\?/);
  assert.doesNotMatch(fake.prompts[0]?.prompt ?? "", /rename_task/);
  assert.equal(await fake.starts[0]?.toolSession?.invoke("inspect_floor", {}), "No open tasks in this project.");

  const follow = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Keep watching.",
  });
  assert.equal(follow.id, first.id);
  assert.equal(fake.sessions.length, 1);
  assert.equal(runService.listLiveSessions().sessions.length, 1);

  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(() => fake.prompts.length >= 2);
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal((await runService.listTaskAgentRuns(deskId)).at(-1)?.id, first.id);

  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  // The desk keeps its live session after an idle reply: the next message
  // continues the same conversation instead of starting a fresh session.
  assert.equal(runService.listLiveSessions().sessions.length, 1);

  const second = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Anything new?",
    runtimeTarget: DEFAULT_TARGET,
  });
  assert.equal(second.id, first.id);
  assert.equal(fake.sessions.length, 1);
  assert.equal(fake.starts.length, 1);
  assert.equal(fake.starts[0]?.cwd, preflight.repoRoot);
  assert.equal((await projectService.listTasks()).length, 0);

  const created = await fake.starts[0]?.toolSession?.invoke("create_task", { title: "Docs pass" });
  assert.match(created ?? "", /Created task Docs pass/);
  const tasks = await projectService.listTasks();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.title, "Docs pass");
  assert.notEqual(tasks[0]?.id, deskId);
  assert.notEqual(tasks[0]?.ownerAgentId, MANAGER_AGENT_ID);
  assert.ok(tasks[0]?.worktreePath);
  assert.notEqual(tasks[0]?.worktreePath, preflight.repoRoot);
  const constructionRuns = await runService.listTaskAgentRuns(tasks[0]!.id);
  assert.notEqual(constructionRuns.at(-1)?.agent.agentId, MANAGER_AGENT_ID);
  assert.notEqual(constructionRuns.at(-1)?.agent.workspaceMode, "read_only");
  const floor = await runService.listTaskFloorRuns(preflight.repoId);
  assert.equal(floor.some((run) => run.taskId === tasks[0]?.id), true);
  assert.equal(floor.some((run) => run.taskId === deskId), false);

  const redirected = await fake.starts[0]?.toolSession?.invoke("create_task", {
    title: "Manager owned",
    ownerId: MANAGER_AGENT_ID,
  });
  assert.match(redirected ?? "", /Manager cannot own construction work/);
  assert.match(redirected ?? "", /project default owner/);
  const redirectedTask = (await projectService.listTasks()).find((task) => task.title === "Manager owned");
  assert.ok(redirectedTask);
  assert.notEqual(redirectedTask.ownerAgentId, MANAGER_AGENT_ID);

  const inspect = fake.starts[0]?.toolSession?.invoke("inspect_task", { taskId: deskId });
  assert.ok(inspect);
  await assert.rejects(inspect, /Desk is not a construction task/);

  // A desk session can queue a Todo, update its owner, and start it later.
  const queued = await fake.starts[0]?.toolSession?.invoke("create_task", { title: "Queued docs pass", autostart: false });
  assert.match(queued ?? "", /without starting it/);
  const queuedTask = (await projectService.listTasks()).find((task) => task.title === "Queued docs pass");
  assert.ok(queuedTask);
  assert.equal(queuedTask.status, "ready_to_run");

  // Reassigning to Manager from desk redirects to defaultOwner with a warning note.
  const deskSession = fake.starts[0]?.toolSession;
  assert.ok(deskSession);
  const reassignedManager = await deskSession.invoke("update_task_owner", {
    taskId: queuedTask.id,
    ownerId: MANAGER_AGENT_ID,
  });
  assert.match(reassignedManager ?? "", /Manager cannot own construction work/);
  assert.match(reassignedManager ?? "", /project default owner/);
  const afterManager = await projectService.getTask(queuedTask.id);
  assert.notEqual(afterManager.ownerAgentId, MANAGER_AGENT_ID);

  // Desk target is rejected.
  await assert.rejects(deskSession.invoke("update_task_owner", { taskId: deskId, ownerId: "agent_generalist" }), /Desk is not a construction task/);

  // Reassign to agent_generalist explicitly and start.
  await deskSession.invoke("update_task_owner", { taskId: queuedTask.id, ownerId: "agent_generalist" });
  assert.equal((await projectService.getTask(queuedTask.id)).ownerAgentId, "agent_generalist");

  const started = await deskSession.invoke("start_task", { taskId: queuedTask.id });
  assert.match(started ?? "", /Started task Queued docs pass/);
  assert.equal((await projectService.getTask(queuedTask.id)).status, "running");
  // Desk targets are still rejected.
  await assert.rejects(deskSession.invoke("start_task", { taskId: deskId }), /Desk is not a construction task/);

  // A desk session can queue another Todo and patch it with update_task.
  await fake.starts[0]?.toolSession?.invoke("create_task", { title: "Queued patch pass", autostart: false });
  const queuedPatchTask = (await projectService.listTasks()).find((task) => task.title === "Queued patch pass");
  assert.ok(queuedPatchTask);
  assert.equal(queuedPatchTask.status, "ready_to_run");

  // Reassigning to Manager from desk via update_task redirects to defaultOwner.
  const reassignedByPatch = await deskSession.invoke("update_task", {
    taskId: queuedPatchTask.id,
    ownerId: MANAGER_AGENT_ID,
  });
  assert.match(reassignedByPatch ?? "", /Manager cannot own construction work/);
  assert.match(reassignedByPatch ?? "", /project default owner/);

  // Desk target is rejected for update_task.
  await assert.rejects(deskSession.invoke("update_task", { taskId: deskId, title: "Desk patch" }), /Desk is not a construction task/);

  // Patch title, message, accessMode, and owner.
  const patched = await deskSession.invoke("update_task", {
    taskId: queuedPatchTask.id,
    title: "Patched pass",
    message: "Updated initial instruction",
    ownerId: "agent_generalist",
    accessMode: "full",
  });
  assert.match(patched ?? "", /Updated task Patched pass/);
  assert.match(patched ?? "", /It does not change this task/);
  const afterPatch = await projectService.getTask(queuedPatchTask.id);
  assert.equal(afterPatch.title, "Patched pass");
  assert.equal(afterPatch.initialMessage, "Updated initial instruction");
  assert.equal(afterPatch.ownerAgentId, "agent_generalist");
  assert.equal(afterPatch.accessMode, "full");

  // start_task starts the patched task.
  const startedPatch = await deskSession.invoke("start_task", { taskId: queuedPatchTask.id });
  assert.match(startedPatch ?? "", /Started task Patched pass/);
  assert.equal((await projectService.getTask(queuedPatchTask.id)).status, "running");

  // A desk session can queue another Todo and delete it with delete_task.
  await fake.starts[0]?.toolSession?.invoke("create_task", { title: "Queued delete pass", autostart: false });
  const queuedDeleteTask = (await projectService.listTasks()).find((task) => task.title === "Queued delete pass");
  assert.ok(queuedDeleteTask);
  assert.equal(queuedDeleteTask.status, "ready_to_run");

  // Desk target is rejected for delete_task.
  await assert.rejects(deskSession.invoke("delete_task", { taskId: deskId }), /Desk is not a construction task/);

  // Deleting a running task is rejected.
  await assert.rejects(deskSession.invoke("delete_task", { taskId: queuedPatchTask.id }), /Only unstarted ready_to_run tasks can be deleted/);

  // Successfully delete the queued task.
  const deletedResult = await deskSession.invoke("delete_task", { taskId: queuedDeleteTask.id });
  assert.match(deletedResult ?? "", /Deleted task Queued delete pass/);
  assert.equal((await projectService.listTasks()).some((t) => t.id === queuedDeleteTask.id), false);

  // Desk target is rejected for accept_task.
  await assert.rejects(deskSession.invoke("accept_task", { taskId: deskId }), /Desk is not a construction task/);

  // Accepting a task not in delivery_review is rejected.
  await assert.rejects(deskSession.invoke("accept_task", { taskId: queuedPatchTask.id }), /Task must be in delivery_review before accepting delivery/);

  // When a task is in delivery_review, Manager can accept delivery.
  const stoppedForReview = await runService.stopTask(queuedPatchTask.id);
  assert.equal(stoppedForReview.status, "delivery_review");
  const acceptedResult = await deskSession.invoke("accept_task", { taskId: queuedPatchTask.id });
  assert.match(acceptedResult ?? "", /Accepted delivery of task "Patched pass"/);
  assert.equal((await projectService.getTask(queuedPatchTask.id)).status, "accepted");
});

test("Manager can page a task's main conversation without seeing side conversations", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-transcript-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Inspect the work", runtimeTarget: DEFAULT_TARGET });
  const manager = services[0]!;
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Initial task request", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[1]!;
  await assert.rejects(() => owner.starts[0]!.toolSession!.invoke("read_task_transcript", { taskId: task.id }), /Unknown tool/);
  owner.emit({ kind: "text", sessionId: owner.sessions[0]!, text: "owner-visible-answer", delta: "owner-visible-answer" });
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "main" && run.status === "idle"));

  await runService.sendFollowup({ taskId: task.id, message: "visible-follow-up" });
  await waitFor(() => owner.prompts.length >= 2);
  owner.emit({ kind: "text", sessionId: owner.sessions[0]!, text: "owner-second-answer", delta: "owner-second-answer" });
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "main" && run.status === "idle"));

  await runService.startSideChat({ taskId: task.id, agentId: "agent_reviewer", message: "side-secret-question" });
  const side = services[2]!;
  side.emit({ kind: "text", sessionId: side.sessions[0]!, text: "side-secret-answer", delta: "side-secret-answer" });

  const managerTools = manager.starts[0]?.toolSession;
  assert.ok(managerTools);
  const page = await managerTools.invoke("read_task_transcript", { taskId: task.id });
  assert.match(page, /Initial task request/);
  assert.match(page, /owner-visible-answer/);
  assert.match(page, /visible-follow-up/);
  assert.match(page, /owner-second-answer/);
  assert.doesNotMatch(page, /side-secret/);

  const oldest = /\[([^\]]+)\]/.exec(page)?.[1];
  assert.ok(oldest);
  assert.equal(
    await managerTools.invoke("read_task_transcript", { taskId: task.id, before: oldest }),
    "No earlier main-conversation messages.",
  );
  await runService.shutdown();
});

test("Manager can message a live idle owner as a distinct intervention", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-intervene-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Watch the floor", runtimeTarget: DEFAULT_TARGET });
  const manager = services[0]!;
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ship the sidebar", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[1]!;
  await assert.rejects(
    () => owner.starts[0]!.toolSession!.invoke("message_task_owner", { taskId: task.id, message: "Nope" }),
    /Unknown tool/,
  );
  owner.emit({ kind: "text", sessionId: owner.sessions[0]!, text: "Working the layout.", delta: "Working the layout." });
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(() => {
    const live = (runService as unknown as { liveMain(id: string): { sessionIdle: boolean; idleHandling: boolean; sendingFollowup: boolean } | null }).liveMain(task.id);
    return Boolean(live && live.sessionIdle && !live.idleHandling && !live.sendingFollowup);
  });

  const managerTools = manager.starts[0]?.toolSession;
  assert.ok(managerTools);
  const result = await managerTools.invoke("message_task_owner", {
    taskId: task.id,
    message: "Stay on the data path.",
    reason: "Unrelated restyle.",
  });
  assert.match(result, /"status":"sent"/);
  assert.match(result, /Unrelated restyle/);
  await waitFor(() => owner.prompts.some((prompt) => prompt.prompt.includes("[Intervention from Manager]")));
  assert.equal(owner.prompts.some((prompt) => prompt.prompt.includes("Reason: Unrelated restyle.")), true);
  assert.equal(owner.prompts.some((prompt) => prompt.prompt.includes("not a user order")), true);

  const ownerRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "main");
  assert.ok(ownerRun);
  const events = await runService.listRunEvents(ownerRun.id);
  const intervention = events.find((event) => event.kind === "followup" && event.payload.source === "manager-intervention" && event.payload.status === "sent");
  assert.ok(intervention);
  assert.equal(intervention.payload.message, "Stay on the data path.");
  assert.equal(intervention.payload.reason, "Unrelated restyle.");

  const page = await managerTools.invoke("read_task_transcript", { taskId: task.id });
  assert.match(page, /Manager: Stay on the data path/);
  await runService.shutdown();
});

test("Manager queues an intervention until the owner is idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-queue-intervene-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Watch the floor", runtimeTarget: DEFAULT_TARGET });
  const manager = services[0]!;
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Busy owner", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[1]!;
  assert.ok(owner.sessions[0]);

  const queued = await manager.starts[0]!.toolSession!.invoke("message_task_owner", {
    taskId: task.id,
    message: "Pause the restyle.",
  });
  assert.match(queued, /"status":"queued"/);
  const ownerRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "main");
  assert.ok(ownerRun);
  const queuedEvents = await runService.listRunEvents(ownerRun.id);
  assert.equal(
    queuedEvents.some((event) => event.kind === "followup" && event.payload.source === "manager-intervention" && event.payload.status === "queued"),
    true,
  );
  assert.equal(owner.prompts.some((prompt) => prompt.prompt.includes("[Intervention from Manager]")), false);

  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(() => owner.prompts.some((prompt) => prompt.prompt.includes("[Intervention from Manager]")));
  const sentEvents = await runService.listRunEvents(ownerRun.id);
  assert.equal(
    sentEvents.some((event) => event.kind === "followup" && event.payload.source === "manager-intervention" && event.payload.status === "sent"),
    true,
  );
  await runService.shutdown();
});

test("message_task_owner rejects desk, other projects, terminal, and unstarted tasks", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-intervene-reject-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Watch the floor", runtimeTarget: DEFAULT_TARGET });
  const tools = fake.starts[0]?.toolSession;
  assert.ok(tools);
  const deskId = deskTaskId(preflight.repoId);
  await assert.rejects(tools.invoke("message_task_owner", { taskId: deskId, message: "Hi" }), /Desk is not a construction task/);

  const queued = await projectService.createTask({ repoId: preflight.repoId, title: "Queued never started", checkCommand: "" });
  await assert.rejects(
    tools.invoke("message_task_owner", { taskId: queued.id, message: "Start this?" }),
    /no owner session/,
  );

  const otherRepo = makeRepo();
  const other = await projectService.selectRepository(otherRepo);
  const foreign = await projectService.createTask({ repoId: other.repoId, title: "Other project", checkCommand: "" });
  await assert.rejects(
    tools.invoke("message_task_owner", { taskId: foreign.id, message: "Cross talk" }),
    /not in this project/,
  );

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Finish then lock", checkCommand: "" });
  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: fake.sessions[1] ?? fake.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");
  await runService.acceptDelivery(task.id, { skipCheck: true });
  await assert.rejects(
    tools.invoke("message_task_owner", { taskId: task.id, message: "Too late" }),
    /accepted and cannot be messaged/,
  );
  await runService.shutdown();
});

test("Manager can mention another Agent on a construction task for a direct review", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-mention-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Watch the floor", runtimeTarget: DEFAULT_TARGET });
  const manager = services[0]!;
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Reviewable task", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[1]!;

  // Verify non-Manager (e.g. task owner) cannot call mention_task_agent via tool
  await assert.rejects(
    () => owner.starts[0]!.toolSession!.invoke("mention_task_agent", { taskId: task.id, agentId: "agent_builder", message: "Review this" }),
    /Unknown tool/,
  );

  owner.emit({ kind: "text", sessionId: owner.sessions[0]!, text: "Finished initial implementation.", delta: "Finished initial implementation." });
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(() => {
    const live = (runService as unknown as { liveMain(id: string): { sessionIdle: boolean; idleHandling: boolean; sendingFollowup: boolean } | null }).liveMain(task.id);
    return Boolean(live && live.sessionIdle && !live.idleHandling && !live.sendingFollowup);
  });

  const managerTools = manager.starts[0]?.toolSession;
  assert.ok(managerTools);
  const result = await managerTools.invoke("mention_task_agent", {
    taskId: task.id,
    agentId: "agent_builder",
    message: "Please review the security and architecture.",
    reason: "Security check",
  });

  const parsed = JSON.parse(result);
  assert.equal(parsed.taskId, task.id);
  assert.equal(parsed.agentId, "agent_builder");
  assert.equal(parsed.status, "running");
  assert.equal(parsed.reason, "Security check");

  // Check direct run was created on the task with invitedBy: "Manager"
  const runs = await runService.listTaskAgentRuns(task.id);
  const directRun = runs.find((run) => run.lane === "direct" && run.agent.agentId === "agent_builder");
  assert.ok(directRun);
  assert.equal(directRun.invitedBy, "Manager");

  // Check the direct run prompt received by Builder
  await waitFor(() => services.length >= 3);
  const reviewer = services[2]!;
  await waitFor(() => reviewer.prompts.length > 0);
  assert.match(reviewer.prompts[0]!.prompt, /Manager mentioned you on this task for a review/);
  assert.match(reviewer.prompts[0]!.prompt, /\[Reason: Security check\]/);
  assert.match(reviewer.prompts[0]!.prompt, /Please review the security and architecture/);
  assert.match(reviewer.prompts[0]!.prompt, /Finished initial implementation/);

  // Check that the direct run events include the initial mention message
  const directEvents = await runService.listRunEvents(directRun.id);
  const mentionEvent = directEvents.find((event) => event.kind === "followup" && event.payload.source === "direct-mention");
  assert.ok(mentionEvent);
  assert.match(String(mentionEvent.payload.message), /\[Reason: Security check\]/);
  assert.match(String(mentionEvent.payload.message), /Please review the security and architecture/);

  await runService.shutdown();
});

test("mention_task_agent rejects desk, unstarted, terminal, foreign, unknown, self, and owner", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-mention-reject-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Watch the floor", runtimeTarget: DEFAULT_TARGET });
  const tools = fake.starts[0]?.toolSession;
  assert.ok(tools);
  const deskId = deskTaskId(preflight.repoId);

  // Reject desk
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: deskId, agentId: "agent_builder", message: "Hi" }),
    /Desk is not a construction task/,
  );

  // Reject unstarted task
  const queued = await projectService.createTask({ repoId: preflight.repoId, title: "Queued never started", checkCommand: "" });
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: queued.id, agentId: "agent_builder", message: "Review" }),
    /Start the task before mentioning Agents/,
  );

  // Reject foreign repo
  const otherRepo = makeRepo();
  const other = await projectService.selectRepository(otherRepo);
  const foreign = await projectService.createTask({ repoId: other.repoId, title: "Other project", checkCommand: "" });
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: foreign.id, agentId: "agent_builder", message: "Review" }),
    /not in this project/,
  );

  // Start task
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Active task", checkCommand: "" });
  await runService.runTask(task.id);

  // Reject unknown agent
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: task.id, agentId: "agent_nonexistent", message: "Review" }),
    /not on the active roster/,
  );

  // Reject task owner (should use message_task_owner)
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: task.id, agentId: "agent_generalist", message: "Review" }),
    /is the owning Agent of this task; use message_task_owner/,
  );

  // Reject Manager mentioning itself
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: task.id, agentId: "agent_manager", message: "Review" }),
    /Manager cannot mention itself/,
  );

  // Reject accepted / terminal task
  fake.emit({ kind: "idle", sessionId: fake.sessions[1] ?? fake.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");
  await runService.acceptDelivery(task.id, { skipCheck: true });
  await assert.rejects(
    tools.invoke("mention_task_agent", { taskId: task.id, agentId: "agent_builder", message: "Too late" }),
    /accepted and cannot be messaged/,
  );

  await runService.shutdown();
});

test("Manager can resume a parked owner with a Manager intervention", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-intervene-resume-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Watch the floor", runtimeTarget: DEFAULT_TARGET });
  const manager = services[0]!;
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Parked owner", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[1]!;
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");
  await runService.shutdown();
  assert.equal(runService.listLiveSessions().sessions.length, 0);

  const resumed = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));
  await resumed.sendManagerDesk({ repoId: preflight.repoId, message: "Steer the parked task", runtimeTarget: DEFAULT_TARGET });
  const resumedManager = services.at(-1)!;
  const result = await resumedManager.starts[0]!.toolSession!.invoke("message_task_owner", {
    taskId: task.id,
    message: "Keep the current tokens.",
  });
  assert.match(result, /"status":"sent"/);
  const ownerService = services.find((service) => service.prompts.some((prompt) => prompt.prompt.includes("[Intervention from Manager]")));
  assert.ok(ownerService);
  const ownerRuns = await resumed.listTaskAgentRuns(task.id);
  const events = (await Promise.all(ownerRuns.filter((run) => run.lane === "main").map((run) => resumed.listRunEvents(run.id)))).flat();
  assert.equal(
    events.some((event) => event.kind === "followup" && event.payload.source === "manager-intervention"),
    true,
  );
  await resumed.shutdown();
});

test("an idle desk run survives shutdown and the next message starts fresh", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const first = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Hello", runtimeTarget: DEFAULT_TARGET });
  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  assert.equal(runService.listLiveSessions().sessions.length, 1);

  // Shutting down while idle is not a stop: the idle run is left alone (no
  // needs_attention marker) but the live session is released.
  await runService.shutdown();
  assert.equal(runService.listLiveSessions().sessions.length, 0);
  const idleRun = (await runService.listTaskAgentRuns(deskId)).at(-1);
  assert.equal(idleRun?.id, first.id);
  assert.equal(idleRun?.status, "idle");

  // After restart the live session is gone, so the next message is fresh.
  const afterRestart = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Again", runtimeTarget: DEFAULT_TARGET });
  assert.notEqual(afterRestart.id, first.id);
  assert.equal(fake.sessions.length, 2);
  assert.equal(fake.starts.length, 2);
});

test("a stopped or crashed desk session starts fresh on the next message", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);

  // Stop while idle: the live session is discarded and the next message starts fresh.
  const stoppedFake = new FakeOpenCodeRun();
  const stoppedService = new TaskRunService(projectService, fakeRuntimeFactory(() => stoppedFake));
  const first = await stoppedService.sendManagerDesk({ repoId: preflight.repoId, message: "Hello", runtimeTarget: DEFAULT_TARGET });
  stoppedFake.emit({ kind: "idle", sessionId: stoppedFake.sessions[0]! });
  await waitFor(async () => (await stoppedService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  assert.equal(stoppedService.listLiveSessions().sessions.length, 1);
  const stopped = await stoppedService.stopManagerDesk(preflight.repoId);
  assert.equal(stopped?.id, first.id);
  assert.equal(stoppedService.listLiveSessions().sessions.length, 0);
  const afterStop = await stoppedService.sendManagerDesk({ repoId: preflight.repoId, message: "Again", runtimeTarget: DEFAULT_TARGET });
  assert.notEqual(afterStop.id, first.id);
  assert.equal(stoppedFake.sessions.length, 2);
  assert.equal(stoppedFake.starts.length, 2);

  // Crash: the runtime dies and the failed run is released, so the next message starts fresh.
  const crashedFake = new FakeOpenCodeRun();
  const crashedService = new TaskRunService(projectService, fakeRuntimeFactory(() => crashedFake));
  const crashed = await crashedService.sendManagerDesk({ repoId: preflight.repoId, message: "Hello", runtimeTarget: DEFAULT_TARGET });
  crashedFake.emit({ kind: "error", sessionId: crashedFake.sessions[0]!, message: "runtime process crashed" });
  await waitFor(() => crashedService.listLiveSessions().sessions.length === 0);
  assert.equal((await crashedService.listTaskAgentRuns(deskId)).at(-1)?.status, "failed");
  const afterCrash = await crashedService.sendManagerDesk({ repoId: preflight.repoId, message: "Again", runtimeTarget: DEFAULT_TARGET });
  assert.notEqual(afterCrash.id, crashed.id);
  assert.equal(crashedFake.sessions.length, 2);
  assert.equal(crashedFake.starts.length, 2);
});

test("New conversation parks the live desk and the next message starts fresh", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const first = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Hello", runtimeTarget: DEFAULT_TARGET });
  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  assert.equal(runService.listLiveSessions().sessions.length, 1);

  // Release parks the live run (idle status is kept) and frees the single slot.
  const parked = await runService.releaseManagerDesk(preflight.repoId);
  assert.equal(parked?.id, first.id);
  assert.equal(runService.listLiveSessions().sessions.length, 0);
  assert.equal((await runService.listTaskAgentRuns(deskId)).at(-1)?.status, "idle");

  // The next send without a run target creates a fresh conversation.
  const second = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Fresh start", runtimeTarget: DEFAULT_TARGET });
  assert.notEqual(second.id, first.id);
  assert.equal(fake.sessions.length, 2);
  assert.equal(fake.starts.length, 2);
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal(runService.listLiveSessions().sessions[0]?.runId, second.id);
});

test("a parked desk run resumes in the same run with its recorded transcript", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const first = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "What is stuck?", runtimeTarget: DEFAULT_TARGET });
  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  await runService.releaseManagerDesk(preflight.repoId);
  assert.equal(runService.listLiveSessions().sessions.length, 0);

  // Sending to the parked run keeps the run id and re-seeds the new session
  // with the recorded transcript (the fake runtime has no resumeSession).
  const resumed = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Anything new?", runId: first.id, runtimeTarget: DEFAULT_TARGET });
  assert.equal(resumed.id, first.id);
  assert.equal(fake.sessions.length, 2);
  assert.equal(fake.starts.length, 2);
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal(runService.listLiveSessions().sessions[0]?.runId, first.id);
  assert.match(fake.prompts.at(-1)?.prompt ?? "", /What is stuck\?/);
  assert.match(fake.prompts.at(-1)?.prompt ?? "", /Anything new\?/);
  assert.match(fake.prompts.at(-1)?.prompt ?? "", /recorded transcript/);
});

test("sending to another session releases the live one first and only one stays live", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const first = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "A", runtimeTarget: DEFAULT_TARGET });
  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  await runService.releaseManagerDesk(preflight.repoId);

  const second = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "B", runtimeTarget: DEFAULT_TARGET });
  fake.emit({ kind: "idle", sessionId: fake.sessions[1]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  assert.equal(runService.listLiveSessions().sessions.length, 1);

  // Back to the first conversation: the second live run is parked, then the
  // first run resumes — still exactly one live desk session.
  const back = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Back to A", runId: first.id, runtimeTarget: DEFAULT_TARGET });
  assert.equal(back.id, first.id);
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal(runService.listLiveSessions().sessions[0]?.runId, first.id);
  assert.equal((await runService.listTaskAgentRuns(deskId)).find((run) => run.id === second.id)?.status, "idle");
  assert.equal(fake.starts.length, 3);
});

test("resuming a failed desk conversation captures a brief before switching runtimes", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  previous.resumeSession = async (sessionId) => {
    previous.resumes.push(sessionId);
  };
  previous.promptHook = async (sessionId, prompt) => {
    if (!prompt.includes("handing this task off")) return;
    previous.emit({ kind: "text", sessionId, text: "Keep the layered cache; skip the rewrite." });
    previous.emit({ kind: "idle", sessionId });
  };
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, deskSwitchFactory(previous, next));
  runService.subscribe((event) => runEvents.push(event));

  const first = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Hello",
    runtimeTarget: DEFAULT_TARGET,
  });
  previous.emit({ kind: "error", sessionId: previous.sessions[0]!, message: "You've hit your usage limit." });
  await waitFor(() => runService.listLiveSessions().sessions.length === 0);
  assert.equal((await runService.listTaskAgentRuns(deskId)).at(-1)?.status, "failed");

  const resumed = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Try the other model",
    runId: first.id,
    runtimeTarget: OMP_TARGET,
  });
  assert.equal(resumed.id, first.id);
  assert.equal(resumed.runtimeTarget.runtimeId, "omp");
  assert.deepEqual(previous.resumes, [previous.sessions[0]]);
  assert.ok(previous.prompts.some((item) => item.prompt.includes("handing this task off")));
  assert.equal(next.starts.at(-1)?.target?.runtimeId, "omp");
  assert.match(next.prompts[0]?.prompt ?? "", /Keep the layered cache; skip the rewrite/);
  assert.match(next.prompts[0]?.prompt ?? "", /Try the other model/);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Summarizing the previous conversation before switching runtimes.")));
});

test("switching runtime on an idle live desk conversation captures a brief and hands off", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  previous.resumeSession = async (sessionId) => {
    previous.resumes.push(sessionId);
  };
  previous.promptHook = async (sessionId, prompt) => {
    if (!prompt.includes("handing this task off")) return;
    previous.emit({ kind: "text", sessionId, text: "Desk handoff: keep the architecture intact." });
    previous.emit({ kind: "idle", sessionId });
  };
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, deskSwitchFactory(previous, next));
  runService.subscribe((event) => runEvents.push(event));

  const first = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Initial request",
    runtimeTarget: DEFAULT_TARGET,
  });
  // Successful turn completed normally
  previous.emit({ kind: "text", sessionId: previous.sessions[0]!, text: "Initial response from OpenCode." });
  previous.emit({ kind: "idle", sessionId: previous.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");

  // Desk conversation is alive and in idle state
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal((await runService.listTaskAgentRuns(deskId)).at(-1)?.status, "idle");

  // Send follow-up with newly selected runtime target
  const resumed = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Continue with new model",
    runId: first.id,
    runtimeTarget: OMP_TARGET,
  });
  assert.equal(resumed.id, first.id);
  assert.equal(resumed.runtimeTarget.runtimeId, "omp");
  assert.deepEqual(previous.resumes, [previous.sessions[0]]);
  assert.ok(previous.prompts.some((item) => item.prompt.includes("handing this task off")));
  assert.equal(next.starts.at(-1)?.target?.runtimeId, "omp");
  assert.match(next.prompts[0]?.prompt ?? "", /Desk handoff: keep the architecture intact/);
  assert.match(next.prompts[0]?.prompt ?? "", /Continue with new model/);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Summarizing the previous conversation before switching runtimes.")));
});

test("resuming a failed desk conversation falls back to a transcript when the brief fails", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  previous.resumeSession = async () => {
    throw new Error("old session is gone");
  };
  const runService = new TaskRunService(projectService, deskSwitchFactory(previous, next));

  const first = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Hello",
    runtimeTarget: DEFAULT_TARGET,
  });
  previous.emit({ kind: "error", sessionId: previous.sessions[0]!, message: "You've hit your usage limit." });
  await waitFor(() => runService.listLiveSessions().sessions.length === 0);

  const resumed = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Try the other model",
    runId: first.id,
    runtimeTarget: OMP_TARGET,
  });
  assert.equal(resumed.id, first.id);
  assert.equal(resumed.runtimeTarget.runtimeId, "omp");
  assert.match(next.prompts[0]?.prompt ?? "", /Conversation transcript excerpt/);
  assert.match(next.prompts[0]?.prompt ?? "", /User: Hello/);
  assert.match(next.prompts[0]?.prompt ?? "", /Try the other model/);
  assert.equal((next.prompts[0]?.prompt ?? "").includes("Keep the layered cache"), false);
});

test("a mid-turn live desk is stopped when another conversation takes over", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const first = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "A", runtimeTarget: DEFAULT_TARGET });
  fake.emit({ kind: "idle", sessionId: fake.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  await runService.releaseManagerDesk(preflight.repoId);

  const working = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "B", runtimeTarget: DEFAULT_TARGET });
  assert.equal(working.status, "running");

  // The live mid-turn run cannot be parked: it is stopped, and the selected
  // run takes the single live slot.
  const back = await runService.sendManagerDesk({ repoId: preflight.repoId, message: "Back to A", runId: first.id, runtimeTarget: DEFAULT_TARGET });
  assert.equal(back.id, first.id);
  assert.equal((await runService.listTaskAgentRuns(deskId)).find((run) => run.id === working.id)?.status, "stopped");
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal(runService.listLiveSessions().sessions[0]?.runId, first.id);
});

function fakeRuntimeDescriptor(id: RuntimeTarget["runtimeId"], label: string) {
  return {
    id,
    label,
    installed: true,
    compatible: true,
    expectedVersion: "1.0.0",
    binaryPath: `/fake/${id}`,
    version: "1.0.0",
    issue: null,
    profiles: [{ id: "", label: "Default", isDefault: true }],
  };
}

function fakeRuntimeFactory(create: () => FakeOpenCodeRun): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({ runtimes: [fakeRuntimeDescriptor("opencode", "OpenCode")] }),
    createService: () => create() as unknown as AgentRuntimeService,
  };
}

function deskSwitchFactory(previous: FakeOpenCodeRun, next: FakeOpenCodeRun): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("omp", "Oh My Pi"),
      ],
    }),
    createService: (target) => (target.runtimeId === "omp" ? next : previous) as unknown as AgentRuntimeService,
  };
}

test("task-level user @Manager routes to the project Manager Desk instead of a direct run", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-mention-user-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const fake = new FakeOpenCodeRun();
    services.push(fake);
    return fake;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ship mention routing", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[0]!;
  owner.emit({ kind: "text", sessionId: owner.sessions[0]!, text: "Done.", delta: "Done." });
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  await runService.sendFollowup({
    taskId: task.id,
    message: "Please review and accept this delivery.",
    mentions: [{ agentId: MANAGER_AGENT_ID, name: "Manager" }],
  });

  // No read-only direct run should be created on the task.
  const taskRuns = await runService.listTaskAgentRuns(task.id);
  assert.equal(taskRuns.some((run) => run.lane === "direct"), false);

  // Manager Desk received the routed mention with task context.
  const deskRuns = await runService.listTaskAgentRuns(deskId);
  assert.equal(deskRuns.length, 1);
  const manager = services[1]!;
  assert.ok(manager);
  assert.match(manager.prompts[0]!.prompt, /\[Task @Manager from user\]/);
  assert.match(manager.prompts[0]!.prompt, new RegExp(task.id));
  assert.match(manager.prompts[0]!.prompt, /Please review and accept this delivery\./);

  // A second @Manager reuses the existing live Manager Desk conversation.
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  await runService.sendFollowup({
    taskId: task.id,
    message: "Also check the tests.",
    mentions: [{ agentId: MANAGER_AGENT_ID, name: "Manager" }],
  });
  assert.equal((await runService.listTaskAgentRuns(deskId)).length, 1);
  assert.equal(manager.prompts.length, 2);
  assert.match(manager.prompts[1]!.prompt, /Also check the tests\./);

  // After stopping the Desk, @Manager starts a fresh Desk run instead of reviving the stopped one.
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).at(-1)?.status === "idle");
  await runService.stopManagerDesk(preflight.repoId);
  await runService.sendFollowup({
    taskId: task.id,
    message: "Fresh review after stop.",
    mentions: [{ agentId: MANAGER_AGENT_ID, name: "Manager" }],
  });
  assert.equal((await runService.listTaskAgentRuns(deskId)).length, 2);
  await runService.shutdown();
});

test("task-level agent reply @Manager notifies the project Manager Desk with non-human boundary", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-mention-agent-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const deskId = deskTaskId(preflight.repoId);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const fake = new FakeOpenCodeRun();
    services.push(fake);
    return fake;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Agent handoff to manager", checkCommand: "" });
  await runService.runTask(task.id);
  const owner = services[0]!;
  owner.emit({ kind: "text", sessionId: owner.sessions[0]!, text: "All checks passed. @Manager ready for review.", delta: "All checks passed. @Manager ready for review." });
  owner.emit({ kind: "idle", sessionId: owner.sessions[0]! });

  await waitFor(async () => (await runService.listTaskAgentRuns(deskId)).length === 1);
  const taskRuns = await runService.listTaskAgentRuns(task.id);
  assert.equal(taskRuns.some((run) => run.lane === "direct"), false);

  const manager = services[1]!;
  assert.ok(manager);
  assert.match(manager.prompts[0]!.prompt, /\[Task @Manager from agent /);
  assert.match(manager.prompts[0]!.prompt, new RegExp(task.id));
  assert.match(manager.prompts[0]!.prompt, /Do not call accept_task without explicit human approval/);

  // Tool authorization must allow inspection but reject human-only acceptance.
  const managerTools = manager.starts[0]?.toolSession;
  assert.ok(managerTools);
  const inspected = await managerTools.invoke("inspect_task", { taskId: task.id });
  assert.match(inspected, new RegExp(task.id));
  await assert.rejects(
    managerTools.invoke("accept_task", { taskId: task.id }),
    /requires an explicit human instruction/,
  );
  await runService.shutdown();
});

function makeRepo(): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-desk-repo-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# desk\n");
  initializeProject(repo);
  git(repo, "add", "README.md", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  return repo;
}

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function deterministicIds(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `desk${index}`;
  };
}

// Integration waits here poll real git-backed state; the generous attempt
// budget only bounds failure reporting — passing runs return as soon as the
// condition holds.
async function waitFor(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 6_000; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("condition was not met");
}
