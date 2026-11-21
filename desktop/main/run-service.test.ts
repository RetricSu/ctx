import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject, sha256Text } from "../../src/core.js";
import { deskTaskId, type CandidateDraft, type ContextClaimDraft, type DeliveryReview, type ImageAttachmentInput, type OpenCodeModelRef, type RunEventRecord, type RuntimeTarget, type TaskPermissionRequest, type TaskRecord, type TaskRunEvent } from "../shared/ipc.js";
import type { AgentRuntimeFactory, AgentRuntimeService } from "./agent-runtime.js";
import { type OpenCodeServiceEvent, type StartOptions } from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import { TerminalService } from "./terminal-service.js";
import { TaskRunService } from "./run-service.js";
import type { ScreenshotBackend, ScreenshotInput } from "./screenshot.js";
import { AgentService } from "./agent-service.js";
import { DesktopStateStore } from "./desktop-state-store.js";
import { RunEventStore } from "./run-event-store.js";

class FakeOpenCodeRun {
  starts: StartOptions[] = [];
  prompts: Array<{ sessionId: string; prompt: string; system?: string; model?: OpenCodeModelRef }> = [];
  structuredPrompts: Array<{ sessionId: string; prompt: string; schema: Record<string, unknown>; system?: string; model?: OpenCodeModelRef }> = [];
  replies: Array<{ requestId: string; reply: string }> = [];
  questionReplies: Array<{ requestId: string; answers: Record<string, string[]>; reject: boolean }> = [];
  steers: Array<{ sessionId: string; prompt: string }> = [];
  resumes: string[] = [];
  aborts: string[] = [];
  sessions: string[] = [];
  stopped = false;
  permissionResult = true;
  throwOnPromptSessionIds: string[] = [];
  promptHook: ((sessionId: string, prompt: string) => void | Promise<void>) | null = null;
  startHook: ((options: StartOptions) => void | Promise<void>) | null = null;
  structuredResult: unknown | undefined = undefined;
  structuredError: Error | null = null;

  setPromptRefusal(sessionIds: string[]): void {
    this.throwOnPromptSessionIds = sessionIds;
  }

  private listeners = new Set<(event: OpenCodeServiceEvent) => void>();

  subscribe(listener: (event: OpenCodeServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(options: StartOptions): Promise<void> {
    this.starts.push(options);
    await this.startHook?.(options);
  }

  async createSession(): Promise<string> {
    this.sessions.push("session-run");
    return "session-run";
  }

  async prompt(sessionId: string, prompt: string, system?: string, model?: OpenCodeModelRef): Promise<void> {
    if (this.throwOnPromptSessionIds.includes(sessionId)) {
      throw new Error(`Prompt refused for ${sessionId}.`);
    }
    this.prompts.push({ sessionId, prompt, ...(system ? { system } : {}), ...(model ? { model } : {}) });
    await this.promptHook?.(sessionId, prompt);
  }

  async promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: OpenCodeModelRef,
  ): Promise<unknown> {
    this.structuredPrompts.push({ sessionId, prompt, schema, ...(system ? { system } : {}), ...(model ? { model } : {}) });
    if (this.structuredError) throw this.structuredError;
    if (this.structuredResult !== undefined) return this.structuredResult;
    const required = Array.isArray(schema.required) ? schema.required : [];
    if (required.includes("conclusions")) {
      return {
        conclusions: "Member completed the assignment.",
        evidence: "See the member run history.",
        risks: "None noted.",
        nextStep: "Continue as squad leader.",
      };
    }
    return { summary: "## Advice\n\n- Preserve the useful conclusion with evidence." };
  }

  async respondPermission(_sessionId: string, requestId: string, reply: "once" | "reject"): Promise<boolean> {
    this.replies.push({ requestId, reply });
    return this.permissionResult;
  }

  async respondQuestion(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    reject = false,
  ): Promise<boolean> {
    this.questionReplies.push({ requestId, answers, reject });
    this.emit({ kind: "question-replied", sessionId, requestId, answers, ...(reject ? { rejected: true } : {}) });
    return true;
  }

  steer?: ((sessionId: string, prompt: string) => Promise<boolean>) | undefined = async (sessionId: string, prompt: string) => {
    this.steers.push({ sessionId, prompt });
    this.prompts.push({ sessionId, prompt });
    return true;
  };

  async resumeSession(sessionId: string): Promise<void> {
    this.resumes.push(sessionId);
  }

  async abort(sessionId: string): Promise<boolean> {
    this.aborts.push(sessionId);
    return true;
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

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

test("keeps task run history listable after its worktree is removed", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-missing-worktree-state-"));
  const projectService = new ProjectService({ stateRoot });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "History survives cleanup", checkCommand: "" });
  fs.rmSync(task.worktreePath, { recursive: true, force: true });

  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));
  assert.deepEqual(await runService.listTaskAgentRuns(task.id), []);
  assert.equal((await projectService.listTasks()).some((candidate) => candidate.id === task.id), true);
});

test("scheduled tasks recover in the main process and start only once", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-scheduled-run-state-"));
  const clock = { now: Date.now() };
  const projectService = new ProjectService({
    stateRoot,
    now: () => new Date(clock.now),
    idGenerator: deterministicIds(),
  });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Run later",
    checkCommand: "",
    startMode: "scheduled",
    scheduledAt: new Date(clock.now + 40).toISOString(),
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    undefined,
    { nowMs: () => clock.now },
  );

  await runService.recoverAfterRestart();
  clock.now += 100;
  await waitForCondition(() => fake.starts.length === 1);
  assert.equal((await projectService.getTask(task.id)).status, "running");
  await runService.runTask(task.id);
  assert.equal(fake.starts.length, 1);
  await runService.shutdown();
});

test("editing a queued task replaces or cancels its scheduled timer", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-rescheduled-run-state-"));
  const clock = { now: Date.now() };
  const projectService = new ProjectService({
    stateRoot,
    now: () => new Date(clock.now),
    idGenerator: deterministicIds(),
  });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Move the timer",
    startMode: "scheduled",
    scheduledAt: new Date(clock.now + 80).toISOString(),
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    undefined,
    { nowMs: () => clock.now },
  );

  await runService.recoverAfterRestart();
  await runService.updateTaskSchedule({ taskId: task.id, startMode: "manual" });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(fake.starts.length, 0);

  await runService.updateTaskSchedule({
    taskId: task.id,
    startMode: "scheduled",
    scheduledAt: new Date(clock.now + 40).toISOString(),
  });
  clock.now += 100;
  await waitForCondition(() => fake.starts.length === 1);
  assert.equal((await projectService.getTask(task.id)).status, "running");
  await runService.shutdown();
});

test("scheduled follow-ups park on the task record and deliver as a normal send at their time", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-scheduled-followup-state-"));
  const clock = { now: Date.now() };
  const projectService = new ProjectService({
    stateRoot,
    now: () => new Date(clock.now),
    idGenerator: deterministicIds(),
  });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Send later", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    undefined,
    { nowMs: () => clock.now },
  );

  await runService.sendFollowup({
    taskId: task.id,
    message: "Deliver this tonight.",
    deliverAt: new Date(clock.now + 50).toISOString(),
  });
  const parked = (await projectService.getTask(task.id)).scheduledFollowups ?? [];
  const parkedEntry = parked[0]!;
  assert.equal(parked.length, 1);
  assert.equal(parkedEntry.message, "Deliver this tonight.");
  assert.ok(Date.parse(parkedEntry.deliverAt) > clock.now);
  assert.equal(fake.starts.length, 0);

  clock.now += 100;
  await waitForCondition(() => fake.starts.length === 1);
  assert.equal((await projectService.getTask(task.id)).scheduledFollowups?.length ?? 0, 0);
  await runService.shutdown();
});

test("scheduled follow-ups can be discarded before their delivery time", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-cancel-scheduled-followup-state-"));
  const clock = { now: Date.now() };
  const projectService = new ProjectService({
    stateRoot,
    now: () => new Date(clock.now),
    idGenerator: deterministicIds(),
  });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Cancel the send", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    undefined,
    { nowMs: () => clock.now },
  );

  await runService.sendFollowup({
    taskId: task.id,
    message: "Never send this.",
    deliverAt: new Date(clock.now + 50).toISOString(),
  });
  const parked = (await projectService.getTask(task.id)).scheduledFollowups ?? [];
  const parkedEntry = parked[0]!;
  assert.equal(parked.length, 1);
  await runService.sendFollowup({ taskId: task.id, message: "", messageId: parkedEntry.id, discard: true });
  assert.equal((await projectService.getTask(task.id)).scheduledFollowups?.length ?? 0, 0);

  clock.now += 100;
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(fake.starts.length, 0);
  await runService.shutdown();
});

test("scheduled follow-ups reject past or unparsable delivery times", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-reject-scheduled-followup-state-"));
  const clock = { now: Date.now() };
  const projectService = new ProjectService({
    stateRoot,
    now: () => new Date(clock.now),
    idGenerator: deterministicIds(),
  });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Validate the time", checkCommand: "" });
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => new FakeOpenCodeRun()),
    undefined,
    undefined,
    undefined,
    { nowMs: () => clock.now },
  );

  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "Too late.", deliverAt: new Date(clock.now - 10).toISOString() }),
    /future/i,
  );
  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "Broken clock.", deliverAt: "not-a-date" }),
    /valid date/i,
  );
  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "Mentioned.", deliverAt: new Date(clock.now + 1000).toISOString(), mentions: [{ agentId: "agent-x", name: "X" }] }),
    /delayed send/i,
  );
  assert.equal((await projectService.getTask(task.id)).scheduledFollowups?.length ?? 0, 0);
  await runService.shutdown();
});

test("overdue scheduled follow-ups deliver once after restart recovery", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-recover-scheduled-followup-state-"));
  const clock = { now: Date.now() };
  const projectService = new ProjectService({
    stateRoot,
    now: () => new Date(clock.now),
    idGenerator: deterministicIds(),
  });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Recover the send", checkCommand: "" });
  await projectService.setTaskScheduledFollowups(task.id, [{
    id: "followup_parked",
    message: "Send this right after restart.",
    deliverAt: new Date(clock.now - 10).toISOString(),
    createdAt: new Date(clock.now - 60).toISOString(),
  }]);
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    undefined,
    { nowMs: () => clock.now },
  );

  await runService.recoverAfterRestart();
  await waitForCondition(() => fake.starts.length === 1);
  assert.equal((await projectService.getTask(task.id)).scheduledFollowups?.length ?? 0, 0);
  await runService.shutdown();
});

function fakeRuntimeFactory(create: () => FakeOpenCodeRun): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({ runtimes: [{
      id: "opencode",
      label: "OpenCode",
      installed: true,
      compatible: true,
      expectedVersion: "1.18.32",
      binaryPath: "/fake/opencode",
      version: "1.18.32",
      issue: null,
      profiles: [{ id: "", label: "Default", isDefault: true }],
    }] }),
    createService: () => create() as unknown as AgentRuntimeService,
  };
}

function fakeMultiRuntimeFactory(create: () => FakeOpenCodeRun): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({ runtimes: [
      { id: "opencode", label: "OpenCode", installed: true, compatible: true, expectedVersion: "1.18.32", binaryPath: "/fake/opencode", version: "1.18.32", issue: null, profiles: [{ id: "", label: "Default", isDefault: true }] },
      { id: "codex", label: "Codex", installed: true, compatible: true, expectedVersion: "1.0.0", binaryPath: "/fake/codex", version: "1.0.0", issue: null, profiles: [{ id: "", label: "Default", isDefault: true }] },
    ] }),
    createService: () => create() as unknown as AgentRuntimeService,
  };
}

function fakeCodexRuntimeFactory(create: () => FakeOpenCodeRun): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({ runtimes: [{
      id: "codex",
      label: "Codex",
      installed: true,
      compatible: true,
      expectedVersion: "1.0.0",
      binaryPath: "/fake/codex",
      version: "1.0.0",
      issue: null,
      profiles: [{ id: "", label: "Default", isDefault: true }],
    }] }),
    createService: () => create() as unknown as AgentRuntimeService,
  };
}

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

function fakeSwitchFactory(
  previous: FakeOpenCodeRun,
  next: FakeOpenCodeRun,
  nextRuntimeId: RuntimeTarget["runtimeId"],
): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor(nextRuntimeId, nextRuntimeId === "pi" ? "Pi" : nextRuntimeId === "omp" ? "Oh My Pi" : nextRuntimeId === "dsh" ? "DeepSeek Harness" : nextRuntimeId),
      ],
    }),
    createService: (target) => (target.runtimeId === nextRuntimeId ? next : previous) as unknown as AgentRuntimeService,
    supportsConversationResume: (target) => target.runtimeId !== "dsh",
  };
}

test("TaskRunService persists burst text in bounded batches before tool barriers", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-burst-"));
  const projects = new ProjectService({ stateRoot });
  const preflight = await projects.selectRepository(repo);
  const task = await projects.createTask({ repoId: preflight.repoId, title: "Burst", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runs = new TaskRunService(projects, fakeRuntimeFactory(() => fake));
  const emitted: TaskRunEvent[] = [];
  runs.subscribe((event) => emitted.push(event));
  try {
    await runs.runTask(task.id);
    for (let i = 0; i < 512; i++) fake.emit({ kind: "text", sessionId: "session-run", text: "x".repeat(64) });
    fake.emit({ kind: "tool", sessionId: "session-run", tool: "bash", status: "completed", callId: "barrier" });
    fake.emit({ kind: "text", sessionId: "session-run", text: "after tool" });
    await waitForCondition(() => emitted.some((event) => event.kind === "text" && event.text === "after tool"));
    const texts = emitted.filter((event) => event.kind === "text");
    assert.equal(texts.length, 3);
    assert.equal(texts[1]?.text, "x".repeat(32_768));
    const run = (await runs.listTaskAgentRuns(task.id)).at(-1)!;
    const stored = await runs.listRunEvents(run.id);
    assert.deepEqual(stored.filter((event) => event.kind === "text").map((event) => event.payload.text), ["x".repeat(32_768), "after tool"]);
    const relevant = emitted.filter((event) => event.kind === "text" || event.kind === "tool");
    assert.deepEqual(relevant.map((event) => event.kind), ["text", "text", "tool", "text"]);
  } finally {
    await runs.shutdown();
  }
});

test("TaskRunService surfaces CLI startup failure in the conversation and clears the live run", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-start-failure-"));
  const projects = new ProjectService({ stateRoot });
  const preflight = await projects.selectRepository(repo);
  const task = await projects.createTask({ repoId: preflight.repoId, title: "Missing CLI", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  fake.startHook = () => { throw new Error("spawn /missing/cli ENOENT"); };
  const runs = new TaskRunService(projects, fakeRuntimeFactory(() => fake));
  const events: TaskRunEvent[] = [];
  runs.subscribe((event) => events.push(event));
  try {
    await assert.rejects(runs.runTask(task.id), /ENOENT/);
    const run = (await runs.listTaskAgentRuns(task.id)).at(-1)!;
    assert.equal(run.status, "failed");
    assert.match(run.issue ?? "", /ENOENT/);
    assert.ok(events.some((event) => event.kind === "error" && /ENOENT/.test(event.message)));
    const stored = await runs.listRunEvents(run.id);
    assert.ok(stored.some((event) => event.kind === "error" && /ENOENT/.test(String(event.payload.message))));
    assert.equal(fake.prompts.length, 0);
    assert.equal(fake.stopped, true);
    assert.deepEqual(runs.listLiveSessions().sessions, []);
    assert.notEqual((await projects.getTask(task.id)).status, "running");
  } finally {
    await runs.shutdown();
  }
});

test("TaskRunService starts a main-lane Agent, handles permissions, follow-up, and stop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Run task",
    checkCommand: "pnpm test",
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "openai", modelId: "gpt-5" } },
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const events: OpenCodeServiceEvent[] = [];
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  // The handoff boundary must be visible before a runtime can emit its first event.
  fake.promptHook = async () => {
    const latest = (await runService.listTaskAgentRuns(task.id)).at(-1)!;
    assert.ok(latest.promptStartedAt);
    assert.ok(Number.isFinite(Date.parse(latest.promptStartedAt)));
  };

  const result = await runService.runTask(task.id);

  assert.equal(result.sessionId, "session-run");
  assert.equal(fake.starts.length, 1);
  assert.equal(fake.starts[0]?.cwd, task.worktreePath);
  assert.equal(fake.starts[0]?.accessMode, "auto");
  assert.equal(fake.starts[0]?.workspaceMode, "read_write");
  assert.deepEqual(fake.starts[0]?.target, task.runtimeTarget);
  assert.equal(typeof fake.starts[0]?.toolSession?.invoke, "function");
  assert.equal(await fake.starts[0]?.toolSession?.invoke("rename_task", { title: "  Sidebar buttons  ", label: "feat" }), "Renamed to Sidebar buttons");
  assert.equal((await projectService.getTask(task.id)).title, "Sidebar buttons");
  assert.equal((await projectService.getTask(task.id)).label, "feat");
  assert.equal(fake.prompts[0]?.sessionId, "session-run");
  assert.equal(fake.prompts[0]?.prompt.includes("Accepted ctx claims"), true);
  assert.match(fake.prompts[0]?.prompt ?? "", /You are working on one ctx Desktop task/);
  assert.match(fake.prompts[0]?.prompt ?? "", /Complete this task within the Agent contract above/);
  assert.doesNotMatch(fake.prompts[0]?.prompt ?? "", /implementation task/);
  assert.equal(fake.prompts[0]?.system?.includes("Name: Generalist"), true);
  assert.equal(fake.prompts[0]?.prompt.includes("Required output contract"), true);
  assert.deepEqual(fake.prompts[0]?.model, { providerId: "openai", modelId: "gpt-5" });
  assert.equal((await projectService.getTask(task.id)).status, "running");

  fake.emit({
    kind: "permission",
    request: {
      requestId: "permission-one",
      sessionId: "session-run",
      action: "bash",
      resources: ["pwd"],
      metadata: { command: "pwd" },
    },
  });
  await waitForStatus(projectService, task.id, "needs_permission");
  assert.equal((await projectService.getTask(task.id)).status, "needs_permission");

  await assert.rejects(() => runService.respondPermission({
    taskId: task.id,
    runId: "agent_run_stale",
    sessionId: "session-run",
    requestId: "permission-one",
    reply: "once",
  }), /does not match the active Agent Run/);

  assert.equal(await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: "session-run",
    requestId: "permission-one",
    reply: "once",
  }), true);
  assert.deepEqual(fake.replies, [{ requestId: "permission-one", reply: "once" }]);
  assert.equal((await projectService.getTask(task.id)).status, "running");

  const changedModel = await runService.updateTaskRuntimeTarget({
    taskId: task.id,
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "anthropic", modelId: "claude-sonnet" } },
  });
  assert.deepEqual(changedModel.runtimeTarget?.model, { providerId: "anthropic", modelId: "claude-sonnet" });
  assert.deepEqual((await projectService.getTask(task.id)).runtimeTarget?.model, { providerId: "anthropic", modelId: "claude-sonnet" });

  await runService.sendFollowup({ taskId: task.id, message: "Please adjust the README." });
  await runService.sendFollowup({ taskId: task.id, message: "Then run the focused tests." });
  assert.equal(fake.prompts.length, 1);
  assert.equal(runEvents.filter((event) => String(JSON.stringify(event)).includes('"status":"queued"')).length, 2);

  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.length === 2);
  assert.equal(fake.prompts.at(-1)?.prompt, "Please adjust the README.");
  assert.deepEqual(fake.prompts.at(-1)?.model, { providerId: "anthropic", modelId: "claude-sonnet" });

  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.length === 3);
  assert.equal(fake.prompts.at(-1)?.prompt, "Then run the focused tests.");

  const stopped = await runService.stopTask(task.id);
  assert.equal(stopped.status, "delivery_review");
  assert.deepEqual(fake.aborts, ["session-run"]);
  assert.equal(fake.stopped, true);
  assert.equal(runEvents.some((event) => String(JSON.stringify(event)).includes("permission-one")), true);
  assert.deepEqual(events, []);
});

test("TaskRunService lets a user accept after manually stopping the Agent", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-stop-accept-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Accept stopped work", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "text", sessionId: "session-run", text: "The last response was stopped." });
  await waitForCondition(() => runEvents.some((event) => event.kind === "text" && event.text.includes("last response")));

  const stopped = await runService.stopTask(task.id);

  assert.equal(stopped.status, "delivery_review");
  assert.equal((await runService.listTaskAgentRuns(task.id)).at(-1)?.status, "stopped");
  assert.ok(await projectService.getLatestDeliveryReview(task.id));
  assert.equal(runEvents.some((event) => event.kind === "delivery-review"), true);

  const receipt = await runService.acceptDelivery(task.id);

  assert.equal(receipt.finalDecision, "accepted");
  assert.equal((await projectService.getTask(task.id)).status, "accepted");
});

test("a named task can still be renamed on later Agent runs", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-named-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "The sidebar currently shows a truncated first user message",
    checkCommand: "",
    accessMode: "auto",
  });
  await projectService.setTaskTitle(task.id, "Fix sidebar stickiness");
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  assert.match(fake.prompts[0]?.prompt ?? "", /rename_task/);
  assert.match(fake.prompts[0]?.prompt ?? "", /already a short name/);
  assert.match(fake.prompts[0]?.prompt ?? "", /lacks a category label/);
  assert.match(fake.prompts[0]?.prompt ?? "", /required label \(feat, bug, idea, docs, chore\)/);
  assert.match(fake.prompts[0]?.prompt ?? "", /current short title/);
  assert.match(fake.prompts[0]?.prompt ?? "", /not just this follow-up/);
  assert.equal(typeof fake.starts[0]?.toolSession?.invoke, "function");
  assert.equal(
    await fake.starts[0]?.toolSession?.invoke("rename_task", { title: "Resolve merge conflict", label: "chore" }),
    "Renamed to Resolve merge conflict",
  );
  assert.equal((await projectService.getTask(task.id)).title, "Resolve merge conflict");
  assert.equal((await projectService.getTask(task.id)).label, "chore");
  await runService.stopTask(task.id);
});

test("rename_task can rename again after the first title", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-renamed-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "The sidebar currently shows a truncated first user message",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  assert.match(fake.prompts[0]?.prompt ?? "", /rename_task/);
  assert.match(fake.prompts[0]?.prompt ?? "", /whole conversation/);
  assert.equal(
    await fake.starts[0]?.toolSession?.invoke("rename_task", { title: "Fix sidebar stickiness", label: "bug" }),
    "Renamed to Fix sidebar stickiness",
  );
  assert.equal(
    await fake.starts[0]?.toolSession?.invoke("rename_task", { title: "Resolve merge conflict", label: "chore" }),
    "Renamed to Resolve merge conflict",
  );
  assert.equal((await projectService.getTask(task.id)).title, "Resolve merge conflict");
  assert.equal((await projectService.getTask(task.id)).label, "chore");
  await runService.stopTask(task.id);
});

test("TaskRunService show_image stores a worktree image and emits a persisted image event", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Show image task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  // 1x1 transparent PNG.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const imagePath = path.join(task.worktreePath, "shots", "home.png");
  fs.mkdirSync(path.dirname(imagePath), { recursive: true });
  fs.writeFileSync(imagePath, png);

  const text = await toolSession.invoke("show_image", { path: imagePath, caption: "  Home page  " });
  assert.match(text, /Shown in the conversation: home\.png/);

  const imageEvent = runEvents.find((event) => event.kind === "image");
  if (imageEvent?.kind !== "image") assert.fail("image event missing");
  assert.equal(imageEvent.attachment.name, "home.png");
  assert.equal(imageEvent.attachment.mimeType, "image/png");
  assert.equal(imageEvent.attachment.size, png.byteLength);
  assert.equal(imageEvent.caption, "Home page");
  assert.ok(imageEvent.attachment.storageId);

  const stored = await runService.readImageAttachment(imageEvent.attachment.storageId ?? "");
  assert.deepEqual(Buffer.from(stored), png);

  const records = await runService.listRunEvents(result.runId ?? "");
  const record = records.find((entry) => entry.kind === "image");
  assert.ok(record);
  assert.equal((record.payload.attachment as { name?: unknown }).name, "home.png");
  assert.equal(record.payload.caption, "Home page");

  const outside = path.join(repo, "outside.png");
  fs.writeFileSync(outside, png);
  await assert.rejects(toolSession.invoke("show_image", { path: outside }), /inside the task worktree/);
  const note = path.join(task.worktreePath, "note.txt");
  fs.writeFileSync(note, "hello");
  await assert.rejects(toolSession.invoke("show_image", { path: note }), /PNG, JPEG, WebP, or GIF/);
  await assert.rejects(toolSession.invoke("show_image", { path: "relative.png" }), /absolute/);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService screenshot stores a PNG, mirrors an image event, and returns the path", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Screenshot task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  // 1x1 transparent PNG.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const calls: ScreenshotInput[] = [];
  const backend: ScreenshotBackend = {
    capture: async (input) => {
      calls.push(input);
      return { png, width: 1600, height: 1000, sourceLabel: 'window "Safari"' };
    },
    list: async () => "displays (1):\n- 0: 1512×982 @2x (primary)\nwindows (1):\n- Safari",
  };
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    undefined,
    { screenshotBackend: backend },
  );
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const text = await toolSession.invoke("screenshot", { target: "app-window", app: "safari", maxWidth: 800 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { target: "app-window", app: "safari", display: null, rect: null, maxWidth: 800 });
  const savedPath = /Screenshot saved: (\S+)/.exec(text)?.[1] ?? "";
  assert.ok(savedPath.startsWith(path.join(stateRoot, "screenshots", task.id) + path.sep), `unexpected path ${savedPath}`);
  assert.deepEqual(readFileSync(savedPath), png);
  assert.match(text, /window "Safari", 1600×1000 PNG/);
  assert.match(text, /shown in the conversation/);

  const imageEvent = runEvents.find((event) => event.kind === "image");
  if (imageEvent?.kind !== "image") assert.fail("image event missing");
  assert.equal(imageEvent.attachment.mimeType, "image/png");
  assert.equal(imageEvent.attachment.size, png.byteLength);
  assert.match(imageEvent.caption ?? "", /window "Safari" → 1600×1000/);
  const stored = await runService.readImageAttachment(imageEvent.attachment.storageId ?? "");
  assert.deepEqual(Buffer.from(stored), png);

  const records = await runService.listRunEvents(result.runId ?? "");
  assert.ok(records.some((entry) => entry.kind === "image"));

  const listing = await toolSession.invoke("screenshot", { target: "list" });
  assert.match(listing, /displays \(1\)/);
  assert.equal(calls.length, 1); // list never captures

  await assert.rejects(toolSession.invoke("screenshot", { target: "app-window" }), /app is required/);
  await assert.rejects(toolSession.invoke("screenshot", { target: "bogus" }), /target must be/);
  await assert.rejects(toolSession.invoke("screenshot", { rect: "1,2" }), /x,y,width,height/);
  await assert.rejects(toolSession.invoke("screenshot", { display: -1 }), /display must be >= 0/);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService show_text emits a persisted text-preview event", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Show text task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const notePath = path.join(task.worktreePath, "notes", "readme.md");
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  fs.writeFileSync(notePath, "# Hello\nworld\n");

  const text = await toolSession.invoke("show_text", { path: notePath, caption: "  README  " });
  assert.equal(text, "Shown in the conversation: readme.md");

  const previewEvent = runEvents.find((event) => event.kind === "text-preview");
  if (previewEvent?.kind !== "text-preview") assert.fail("text-preview event missing");
  assert.equal(previewEvent.name, "readme.md");
  assert.equal(previewEvent.content, "# Hello\nworld\n");
  assert.equal(previewEvent.caption, "README");
  assert.equal(previewEvent.truncated, false);

  const records = await runService.listRunEvents(result.runId ?? "");
  const record = records.find((entry) => entry.kind === "text-preview");
  assert.ok(record);
  assert.equal(record.payload.name, "readme.md");
  assert.equal(record.payload.content, "# Hello\nworld\n");
  assert.equal(record.payload.caption, "README");
  assert.equal(record.payload.truncated, false);

  const longPath = path.join(task.worktreePath, "long.txt");
  fs.writeFileSync(longPath, `${"a".repeat(64 * 1024)}TAIL`);
  const truncated = await toolSession.invoke("show_text", { path: longPath });
  assert.match(truncated, /truncated/);
  const truncatedEvent = runEvents.filter((event) => event.kind === "text-preview").at(-1);
  if (truncatedEvent?.kind !== "text-preview") assert.fail("truncated text-preview missing");
  assert.equal(truncatedEvent.truncated, true);
  assert.equal(truncatedEvent.content.includes("TAIL"), false);

  const outside = path.join(repo, "outside.txt");
  fs.writeFileSync(outside, "secret");
  await assert.rejects(toolSession.invoke("show_text", { path: outside }), /inside the task worktree/);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const imagePath = path.join(task.worktreePath, "shot.png");
  fs.writeFileSync(imagePath, png);
  await assert.rejects(toolSession.invoke("show_text", { path: imagePath }), /images or binary/);
  await assert.rejects(toolSession.invoke("show_text", { path: "relative.md" }), /absolute/);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService create_agent adds a teammate without changing the default", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Create agent task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const text = await toolSession.invoke("create_agent", {
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    workspaceMode: "read_write",
    accessCeiling: "full",
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
    reasoningEffort: "high",
  });
  assert.match(text, /Created Agent Scout \(agent_/);

  const agents = new AgentService(projectService.getStateStore());
  const created = (await agents.listAgents()).find((agent) => agent.name === "Scout");
  assert.ok(created);
  assert.equal(created.workspaceMode, "read_write");
  assert.equal(created.accessCeiling, "full");
  assert.deepEqual(created.runtimeDefaults, {
    runtimeId: "opencode",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: "high",
  });
  assert.equal((await agents.getPreferences()).defaultAgentId, "agent_generalist");

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService update_agent patches roster fields without rewriting the snapshot", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Update agent task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);
  const snapshotInstructions = (await projectService.getTask(task.id)).agentSnapshot?.instructions;

  await assert.rejects(toolSession.invoke("update_agent", {
    instructions: "Be brief and keep diffs small.",
  }), /id required/);
  const text = await toolSession.invoke("update_agent", {
    id: "agent_generalist",
    instructions: "Be brief and keep diffs small.",
    accessCeiling: "ask",
  });
  assert.match(text, /Updated Agent Generalist \(agent_generalist\)/);

  const agents = new AgentService(projectService.getStateStore());
  const generalist = (await agents.listAgents()).find((agent) => agent.id === "agent_generalist");
  assert.ok(generalist);
  assert.equal(generalist.instructions, "Be brief and keep diffs small.");
  assert.equal(generalist.accessCeiling, "ask");
  assert.equal(generalist.name, "Generalist");
  assert.equal(generalist.workspaceMode, "read_write");
  assert.equal((await projectService.getTask(task.id)).agentSnapshot?.instructions, snapshotInstructions);
  assert.equal((await agents.getPreferences()).defaultAgentId, "agent_generalist");

  const builderBefore = (await agents.listAgents()).find((agent) => agent.id === "agent_builder");
  const builderText = await toolSession.invoke("update_agent", {
    id: "agent_builder",
    workspaceMode: "read_only",
  });
  assert.match(builderText, /Updated Agent Builder \(agent_builder\)/);
  const builder = (await agents.listAgents()).find((agent) => agent.id === "agent_builder");
  assert.equal(builder?.workspaceMode, "read_only");
  assert.equal(builder?.instructions, builderBefore?.instructions);

  await assert.rejects(toolSession.invoke("update_agent", { id: "agent_missing", name: "Nope" }), /Unknown Agent/);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService list tools return compact roster and project rows", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "List tools task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const agents = await toolSession.invoke("list_agents", {});
  assert.match(agents, /Agents 5 · default agent:agent_generalist/);
  assert.match(agents, /agent_generalist  Generalist  rw\/full  default  current/);
  assert.match(agents, /agent_manager  Manager  ro\/auto/);
  assert.doesNotMatch(agents, /pragmatic generalist/i);
  assert.doesNotMatch(agents, /Return a concise summary/);

  const filtered = await toolSession.invoke("list_agents", { query: "builder" });
  assert.match(filtered, /agent_builder/);
  assert.doesNotMatch(filtered, /agent_generalist  Generalist/);

  const squads = await toolSession.invoke("list_squads", {});
  assert.equal(squads, "No active Squads.");

  const tasks = await toolSession.invoke("list_tasks", {});
  assert.match(tasks, /Tasks 1 in this project/);
  assert.match(tasks, new RegExp(`${task.id}  running  agent:agent_generalist  List tools task  this`));
  assert.equal(tasks.includes(task.worktreePath), false);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService inspect_agent returns full contract and runtime defaults by id", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Inspect agent task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  // 1. inspect_agent on agent_generalist returns real instructions, outputContract, runtime, and compact header
  const generalist = await toolSession.invoke("inspect_agent", { agentId: "agent_generalist" });
  assert.match(generalist, /^agent_generalist  Generalist  active  rw\/full  default  current/);
  assert.match(generalist, /Description: A flexible collaborator for planning, implementation, and everyday repository work\./);
  assert.match(generalist, /Runtime defaults: inherit\n  runtimeId: inherit\n  profileId: -\n  providerId: -\n  modelId: -\n  reasoningEffort: -/);
  assert.match(generalist, /Instructions:\nWork as a pragmatic generalist\. Inspect current evidence, keep changes scoped, and surface uncertainty clearly\./);
  assert.match(generalist, /Output contract:\nReturn a concise summary of the work, changed files, checks run, and any unresolved risks\./);

  // 2. list_agents still omits those bulky fields
  const agentsList = await toolSession.invoke("list_agents", {});
  assert.doesNotMatch(agentsList, /pragmatic generalist/i);
  assert.doesNotMatch(agentsList, /Return a concise summary/);

  // 3. Unknown agent id throws / rejects
  await assert.rejects(
    toolSession.invoke("inspect_agent", { agentId: "agent_unknown" }),
    /Unknown Agent: agent_unknown/,
  );

  // 4. Inspect an agent with configured runtime defaults and archived agent
  const agents = new AgentService(projectService.getStateStore());
  const created = await agents.createAgent({
    name: "Specialist",
    description: "Deep specialist",
    instructions: "Follow custom deep instructions.",
    outputContract: "Deliver deep artifacts.",
    icon: "search",
    color: "#e07a3f",
    workspaceMode: "read_only",
    accessCeiling: "ask",
    runtimeDefaults: {
      runtimeId: "opencode",
      profileId: "prod",
      model: { providerId: "openai", modelId: "gpt-5" },
      reasoningEffort: "high",
    },
  });
  const custom = await toolSession.invoke("inspect_agent", { agentId: created.id });
  assert.match(custom, new RegExp(`^${created.id}  Specialist  active  ro/ask`));
  assert.match(custom, /Runtime defaults:\n  runtimeId: opencode\n  profileId: prod\n  providerId: openai\n  modelId: gpt-5\n  reasoningEffort: high/);
  assert.match(custom, /Instructions:\nFollow custom deep instructions\./);
  assert.match(custom, /Output contract:\nDeliver deep artifacts\./);

  // Archive this agent and verify inspect_agent still loads it
  await agents.archiveAgent(created.id);
  const archived = await toolSession.invoke("inspect_agent", { agentId: created.id });
  assert.match(archived, new RegExp(`^${created.id}  Specialist  archived  ro/ask`));

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService inspect_usage returns compact provider rows from UsageService.snapshot", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Inspect usage task",
    checkCommand: "",
    accessMode: "auto",
  });
  const reads: Array<{ includeExperimental?: boolean }> = [];
  const refreshes: string[] = [];
  const usageService = {
    snapshot(options: { includeExperimental?: boolean } = {}) {
      reads.push(options);
      return {
        fetchedAt: "2026-08-31T00:00:00.000Z",
        providers: [
          {
            id: "codex" as const,
            label: "Codex",
            mark: "C",
            status: "ready" as const,
            plan: "plus",
            windows: [{ id: "primary", label: "5-hour window", usedPercent: 24, resetsAt: null, windowDurationMinutes: 300 }],
            consumption: { periodLabel: "Last 7 days", totalTokens: 175, estimatedCost: null, currency: null, source: "account" as const },
            balance: null,
            source: "app-server" as const,
            confidence: "reported" as const,
            fetchedAt: "2026-08-31T00:00:00.000Z",
            message: "Live account limits",
            experimental: false,
          },
          {
            id: "grok" as const,
            label: "Grok",
            mark: "G",
            status: "no-credentials" as const,
            plan: null,
            windows: [],
            consumption: null,
            balance: null,
            source: null,
            confidence: "unavailable" as const,
            fetchedAt: null,
            message: "Paste a Grok token, or sign in with Grok CLI.",
            experimental: false,
            secret: "sk-live-secret-value",
          },
        ],
      };
    },
    async refreshProvider(providerId: string) {
      refreshes.push(providerId);
      return this.snapshot({ includeExperimental: true }).providers[0]!;
    },
    async refresh() {
      refreshes.push("all");
      return this.snapshot({ includeExperimental: true });
    },
  };
  const agentService = new AgentService(projectService.getStateStore());
  const generalist = (await agentService.listAgents()).find((agent) => agent.id === "agent_generalist")!;
  await agentService.updateAgent({
    ...generalist,
    runtimeDefaults: {
      runtimeId: "codex",
      profileId: null,
      model: { providerId: null, modelId: "gpt-5.6-sol" },
      reasoningEffort: "high",
    },
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake), undefined, undefined, undefined, { usageService });
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const text = await toolSession.invoke("inspect_usage", {});
  assert.deepEqual(reads, [{ includeExperimental: false }]);
  assert.match(text, /^codex  Codex  ready  plus  5-hour=24%  175tok\/Last 7 days$/m);
  assert.match(text, /^grok  Grok  no-credentials  Paste a Grok token, or sign in with Grok CLI\.$/m);
  assert.doesNotMatch(text, /sk-live-secret-value/);
  assert.doesNotMatch(text, /Live account limits/);

  const filtered = await toolSession.invoke("inspect_usage", { providerId: "grok", includeExperimental: true });
  assert.deepEqual(reads[1], { includeExperimental: true });
  assert.equal(filtered, "grok  Grok  no-credentials  Paste a Grok token, or sign in with Grok CLI.");
  assert.doesNotMatch(filtered, /codex/);

  const agentUsage = JSON.parse(await toolSession.invoke("inspect_agent_usage", {
    agentId: "agent_generalist",
    refresh: true,
  })) as Record<string, any>;
  assert.equal(agentUsage.runtime.modelId, "gpt-5.6-sol");
  assert.equal(agentUsage.routingFactors.intelligenceRank, 4);
  assert.equal(agentUsage.usage.remainingPercent, 76);
  assert.equal(agentUsage.usage.scope, "shared-provider-account");

  const routing = JSON.parse(await toolSession.invoke("list_model_routing_factors", { refresh: true })) as Record<string, any>;
  assert.equal(routing.rankingVersion, "2026-09-22");
  assert.equal(routing.models[0].modelId, "claude-fable-5-1");
  assert.deepEqual(refreshes, ["codex", "all"]);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService create_squad adds a squad without changing the default", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Create squad task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const text = await toolSession.invoke("create_squad", {
    name: "Delivery",
    description: "Leader plus reviewer",
    icon: "hammer",
    color: "#123456",
    leaderAgentId: "agent_generalist",
    memberAgentIds: "agent_generalist\nagent_reviewer",
  });
  assert.match(text, /Created Squad Delivery \(squad_/);

  const agents = new AgentService(projectService.getStateStore());
  const created = (await agents.listSquads()).find((squad) => squad.name === "Delivery");
  assert.ok(created);
  assert.equal(created.description, "Leader plus reviewer");
  assert.equal(created.icon, "hammer");
  assert.equal(created.color, "#123456");
  assert.equal(created.leaderAgentId, "agent_generalist");
  assert.deepEqual(created.memberAgentIds, ["agent_generalist", "agent_reviewer"]);
  assert.equal(created.protocol, "leader_dispatch");
  assert.deepEqual((await agents.getPreferences()).defaultOwner, { type: "agent", id: "agent_generalist" });
  assert.equal((await agents.getPreferences()).defaultAgentId, "agent_generalist");

  await assert.rejects(toolSession.invoke("create_squad", {
    name: "Solo",
    leaderAgentId: "agent_generalist",
    memberAgentIds: "agent_generalist",
  }), /at least two/i);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService create_project creates a git project through the shared service", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const parent = mkdtempSync(path.join(os.tmpdir(), "ctx-create-project-parent-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Create project task",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const runEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => runEvents.push(event));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  await assert.rejects(
    toolSession.invoke("create_project", { name: "made", parentPath: path.join(parent, "missing") }),
    /Directory does not exist/,
  );

  const text = await toolSession.invoke("create_project", { name: "  Made Project  ", parentPath: parent, initGit: true });
  assert.match(text, /Created project Made Project \(repo_/);
  assert.match(text, /Git was initialized with a baseline commit/);
  assert.match(text, /It does not change this task/);

  const projectDir = path.join(parent, "Made Project");
  assert.equal(fs.existsSync(path.join(projectDir, ".git")), true);
  assert.equal(fs.existsSync(path.join(projectDir, "README.md")), true);
  const created = (await projectService.listProjects()).find((project) => project.name === "Made Project");
  assert.ok(created);
  assert.equal(created.repoRoot, fs.realpathSync(projectDir));
  assert.equal(text.includes(created.repoId), true);
  assert.equal(text.includes(created.repoRoot), true);
  // The renderer learns the new project through the event emitted under its repo id.
  assert.equal(runEvents.some((event) => event.taskId === created.repoId && event.kind === "status"), true);
  // The current task and its repo stay untouched.
  assert.equal((await projectService.getTask(task.id)).repoId, preflight.repoId);
  assert.equal((await projectService.getTask(task.id)).title, "Create project task");

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService create_task starts an isolated sibling run", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Create task tool",
    checkCommand: "",
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const runEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => runEvents.push(event));
  await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  const text = await toolSession.invoke("create_task", {
    title: "  Fix filter stickiness  ",
    accessMode: "full",
    ownerType: "agent",
    ownerId: "agent_reviewer",
    placement: "isolated",
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  });
  assert.match(text, /Created task Fix filter stickiness \(task_/);
  assert.match(text, /started its first run/);

  const created = (await projectService.listTasks()).find((item) => item.title === "Fix filter stickiness");
  assert.ok(created);
  assert.equal(created.repoId, task.repoId);
  assert.equal(created.placement, "isolated");
  assert.equal(created.status, "running");
  assert.equal(created.accessMode, "full");
  assert.equal(created.ownerAgentId, "agent_reviewer");
  assert.deepEqual(created.owner, { type: "agent", id: "agent_reviewer" });
  assert.equal(created.initialMessage, "Fix filter stickiness");
  assert.notEqual(created.worktreePath, task.worktreePath);
  assert.deepEqual(created.runtimeTarget, {
    runtimeId: "opencode",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: null,
  });
  assert.equal(fake.starts.length, 2);
  assert.equal(fake.starts[1]?.cwd, created.worktreePath);
  assert.equal((await projectService.getTask(task.id)).title, "Create task tool");

  const inherited = await toolSession.invoke("create_task", { title: "Follow-up polish" });
  assert.match(inherited, /Created task Follow-up polish \(task_/);
  const sibling = (await projectService.listTasks()).find((item) => item.title === "Follow-up polish");
  assert.ok(sibling);
  assert.equal(sibling.accessMode, "ask");
  assert.equal(sibling.placement, "isolated");
  assert.equal(sibling.ownerAgentId, "agent_generalist");
  assert.deepEqual(sibling.owner, { type: "agent", id: "agent_generalist" });
  assert.equal(sibling.initialMessage, "Follow-up polish");
  assert.equal(sibling.status, "running");
  assert.equal(fake.starts.length, 3);

  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const squadOwned = await toolSession.invoke("create_task", {
    title: "Squad review",
    ownerType: "squad",
    ownerId: squad.id,
  });
  assert.match(squadOwned, /Created task Squad review \(task_/);
  const squadTask = (await projectService.listTasks()).find((item) => item.title === "Squad review");
  assert.ok(squadTask);
  assert.equal(squadTask.ownerAgentId, "agent_generalist");
  assert.deepEqual(squadTask.owner, { type: "squad", id: squad.id });
  assert.equal(squadTask.status, "running");
  assert.equal(fake.starts.length, 4);

  const queued = await toolSession.invoke("create_task", { title: "Queue docs pass", autostart: false });
  assert.match(queued, /Created task Queue docs pass \(task_/);
  assert.match(queued, /without starting it/);
  const queuedTask = (await projectService.listTasks()).find((item) => item.title === "Queue docs pass");
  assert.ok(queuedTask);
  assert.equal(queuedTask.status, "ready_to_run");
  assert.equal(fake.starts.length, 4);
  assert.equal(
    runEvents.some((event) => event.kind === "status" && event.taskId === queuedTask.id && event.status === "ready_to_run"),
    true,
  );

  const scheduledAt = new Date(Date.now() + 60 * 60_000).toISOString();
  const scheduled = await toolSession.invoke("create_task", {
    title: "Scheduled docs pass",
    startMode: "scheduled",
    scheduledAt,
  });
  assert.match(scheduled, /without starting it/);
  assert.match(scheduled, /one-shot first run is scheduled/);
  const scheduledTask = (await projectService.listTasks()).find((item) => item.title === "Scheduled docs pass");
  assert.ok(scheduledTask);
  assert.equal(scheduledTask.status, "ready_to_run");
  assert.equal(scheduledTask.startMode, "scheduled");
  assert.equal(scheduledTask.scheduledAt, scheduledAt);
  assert.equal(fake.starts.length, 4);

  const rescheduledAt = new Date(Date.now() + 90 * 60_000).toISOString();
  await toolSession.invoke("update_task", {
    taskId: scheduledTask.id,
    startMode: "scheduled",
    scheduledAt: rescheduledAt,
  });
  assert.equal((await projectService.getTask(scheduledTask.id)).scheduledAt, rescheduledAt);
  assert.equal(fake.starts.length, 4);

  await toolSession.invoke("update_task", { taskId: scheduledTask.id, startMode: "manual" });
  const unscheduledTask = await projectService.getTask(scheduledTask.id);
  assert.equal(unscheduledTask.startMode, "manual");
  assert.equal(unscheduledTask.scheduledAt, undefined);
  assert.equal(fake.starts.length, 4);

  const reviewer = (await agents.listAgents()).find((item) => item.id === "agent_reviewer");
  assert.ok(reviewer);
  const reviewerRuntime: RuntimeTarget = {
    runtimeId: "opencode",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-3-5-sonnet" },
    reasoningEffort: null,
  };
  await agents.updateAgent({ ...reviewer, runtimeDefaults: reviewerRuntime });

  // Update queued task to squad
  const updatedToSquad = await toolSession.invoke("update_task_owner", {
    taskId: queuedTask.id,
    ownerType: "squad",
    ownerId: squad.id,
  });
  assert.match(updatedToSquad, /Updated owner of task Queue docs pass \(task_/);
  assert.match(updatedToSquad, new RegExp(`to squad:${squad.id}`));
  assert.match(updatedToSquad, /It does not change this task/);
  const queuedAfterSquad = await projectService.getTask(queuedTask.id);
  assert.equal(queuedAfterSquad.ownerAgentId, squad.leaderAgentId);
  assert.deepEqual(queuedAfterSquad.owner, { type: "squad", id: squad.id });
  assert.ok(queuedAfterSquad.squadSnapshot);
  assert.equal(queuedAfterSquad.squadSnapshot?.squadId, squad.id);
  assert.equal(queuedAfterSquad.status, "ready_to_run");
  // Caller task is untouched
  const callerAfterSquad = await projectService.getTask(task.id);
  assert.equal(callerAfterSquad.title, "Create task tool");
  assert.equal(callerAfterSquad.ownerAgentId, "agent_generalist");
  assert.deepEqual(callerAfterSquad.owner, { type: "agent", id: "agent_generalist" });

  // Update queued task to agent (agent_reviewer)
  const updatedToAgent = await toolSession.invoke("update_task_owner", {
    taskId: queuedTask.id,
    ownerType: "agent",
    ownerId: "agent_reviewer",
  });
  assert.match(updatedToAgent, /Updated owner of task Queue docs pass \(task_/);
  assert.match(updatedToAgent, /to agent:agent_reviewer/);
  assert.match(updatedToAgent, /It does not change this task/);
  const queuedAfterAgent = await projectService.getTask(queuedTask.id);
  assert.equal(queuedAfterAgent.ownerAgentId, "agent_reviewer");
  assert.deepEqual(queuedAfterAgent.owner, { type: "agent", id: "agent_reviewer" });
  assert.equal(queuedAfterAgent.squadSnapshot, null);
  // inherit runtime follows the new Agent
  assert.deepEqual(queuedAfterAgent.runtimeTarget, reviewerRuntime);
  assert.deepEqual(queuedAfterAgent.runtimeSelection, { mode: "inherit", target: null });
  assert.equal(queuedAfterAgent.status, "ready_to_run");
  // Caller task is untouched
  const callerAfterAgent = await projectService.getTask(task.id);
  assert.equal(callerAfterAgent.title, "Create task tool");
  assert.equal(callerAfterAgent.ownerAgentId, "agent_generalist");
  assert.deepEqual(callerAfterAgent.owner, { type: "agent", id: "agent_generalist" });

  const started = await toolSession.invoke("start_task", { taskId: queuedTask.id });
  assert.match(started, /Started task Queue docs pass \(task_/);
  assert.equal((await projectService.getTask(queuedTask.id)).status, "running");
  assert.equal((await projectService.getTask(queuedTask.id)).ownerAgentId, "agent_reviewer");
  assert.deepEqual((await projectService.getTask(queuedTask.id)).owner, { type: "agent", id: "agent_reviewer" });
  assert.equal(fake.starts.length, 5);
  assert.equal(fake.starts[4]?.cwd, queuedTask.worktreePath);
  // start_task does not switch the caller's task.
  assert.equal((await projectService.getTask(task.id)).title, "Create task tool");
  assert.deepEqual((await projectService.getTask(task.id)).owner, { type: "agent", id: "agent_generalist" });

  await assert.rejects(toolSession.invoke("start_task", { taskId: queuedTask.id }), /must be ready_to_run or needs_attention/);
  await assert.rejects(toolSession.invoke("start_task", {}), /taskId required/);
  await assert.rejects(toolSession.invoke("start_task", { taskId: "task_missing" }), /Unknown task/);

  // update_task_owner rejects running tasks
  await assert.rejects(
    toolSession.invoke("update_task_owner", { taskId: queuedTask.id, ownerId: "agent_generalist" }),
    /Task owner cannot be changed while the task is running/,
  );
  await assert.rejects(
    toolSession.invoke("update_task_owner", { taskId: created.id, ownerId: "agent_reviewer" }),
    /Task owner cannot be changed while the task is running/,
  );
  await assert.rejects(toolSession.invoke("update_task_owner", {}), /taskId required/);
  await assert.rejects(toolSession.invoke("update_task_owner", { taskId: queuedTask.id }), /ownerId required/);
  await assert.rejects(toolSession.invoke("update_task_owner", { taskId: "task_missing", ownerId: "agent_reviewer" }), /Unknown task/);

  const otherRepo = makeRepo();
  const otherPreflight = await projectService.selectRepository(otherRepo);
  const otherTask = await projectService.createTask({
    repoId: otherPreflight.repoId,
    title: "Other project",
    checkCommand: "",
    accessMode: "auto",
  });
  await assert.rejects(toolSession.invoke("start_task", { taskId: otherTask.id }), /Task is not in this project/);
  assert.equal((await projectService.getTask(otherTask.id)).status, "ready_to_run");

  // update_task_owner rejects tasks in other projects
  await assert.rejects(
    toolSession.invoke("update_task_owner", { taskId: otherTask.id, ownerId: "agent_reviewer" }),
    /Task is not in this project/,
  );
  assert.equal((await projectService.getTask(otherTask.id)).ownerAgentId, "agent_generalist");

  await assert.rejects(toolSession.invoke("create_task", {}), /title required/);
  await assert.rejects(toolSession.invoke("create_task", {
    title: "Nope",
    ownerType: "squad",
    ownerId: squad.id,
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  }), /Squad owners cannot override runtime/);

  // update_task validation: requires taskId and at least one field
  await assert.rejects(toolSession.invoke("update_task", {}), /taskId required/);
  await assert.rejects(toolSession.invoke("update_task", { taskId: otherTask.id }), /at least one field to change/);
  await assert.rejects(toolSession.invoke("update_task", { taskId: "task_missing", title: "Missing" }), /Unknown task/);
  await assert.rejects(toolSession.invoke("update_task", { taskId: otherTask.id, title: "Nope" }), /Task is not in this project/);

  // update_task rejects desk targets
  const deskId = deskTaskId(preflight.repoId);
  await assert.rejects(toolSession.invoke("update_task", { taskId: deskId, title: "Desk patch" }), /Desk is not a construction task/);

  // update_task rejects running tasks for owner, accessMode, runtime, message
  await assert.rejects(
    toolSession.invoke("update_task", { taskId: queuedTask.id, ownerId: "agent_generalist" }),
    /Task owner cannot be changed while the task is running/,
  );
  await assert.rejects(
    toolSession.invoke("update_task", { taskId: queuedTask.id, accessMode: "full" }),
    /Task access mode cannot be changed while the task is running/,
  );
  await assert.rejects(
    toolSession.invoke("update_task", { taskId: queuedTask.id, runtimeId: "opencode" }),
    /Task runtime cannot be changed while the task is running/,
  );
  await assert.rejects(
    toolSession.invoke("update_task", { taskId: queuedTask.id, message: "New prompt" }),
    /Task initial message can only be changed before the task has started/,
  );

  // update_task rejects squad owner with runtime override
  await assert.rejects(toolSession.invoke("update_task", {
    taskId: otherTask.id,
    ownerType: "squad",
    ownerId: squad.id,
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  }), /Squad owners cannot override runtime/);

  // Create a queued Todo task to test update_task fields and events
  const todoTask = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Original todo title",
    checkCommand: "",
    accessMode: "ask",
  });
  assert.equal(todoTask.status, "ready_to_run");
  assert.equal(todoTask.title, "Original todo title");
  assert.equal(todoTask.initialMessage, "Original todo title");

  const emittedEvents: TaskRunEvent[] = [];
  const unsubscribe = runService.subscribe((event) => emittedEvents.push(event));

  // 1. Update title only: emits status and task-renamed on target, caller task unchanged
  const titleResult = await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    title: "Custom renamed title",
  });
  assert.match(titleResult, /Updated task Custom renamed title \(task_/);
  assert.match(titleResult, /It does not change this task/);
  const afterRename = await projectService.getTask(todoTask.id);
  assert.equal(afterRename.title, "Custom renamed title");
  assert.equal(afterRename.initialMessage, "Original todo title");
  // Caller task is untouched
  const callerAfterTitle = await projectService.getTask(task.id);
  assert.equal(callerAfterTitle.title, "Create task tool");
  assert.equal(callerAfterTitle.accessMode, "auto");
  assert.ok(emittedEvents.some((e) => e.taskId === todoTask.id && e.kind === "task-renamed" && (e as { title: string }).title === "Custom renamed title"));
  assert.ok(emittedEvents.some((e) => e.taskId === todoTask.id && e.kind === "status"));

  // 2. Update message when title was already customized: title stays customized
  const messageResult = await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    message: "Brand new initial prompt",
  });
  assert.match(messageResult, /Updated task Custom renamed title \(task_/);
  const afterMessage = await projectService.getTask(todoTask.id);
  assert.equal(afterMessage.title, "Custom renamed title");
  assert.equal(afterMessage.initialMessage, "Brand new initial prompt");

  // 3. Update message when title still equals old initialMessage: syncs title with message
  const syncedTodo = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Sync title and message",
    checkCommand: "",
    accessMode: "ask",
  });
  emittedEvents.length = 0;
  const syncedResult = await toolSession.invoke("update_task", {
    taskId: syncedTodo.id,
    message: "Brand new synced message",
  });
  assert.match(syncedResult, /Updated task Brand new synced message/);
  const afterSynced = await projectService.getTask(syncedTodo.id);
  assert.equal(afterSynced.title, "Brand new synced message");
  assert.equal(afterSynced.initialMessage, "Brand new synced message");
  assert.ok(emittedEvents.some((e) => e.taskId === syncedTodo.id && e.kind === "task-renamed" && (e as { title: string }).title === "Brand new synced message"));

  // 4. Update accessMode: changes target, caller accessMode unchanged
  const accessResult = await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    accessMode: "full",
  });
  assert.match(accessResult, /Updated task Custom renamed title/);
  const afterAccess = await projectService.getTask(todoTask.id);
  assert.equal(afterAccess.accessMode, "full");
  const callerAfterAccess = await projectService.getTask(task.id);
  assert.equal(callerAfterAccess.accessMode, "auto");

  // 5. Update runtime override and inheritRuntime
  await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    runtimeId: "opencode",
    providerId: "anthropic",
    modelId: "claude-3-5-sonnet",
  });
  const afterRuntimeOverride = await projectService.getTask(todoTask.id);
  assert.equal(afterRuntimeOverride.runtimeSelection.mode, "override");
  assert.equal(afterRuntimeOverride.runtimeTarget?.model?.modelId, "claude-3-5-sonnet");

  await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    inheritRuntime: true,
  });
  const afterInherit = await projectService.getTask(todoTask.id);
  assert.equal(afterInherit.runtimeSelection.mode, "inherit");

  // 6. Update owner to squad, and verify squad cannot override runtime
  await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    ownerType: "squad",
    ownerId: squad.id,
  });
  const afterSquad = await projectService.getTask(todoTask.id);
  assert.deepEqual(afterSquad.owner, { type: "squad", id: squad.id });
  assert.equal(afterSquad.ownerAgentId, squad.leaderAgentId);

  await assert.rejects(
    toolSession.invoke("update_task", { taskId: todoTask.id, runtimeId: "opencode", providerId: "openai", modelId: "gpt-5" }),
    /Squad owners cannot override runtime/,
  );
  await assert.rejects(
    toolSession.invoke("update_task", { taskId: todoTask.id, inheritRuntime: true }),
    /Squad owners cannot override runtime/,
  );

  // 7. Update owner back to agent
  await toolSession.invoke("update_task", {
    taskId: todoTask.id,
    ownerType: "agent",
    ownerId: "agent_reviewer",
  });
  const afterAgent = await projectService.getTask(todoTask.id);
  assert.deepEqual(afterAgent.owner, { type: "agent", id: "agent_reviewer" });

  // delete_task validation:
  await assert.rejects(toolSession.invoke("delete_task", {}), /taskId required/);
  await assert.rejects(toolSession.invoke("delete_task", { taskId: "task_missing" }), /Unknown task/);
  await assert.rejects(toolSession.invoke("delete_task", { taskId: otherTask.id }), /Task is not in this project/);
  await assert.rejects(toolSession.invoke("delete_task", { taskId: task.id }), /A task cannot delete itself/);
  await assert.rejects(toolSession.invoke("delete_task", { taskId: queuedTask.id }), /Only unstarted ready_to_run tasks can be deleted/);

  // Successfully delete queued todoTask
  const deleteResult = await toolSession.invoke("delete_task", { taskId: todoTask.id });
  assert.match(deleteResult, /Deleted task/);
  await assert.rejects(() => projectService.getTask(todoTask.id), /Unknown task/);
  assert.equal(fs.existsSync(todoTask.worktreePath), false);

  unsubscribe();

  for (const taskId of [task.id, created.id, sibling.id, squadTask.id, queuedTask.id, otherTask.id, todoTask.id, syncedTodo.id]) {
    await runService.stopTask(taskId).catch(() => undefined);
  }
});

test("TaskRunService keeps idle delivery sessions for follow-up and releases them only after accept", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const first = await projectService.createTask({ repoId: preflight.repoId, title: "First task", checkCommand: "" });
  const second = await projectService.createTask({ repoId: preflight.repoId, title: "Second task", checkCommand: "" });
  const firstFake = new FakeOpenCodeRun();
  const secondFake = new FakeOpenCodeRun();
  const fakes = [firstFake, secondFake];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fakes.shift()!));
  const persistedStatusesAtCheckingEvent: Array<Promise<TaskRecord["status"]>> = [];
  runService.subscribe((event) => {
    if (event.kind === "status" && event.status === "checking") {
      persistedStatusesAtCheckingEvent.push(projectService.getTask(event.taskId).then((current) => current.status));
    }
  });

  await runService.runTask(first.id);
  firstFake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, first.id, "delivery_review");
  assert.equal(firstFake.stopped, false);
  assert.equal(await persistedStatusesAtCheckingEvent[0], "checking");

  await runService.runTask(second.id);
  assert.equal(secondFake.starts.length, 1);
  assert.equal((await projectService.getTask(second.id)).status, "running");
  assert.equal(firstFake.stopped, false);
  assert.equal((await projectService.getTask(first.id)).status, "delivery_review");

  await runService.sendFollowup({ taskId: first.id, message: "Please fix the review blockers." });
  await waitForCondition(() => firstFake.prompts.at(-1)?.prompt === "Please fix the review blockers.");
  assert.equal(firstFake.prompts.at(-1)?.prompt, "Please fix the review blockers.");
  assert.equal((await projectService.getTask(first.id)).status, "running");
  assert.equal((await projectService.getTask(second.id)).status, "running");

  firstFake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, first.id, "delivery_review");
  await runService.acceptDelivery(first.id);
  await waitForCondition(() => firstFake.stopped);
  assert.equal(secondFake.stopped, false);
  assert.equal((await projectService.getTask(second.id)).status, "running");

  await assert.rejects(() => runService.runTask(first.id), /accepted.*cannot be started again/i);
  await assert.rejects(() => runService.runDeliveryReview(first.id), /accepted.*cannot enter delivery review again/i);
  await assert.rejects(() => runService.recordProvisionalDecision(first.id, "deliver"), /must be in delivery_review.*accepted/i);
  await assert.rejects(() => runService.verifyImpactedClaim(first.id, "claim_missing"), /must be in delivery_review.*accepted/i);
  await assert.rejects(() => runService.acceptDelivery(first.id), /must be in delivery_review.*accepted/i);
  const persistedState = JSON.parse(readFileSync(path.join(stateRoot, "desktop-state.json"), "utf8")) as {
    deliveryReceipts: Record<string, unknown>;
  };
  assert.equal(Object.keys(persistedState.deliveryReceipts).length, 1);
});

test("TaskRunService shutdown parks idle delivery sessions instead of interrupting them", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Parked delivery", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  await runService.shutdown();
  assert.equal(fake.stopped, true);
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
  assert.equal((await projectService.getTask(task.id)).issue, null);
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.status, "idle");
  assert.equal(runs.at(-1)?.issue, null);

  await runService.acceptDelivery(task.id);
  assert.equal((await projectService.getTask(task.id)).status, "accepted");
});

test("acceptDelivery removes an accepted worktree when the app setting is enabled", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Delete on accept", checkCommand: "" });
  assert.equal(fs.existsSync(task.worktreePath), true);

  await projectService.updateAppSettings({ deleteWorktreeOnAccept: true });

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  const receipt = await runService.acceptDelivery(task.id);
  assert.equal(receipt.finalDecision, "accepted");
  assert.equal((await projectService.getTask(task.id)).status, "accepted");
  assert.equal(fs.existsSync(task.worktreePath), false);

  await runService.shutdown();
});

test("acceptDelivery keeps the worktree by default (retain)", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Retain on accept", checkCommand: "" });
  assert.equal(fs.existsSync(task.worktreePath), true);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  await runService.acceptDelivery(task.id);
  assert.equal(fs.existsSync(task.worktreePath), true);

  await runService.shutdown();
});

for (const deleteWorktreeOnAccept of [false, true]) {
  for (const options of [{ skipCheck: true }, { skipMerge: true }, { skipCheck: true, skipMerge: true }]) {
    test(`acceptDelivery follows worktree policy ${deleteWorktreeOnAccept} with ${JSON.stringify(options)}`, async () => {
      const repo = makeRepo();
      const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
      const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
      const preflight = await projectService.selectRepository(repo);
      const task = await projectService.createTask({ repoId: preflight.repoId, title: "Skip acceptance steps", checkCommand: "" });
      await projectService.updateAppSettings({ deleteWorktreeOnAccept });
      writeFileSync(path.join(task.worktreePath, "unmerged.txt"), "keep this diff\n");
      await projectService.runDeliveryReview(task.id);
      const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));

      const receipt = await runService.acceptDelivery(task.id, options);
      assert.equal(receipt.finalDecision, "accepted");
      assert.equal((await projectService.getTask(task.id)).status, "accepted");
      assert.equal(fs.existsSync(task.worktreePath), !deleteWorktreeOnAccept);
      const preview = await projectService.previewProjectFile(preflight.repoId, task.id, "unmerged.txt");
      assert.equal(preview.content, "keep this diff\n");
      assert.equal(fs.existsSync(repo), true);
      await runService.shutdown();
    });
  }

  for (const placement of ["isolated", "primary"] as const) {
    test(`abandonTask follows worktree policy ${deleteWorktreeOnAccept} for ${placement} tasks after stopping runs`, async () => {
      const repo = makeRepo();
      const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
      const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
      const preflight = await projectService.selectRepository(repo);
      const task = await projectService.createTask({ repoId: preflight.repoId, title: "Abandon workspace", placement, checkCommand: "" });
      await projectService.updateAppSettings({ deleteWorktreeOnAccept });
      const fake = new FakeOpenCodeRun();
      const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
      await runService.runTask(task.id);
      writeFileSync(path.join(task.worktreePath, "unfinished.txt"), "unfinished work\n");

      const abandoned = await runService.abandonTask(task.id);
      assert.equal(abandoned.status, "abandoned");
      assert.equal(fake.stopped, true);
      assert.deepEqual(fake.aborts, ["session-run"]);
      assert.equal(fs.existsSync(task.worktreePath), placement === "primary" || !deleteWorktreeOnAccept);
      assert.equal(fs.existsSync(repo), true);
      const preview = await projectService.previewProjectFile(preflight.repoId, task.id, "unfinished.txt");
      assert.equal(preview.content, "unfinished work\n");
      assert.equal((await runService.abandonTask(task.id)).status, "abandoned");
      await runService.shutdown();
    });
  }
}


test("TaskRunService shutdown lets a parked delivery session resume on follow-up", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Resume parked delivery", checkCommand: "" });
  const parked = new FakeOpenCodeRun();
  const resumed = new FakeOpenCodeRun();
  const fakes = [parked, resumed];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fakes.shift()!));

  await runService.runTask(task.id);
  parked.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  await runService.shutdown();

  await runService.sendFollowup({ taskId: task.id, message: "Please tweak it." });
  assert.deepEqual(resumed.resumes, ["session-run"]);
  assert.equal(resumed.prompts.at(-1)?.prompt, "Please tweak it.");
  assert.equal((await projectService.getTask(task.id)).status, "running");
});

test("live session snapshots are the stoppable handle; idle status without one is a no-op stop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Live session snapshot", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const snapshots: Array<{ revision: number; runIds: string[] }> = [];
  runService.subscribeLiveSessions((snapshot) => {
    snapshots.push({ revision: snapshot.revision, runIds: snapshot.sessions.map((session) => session.runId) });
  });

  assert.deepEqual(runService.listLiveSessions(), { revision: 0, sessions: [] });
  const started = await runService.runTask(task.id);
  const live = runService.listLiveSessions();
  assert.equal(live.sessions.length, 1);
  assert.equal(live.sessions[0]?.taskId, task.id);
  assert.equal(live.sessions[0]?.runId, started.runId);
  assert.equal(live.sessions[0]?.lane, "main");
  assert.equal(live.revision, 1);
  assert.deepEqual(snapshots.at(-1), { revision: 1, runIds: [started.runId] });

  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  assert.equal(runService.listLiveSessions().sessions.length, 1);
  assert.equal((await runService.listTaskAgentRuns(task.id)).at(-1)?.status, "idle");

  await runService.shutdown();
  assert.deepEqual(runService.listLiveSessions().sessions, []);
  assert.ok(snapshots.at(-1)!.revision > live.revision);
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
  assert.equal((await runService.listTaskAgentRuns(task.id)).at(-1)?.status, "idle");

  const stoppedTask = await runService.stopTask(task.id);
  assert.equal(stoppedTask.status, "delivery_review");
  const stoppedRun = await runService.stopAgentRun(started.runId!);
  assert.equal(stoppedRun.status, "idle");
  assert.deepEqual(runService.listLiveSessions().sessions, []);
});

test("TaskRunService shutdown still flags in-flight sessions as needing attention", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Interrupted run", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  await runService.shutdown();
  const recovered = await projectService.getTask(task.id);
  assert.equal(recovered.status, "needs_attention");
  assert.match(recovered.issue ?? "", /shut down/i);
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.status, "needs_attention");
});

test("TaskRunService leaves a permission request pending when OpenCode rejects the reply", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Rejected permission reply", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  fake.permissionResult = false;
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);
  fake.emit({
    kind: "permission",
    request: {
      requestId: "permission-rejected",
      sessionId: "session-run",
      action: "bash",
      resources: ["pwd"],
      metadata: { command: "pwd" },
    },
  });
  await waitForStatus(projectService, task.id, "needs_permission");
  await waitForCondition(() => runEvents.some((event) => event.kind === "permission" && event.request.requestId === "permission-rejected"));
  const eventCount = runEvents.length;

  assert.equal(await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: "session-run",
    requestId: "permission-rejected",
    reply: "once",
  }), false);
  assert.equal((await projectService.getTask(task.id)).status, "needs_permission");
  assert.equal(runEvents.length, eventCount);
  await runService.stopTask(task.id);
});

test("TaskRunService treats a runtime-cancelled elicitation approval as non-fatal", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Cancelled elicitation", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({
    kind: "permission",
    request: {
      requestId: "elicitation-one",
      sessionId: "session-run",
      action: "Computer Use approval",
      resources: ['Allow Computer Use to use "s2k"?'],
      metadata: { mode: "openaiForm", serverName: "cua_repl" },
    },
  });
  await waitForStatus(projectService, task.id, "needs_permission");

  // The runtime resolves the request itself (Codex serverRequest/resolved, e.g. turn interrupted).
  fake.emit({ kind: "permission-replied", sessionId: "session-run", requestId: "elicitation-one", reply: "cancelled" });
  await waitForStatus(projectService, task.id, "running");
  assert.equal(runEvents.some((event) => event.kind === "error"), false);
  // A late user reply to the stale prompt no longer matches the active run.
  await assert.rejects(() => runService.respondPermission({
    taskId: task.id,
    runId: "agent_run_stale",
    sessionId: "session-run",
    requestId: "elicitation-one",
    reply: "once",
  }), /does not match the active Agent Run/);

  // The run keeps working: queued follow-ups still dispatch on idle.
  await runService.sendFollowup({ taskId: task.id, message: "Retry the approval flow." });
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.length === 2);
  assert.equal(fake.prompts.at(-1)?.prompt, "Retry the approval flow.");
  const stopped = await runService.stopTask(task.id);
  assert.equal(stopped.status, "delivery_review");
});

test("TaskRunService does not start or review an abandoned task", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Abandoned task", checkCommand: "" });
  await projectService.setTaskStatus(task.id, "abandoned");
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await assert.rejects(() => runService.runTask(task.id), /abandoned.*cannot be started again/i);
  await assert.rejects(() => runService.runDeliveryReview(task.id), /abandoned.*cannot enter delivery review again/i);
  assert.equal(fake.starts.length, 0);
});

test("TaskRunService still offers delivery after a failed implement run", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Failed then deliver", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  fake.emit({ kind: "error", sessionId: "session-run", message: "EISDIR: illegal operation on a directory, read '/tmp/docs'" });
  await waitForStatus(projectService, task.id, "delivery_review");

  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.status, "failed");
  assert.match(runs.at(-1)?.issue ?? "", /folder as a file/i);
  const review = await projectService.getLatestDeliveryReview(task.id);
  assert.equal(review?.canAccept, true);
  const receipt = await runService.acceptDelivery(task.id);
  assert.equal(receipt.finalDecision, "accepted");
  assert.equal((await projectService.getTask(task.id)).status, "accepted");
});

test("TaskRunService abandons a failed task instead of requiring another retry", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Failed then abandoned", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake), undefined, undefined, undefined, { reconnectAttempts: 0 });

  await runService.runTask(task.id);
  fake.emit({ kind: "error", sessionId: "session-run", message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)" });
  await waitForStatus(projectService, task.id, "delivery_review");

  const abandoned = await runService.abandonTask(task.id);
  assert.equal(abandoned.status, "abandoned");
  assert.match(abandoned.issue ?? "", /abandoned by the user/i);
  assert.equal((await runService.abandonTask(task.id)).status, "abandoned");

  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.status, "failed");
  await assert.rejects(() => runService.runTask(task.id), /abandoned.*cannot be started again/i);
  await assert.rejects(() => runService.retryAgentRun(runs.at(-1)!.id), /abandoned.*cannot be retried/i);
  await assert.rejects(() => runService.sendFollowup({ taskId: task.id, message: "Keep going." }), /No active Agent session/i);
});

test("TaskRunService abandon stops an in-flight run without delivering", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Give up mid-run", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  const abandoned = await runService.abandonTask(task.id);
  assert.equal(abandoned.status, "abandoned");
  assert.deepEqual(fake.aborts, ["session-run"]);
  assert.equal(fake.stopped, true);
  assert.equal((await runService.listTaskAgentRuns(task.id)).at(-1)?.status, "stopped");
});

test("TaskRunService abandon wins over an in-flight failure write", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new HoldDeliveryReview({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Abandon during failure", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake), undefined, undefined, undefined, { reconnectAttempts: 0 });

  await runService.runTask(task.id);
  fake.emit({ kind: "error", sessionId: "session-run", message: "unexpected status 503 Service Unavailable" });
  await waitForCondition(() => projectService.enteredReview);
  const abandoned = await runService.abandonTask(task.id);
  assert.equal(abandoned.status, "abandoned");
  projectService.continueReview();
  await waitForCondition(() => projectService.reviewWrites >= 1);
  assert.equal((await projectService.getTask(task.id)).status, "abandoned");
  const bounced = await projectService.setTaskStatus(task.id, "needs_attention", "should not stick");
  assert.equal(bounced.status, "abandoned");
  const runs = await runService.listTaskAgentRuns(task.id);
  await assert.rejects(() => runService.retryAgentRun(runs.at(-1)!.id), /abandoned.*cannot be retried/i);
});

test("TaskRunService does not abandon an accepted task", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Already delivered", checkCommand: "" });
  await projectService.setTaskStatus(task.id, "accepted");
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));

  await assert.rejects(() => runService.abandonTask(task.id), /accepted.*can no longer be abandoned/i);
});

test("TaskRunService can resume a needs_attention task after inspection", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Resume task", checkCommand: "" });
  await projectService.setTaskStatus(task.id, "needs_attention", "Inspect before resuming.");
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  const result = await runService.runTask(task.id);

  assert.equal(result.sessionId, "session-run");
  assert.equal((await projectService.getTask(task.id)).status, "running");
});

test("TaskRunService rejects delivery acceptance while the active session is not idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Active accept", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  await projectService.runDeliveryReview(task.id);
  await projectService.recordProvisionalDecision(task.id, "deliver");

  await assert.rejects(() => runService.acceptDelivery(task.id), /not idle/i);
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
});

test("TaskRunService can stop an in-flight acceptance check", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Stop accept check",
    checkCommand: `${process.execPath} -e "process.stdout.write('hi\\n'); setTimeout(() => {}, 30000)"`,
  });
  await projectService.runDeliveryReview(task.id);
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));
  const pending = runService.acceptDelivery(task.id, {
    onCheckEvent: (event) => {
      if (event.kind === "started") void runService.stopDeliveryCheck(task.id);
    },
  });

  await assert.rejects(() => pending, /stopped/);
  const failed = await projectService.getLatestDeliveryReview(task.id);
  assert.equal(failed?.check.stopped, true);
  assert.equal(failed?.check.ran, true);
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
});

test("TaskRunService ignores events from non-active sessions", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ignore stale events", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: "stale-session" });
  fake.emit({
    kind: "permission",
    request: {
      requestId: "stale-permission",
      sessionId: "stale-session",
      action: "bash",
      resources: ["pwd"],
      metadata: {},
    },
  });

  await pause();
  assert.equal((await projectService.getTask(task.id)).status, "running");
  assert.equal(JSON.stringify(runEvents).includes("stale-session"), false);
});

test("TaskRunService auto-reconnects a transport failure by re-issuing the same prompt", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Reconnect after 503", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake), undefined, undefined, undefined, { reconnectAttempts: 2, reconnectDelayMs: 5 });

  await runService.runTask(task.id);
  const before = fake.prompts.length;
  assert.ok(before >= 1);
  fake.emit({ kind: "error", sessionId: "session-run", message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)" });
  await waitForCondition(() => fake.prompts.length > before);
  assert.equal(fake.prompts.length, before + 1);
  assert.equal(fake.prompts[before]!.sessionId, "session-run");
  // The run is still alive while it reconnects instead of being failed.
  assert.equal((await projectService.getTask(task.id)).status, "running");
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.notEqual(runs.at(-1)?.status, "failed");
  await runService.stopTask(task.id);
});

test("TaskRunService fails an implement run with an explicit issue when reconnect attempts are exhausted", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Reconnect exhausted", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake), undefined, undefined, undefined, { reconnectAttempts: 1, reconnectDelayMs: 5 });

  await runService.runTask(task.id);
  const before = fake.prompts.length;
  // First outage: reconnect attempt runs (prompt succeeds) but has no budget left.
  fake.emit({ kind: "error", sessionId: "session-run", message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)" });
  await waitForCondition(() => fake.prompts.length === before + 1);
  // Second outage: no reconnect attempts left, so the run fails explicitly.
  fake.emit({ kind: "error", sessionId: "session-run", message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)" });
  await waitForStatus(projectService, task.id, "delivery_review");

  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.status, "failed");
  assert.match(runs.at(-1)?.issue ?? "", /503 Service Unavailable/);
  await runService.abandonTask(task.id);
});

test("TaskRunService surfaces a runtime retrying signal as a reconnect status without failing", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Runtime retry notice", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const runEvents: unknown[] = [];
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "retrying", sessionId: "session-run", attempt: 1, message: "Provider is reconnecting." });
  await pause();
  assert.equal((await projectService.getTask(task.id)).status, "running");
  const statuses = runEvents.filter((event): event is TaskRunEvent => Boolean(event) && typeof event === "object" && (event as { kind?: string }).kind === "status");
  assert.equal(statuses.some((event) => /Provider connection lost/.test((event as { message?: string }).message ?? "")), true);
  await runService.stopTask(task.id);
});

test("TaskRunService clears a reconnect notice as soon as assistant output resumes", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Reconnect then output", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const runEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "retrying", sessionId: "session-run", attempt: 1, message: "Provider is reconnecting." });
  await waitForCondition(() => runEvents.some((event) => event.kind === "status" && /Provider connection lost/.test(event.message)));
  fake.emit({ kind: "text", sessionId: "session-run", text: "Recovered output", delta: "Recovered output" });
  await waitForCondition(() => runEvents.some((event) => event.kind === "text" && event.text === "Recovered output"));

  const restoredIndex = runEvents.findIndex((event) => event.kind === "status" && event.message === "Provider connection restored.");
  const outputIndex = runEvents.findIndex((event) => event.kind === "text" && event.text === "Recovered output");
  assert.ok(restoredIndex >= 0, "resumed output must clear the reconnect notice before idle");
  assert.ok(restoredIndex < outputIndex, "recovery must be recorded before the resumed output");

  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  assert.equal(runEvents.filter((event) => event.kind === "status" && event.message === "Provider connection restored.").length, 1);
});

test("TaskRunService clears a reconnect notice when recovery ends in idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Reconnect then idle", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const runEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "retrying", sessionId: "session-run", attempt: 1, message: "Provider is reconnecting." });
  await waitForCondition(() => runEvents.some((event) => event.kind === "status" && /Provider connection lost/.test(event.message)));
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => runEvents.some((event) => event.kind === "status" && event.message === "Provider connection restored."));

  assert.equal(runEvents.some((event) => event.kind === "status" && event.message === "Provider connection restored."), true);
  await runService.stopTask(task.id);
});

test("TaskRunService does not report provider recovery for a normal idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-normal-idle-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Normal idle", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  assert.equal(runEvents.some((event) => event.kind === "status" && event.message === "Provider connection restored."), false);
});

test("TaskRunService stop aborts an in-flight delivery review check", async () => {
  const task = fakeTask("checking-task", "ready_to_run");
  const projectService = new AbortableProjectService(task);
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(
    projectService as unknown as ProjectService,
    fakeRuntimeFactory(() => fake),
    fakeAgentService(task),
  );

  await runService.runTask(task.id);
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => projectService.reviewStarted);
  const stopped = await runService.stopTask(task.id);

  assert.equal(stopped.status, "needs_attention");
  assert.equal(projectService.reviewAborted, true);
  assert.equal(fake.stopped, true);
});

test("handoff opens a new task chat, carries worktree changes, and keeps the source task", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Review handoff", checkCommand: "" });
  writeFileSync(path.join(task.worktreePath, "change.ts"), "export const changed = true;\n");
  const builder = new FakeOpenCodeRun();
  const successor = new FakeOpenCodeRun();
  const services = [builder, successor];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const handoffPhases: string[] = [];
  runService.subscribeWorkflow((event) => {
    if (event.kind === "handoff-progress") handoffPhases.push(event.phase);
  });

  await runService.runTask(task.id);
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  const handoffPromise = runService.createHandoffTask({
    taskId: task.id,
    agentId: "agent_builder",
    note: "Continue from the captured diff.",
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  });
  await waitForCondition(() => builder.prompts.length === 2);
  assert.match(builder.prompts[1]?.prompt ?? "", /handing this task off/i);
  assert.match(builder.prompts[1]?.prompt ?? "", /Continue from the captured diff\./);
  builder.emit({ kind: "text", sessionId: "session-run", text: "# Handoff brief\nDecided to keep the cache layered." });
  builder.emit({ kind: "idle", sessionId: "session-run" });
  const created = await handoffPromise;

  const source = await projectService.getTask(task.id);
  assert.equal(source.ownerAgentId, "agent_generalist");
  assert.equal(source.handedOffToTaskId, created.id);
  assert.equal(created.handedOffFromTaskId, task.id);
  assert.equal(created.ownerAgentId, "agent_builder");
  assert.equal(created.id === task.id, false);
  assert.equal(created.runtimeTarget?.model?.modelId, "gpt-5");
  assert.equal(readFileSync(path.join(created.worktreePath, "change.ts"), "utf8"), "export const changed = true;\n");
  const handoff = await runService.getTaskHandoff(created.id);
  assert.match(handoff?.exactDiff ?? "", /change\.ts/);
  assert.match(handoff?.summaryDocument ?? "", /Decided to keep the cache layered\./);
  assert.match(successor.prompts[0]?.prompt ?? "", /Decided to keep the cache layered\./);
  assert.match(successor.prompts[0]?.prompt ?? "", /Continue from the captured diff\./);
  assert.deepEqual(handoffPhases, ["preparing", "summarizing", "capturing", "copying", "starting", "completed"]);
  await runService.stopTask(created.id);
});

test("handoff falls back to transcript excerpt when the brief prompt hangs", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Hanging handoff", checkCommand: "" });
  const builder = new FakeOpenCodeRun();
  builder.promptHook = async (_sessionId, prompt) => {
    if (/handing this task off/i.test(prompt)) await new Promise<void>(() => undefined);
  };
  const successor = new FakeOpenCodeRun();
  const services = [builder, successor];
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => services.shift()!),
    undefined,
    undefined,
    undefined,
    { handoffSummaryTimeoutMs: 20 },
  );

  await runService.runTask(task.id);
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  const handoffPromise = runService.createHandoffTask({
    taskId: task.id,
    agentId: "agent_builder",
    note: "Continue without the discussion brief.",
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
  });
  const created = await handoffPromise;

  const state = await projectService.getStateStore().read();
  const handoff = Object.values(state.handoffs).find((item) => item.taskId === created.id);
  assert.ok(handoff?.summaryDocument);
  assert.match(handoff.summaryDocument, /Continue without the discussion brief/);
  assert.match(handoff.summaryDocument, /Conversation transcript excerpt/);
  assert.match(handoff.summaryDocument, /Hanging handoff/);
  assert.match(successor.prompts[0]?.prompt ?? "", /Continue without the discussion brief\./);
  assert.match(successor.prompts[0]?.prompt ?? "", /Hanging handoff/);
  await runService.stopTask(created.id);
});

test("handoff falls back to transcript excerpt when previous agent session has ended", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Initial request from user",
    checkCommand: "",
  });
  const previousAgent = new FakeOpenCodeRun();
  const successorAgent = new FakeOpenCodeRun();
  const services = [previousAgent, successorAgent];
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => services.shift()!),
  );

  await runService.runTask(task.id);
  // Previous agent emits text and user sends a follow-up
  previousAgent.emit({ kind: "text", sessionId: "session-run", text: "I have investigated the issue and made progress." });
  previousAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  await runService.sendFollowup({ taskId: task.id, message: "Please check the secondary index as well." });
  previousAgent.emit({ kind: "text", sessionId: "session-run", text: "Checked the secondary index, everything looks good." });
  previousAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => previousAgent.prompts.length === 2);

  // Stop the task so there is no active session (session has ended)
  await runService.stopTask(task.id);
  assert.equal(runService.listLiveSessions().sessions.length, 0);

  const created = await runService.createHandoffTask({
    taskId: task.id,
    agentId: "agent_builder",
    note: "Finish the remaining verification.",
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
  });

  const handoff = await runService.getTaskHandoff(created.id);
  assert.ok(handoff?.summaryDocument);
  // Verify first user message is included
  assert.match(handoff.summaryDocument, /Initial request from user/);
  // Verify conversation history excerpt is included
  assert.match(handoff.summaryDocument, /Please check the secondary index as well/);
  assert.match(handoff.summaryDocument, /Checked the secondary index, everything looks good/);
  // Verify user's handoff note is included
  assert.match(handoff.summaryDocument, /Finish the remaining verification/);
  // Verify the successor agent's prompt received the summaryDocument
  assert.match(successorAgent.prompts[0]?.prompt ?? "", /Initial request from user/);
  assert.match(successorAgent.prompts[0]?.prompt ?? "", /Please check the secondary index as well/);
  assert.match(successorAgent.prompts[0]?.prompt ?? "", /Checked the secondary index, everything looks good/);

  await runService.stopTask(created.id);
});

test("side chat is multi-turn, read-only, role-agnostic, and isolated until explicitly summarized", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  writeFileSync(path.join(task.worktreePath, "consultation.ts"), "export const evidence = true;\n");
  const sideAgent = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => sideAgent));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "What approach would you take?" });
  assert.equal(run.lane, "side");
  assert.equal(run.effectiveAccessMode, "ask");
  assert.equal((await projectService.getTask(task.id)).ownerAgentId, "agent_generalist");
  assert.equal(sideAgent.starts[0]?.workspaceMode, "read_only");
  assert.equal(sideAgent.starts[0]?.accessMode, "ask");
  assert.equal(sideAgent.starts[0]?.toolSession, undefined);
  assert.match(sideAgent.prompts[0]?.prompt ?? "", /What approach would you take\?/);
  assert.match(sideAgent.prompts[0]?.prompt ?? "", /consultation\.ts/);
  assert.match(sideAgent.prompts[0]?.system ?? "", /advisory side chat/i);
  assert.doesNotMatch(sideAgent.prompts[0]?.prompt ?? "", /rename_task/);
  assert.ok(sideAgent.prompts[0]?.prompt.includes(run.inputFingerprint));

  sideAgent.emit({
    kind: "permission",
    request: {
      requestId: "permission-side",
      sessionId: "session-run",
      action: "bash",
      resources: ["pwd"],
      metadata: { command: "pwd" },
    },
  });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "needs_permission"));
  assert.equal((await projectService.getTask(task.id)).status, "ready_to_run");
  assert.equal((await projectService.getTask(task.id)).ownerAgentId, "agent_generalist");
  await runService.respondPermission({
    taskId: task.id,
    runId: run.id,
    sessionId: "session-run",
    requestId: "permission-side",
    reply: "reject",
  });

  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Start by preserving the boundary.", delta: "Start by preserving the boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));
  assert.equal(sideAgent.structuredPrompts.length, 0);
  assert.equal((await projectService.getTask(task.id)).status, "ready_to_run");

  await runService.sendFollowup({ taskId: task.id, message: "What is the main risk?" });
  assert.equal(sideAgent.prompts.at(-1)?.prompt, "What is the main risk?");
  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Crossing the ownership boundary.", delta: "Crossing the ownership boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));

  const summary = await runService.finishSideChat(run.id);
  assert.equal(summary, "## Advice\n\n- Preserve the useful conclusion with evidence.");
  assert.match(sideAgent.structuredPrompts[0]?.prompt ?? "", /side chat summary/i);
  const events = await runService.listRunEvents(run.id);
  const summaryEvent = events.find((event) => event.kind === "side-chat-summary");
  assert.equal(summaryEvent?.payload.summary, summary);
  assert.equal((await projectService.getTask(task.id)).ownerAgentId, "agent_generalist");
});

test("side chat lets an empty opening message and an empty follow-up through with a default prompt", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  writeFileSync(path.join(task.worktreePath, "consultation.ts"), "export const evidence = true;\n");
  const sideAgent = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => sideAgent));

  // An empty opening message still opens the side chat and gives the Agent a default kick-off.
  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "   " });
  assert.equal(run.lane, "side");
  assert.match(sideAgent.prompts[0]?.prompt ?? "", /Review the task and offer your advice\./);

  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));

  // An empty follow-up nudge keeps the conversation going.
  await runService.resumeSideChat({ runId: run.id, message: "   " });
  assert.equal(sideAgent.prompts.at(-1)?.prompt, "Continue.");
});

test("side chat resumes after app shutdown by rejoining the persisted provider session", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  const sideAgent = new FakeOpenCodeRun();
  const rejoinedAgent = new FakeOpenCodeRun();
  const services = [sideAgent, rejoinedAgent];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "What approach would you take?" });
  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Start by preserving the boundary.", delta: "Start by preserving the boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));

  await runService.shutdown();
  assert.equal((await runService.listTaskAgentRuns(task.id)).find((candidate) => candidate.id === run.id)?.status, "needs_attention");

  const resumed = await runService.resumeSideChat({ runId: run.id, message: "Anything else?" });
  assert.equal(resumed.id, run.id);
  assert.equal(resumed.status, "running");
  assert.equal(resumed.sessionId, "session-run");
  assert.deepEqual(rejoinedAgent.resumes, ["session-run"]);
  assert.equal(rejoinedAgent.sessions.length, 0);
  assert.equal(rejoinedAgent.prompts.at(-1)?.sessionId, "session-run");
  assert.equal(rejoinedAgent.prompts.at(-1)?.prompt, "Anything else?");
  assert.equal(rejoinedAgent.starts[0]?.workspaceMode, "read_only");
  assert.equal(rejoinedAgent.starts[0]?.accessMode, "ask");

  rejoinedAgent.emit({ kind: "text", sessionId: "session-run", text: "Also guard the ordering.", delta: "Also guard the ordering." });
  rejoinedAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));

  // Multi-turn continues on the resumed session, and the chat can still be sent to main.
  await runService.sendFollowup({ taskId: task.id, message: "One more check." });
  assert.equal(rejoinedAgent.prompts.at(-1)?.prompt, "One more check.");
  rejoinedAgent.emit({ kind: "text", sessionId: "session-run", text: "Done.", delta: "Done." });
  rejoinedAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));
  const summary = await runService.finishSideChat(run.id);
  assert.equal(summary, "## Advice\n\n- Preserve the useful conclusion with evidence.");
  const events = await runService.listRunEvents(run.id);
  assert.ok(events.some((event) => event.kind === "followup" && event.payload.message === "Anything else?"));
});

test("side chat resume delivers follow-up to the side chat when task has a different runtimeTarget", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Task with custom runtime",
    checkCommand: "",
    runtimeTarget: { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null },
  });
  const sideAgent = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeMultiRuntimeFactory(() => sideAgent));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_reviewer", message: "Review this plan" });
  assert.equal(run.lane, "side");

  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Here is the review." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));

  const resumed = await runService.resumeSideChat({ runId: run.id, message: "What about grokbot?" });
  assert.equal(resumed.id, run.id);
  assert.equal(resumed.lane, "side");
  assert.equal(sideAgent.prompts.at(-1)?.prompt, "What about grokbot?");

  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.filter((r) => r.lane === "main").length, 0);
  assert.equal(runs.find((r) => r.id === run.id)?.status, "running");
});

test("side chat resume reseeds a fresh session from the transcript when rejoin fails", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  const sideAgent = new FakeOpenCodeRun();
  const freshAgent = new FakeOpenCodeRun();
  freshAgent.resumeSession = async () => { throw new Error("session is gone"); };
  const services = [sideAgent, freshAgent];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "What approach would you take?" });
  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Start by preserving the boundary.", delta: "Start by preserving the boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));
  await runService.shutdown();

  const resumed = await runService.resumeSideChat({ runId: run.id, message: "What is the main risk?" });
  assert.equal(resumed.status, "running");
  assert.equal(freshAgent.sessions.length, 1);
  const reseed = freshAgent.prompts.at(-1);
  assert.match(reseed?.prompt ?? "", /Transcript so far/);
  assert.match(reseed?.prompt ?? "", /User: What approach would you take\?/);
  assert.match(reseed?.prompt ?? "", /Assistant: Start by preserving the boundary\./);
  assert.match(reseed?.prompt ?? "", /Latest message from the user:\n\nWhat is the main risk\?/);
  assert.match(reseed?.system ?? "", /advisory side chat/i);
});

test("side chat resume refuses a changed worktree and marks the run stale", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  const sideAgent = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => sideAgent));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "What approach would you take?" });
  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Start by preserving the boundary.", delta: "Start by preserving the boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));
  await runService.shutdown();

  writeFileSync(path.join(task.worktreePath, "drift.ts"), "export const drift = true;\n");
  await assert.rejects(() => runService.resumeSideChat({ runId: run.id, message: "Continue." }), /worktree changed/i);
  assert.equal((await runService.listTaskAgentRuns(task.id)).find((candidate) => candidate.id === run.id)?.status, "stale");
});

test("finishSideChat salvages the recorded reply when the session is gone", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  const sideAgent = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => sideAgent));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "What approach would you take?" });
  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Start by preserving the boundary.", delta: "Start by preserving the boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));
  await runService.shutdown();

  const summary = await runService.finishSideChat(run.id);
  assert.equal(summary, "Start by preserving the boundary.");
  const updated = (await runService.listTaskAgentRuns(task.id)).find((candidate) => candidate.id === run.id);
  assert.equal(updated?.status, "completed");
  const events = await runService.listRunEvents(run.id);
  assert.equal(events.find((event) => event.kind === "side-chat-summary")?.payload.summary, summary);
  // Idempotent: the stored summary is returned without a live session.
  assert.equal(await runService.finishSideChat(run.id), summary);
});

test("sent side chats stay completed after the worktree fingerprint changes", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Ask another Agent", checkCommand: "" });
  const sideAgent = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => sideAgent));

  const run = await runService.startSideChat({ taskId: task.id, agentId: "agent_builder", message: "What approach would you take?" });
  sideAgent.emit({ kind: "text", sessionId: "session-run", text: "Start by preserving the boundary.", delta: "Start by preserving the boundary." });
  sideAgent.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((candidate) => candidate.id === run.id && candidate.status === "idle"));
  await runService.finishSideChat(run.id);

  writeFileSync(path.join(task.worktreePath, "drift.ts"), "export const drift = true;\n");
  const updated = (await runService.listTaskAgentRuns(task.id)).find((candidate) => candidate.id === run.id);
  assert.equal(updated?.status, "completed");
  const events = await runService.listRunEvents(run.id);
  assert.equal(events.some((event) => event.kind === "followup" && event.payload.message === "What approach would you take?"), true);
  assert.equal(events.some((event) => event.kind === "text" && event.payload.text === "Start by preserving the boundary."), true);
});

test("sending a side chat summary to a resumed main session persists the user message before a fast reply", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Review the implementation", checkCommand: "" });
  const main = new FakeOpenCodeRun();
  const reviewer = new FakeOpenCodeRun();
  const resumedMain = new FakeOpenCodeRun();
  const services = [main, reviewer, resumedMain];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));

  await runService.runTask(task.id);
  main.emit({ kind: "text", sessionId: "session-run", text: "Initial main response." });
  main.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  const sideRun = await runService.startSideChat({
    taskId: task.id,
    agentId: "agent_reviewer",
    message: "Check the current implementation for ordering risks.",
  });
  reviewer.emit({ kind: "text", sessionId: "session-run", text: "The transcript order needs protection." });
  reviewer.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id))
    .some((run) => run.id === sideRun.id && run.status === "idle"));
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
  await assert.rejects(() => runService.acceptDelivery(task.id), /side chat/);
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
  const summary = await runService.finishSideChat(sideRun.id);

  const sideChatMessage = `Side chat from Reviewer:\n\n${summary}\n\nTreat this as advisory context and incorporate it where appropriate.`;
  resumedMain.promptHook = async (sessionId, prompt) => {
    if (prompt !== sideChatMessage) return;
    resumedMain.emit({ kind: "text", sessionId, text: "Fast main reply to the side chat." });
    await waitForCondition(async () => {
      const latest = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "main").at(-1);
      return latest ? (await runService.listRunEvents(latest.id)).some((event) => event.kind === "text") : false;
    });
  };

  await runService.sendFollowup({ taskId: task.id, message: sideChatMessage });

  const mainRuns = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "main");
  assert.equal(mainRuns.length, 2);
  const originalEvents = await runService.listRunEvents(mainRuns[0]!.id);
  assert.ok(originalEvents.some((event) => event.kind === "text" && event.payload.text === "Initial main response."));
  assert.equal(originalEvents.some((event) => event.kind === "followup" && event.payload.message === sideChatMessage), false);

  const resumedRun = mainRuns.at(-1);
  assert.ok(resumedRun);
  const events = await runService.listRunEvents(resumedRun.id);
  const queuedAt = events.findIndex((event) => event.kind === "followup"
    && event.payload.message === sideChatMessage
    && event.payload.status === "queued");
  const replyAt = events.findIndex((event) => event.kind === "text" && event.payload.text === "Fast main reply to the side chat.");
  const sentAt = events.findIndex((event) => event.kind === "followup"
    && event.payload.message === sideChatMessage
    && event.payload.status === "sent");
  assert.ok(queuedAt >= 0);
  assert.ok(sentAt > queuedAt);
  assert.ok(replyAt > sentAt);
  assert.equal(events.some((event) => event.kind === "text" && event.payload.text === "Initial main response."), false);
});

class AbortableProjectService {
  reviewStarted = false;
  reviewAborted = false;
  private readonly store = new DesktopStateStore({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-abortable-run-")) });

  constructor(private task: TaskRecord) {
    void this.store.update((state) => { state.tasks[task.id] = task; });
  }

  getStateStore(): DesktopStateStore {
    return this.store;
  }

  async listProjects() {
    return [];
  }

  async getTask(): Promise<TaskRecord> {
    return this.task;
  }

  async buildTaskBriefing() {
    return {
      taskId: this.task.id,
      title: this.task.title,
      worktreePath: this.task.worktreePath,
      acceptedClaims: [],
      taskOnlyCandidates: [],
      prompt: "prompt",
      createdAt: new Date().toISOString(),
    };
  }

  async getTaskBriefing() {
    return null;
  }

  async getWorktreeFingerprint() {
    return "sha256:fake";
  }

  async rebaseTaskWorktree(taskId: string): Promise<TaskRecord> {
    assert.equal(taskId, this.task.id);
    return this.task;
  }

  async setTaskStatus(taskId: string, status: TaskRecord["status"], issue: string | null = null): Promise<TaskRecord> {
    assert.equal(taskId, this.task.id);
    this.task = { ...this.task, status, issue, updatedAt: new Date().toISOString() };
    return this.task;
  }

  async setTaskConversation(taskId: string, conversation: { sessionId: string; runtimeId: string; briefingHash: string; updatedAt: string } | null): Promise<TaskRecord> {
    assert.equal(taskId, this.task.id);
    this.task = conversation === null
      ? { ...this.task, updatedAt: new Date().toISOString() }
      : { ...this.task, conversation, updatedAt: new Date().toISOString() };
    return this.task;
  }

  async setTaskConversationOutbox(taskId: string, outbox: { id: string; message: string }[]): Promise<TaskRecord> {
    assert.equal(taskId, this.task.id);
    this.task = { ...this.task, conversationOutbox: outbox, updatedAt: new Date().toISOString() };
    return this.task;
  }

  async setTaskPendingInitialAttachments(_taskId: string, _metadata: { name: string; mimeType: string; size: number; storageId?: string }[]): Promise<TaskRecord> {
    return this.task;
  }

  async runDeliveryReview(_taskId: string, options: { signal?: AbortSignal } = {}): Promise<DeliveryReview> {
    this.reviewStarted = true;
    return new Promise((_resolve, reject) => {
      const abort = () => {
        this.reviewAborted = true;
        reject(new Error("Delivery review was cancelled."));
      };
      if (options.signal?.aborted) abort();
      else options.signal?.addEventListener("abort", abort, { once: true });
    });
  }
}

function fakeAgentService(task: TaskRecord): AgentService {
  const target: RuntimeTarget = { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null };
  const snapshot = {
    agentId: "agent_generalist",
    name: "Generalist",
    instructions: "Work carefully.",
    outputContract: "Return results.",
    workspaceMode: "read_write" as const,
    accessCeiling: "full" as const,
    continuity: [],
    capturedAt: new Date().toISOString(),
  };
  const prepare = async () => ({
      task: { ...task, runtimeTarget: target, agentSnapshot: snapshot },
      agent: {
        id: snapshot.agentId,
        name: snapshot.name,
        description: "",
        instructions: snapshot.instructions,
        outputContract: snapshot.outputContract,
        icon: "sparkles",
        color: "#5b6ee1",
        status: "active" as const,
        workspaceMode: snapshot.workspaceMode,
        accessCeiling: snapshot.accessCeiling,
        runtimeDefaults: null,
        createdAt: snapshot.capturedAt,
        updatedAt: snapshot.capturedAt,
      },
      snapshot,
      runtimeTarget: target,
      effectiveAccessMode: "ask" as const,
    });
  return {
    prepareAgentRun: prepare,
    prepareTaskRun: prepare,
  } as unknown as AgentService;
}

test("TaskRunService resumes the same OpenCode session after a failed run", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Resume conversation", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const first = await runService.runTask(task.id);
  assert.equal(first.sessionId, "session-run");
  assert.equal(fake.sessions.length, 1);

  fake.emit({ kind: "error", sessionId: "session-run", message: "Agent runtime crashed." });
  await waitForStatus(projectService, task.id, "delivery_review");
  assert.equal(fake.stopped, true);

  await runService.sendFollowup({ taskId: task.id, message: "Keep going from where you left off." });

  assert.equal(fake.sessions.length, 1);
  assert.equal(fake.prompts.at(-1)?.sessionId, "session-run");
  assert.equal(fake.prompts.at(-1)?.prompt, "Keep going from where you left off.");
  assert.equal(fake.prompts.at(-1)?.prompt.includes("Accepted ctx claims"), false);
  assert.equal(fake.prompts.at(-1)?.system, undefined);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Continuing the same Agent conversation.")));
  assert.equal((await projectService.getTask(task.id)).conversation?.sessionId, "session-run");
});

test("TaskRunService starts a fresh run when the Context briefing changed", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Briefing changed", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "error", sessionId: "session-run", message: "Agent runtime crashed." });
  await waitForStatus(projectService, task.id, "delivery_review");

  const current = await projectService.getTask(task.id);
  await projectService.setTaskConversation(task.id, { ...current.conversation!, briefingHash: "sha256:changed" });

  await runService.sendFollowup({ taskId: task.id, message: "Keep going." });

  assert.equal(fake.sessions.length, 2);
  assert.deepEqual(fake.resumes, []);
  assert.ok(fake.prompts.at(-1)?.prompt.includes("Accepted ctx claims"));
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Context briefing changed")));
});

test("TaskRunService carries a conversation brief and undelivered outbox when the runtime changes", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Switch runtime", checkCommand: "" });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeSwitchFactory(previous, next, "pi"));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "Queued before the switch." });
  previous.emit({ kind: "error", sessionId: "session-run", message: "Agent runtime crashed." });
  await waitForStatus(projectService, task.id, "delivery_review");

  const afterCrash = await projectService.getTask(task.id);
  assert.equal(afterCrash.conversation?.runtimeId, "opencode");
  assert.equal(afterCrash.conversation?.target?.runtimeId, "opencode");
  assert.deepEqual(afterCrash.conversationOutbox?.map((entry) => entry.message), ["Queued before the switch."]);

  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null });
  previous.promptHook = async (sessionId, prompt) => {
    if (!prompt.includes("handing this task off")) return;
    previous.emit({ kind: "text", sessionId, text: "Keep the layered cache; skip the rewrite." });
    previous.emit({ kind: "idle", sessionId });
  };

  await runService.sendFollowup({ taskId: task.id, message: "Continue on Pi." });

  assert.deepEqual(previous.resumes, ["session-run"]);
  assert.ok(previous.prompts.some((item) => item.prompt.includes("handing this task off")));
  assert.equal(next.sessions.length, 1);
  assert.match(next.prompts[0]?.prompt ?? "", /Keep the layered cache; skip the rewrite/);
  assert.match(next.prompts[0]?.prompt ?? "", /Queued before the switch/);
  assert.match(next.prompts[0]?.prompt ?? "", /Continue on Pi/);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Summarizing the previous conversation before switching runtimes.")));

  const afterSwitch = await projectService.getTask(task.id);
  assert.equal(afterSwitch.conversation?.runtimeId, "pi");
  assert.equal(afterSwitch.conversation?.target?.runtimeId, "pi");
  assert.equal(afterSwitch.conversationOutbox?.length, 0);

  const state = await projectService.getStateStore().read();
  const handoff = Object.values(state.handoffs).find((item) => item.taskId === task.id);
  assert.match(handoff?.summaryDocument ?? "", /Keep the layered cache/);
});

test("TaskRunService still captures a brief when switching onto a runtime that cannot resume", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Switch to dsh", checkCommand: "" });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeSwitchFactory(previous, next, "dsh"));

  await runService.runTask(task.id);
  await runService.stopTask(task.id);
  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null });
  previous.promptHook = async (sessionId, prompt) => {
    if (!prompt.includes("handing this task off")) return;
    previous.emit({ kind: "text", sessionId, text: "The user wanted the cache kept." });
    previous.emit({ kind: "idle", sessionId });
  };

  await runService.sendFollowup({ taskId: task.id, message: "Keep going on DeepSeek." });

  assert.deepEqual(previous.resumes, ["session-run"]);
  assert.match(next.prompts[0]?.prompt ?? "", /The user wanted the cache kept/);
  assert.match(next.prompts[0]?.prompt ?? "", /Keep going on DeepSeek/);
});

test("TaskRunService starts a fresh run when the previous session cannot write a switch brief", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Brief fails", checkCommand: "" });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeSwitchFactory(previous, next, "pi"));

  await runService.runTask(task.id);
  await runService.stopTask(task.id);
  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null });
  previous.resumeSession = async () => {
    throw new Error("old session is gone");
  };

  await runService.sendFollowup({ taskId: task.id, message: "Continue after a failed brief." });

  assert.equal(next.sessions.length, 1);
  assert.match(next.prompts[0]?.prompt ?? "", /Continue after a failed brief/);
  assert.match(next.prompts[0]?.prompt ?? "", /Conversation transcript excerpt/);
  assert.match(next.prompts[0]?.prompt ?? "", /User: Brief fails/);
  assert.equal((next.prompts[0]?.prompt ?? "").includes("Keep the layered cache"), false);
});

test("TaskRunService refuses a runtime switch mid-turn, then hands off the live idle session on the next message", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Idle switch", checkCommand: "" });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeSwitchFactory(previous, next, "pi"));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await assert.rejects(
    () => runService.updateTaskRuntimeTarget({
      taskId: task.id,
      runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    }),
    /finish this turn before switching runtimes/,
  );

  previous.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  assert.equal(previous.stopped, false);

  const switched = await runService.updateTaskRuntimeTarget({
    taskId: task.id,
    runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  });
  assert.equal(switched.runtimeTarget?.runtimeId, "pi");
  assert.equal(previous.stopped, false);
  assert.equal(runEvents.some((event) => JSON.stringify(event).includes("Switched from OpenCode to Pi")), false);

  previous.promptHook = async (sessionId, prompt) => {
    if (!prompt.includes("handing this task off")) return;
    previous.emit({ kind: "text", sessionId, text: "Keep the layered cache; skip the rewrite." });
    previous.emit({ kind: "idle", sessionId });
  };

  await runService.sendFollowup({ taskId: task.id, message: "Continue on Pi." });

  assert.ok(previous.prompts.some((item) => item.prompt.includes("handing this task off")));
  assert.equal(previous.stopped, true);
  assert.equal(next.sessions.length, 1);
  assert.match(next.prompts[0]?.prompt ?? "", /Keep the layered cache; skip the rewrite/);
  assert.match(next.prompts[0]?.prompt ?? "", /Continue on Pi/);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Switched from OpenCode to Pi")));
  assert.equal(runEvents.some((event) => JSON.stringify(event).includes("The next message starts a new session")), false);
});

test("TaskRunService keeps the live session when the runtime switch is reverted before send", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Revert switch", checkCommand: "" });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeSwitchFactory(previous, next, "pi"));

  await runService.runTask(task.id);
  previous.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  await runService.updateTaskRuntimeTarget({
    taskId: task.id,
    runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  });
  await runService.updateTaskRuntimeTarget({
    taskId: task.id,
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
  });
  await runService.sendFollowup({ taskId: task.id, message: "Stay on OpenCode." });

  await waitForCondition(() => previous.prompts.some((item) => item.prompt === "Stay on OpenCode."));
  assert.equal(next.sessions.length, 0);
  assert.equal(previous.stopped, false);
});

test("TaskRunService allows resetting to Agent default runtime after session has started", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Reset to default",
    checkCommand: "",
    runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  });
  assert.equal(task.runtimeSelection.mode, "override");
  assert.equal(task.runtimeTarget?.runtimeId, "pi");

  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("pi", "Pi"),
      ],
    }),
    createService: (target) => (target.runtimeId === "pi" ? previous : next) as unknown as AgentRuntimeService,
    supportsConversationResume: () => true,
  };
  const runService = new TaskRunService(projectService, factory);
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);

  // Mid-turn attempt to reset to inherit is rejected
  await assert.rejects(
    () => runService.updateTaskRuntimeSelection({
      taskId: task.id,
      runtimeSelection: { mode: "inherit", target: null },
    }),
    /finish this turn before switching runtimes/,
  );

  previous.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  assert.equal(previous.stopped, false);

  // Once idle in delivery_review, resetting to inherit succeeds
  const updated = await runService.updateTaskRuntimeSelection({
    taskId: task.id,
    runtimeSelection: { mode: "inherit", target: null },
  });
  assert.equal(updated.runtimeSelection.mode, "inherit");
  assert.equal(updated.runtimeTarget?.runtimeId, "opencode");
  assert.equal(previous.stopped, false);

  previous.promptHook = async (sessionId, prompt) => {
    if (!prompt.includes("handing this task off")) return;
    previous.emit({ kind: "text", sessionId, text: "Summary from pi session." });
    previous.emit({ kind: "idle", sessionId });
  };

  await runService.sendFollowup({ taskId: task.id, message: "Continue with default." });

  assert.ok(previous.prompts.some((item) => item.prompt.includes("handing this task off")));
  assert.equal(previous.stopped, true);
  assert.equal(next.sessions.length, 1);
  assert.match(next.prompts[0]?.prompt ?? "", /Summary from pi session/);
  assert.match(next.prompts[0]?.prompt ?? "", /Continue with default/);
});

test("TaskRunService rejects overriding runtime for squad-owned tasks", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-runtime-reject-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Squad task",
    owner: { type: "squad", id: squad.id },
  });
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));

  await assert.rejects(
    () => runService.updateTaskRuntimeTarget({
      taskId: task.id,
      runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    }),
    /Squad owners cannot override runtime/,
  );

  await assert.rejects(
    () => runService.updateTaskRuntimeSelection({
      taskId: task.id,
      runtimeSelection: { mode: "override", target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null } },
    }),
    /Squad owners cannot override runtime/,
  );
});

test("TaskRunService recycles the live process and resumes the same conversation when access mode changes", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Idle access recycle",
    checkCommand: "",
    accessMode: "auto",
  });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  let created = 0;
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    created += 1;
    return created === 1 ? previous : next;
  }));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  assert.equal(previous.starts[0]?.accessMode, "auto");
  previous.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  assert.equal(previous.stopped, false);

  const updated = await projectService.setTaskAccessMode(task.id, "full");
  assert.equal(updated.accessMode, "full");
  assert.equal(previous.stopped, false);

  await runService.sendFollowup({ taskId: task.id, message: "Continue with more permission." });

  assert.equal(previous.stopped, true);
  assert.equal(previous.prompts.some((item) => item.prompt.includes("handing this task off")), false);
  assert.equal(next.starts.length, 1);
  assert.equal(next.starts[0]?.accessMode, "full");
  assert.deepEqual(next.resumes, ["session-run"]);
  assert.equal(next.prompts.at(-1)?.prompt, "Continue with more permission.");
  assert.equal(next.prompts.at(-1)?.prompt.includes("Accepted ctx claims"), false);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Continuing the same Agent conversation.")));
  assert.equal(runEvents.some((event) => JSON.stringify(event).includes("Summarizing the previous conversation before switching runtimes.")), false);
  assert.equal(runEvents.some((event) => JSON.stringify(event).includes("handoff brief")), false);
  assert.equal((await projectService.getTask(task.id)).conversation?.sessionId, "session-run");
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.effectiveAccessMode, "full");
  const state = await projectService.getStateStore().read();
  assert.equal(Object.values(state.handoffs).some((item) => item.taskId === task.id), false);
});

test("TaskRunService keeps the live session when an access change is reverted before send", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Revert access",
    checkCommand: "",
    accessMode: "auto",
  });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  let created = 0;
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    created += 1;
    return created === 1 ? previous : next;
  }));

  await runService.runTask(task.id);
  previous.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  await projectService.setTaskAccessMode(task.id, "full");
  await projectService.setTaskAccessMode(task.id, "auto");
  await runService.sendFollowup({ taskId: task.id, message: "Stay on auto." });

  await waitForCondition(() => previous.prompts.some((item) => item.prompt === "Stay on auto."));
  assert.equal(next.starts.length, 0);
  assert.equal(previous.stopped, false);
});

test("TaskRunService does not let a Full selection raise a Reviewer past its frozen ceiling", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Reviewer ceiling",
    checkCommand: "",
    accessMode: "ask",
    owner: { type: "agent", id: "agent_reviewer" },
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  assert.equal(fake.starts[0]?.accessMode, "ask");
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");
  await projectService.setTaskAccessMode(task.id, "full");
  await runService.sendFollowup({ taskId: task.id, message: "Stay on ask." });

  await waitForCondition(() => fake.prompts.some((item) => item.prompt === "Stay on ask."));
  assert.equal(fake.starts.length, 1);
  assert.equal(fake.starts[0]?.accessMode, "ask");
  assert.equal(fake.stopped, false);
  assert.equal((await projectService.getTask(task.id)).accessMode, "full");
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.at(-1)?.effectiveAccessMode, "ask");
});

test("TaskRunService starts a fresh run for Codex because it cannot resume conversations", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Codex task", checkCommand: "" });
  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null });
  const fake = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeCodexRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  fake.emit({ kind: "error", sessionId: "session-run", message: "Agent runtime crashed." });
  await waitForStatus(projectService, task.id, "delivery_review");

  await runService.sendFollowup({ taskId: task.id, message: "Keep going." });

  assert.equal(fake.sessions.length, 2);
  assert.ok(fake.prompts.at(-1)?.prompt.includes("Accepted ctx claims"));
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("This runtime cannot resume persisted conversations")));
});

test("TaskRunService falls back to a fresh run when resuming fails and keeps queued outbox messages", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Resume fails", checkCommand: "" });
  const firstFake = new FakeOpenCodeRun();
  const secondFake = new FakeOpenCodeRun();
  let factoryCalls = 0;
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    factoryCalls += 1;
    if (factoryCalls <= 2) return firstFake;
    return secondFake;
  }));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "Stranded queued message." });
  firstFake.setPromptRefusal(["session-run"]);
  firstFake.emit({ kind: "error", sessionId: "session-run", message: "Agent runtime crashed." });
  await waitForStatus(projectService, task.id, "delivery_review");

  const afterFailure = await projectService.getTask(task.id);
  assert.deepEqual(afterFailure.conversationOutbox?.map((entry) => entry.message), ["Stranded queued message."]);

  await runService.sendFollowup({ taskId: task.id, message: "Try again." });

  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Could not resume the previous conversation")));
  assert.equal(secondFake.sessions.length, 1);
  assert.ok(secondFake.prompts.at(-1)?.prompt.includes("Try again."));
  assert.ok(secondFake.prompts.at(-1)?.prompt.includes("Accepted ctx claims"));

  const afterFallback = await projectService.getTask(task.id);
  assert.equal(afterFallback.conversationOutbox?.length, 0);
  secondFake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => secondFake.prompts.length === 2);
  assert.equal(secondFake.prompts[1]?.prompt, "Stranded queued message.");
});

test("TaskRunService persists queued text followups to the conversation outbox and flushes them on resume", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Outbox task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);
  assert.equal(fake.prompts.length, 1);

  await runService.sendFollowup({ taskId: task.id, message: "Queued message one." });
  await runService.sendFollowup({ taskId: task.id, message: "Queued message two." });
  assert.equal(fake.prompts.length, 1);

  fake.emit({ kind: "error", sessionId: "session-run", message: "Agent runtime crashed." });
  await waitForStatus(projectService, task.id, "delivery_review");

  const between = await projectService.getTask(task.id);
  assert.equal(between.conversationOutbox?.length, 2);
  assert.equal(between.conversationOutbox?.[0]?.message, "Queued message one.");
  assert.equal(between.conversationOutbox?.[1]?.message, "Queued message two.");

  await runService.sendFollowup({ taskId: task.id, message: "New message three." });

  assert.equal(fake.prompts.length, 2);
  assert.equal(fake.prompts[1]?.prompt, "Queued message one.");
  const afterSend = await projectService.getTask(task.id);
  assert.equal(afterSend.conversationOutbox?.length, 0);

  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.length === 3);
  assert.equal(fake.prompts[2]?.prompt, "Queued message two.");
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.length === 4);
  assert.equal(fake.prompts[3]?.prompt, "New message three.");
});

test("TaskRunService surfaces initial image attachments as the first user message", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Add the screenshot flow", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; source?: string; attachments?: Array<{ name: string; storageId?: string }> }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));
  const attachments: ImageAttachmentInput[] = [{ name: "shot.png", mimeType: "image/png", data: new Uint8Array([137, 80, 78]) }];

  await runService.runTask(task.id, attachments);

  const initial = runEvents.find((event) => event.kind === "followup" && event.source === "initial");
  assert.equal(initial?.attachments?.[0]?.name, "shot.png");
  assert.match(initial?.attachments?.[0]?.storageId ?? "", /^[a-f0-9]{64}$/);
  assert.deepEqual(await runService.readImageAttachment(initial!.attachments![0]!.storageId!), attachments[0]!.data);
});

test("edited todo instructions and parked images survive a reload and reach the first Start", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-park-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Todo with a shot", checkCommand: "" });
  const attachments: ImageAttachmentInput[] = [{ name: "shot.png", mimeType: "image/png", data: new Uint8Array([137, 80, 78]) }];
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; source?: string; message?: string; attachments?: Array<{ name: string; storageId?: string }> }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const parked = await runService.setTaskPendingInitialAttachments({ taskId: task.id, attachments });
  assert.equal(parked.pendingInitialAttachments?.length, 1);
  assert.match(parked.pendingInitialAttachments![0]!.storageId ?? "", /^[a-f0-9]{64}$/);
  assert.deepEqual(await runService.readImageAttachment(parked.pendingInitialAttachments![0]!.storageId!), attachments[0]!.data);
  await projectService.setTaskInitialMessage(task.id, "  Updated instructions\n\nKeep the screenshot attached.  ");

  // Reload: a fresh service over the same state root still sees the parked bytes and metadata.
  const reloadedProject = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  assert.equal((await reloadedProject.getTask(task.id)).pendingInitialAttachments?.length, 1);
  assert.equal((await reloadedProject.getTask(task.id)).initialMessage, "Updated instructions\n\nKeep the screenshot attached.");
  const reloaded = new TaskRunService(reloadedProject, fakeRuntimeFactory(() => fake));
  reloaded.subscribe((event) => runEvents.push(event));
  await reloaded.runTask(task.id);

  const initial = runEvents.find((event) => event.kind === "followup" && event.source === "initial");
  assert.equal(initial?.message, "Updated instructions\n\nKeep the screenshot attached.");
  assert.equal(initial?.attachments?.[0]?.name, "shot.png");
  assert.match(initial?.attachments?.[0]?.storageId ?? "", /^[a-f0-9]{64}$/);
  const afterStart = await reloadedProject.getTask(task.id);
  assert.equal(afterStart.pendingInitialAttachments, undefined);
});

test("a no-live-session follow-up on a parked todo sends the parked images as initial", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-park-follow-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Todo follow-up", checkCommand: "" });
  const attachments: ImageAttachmentInput[] = [{ name: "parked.png", mimeType: "image/png", data: new Uint8Array([137, 80, 78]) }];
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; source?: string; message?: string; status?: string; attachments?: Array<{ name: string; storageId?: string }> }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));
  await runService.setTaskPendingInitialAttachments({ taskId: task.id, attachments });

  await runService.sendFollowup({ taskId: task.id, message: "Start with this." });

  const initial = runEvents.find((event) => event.kind === "followup" && event.source === "initial");
  assert.equal(initial?.attachments?.[0]?.name, "parked.png");
  assert.equal((await projectService.getTask(task.id)).pendingInitialAttachments, undefined);
  const sent = runEvents.find((event) => event.kind === "followup" && event.source === "followup" && event.status === "sent");
  assert.equal(sent?.message, "Start with this.");
});

test("TaskRunService answers agent questions and returns the task to running", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Question task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const result = await runService.runTask(task.id);

  fake.emit({
    kind: "question",
    request: {
      requestId: "question-one",
      sessionId: "session-run",
      questions: [{
        id: "runtime",
        header: "Runtime",
        question: "Which runtime should this use?",
        options: [{ label: "OpenCode", description: "" }],
      }],
    },
  });
  await waitForStatus(projectService, task.id, "needs_input");

  assert.equal(await runService.respondQuestion({
    taskId: task.id,
    runId: result.runId!,
    sessionId: "session-run",
    requestId: "question-one",
    answers: { runtime: ["OpenCode"] },
  }), true);
  assert.deepEqual(fake.questionReplies, [{ requestId: "question-one", answers: { runtime: ["OpenCode"] }, reject: false }]);
  await waitForStatus(projectService, task.id, "running");
});

test("TaskRunService can send a queued follow-up as an interruption", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Interrupt task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; status?: string; messageId?: string; message?: string }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "Do it now." });
  const queued = runEvents.find((event) => event.kind === "followup" && event.status === "queued");
  assert.ok(queued?.messageId);

  await runService.sendFollowup({ taskId: task.id, message: "", messageId: queued.messageId, interrupt: true });
  assert.deepEqual(fake.steers, [{ sessionId: "session-run", prompt: "Do it now." }]);
  assert.equal(runEvents.some((event) => event.kind === "followup" && event.messageId === queued?.messageId && event.status === "sent"), true);
});

test("TaskRunService can discard a queued follow-up without sending it", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Discard task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; status?: string; messageId?: string; message?: string }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "Never mind this." });
  const queued = runEvents.find((event) => event.kind === "followup" && event.status === "queued");
  assert.ok(queued?.messageId);

  await runService.sendFollowup({ taskId: task.id, message: "", messageId: queued.messageId, discard: true });
  assert.equal(runEvents.some((event) => event.kind === "followup" && event.messageId === queued?.messageId && event.status === "cancelled"), true);
  assert.deepEqual(fake.steers, []);

  await assert.rejects(
    runService.sendFollowup({ taskId: task.id, message: "", messageId: queued.messageId, discard: true }),
    /could not be discarded/,
  );
});

test("TaskRunService never delivers a discarded follow-up to the live session", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Discard live task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; status?: string; messageId?: string; message?: string }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "first queued message" });
  await runService.sendFollowup({ taskId: task.id, message: "second queued message" });
  const second = runEvents.find((event) => event.kind === "followup" && event.status === "queued" && event.message === "second queued message");
  assert.ok(second?.messageId);

  await runService.sendFollowup({ taskId: task.id, message: "", messageId: second.messageId, discard: true });
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.some((entry) => entry.prompt === "first queued message"));

  assert.equal(fake.prompts.some((entry) => entry.prompt.includes("second queued message")), false);
  assert.equal(fake.steers.some((entry) => entry.prompt.includes("second queued message")), false);
});

test("TaskRunService discards a stopped session's queued follow-up from the conversation outbox", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Discard stopped task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: Array<{ kind?: string; status?: string; messageId?: string; message?: string }> = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "delete me after stop" });
  const queued = runEvents.find((event) => event.kind === "followup" && event.status === "queued" && event.message === "delete me after stop");
  assert.ok(queued?.messageId);
  await runService.stopTask(task.id);

  await runService.sendFollowup({ taskId: task.id, message: "", messageId: queued.messageId, discard: true });
  assert.equal(runEvents.some((event) => event.kind === "followup" && event.messageId === queued.messageId && event.status === "cancelled"), true);

  await runService.sendFollowup({ taskId: task.id, message: "next message" });
  assert.equal(fake.prompts.some((entry) => entry.prompt.includes("delete me after stop")), false);
  assert.equal(fake.prompts.at(-1)?.prompt, "next message");
});

test("TaskRunService does not leak a discarded follow-up into the next conversation brief", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Discard leak task", checkCommand: "" });
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const switchFactory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [fakeRuntimeDescriptor("dsh", "DeepSeek Harness"), fakeRuntimeDescriptor("opencode", "OpenCode")],
    }),
    createService: (target) => (target.runtimeId === "dsh" ? previous : next) as unknown as AgentRuntimeService,
    supportsConversationResume: (target) => target.runtimeId !== "dsh",
  };
  const runEvents: Array<{ kind?: string; status?: string; messageId?: string; message?: string }> = [];
  const runService = new TaskRunService(projectService, switchFactory);
  runService.subscribe((event) => runEvents.push(event));

  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null });
  await runService.runTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "first follow-up stays queued" });
  await runService.sendFollowup({ taskId: task.id, message: "trashed follow-up payload" });
  const trashed = runEvents.find((event) => event.kind === "followup" && event.status === "queued" && event.message === "trashed follow-up payload");
  assert.ok(trashed?.messageId);
  await runService.sendFollowup({ taskId: task.id, message: "", messageId: trashed.messageId, discard: true });
  await runService.stopTask(task.id);

  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null });
  await runService.sendFollowup({ taskId: task.id, message: "fresh start message" });

  const freshPrompt = next.prompts.at(-1)?.prompt ?? "";
  assert.equal(freshPrompt.includes("trashed follow-up payload"), false, "discarded follow-up leaked into the next conversation");
  assert.equal(freshPrompt.split("first follow-up stays queued").length - 1, 1, "still-queued follow-up should be carried over exactly once");
});

test("TaskRunService continues the same conversation after a manual stop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Stopped task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.stopTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "Keep going from where you left off." });

  assert.equal(fake.sessions.length, 1);
  assert.deepEqual(fake.resumes, ["session-run"]);
  assert.equal(fake.prompts.at(-1)?.prompt, "Keep going from where you left off.");
  assert.equal(fake.prompts.at(-1)?.prompt.includes("Accepted ctx claims"), false);
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Continuing the same Agent conversation.")));
});

test("TaskRunService resumes Codex conversations when the runtime supports it", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Codex resume", checkCommand: "" });
  await projectService.setTaskRuntimeTarget(task.id, { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null });
  const fake = new FakeOpenCodeRun();
  const runEvents: unknown[] = [];
  const factory = fakeCodexRuntimeFactory(() => fake);
  const runService = new TaskRunService(projectService, {
    ...factory,
    supportsConversationResume: () => true,
  });
  runService.subscribe((event) => runEvents.push(event));

  await runService.runTask(task.id);
  await runService.stopTask(task.id);
  await runService.sendFollowup({ taskId: task.id, message: "Continue the Codex thread." });

  assert.equal(fake.sessions.length, 1);
  assert.deepEqual(fake.resumes, ["session-run"]);
  assert.equal(fake.prompts.at(-1)?.prompt, "Continue the Codex thread.");
  assert.ok(runEvents.some((event) => JSON.stringify(event).includes("Continuing the same Agent conversation.")));
});

test("TaskRunService does not let idle overtake in-flight streamed text", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-order-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Order task", checkCommand: "" });
  const fake = new FakeOpenCodeRun();
  class SlowTextEventStore extends RunEventStore {
    override append(input: Omit<RunEventRecord, "id" | "sequence" | "createdAt">): Promise<RunEventRecord> {
      if (input.kind === "text") {
        return new Promise((resolve, reject) => {
          setTimeout(() => {
            super.append(input).then(resolve, reject);
          }, 40);
        });
      }
      return super.append(input);
    }
  }
  const runService = new TaskRunService(
    projectService,
    fakeRuntimeFactory(() => fake),
    undefined,
    undefined,
    new SlowTextEventStore({ stateRoot }),
  );
  const sequence: string[] = [];
  const liveRecords: Array<{ id: string; sequence: number | undefined }> = [];
  runService.subscribe((event) => {
    if (event.kind === "text") {
      sequence.push(event.text);
      liveRecords.push({ id: event.recordId ?? "", sequence: event.sequence });
    }
    if (event.kind === "idle") sequence.push("idle");
  });

  await runService.runTask(task.id);
  fake.emit({ kind: "text", sessionId: "session-run", text: "ahead of `origin" });
  // Let the first delta settle before queueing the rest, so the second delta and
  // idle both have to wait behind a slow text append instead of being coalesced
  // into it in the same tick.
  await waitForCondition(() => sequence.length === 1);
  fake.emit({ kind: "text", sessionId: "session-run", text: "/master` by 4). Not pushed." });
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => sequence.filter((entry) => entry === "idle").length === 1 && sequence.length >= 3);
  const idleAt = sequence.indexOf("idle");
  assert.equal(idleAt, 2);
  assert.deepEqual(sequence.slice(0, 3), [
    "ahead of `origin",
    "ahead of `origin/master` by 4). Not pushed.",
    "idle",
  ]);
  const run = (await runService.listTaskAgentRuns(task.id)).at(-1)!;
  const persistedTextEvents = (await runService.listRunEvents(run.id)).filter((event) => event.kind === "text");
  assert.equal(persistedTextEvents.length, 1);
  assert.equal(persistedTextEvents[0]?.payload.text, "ahead of `origin/master` by 4). Not pushed.");
  assert.equal(liveRecords[0]?.id, persistedTextEvents[0]?.id);
  assert.equal(liveRecords[1]?.id, persistedTextEvents[0]?.id);
  assert.equal(liveRecords[0]?.sequence, persistedTextEvents[0]?.sequence);
  assert.equal(liveRecords[1]?.sequence, persistedTextEvents[0]?.sequence);
  await waitForStatus(projectService, task.id, "delivery_review");
});

class HoldDeliveryReview extends ProjectService {
  enteredReview = false;
  reviewWrites = 0;
  private releaseReview = (): void => undefined;
  private readonly reviewHold = new Promise<void>((resolve) => {
    this.releaseReview = resolve;
  });

  override async runDeliveryReview(taskId: string, options: { signal?: AbortSignal } = {}): Promise<DeliveryReview> {
    this.enteredReview = true;
    await this.reviewHold;
    this.reviewWrites += 1;
    return super.runDeliveryReview(taskId, options);
  }

  continueReview(): void {
    this.releaseReview();
  }
}

test("agent-owned task leader pulls a roster Agent into an ad-hoc team by assigning them", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-adhoc-assign-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Ad-hoc teaming",
    checkCommand: "",
  });
  assert.equal(task.squadSnapshot ?? null, null);
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  const result = await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review the diff" });
  assert.match(result, /Started Reviewer/);
  assert.match(result, /Invited Reviewer into the ad-hoc team/);

  const updated = await projectService.getTask(task.id);
  assert.equal(updated.squadSnapshot?.squadId, `adhoc_${task.id}`);
  assert.equal(updated.squadSnapshot?.leaderAgentId, task.ownerAgentId);
  assert.deepEqual(
    updated.squadSnapshot?.members.map((item) => item.agentId),
    [task.ownerAgentId, "agent_reviewer"],
  );

  const assignments = await runService.listTaskAssignments(task.id);
  assert.equal(assignments[0]?.status, "running");
  assert.equal(assignments[0]?.toAgentId, "agent_reviewer");
  assert.equal(assignments[0]?.squadId, `adhoc_${task.id}`);
  assert.equal(runService.listLiveSessions().sessions.filter((session) => session.taskId === task.id).length, 2);

  // The ad-hoc leader can steer the invited member.
  const steer = await tools.invoke("steer_assignment", { agentId: "agent_reviewer", message: "Focus on the diff ledger." });
  assert.match(steer, /Sent steering interruption to Reviewer/);

  // The leader cannot assign themself.
  await assert.rejects(
    () => tools.invoke("assign_agent_work", { agentId: task.ownerAgentId, goal: "Do it all" }),
    /not the leader/,
  );
});

test("squad assignment with runtime override uses overridden target for member run without changing roster defaults or task runtime selection", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-runtime-override-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Runtime override task",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("pi", "Pi"),
      ],
    }),
    createService: () => services.shift()! as unknown as AgentRuntimeService,
  };
  const runService = new TaskRunService(projectService, factory);
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);

  const originalReviewer = (await agents.listAgents()).find((a) => a.id === "agent_reviewer")!;
  const originalTask = await projectService.getTask(task.id);

  const result = await tools.invoke("assign_agent_work", {
    agentId: "agent_reviewer",
    goal: "Review diff on Pi",
    runtimeId: "pi",
    providerId: "openai",
    modelId: "gpt-5",
    reasoningEffort: "high",
  });
  assert.match(result, /Started Reviewer \(read_only, Pi openai\/gpt-5\)/);

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  assert.deepEqual(memberRun.runtimeTarget, {
    runtimeId: "pi",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: "high",
  });

  const assignments = await runService.listTaskAssignments(task.id);
  assert.deepEqual(assignments[0]?.runtimeOverride, {
    runtimeId: "pi",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: "high",
  });

  const currentReviewer = (await agents.listAgents()).find((a) => a.id === "agent_reviewer")!;
  assert.deepEqual(currentReviewer.runtimeDefaults, originalReviewer.runtimeDefaults);

  const currentTask = await projectService.getTask(task.id);
  assert.deepEqual(currentTask.runtimeSelection, originalTask.runtimeSelection);
});

test("squad assignment omitting runtime fields uses callee Agent runtime defaults", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-omit-runtime-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const reviewer = (await agents.listAgents()).find((a) => a.id === "agent_reviewer")!;
  await agents.updateAgent({
    ...reviewer,
    runtimeDefaults: {
      runtimeId: "pi",
      profileId: null,
      model: { providerId: "anthropic", modelId: "claude-3-7-sonnet" },
      reasoningEffort: null,
    },
  });
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Omit runtime task",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("pi", "Pi"),
      ],
    }),
    createService: () => services.shift()! as unknown as AgentRuntimeService,
  };
  const runService = new TaskRunService(projectService, factory);
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);

  const result = await tools.invoke("assign_agent_work", {
    agentId: "agent_reviewer",
    goal: "Review with defaults",
  });
  assert.match(result, /Started Reviewer \(read_only, Pi anthropic\/claude-3-7-sonnet\)/);

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  assert.deepEqual(memberRun.runtimeTarget, {
    runtimeId: "pi",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-3-7-sonnet" },
    reasoningEffort: null,
  });

  const assignments = await runService.listTaskAssignments(task.id);
  assert.equal(assignments[0]?.runtimeOverride, null);
});

test("writable squad member with runtime override keeps override when launched from serial queue", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-writable-runtime-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Builders",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Writable runtime override",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const services = [leader, builder];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("omp", "Oh My Pi"),
      ],
    }),
    createService: () => services.shift()! as unknown as AgentRuntimeService,
  };
  const runService = new TaskRunService(projectService, factory);
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);

  const queued = await tools.invoke("assign_agent_work", {
    agentId: "agent_builder",
    goal: "Implement on OMP",
    runtimeId: "omp",
    providerId: "anthropic",
    modelId: "claude-sonnet-4",
  });
  assert.match(queued, /Queued Builder \(read_write, Oh My Pi anthropic\/claude-sonnet-4\)/);
  assert.equal((await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member"), false);

  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  assert.deepEqual(memberRun.runtimeTarget, {
    runtimeId: "omp",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
    reasoningEffort: null,
  });

  const assignments = await runService.listTaskAssignments(task.id);
  assert.deepEqual(assignments[0]?.runtimeOverride, {
    runtimeId: "omp",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
    reasoningEffort: null,
  });
});

test("fixed squads cannot invite roster Agents outside the snapshot", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-fixed-squad-assign-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Fixed squad",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => leader));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await assert.rejects(
    () => tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement the fix" }),
    /not in this squad snapshot/,
  );
  assert.equal((await projectService.getTask(task.id)).squadSnapshot?.members.length, 2);
});

test("squad member permission is answered on the member run while the leader stays live", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-perm-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Squad work",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review the diff" });
  const assignments = await runService.listTaskAssignments(task.id);
  assert.equal(assignments[0]?.status, "running");
  assert.equal(assignments[0]?.toAgentId, "agent_reviewer");
  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  assert.equal(runService.listLiveSessions().sessions.filter((session) => session.taskId === task.id).length, 2);

  member.emit({
    kind: "permission",
    request: {
      requestId: "permission-member",
      sessionId: "session-run",
      action: "read",
      resources: ["README.md"],
      metadata: {},
    },
  });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "needs_permission"));
  const allowed = await runService.respondPermission({
    taskId: task.id,
    runId: memberRun.id,
    sessionId: "session-run",
    requestId: "permission-member",
    reply: "once",
  });
  assert.equal(allowed, true);
  assert.equal(member.replies[0]?.requestId, "permission-member");
});

test("parked squad leader does not enter delivery review while a member is running", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-idle-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Squad park",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review the diff" });
  let idleSeen = false;
  runService.subscribe((event) => {
    if (event.kind === "idle" && event.taskId === task.id) idleSeen = true;
  });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => idleSeen);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = (await projectService.getTask(task.id)).status;
    assert.notEqual(status, "delivery_review");
    assert.notEqual(status, "checking");
    await pause();
  }
  assert.equal((await projectService.getTask(task.id)).status, "running");
  assert.equal(await projectService.getLatestDeliveryReview(task.id), null);
  await assert.rejects(() => runService.runDeliveryReview(task.id), /assigned squad member/i);
});

test("side chat on a squad task does not receive the leader contract", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-side-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Squad consult",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const side = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => side));
  await runService.startSideChat({ taskId: task.id, agentId: "agent_reviewer", message: "What is the risk?" });
  assert.match(side.prompts[0]?.system ?? "", /advisory side chat/i);
  assert.doesNotMatch(side.prompts[0]?.system ?? "", /leader of squad/);
  assert.doesNotMatch(side.prompts[0]?.system ?? "", /assign_agent_work/);
  assert.doesNotMatch(side.prompts[0]?.system ?? "", /resume_assignment/);
});

test("writable squad members stay serial while leader receives follow-ups", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-write-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Builders",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Writable dispatch",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const services = [leader, builder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  const queued = await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement the fix" });
  assert.match(queued, /Queued/);
  assert.equal((await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member"), false);
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));
  assert.equal((await projectService.getTask(task.id)).status, "running");
  const promptsBefore = leader.prompts.length;
  await runService.sendFollowup({ taskId: task.id, message: "Keep going on the plan." });
  assert.equal(leader.prompts.length, promptsBefore + 1);
  const prompt = leader.prompts.at(-1)?.prompt ?? "";
  assert.match(prompt, /A squad member currently has exclusive write access to the worktree/);
  assert.match(prompt, /Keep going on the plan\./);
  await assert.rejects(
    tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Another write" }),
    /already running or queued/,
  );
});

test("squad leader can steer a live member and records member followup", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-steer-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Steer Squad",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Steer member",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const services = [leader, builder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  const steerResult = await tools.invoke("steer_assignment", {
    agentId: "agent_builder",
    message: "Stop running tests; inspect types first.",
  });
  assert.match(steerResult, /Sent steering interruption/);
  assert.equal(builder.steers.length, 1);
  assert.equal(builder.steers[0]?.prompt, "Stop running tests; inspect types first.");

  // Assignment remains running
  await pause();
  const assignments = await runService.listTaskAssignments(task.id);
  const assignment = assignments.find((item) => item.memberRunId === memberRun.id);
  assert.equal(assignment?.status, "running");

  // Followup event recorded and emitted on member run
  const memberFollowup = emittedEvents.find(
    (event) => event.lane === "member" && event.kind === "followup" && event.status === "sent" && event.message === "Stop running tests; inspect types first.",
  );
  assert.ok(memberFollowup);

  const persisted = await runService.listRunEvents(memberRun.id);
  assert.equal(persisted.some((event) => event.kind === "followup" && event.payload.message === "Stop running tests; inspect types first."), true);

  // Output event from member clears sendingFollowup, allowing subsequent real idle to complete
  builder.emit({ kind: "text", sessionId: "session-run", text: "Inspecting types first." });
  await pause();
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((p) => p.prompt.includes("Squad assignment result")));
  const assignmentsAfter = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsAfter.find((item) => item.memberRunId === memberRun.id)?.status, "completed");
});

test("steer_assignment ignores idle emitted during steer and leaves assignment running", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-steer-idle-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Steer Squad",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Steer member abort idle",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });

  class SteerIdleOpenCodeRun extends FakeOpenCodeRun {
    override steer = async (sessionId: string, prompt: string): Promise<boolean> => {
      this.steers.push({ sessionId, prompt });
      this.prompts.push({ sessionId, prompt });
      this.emit({ kind: "idle", sessionId });
      return true;
    };
  }

  const leader = new FakeOpenCodeRun();
  const builder = new SteerIdleOpenCodeRun();
  const services = [leader, builder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  const leaderPromptsBefore = leader.prompts.length;

  const steerResult = await tools.invoke("steer_assignment", {
    agentId: "agent_builder",
    message: "Refocus on the core issue first.",
  });
  assert.match(steerResult, /Sent steering interruption/);
  assert.equal(builder.steers.length, 1);

  // Await to ensure the member event chain flushes the abort idle
  await pause();

  // Assignment remains running and was not marked completed by the abort idle
  const assignments = await runService.listTaskAssignments(task.id);
  const assignment = assignments.find((item) => item.memberRunId === memberRun.id);
  assert.equal(assignment?.status, "running");

  // finishMemberAssignment did not feed results back to the leader
  assert.equal(leader.prompts.length, leaderPromptsBefore);
  assert.equal(emittedEvents.some((event) => event.kind === "followup" && event.source === "squad-assignment"), false);
  assert.equal(
    leader.prompts.some((p) => p.prompt.includes("Squad assignment result")),
    false,
  );

  // A later real member idle can still complete the assignment
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((p) => p.prompt.includes("Squad assignment result")));
  const assignmentsAfter = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsAfter.find((item) => item.memberRunId === memberRun.id)?.status, "completed");
});

test("steer_assignment leaves sendingFollowup until tool event clears it allowing completion", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-steer-tool-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Steer Squad",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Steer member tool",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });

  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const services = [leader, builder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  await tools.invoke("steer_assignment", {
    agentId: "agent_builder",
    message: "Run diagnostics instead.",
  });
  await pause();

  // Member emits a tool call, which clears sendingFollowup
  builder.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "bash",
    status: "completed",
    title: "npm test",
  });
  await pause();

  // Subsequent idle completes the assignment
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((p) => p.prompt.includes("Squad assignment result")));
  const assignmentsAfter = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsAfter.find((item) => item.memberRunId === memberRun.id)?.status, "completed");
});

test("squad member completion injects a bounded structured card instead of raw output", async () => {
  const member = new FakeOpenCodeRun();
  member.structuredResult = {
    conclusions: "The unused export can be deleted.",
    evidence: "`reuseStatus` is unused in operator.tsx.",
    risks: "No product behavior change.",
    nextStep: "Apply the deletion and continue.",
  };
  const { runService, task, leader, memberRun } = await parkedSquadWithReviewer({
    title: "Compress member result",
    goal: "Review the unused export.",
    member,
  });
  const rawDump = `UNIQUE_SQUAD_RAW_MARKER_7f3a\n${"dump line\n".repeat(2_000)}UNIQUE_SQUAD_RAW_MARKER_7f3a`;
  member.emit({ kind: "text", sessionId: "session-run", text: rawDump });
  member.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));

  const prompt = leader.prompts.find((item) => item.prompt.includes("Squad assignment result"))?.prompt ?? "";
  assert.match(prompt, /Treat this as an inspectable member artifact, not as accepted Context\. Continue as squad leader\./);
  assert.match(prompt, /Conclusions:\nThe unused export can be deleted\./);
  assert.match(prompt, /Evidence:\n`reuseStatus` is unused in operator\.tsx\./);
  assert.match(prompt, /Risks:\nNo product behavior change\./);
  assert.match(prompt, /Next step:\nApply the deletion and continue\./);
  assert.doesNotMatch(prompt, /UNIQUE_SQUAD_RAW_MARKER_7f3a/);
  assert.equal(prompt.includes(rawDump), false);
  assert.ok(prompt.length < 4_000);

  const assignment = (await runService.listTaskAssignments(task.id)).find((item) => item.memberRunId === memberRun.id);
  assert.equal(assignment?.status, "completed");
  assert.equal(assignment?.resultSummary, [
    "Conclusions:",
    "The unused export can be deleted.",
    "",
    "Evidence:",
    "`reuseStatus` is unused in operator.tsx.",
    "",
    "Risks:",
    "No product behavior change.",
    "",
    "Next step:",
    "Apply the deletion and continue.",
  ].join("\n"));

  const recorded = (await runService.listRunEvents(memberRun.id))
    .filter((event) => event.kind === "text")
    .map((event) => event.payload.text)
    .join("");
  assert.equal(recorded, rawDump);
  assert.equal(member.structuredPrompts.length, 1);
  assert.match(member.structuredPrompts[0]?.prompt ?? "", /squad assignment result/i);
});

test("squad member completion falls back to a bounded card when structured summary fails", async () => {
  const member = new FakeOpenCodeRun();
  member.structuredError = new Error("structured failed");
  const { runService, task, leader, memberRun } = await parkedSquadWithReviewer({
    title: "Fallback member result",
    goal: "Review the unused export.",
    member,
  });
  const rawDump = `UNIQUE_SQUAD_FALLBACK_MARKER_9c1e\n${"dump line\n".repeat(2_000)}UNIQUE_SQUAD_FALLBACK_MARKER_9c1e`;
  member.emit({ kind: "text", sessionId: "session-run", text: rawDump });
  member.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));

  const prompt = leader.prompts.find((item) => item.prompt.includes("Squad assignment result"))?.prompt ?? "";
  assert.match(prompt, /Treat this as an inspectable member artifact, not as accepted Context\. Continue as squad leader\./);
  assert.match(prompt, /structured summary could not be produced/i);
  assert.match(prompt, /Structured summary is unavailable/);
  assert.equal(prompt.includes(rawDump), false);
  assert.ok(prompt.length < 8_000);
  assert.ok((prompt.match(/dump line/g) ?? []).length < 150);

  const assignment = (await runService.listTaskAssignments(task.id)).find((item) => item.memberRunId === memberRun.id);
  assert.equal(assignment?.status, "completed");
  assert.match(assignment?.resultSummary ?? "", /structured summary could not be produced/i);

  const recorded = (await runService.listRunEvents(memberRun.id))
    .filter((event) => event.kind === "text")
    .map((event) => event.payload.text)
    .join("");
  assert.equal(recorded, rawDump);
});

test("squad member structured summary idle does not complete the assignment twice", async () => {
  class SummaryIdleOpenCodeRun extends FakeOpenCodeRun {
    override async promptStructured(
      sessionId: string,
      prompt: string,
      schema: Record<string, unknown>,
      system?: string,
      model?: OpenCodeModelRef,
    ): Promise<unknown> {
      const value = await super.promptStructured(sessionId, prompt, schema, system, model);
      this.emit({ kind: "idle", sessionId });
      return value;
    }
  }
  const member = new SummaryIdleOpenCodeRun();
  member.structuredResult = {
    conclusions: "Once.",
    evidence: "One completion.",
    risks: "None.",
    nextStep: "Continue.",
  };
  const { runService, task, leader, memberRun } = await parkedSquadWithReviewer({
    title: "Summary idle",
    goal: "Review once.",
    member,
  });
  member.emit({ kind: "text", sessionId: "session-run", text: "Working." });
  member.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));
  await pause();

  assert.equal(leader.prompts.filter((item) => item.prompt.includes("Squad assignment result")).length, 1);
  assert.equal((await runService.listTaskAssignments(task.id)).filter((item) => item.memberRunId === memberRun.id && item.status === "completed").length, 1);
  assert.match(leader.prompts.at(-1)?.prompt ?? "", /Conclusions:\nOnce\./);
});

test("sequential squad member completions keep structured cards from crossing", async () => {
  const first = new FakeOpenCodeRun();
  first.structuredResult = {
    conclusions: "FIRST_RESULT_CARD",
    evidence: "first evidence",
    risks: "first risk",
    nextStep: "do first next",
  };
  const second = new FakeOpenCodeRun();
  second.structuredResult = {
    conclusions: "SECOND_RESULT_CARD",
    evidence: "second evidence",
    risks: "second risk",
    nextStep: "do second next",
  };
  const { runService, task, leader, memberRun, tools } = await parkedSquadWithReviewer({
    title: "Sequential member results",
    goal: "First review.",
    member: first,
    extraMembers: [second],
  });
  first.emit({ kind: "text", sessionId: "session-run", text: "FIRST_RAW_OUTPUT" });
  first.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("FIRST_RESULT_CARD")));

  await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Second review." });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));
  leader.emit({ kind: "idle", sessionId: "session-run" });
  second.emit({ kind: "text", sessionId: "session-run", text: "SECOND_RAW_OUTPUT" });
  second.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.filter((item) => item.prompt.includes("Squad assignment result")).length >= 2);

  const resultPrompts = leader.prompts.filter((item) => item.prompt.includes("Squad assignment result")).map((item) => item.prompt);
  assert.equal(resultPrompts.length, 2);
  assert.match(resultPrompts[0] ?? "", /FIRST_RESULT_CARD/);
  assert.match(resultPrompts[0] ?? "", /Goal: First review\./);
  assert.doesNotMatch(resultPrompts[0] ?? "", /SECOND_RESULT_CARD/);
  assert.doesNotMatch(resultPrompts[0] ?? "", /FIRST_RAW_OUTPUT/);
  assert.match(resultPrompts[1] ?? "", /SECOND_RESULT_CARD/);
  assert.match(resultPrompts[1] ?? "", /Goal: Second review\./);
  assert.doesNotMatch(resultPrompts[1] ?? "", /FIRST_RESULT_CARD/);
  assert.doesNotMatch(resultPrompts[1] ?? "", /SECOND_RAW_OUTPUT/);

  const assignments = await runService.listTaskAssignments(task.id);
  assert.equal(assignments.find((item) => item.memberRunId === memberRun.id)?.resultSummary?.includes("FIRST_RESULT_CARD"), true);
  const secondRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member" && run.id !== memberRun.id);
  assert.ok(secondRun);
  assert.equal(assignments.find((item) => item.memberRunId === secondRun.id)?.resultSummary?.includes("SECOND_RESULT_CARD"), true);
});

test("empty squad member output skips structured summary and reports no summary", async () => {
  const member = new FakeOpenCodeRun();
  const { leader, member: memberFake } = await parkedSquadWithReviewer({
    title: "Empty member result",
    goal: "Review silently.",
    member,
  });
  member.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));
  const prompt = leader.prompts.find((item) => item.prompt.includes("Squad assignment result"))?.prompt ?? "";
  assert.match(prompt, /The member returned no summary\./);
  assert.match(prompt, /Treat this as an inspectable member artifact, not as accepted Context\. Continue as squad leader\./);
  assert.equal(memberFake.structuredPrompts.length, 0);
});

test("steer_assignment rejects when member is not live or runtime lacks steer", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-steer-reject-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Steer Squad",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Steer nobody",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => leader));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);

  // When no member is running at all
  await assert.rejects(
    tools.invoke("steer_assignment", { agentId: "agent_builder", message: "Hello" }),
    /not currently running/,
  );

  // When agentId is not in squad
  await assert.rejects(
    tools.invoke("steer_assignment", { agentId: "agent_unknown", message: "Hello" }),
    /not in this squad snapshot/,
  );

  // When steering the leader
  await assert.rejects(
    tools.invoke("steer_assignment", { agentId: "agent_generalist", message: "Hello" }),
    /Steer a squad member, not the leader/,
  );

  // When member runtime does not support steer
  const task2 = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Steer unsteerable",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  class UnsteerableRun extends FakeOpenCodeRun {
    override steer = undefined;
  }
  const unsteerableLeader = new FakeOpenCodeRun();
  const unsteerableMember = new UnsteerableRun();
  const unsteerableServices = [unsteerableLeader, unsteerableMember];
  const unsteerableRunService = new TaskRunService(projectService, fakeRuntimeFactory(() => unsteerableServices.shift()!));
  await unsteerableRunService.runTask(task2.id);
  const unsteerableTools = unsteerableLeader.starts[0]?.toolSession;
  assert.ok(unsteerableTools);
  await unsteerableTools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  unsteerableLeader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await unsteerableRunService.listTaskAgentRuns(task2.id)).some((run) => run.lane === "member" && run.status === "running"));

  await assert.rejects(
    unsteerableTools.invoke("steer_assignment", { agentId: "agent_builder", message: "Hello" }),
    /does not support steering interruptions/,
  );
});

test("squad leader can resume an ended member on the same run and session", async () => {
  const resumedMember = new FakeOpenCodeRun();
  const { runService, task, leader, member, memberRun, tools } = await parkedSquadWithReviewer({
    title: "Resume member",
    goal: "Review the diff",
    extraMembers: [resumedMember],
  });
  member.emit({ kind: "text", sessionId: "session-run", text: "FIRST_PASS" });
  member.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));

  const result = await tools.invoke("resume_assignment", {
    agentId: "agent_reviewer",
    message: "Also check the error path.",
  });
  assert.match(result, /Resumed Reviewer/);
  await waitForCondition(async () => {
    const run = (await runService.listTaskAgentRuns(task.id)).find((item) => item.id === memberRun.id);
    return run?.status === "running";
  });

  const memberRuns = (await runService.listTaskAgentRuns(task.id)).filter((item) => item.lane === "member");
  assert.equal(memberRuns.length, 1);
  assert.equal(memberRuns[0]?.id, memberRun.id);
  assert.deepEqual(resumedMember.resumes, ["session-run"]);
  assert.equal(resumedMember.sessions.length, 0);
  assert.ok(resumedMember.prompts.some((item) => item.prompt.includes("Also check the error path.")));
  assert.ok(resumedMember.prompts.some((item) => item.prompt.includes("internal handoff")));

  const assignments = await runService.listTaskAssignments(task.id);
  assert.equal(assignments.length, 1);
  assert.equal(assignments[0]?.status, "running");
  assert.equal(assignments[0]?.memberRunId, memberRun.id);

  resumedMember.emit({ kind: "text", sessionId: "session-run", text: "SECOND_PASS" });
  resumedMember.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => {
    const assignments = await runService.listTaskAssignments(task.id);
    return assignments[0]?.status === "completed";
  });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.filter((item) => item.prompt.includes("Squad assignment result")).length >= 2);
  const assignmentsAfter = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsAfter[0]?.status, "completed");
  assert.equal(assignmentsAfter[0]?.memberRunId, memberRun.id);
});

test("resume_assignment falls back to the recorded transcript when session resume fails", async () => {
  const resumedMember = new FakeOpenCodeRun();
  resumedMember.resumeSession = async () => {
    throw new Error("session is gone");
  };
  const { runService, task, leader, member, memberRun, tools } = await parkedSquadWithReviewer({
    title: "Resume transcript",
    goal: "Review the diff",
    extraMembers: [resumedMember],
  });
  member.emit({ kind: "text", sessionId: "session-run", text: "FIRST_PASS" });
  member.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));

  await tools.invoke("resume_assignment", {
    agentId: "agent_reviewer",
    message: "Continue from the last finding.",
  });
  await waitForCondition(async () => {
    const run = (await runService.listTaskAgentRuns(task.id)).find((item) => item.id === memberRun.id);
    return run?.status === "running";
  });
  assert.equal(resumedMember.sessions.length, 1);
  const prompt = resumedMember.prompts[0];
  assert.ok(prompt?.system);
  assert.match(prompt?.prompt ?? "", /FIRST_PASS/);
  assert.match(prompt?.prompt ?? "", /Continue from the last finding/);
  assert.match(prompt?.prompt ?? "", /internal handoff/);
});

for (const agentId of ["agent_reviewer", "agent_builder"]) {
  test(`leader can recover failed ${agentId} and receive its completed result`, async () => {
    const resumedMember = new FakeOpenCodeRun();
    const { runService, task, leader, member, memberRun, tools } = await parkedSquadWithReviewer({
      title: "Recover failed member",
      goal: "Inspect the error path",
      memberAgentId: agentId,
      extraMembers: [resumedMember],
    });
    member.emit({ kind: "text", sessionId: "session-run", text: "Partial investigation." });
    member.emit({ kind: "error", sessionId: "session-run", message: "stream disconnected" });
    await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment failed")));
    assert.equal((await runService.listTaskAssignments(task.id))[0]?.status, "failed");
    assert.equal(runService.listLiveSessions().sessions.some((item) => item.runId === memberRun.id), false);

    await tools.invoke("resume_assignment", { agentId, message: "Continue the investigation." });
    if (agentId === "agent_builder") {
      assert.equal(resumedMember.starts.length, 0);
      leader.emit({ kind: "idle", sessionId: "session-run" });
    }
    await waitForCondition(() => resumedMember.prompts.length === 1);
    assert.deepEqual(resumedMember.resumes, ["session-run"]);
    assert.match(resumedMember.prompts[0]?.prompt ?? "", /Continue the investigation/);
    assert.equal((await runService.listTaskAgentRuns(task.id)).find((item) => item.id === memberRun.id)?.issue, null);
    assert.equal((await runService.listTaskAssignments(task.id))[0]?.status, "running");
    resumedMember.emit({ kind: "text", sessionId: "session-run", text: "Investigation finished." });
    resumedMember.emit({ kind: "idle", sessionId: "session-run" });
    if (agentId === "agent_reviewer") leader.emit({ kind: "idle", sessionId: "session-run" });
    await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));
    assert.equal((await runService.listTaskAssignments(task.id))[0]?.status, "completed");
    assert.equal((await runService.listTaskAgentRuns(task.id)).filter((item) => item.lane === "member").length, 1);
    await runService.shutdown();
  });
}

test("resume_assignment rejects live members and members who never ran", async () => {
  const { tools } = await parkedSquadWithReviewer({
    title: "Resume rejects",
    goal: "Review the diff",
  });
  await assert.rejects(
    tools.invoke("resume_assignment", { agentId: "agent_reviewer", message: "Keep going." }),
    /currently running/,
  );
  await assert.rejects(
    tools.invoke("resume_assignment", { agentId: "agent_builder", message: "Keep going." }),
    /not in this squad snapshot/,
  );

  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-resume-none-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Resume Squad",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Resume nobody",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => leader));
  await runService.runTask(task.id);
  const idleTools = leader.starts[0]?.toolSession;
  assert.ok(idleTools);
  await assert.rejects(
    idleTools.invoke("resume_assignment", { agentId: "agent_reviewer", message: "Keep going." }),
    /no ended conversation/,
  );
  await assert.rejects(
    idleTools.invoke("resume_assignment", { agentId: "agent_generalist", message: "Keep going." }),
    /Resume a squad member, not the leader/,
  );
});

test("writable resume_assignment queues until the leader turn is idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-resume-write-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Resume Write",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Resume writer",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const resumedBuilder = new FakeOpenCodeRun();
  const services = [leader, builder, resumedBuilder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));
  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  builder.emit({ kind: "text", sessionId: "session-run", text: "FIRST_PASS" });
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment result")));

  const queued = await tools.invoke("resume_assignment", {
    agentId: "agent_builder",
    message: "Now add tests.",
  });
  assert.match(queued, /Queued resume/);
  assert.equal(resumedBuilder.resumes.length, 0);

  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => resumedBuilder.resumes.length > 0);
  assert.deepEqual(resumedBuilder.resumes, ["session-run"]);
  await waitForCondition(() => resumedBuilder.prompts.some((item) => item.prompt.includes("Now add tests.")));
  const running = (await runService.listTaskAgentRuns(task.id)).find((run) => run.id === memberRun.id);
  assert.equal(running?.status, "running");
});

test("stopping a squad member closes the assignment", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-stop-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Stop member",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  await leader.starts[0]?.toolSession?.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review" });
  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  await runService.stopAgentRun(memberRun.id);
  const assignment = (await runService.listTaskAssignments(task.id))[0];
  assert.equal(assignment?.status, "stopped");
});

test("restart recovery stops interrupted squad assignments", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-recover-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Recover member",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  await leader.starts[0]?.toolSession?.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review" });
  const recovered = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));
  await recovered.recoverAfterRestart();
  const assignment = (await recovered.listTaskAssignments(task.id))[0];
  assert.equal(assignment?.status, "stopped");
  const memberRun = (await recovered.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.equal(memberRun?.status, "needs_attention");
});

test("squad member usage-limit wakes the leader without failing it or waiting for user input", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-limit-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Member limit task",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review changes" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  const usageLimitMessage = "You've hit your usage limit. Visit https://platform.openai.com to upgrade.";
  member.emit({ kind: "error", sessionId: "session-run", message: usageLimitMessage });

  await waitForCondition(async () => {
    const runs = await runService.listTaskAgentRuns(task.id);
    return runs.some((run) => run.lane === "member" && run.status === "failed");
  });

  await waitForCondition(() => leader.prompts.some((item) => item.prompt.includes("Squad assignment failed")));

  // The failure reaches the live leader as a real prompt.
  const liveSessions = runService.listLiveSessions().sessions;
  const liveLeader = liveSessions.find((s) => s.taskId === task.id && s.lane === "main");
  assert.ok(liveLeader);
  const leaderRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "main")!;
  assert.equal(leaderRun.status, "running");
  assert.match(leader.prompts.at(-1)?.prompt ?? "", /Squad assignment failed:.*usage limit/);

  // Task issue is not set from member error
  const currentTask = await projectService.getTask(task.id);
  assert.notEqual(currentTask.issue, usageLimitMessage);

  // No main-timeline kind:error with usage limit message
  const mainErrorEvent = emittedEvents.find(
    (e) => e.kind === "error" && (e.lane === "main" || !e.lane) && e.message.includes(usageLimitMessage),
  );
  assert.equal(mainErrorEvent, undefined);

  // Error emitted on member run only
  const memberErrorEvent = emittedEvents.find(
    (e) => e.kind === "error" && e.lane === "member" && e.message.includes(usageLimitMessage),
  );
  assert.ok(memberErrorEvent);

  // Assignment followup sent (source=squad-assignment, status=sent)
  const assignmentFollowup = emittedEvents.find(
    (e) => e.kind === "followup" && e.source === "squad-assignment" && e.status === "sent",
  );
  assert.ok(assignmentFollowup && assignmentFollowup.kind === "followup");
  assert.match(assignmentFollowup.message, /Squad assignment failed:.*usage limit/);

  // Assignment is closed with status=failed
  const assignment = (await runService.listTaskAssignments(task.id))[0];
  assert.equal(assignment?.status, "failed");

  // Later user input does not repeat the already delivered failure.
  const leaderPromptsBefore = leader.prompts.length;
  const memberPromptsBefore = member.prompts.length;
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await runService.sendFollowup({ taskId: task.id, message: "hello" });
  await waitForCondition(() => leader.prompts.length === leaderPromptsBefore + 1);
  assert.equal(leader.prompts.length, leaderPromptsBefore + 1);
  assert.equal(member.prompts.length, memberPromptsBefore);
  const prompt = leader.prompts.at(-1)?.prompt ?? "";
  assert.doesNotMatch(prompt, /Squad assignment failed/);
  assert.match(prompt, /hello/);

  // Leader finishes turn and goes idle
  leader.emit({ kind: "idle", sessionId: "session-run" });

  // Subsequent follow-up does not repeat the failure note
  await runService.sendFollowup({ taskId: task.id, message: "what next?" });
  await waitForCondition(() => leader.prompts.length === leaderPromptsBefore + 2);
  const secondPrompt = leader.prompts.at(-1)?.prompt ?? "";
  assert.doesNotMatch(secondPrompt, /Squad assignment failed/);
  assert.match(secondPrompt, /what next\?/);
});

test("squad leader inspects a failed member's transcript with read_member_transcript", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-member-transcript-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Member transcript task",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);

  // Before any assignment, the tool explains instead of failing opaque.
  await assert.rejects(
    () => tools.invoke("read_member_transcript", { agentId: "agent_reviewer" }),
    /no assignment transcript.*assign_agent_work first/,
  );
  // The leader cannot read themself, and unknown Agents are rejected.
  await assert.rejects(
    () => tools.invoke("read_member_transcript", { agentId: "agent_generalist" }),
    /not the leader/,
  );
  await assert.rejects(
    () => tools.invoke("read_member_transcript", { agentId: "agent_unknown" }),
    /not in this squad snapshot/,
  );

  await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review changes" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  // The member talks and acts; the leader steers once.
  member.emit({ kind: "text", sessionId: "session-run", text: "Reading the diff ledger first." });
  member.emit({ kind: "tool", sessionId: "session-run", tool: "bash", status: "completed", title: "git diff --stat" });
  await pause();
  await tools.invoke("steer_assignment", { agentId: "agent_reviewer", message: "Focus on the ledger." });
  await pause();
  member.emit({ kind: "text", sessionId: "session-run", text: "Almost done with the ledger." });
  member.emit({ kind: "error", sessionId: "session-run", message: "stream disconnected" });
  await waitForCondition(async () => {
    const runs = await runService.listTaskAgentRuns(task.id);
    return runs.some((run) => run.lane === "member" && run.status === "failed");
  });

  // The failure note names the member and points the leader at the new tool.
  const failureFollowup = emittedEvents.find(
    (event) => event.kind === "followup" && event.source === "squad-assignment" && event.status === "sent",
  );
  assert.ok(failureFollowup && failureFollowup.kind === "followup");
  assert.match(failureFollowup.message, /Squad assignment failed: stream disconnected/);
  assert.match(failureFollowup.message, /Reviewer \(agent_reviewer\)/);
  assert.match(failureFollowup.message, /read_member_transcript/);

  // The leader reads the transcript: header, messages, tool ops, guidance, and the error.
  const assignment = (await runService.listTaskAssignments(task.id))[0]!;
  const transcript = await tools.invoke("read_member_transcript", { agentId: "agent_reviewer" });
  assert.match(transcript, new RegExp(`Member Reviewer \\(agent_reviewer\\) — assignment ${assignment.id} \\(failed\\)`));
  assert.match(transcript, /Goal: Review changes/);
  assert.match(transcript, /Reviewer: Reading the diff ledger first\./);
  assert.match(transcript, /tool bash \(completed\): git diff --stat/);
  assert.match(transcript, /guidance to Reviewer \(sent\): Focus on the ledger\./);
  assert.match(transcript, /Reviewer: Almost done with the ledger\./);
  assert.match(transcript, /error: stream disconnected/);
  assert.match(transcript, /not as accepted Context/);
  // The member's prompt never leaks into the transcript.
  assert.doesNotMatch(transcript, /Complete this squad assignment/);

  // limit: 1 returns only the latest entry; before pages strictly older entries.
  const latestOnly = await tools.invoke("read_member_transcript", { agentId: "agent_reviewer", limit: 1 });
  assert.match(latestOnly, /error: stream disconnected/);
  assert.doesNotMatch(latestOnly, /Reading the diff ledger first/);
  const latestTs = latestOnly.match(/\[(\d{4}-[^\]]+)\]/)?.[1];
  assert.ok(latestTs);
  const olderPage = await tools.invoke("read_member_transcript", { agentId: "agent_reviewer", before: latestTs });
  assert.doesNotMatch(olderPage, /error: stream disconnected/);
  assert.match(olderPage, /Reading the diff ledger first\./);
  assert.match(olderPage, /guidance to Reviewer/);

  // A bogus assignmentId and a live-member steer guard both fail clearly.
  await assert.rejects(
    () => tools.invoke("read_member_transcript", { agentId: "agent_reviewer", assignmentId: "assign_bogus" }),
    /no assignment assign_bogus/,
  );

  // The member lane never sees the tool.
  const memberTools = member.starts[0]?.toolSession;
  assert.equal(memberTools?.ownsTool("read_member_transcript") ?? false, false);
});

test("squad member failure waits for the busy leader's turn to finish", async () => {
  const { runService, task, leader, member } = await parkedSquadWithReviewer({
    title: "Queue failed member notification",
    goal: "Review changes",
  });
  const events: TaskRunEvent[] = [];
  runService.subscribe((event) => events.push(event));
  await runService.sendFollowup({ taskId: task.id, message: "Keep reviewing." });
  const promptCount = leader.prompts.length;
  member.emit({ kind: "error", sessionId: "session-run", message: "stream disconnected" });
  await waitForCondition(() => events.some((event) => event.kind === "followup" && event.source === "squad-assignment" && event.status === "queued"));
  assert.equal(leader.prompts.length, promptCount);
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.length === promptCount + 1);
  assert.match(leader.prompts.at(-1)?.prompt ?? "", /Squad assignment failed: stream disconnected/);
  assert.equal(events.filter((event) => event.kind === "followup" && event.source === "squad-assignment" && event.status === "sent").length, 1);
  await runService.shutdown();
});

test("squad member failure queues behind a busy leader and survives restart before delivery", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-persist-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Member failure persist task",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = new FakeOpenCodeRun();
  const services = [leader, member];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const events: TaskRunEvent[] = [];
  runService.subscribe((event) => events.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_reviewer", goal: "Review" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  // The leader is busy when the member fails, so delivery must wait for idle.
  await runService.sendFollowup({ taskId: task.id, message: "Check the current state." });
  const promptCount = leader.prompts.length;
  const usageLimitMessage = "Rate limit reached on member.";
  member.emit({ kind: "error", sessionId: "session-run", message: usageLimitMessage });

  await waitForCondition(async () => {
    const runs = await runService.listTaskAgentRuns(task.id);
    return runs.some((run) => run.lane === "member" && run.status === "failed");
  });
  await waitForCondition(() => events.some((event) => event.kind === "followup" && event.source === "squad-assignment" && event.status === "queued"));
  assert.equal(leader.prompts.length, promptCount);
  assert.equal(events.some((event) => event.kind === "followup" && event.source === "squad-assignment" && event.status === "sent"), false);

  // Stop the runService to simulate shutdown / releasing active sessions
  await runService.shutdown();
  assert.equal(runService.listLiveSessions().sessions.length, 0);

  // New TaskRunService instance simulates app restart
  const resumedLeader = new FakeOpenCodeRun();
  const freshRunService = new TaskRunService(projectService, fakeRuntimeFactory(() => resumedLeader));
  await freshRunService.recoverAfterRestart();

  // Send follow-up to resume
  await freshRunService.sendFollowup({ taskId: task.id, message: "status update" });

  const prompt = resumedLeader.prompts.at(-1)?.prompt ?? "";
  assert.match(prompt, /Squad assignment failed: Rate limit reached on member\./);
  // The durable failure is delivered first; the newer user message follows.
  resumedLeader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => resumedLeader.prompts.some((item) => item.prompt.includes("status update")));
  assert.doesNotMatch(resumedLeader.prompts.at(-1)?.prompt ?? "", /Squad assignment failed/);
  await freshRunService.shutdown();
});

test("RunService.abortToolCall aborts matching live invoke, calls service.abort only, and does not stop the task", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Abort tool call live",
    checkCommand: "",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  assert.equal((await projectService.getTask(task.id)).status, "running");

  // Emit a running tool event
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "bash",
    status: "running",
    callId: "call-live-1",
    title: "sleep 500",
    detail: "bash -c 'sleep 500'",
  });
  await pause();
  const runningToolEvent = emittedEvents.find((event) => event.kind === "tool" && event.status === "running");
  assert.equal(runningToolEvent?.kind === "tool" ? runningToolEvent.abortScope : null, "turn");

  // Call abortToolCall
  const result = await runService.abortToolCall({ taskId: task.id, callId: "call-live-1" });
  assert.match(result, /Force-ended tool call bash/);

  // Runtime service.abort was called
  assert.deepEqual(fake.aborts, ["session-run"]);

  // Task is STILL running (not stopped, not needs_attention)
  assert.equal((await projectService.getTask(task.id)).status, "running");

  // Emitted event includes error tool event with Force-ended
  const toolErrorEvent = emittedEvents.find((e) => e.kind === "tool" && e.status === "error");
  assert.ok(toolErrorEvent);
  if (toolErrorEvent.kind === "tool") {
    assert.equal(toolErrorEvent.callId, "call-live-1");
    assert.match(toolErrorEvent.detail ?? "", /Force-ended/);
    assert.match(toolErrorEvent.detail ?? "", /sleep 500/);
  }

  // Persisted in event store
  const runs = await runService.listTaskAgentRuns(task.id);
  const events = await runService.listRunEvents(runs[0]!.id);
  const persistedToolError = events.find((e) => e.kind === "tool" && (e.payload as { status?: string }).status === "error");
  assert.ok(persistedToolError);
  assert.match((persistedToolError.payload as { detail?: string }).detail ?? "", /Force-ended/);

  // Continuation follow-up was queued
  const queuedFollowup = emittedEvents.find((e) => e.kind === "followup" && e.status === "queued");
  assert.ok(queuedFollowup);
  if (queuedFollowup?.kind === "followup") {
    assert.match(queuedFollowup.message, /bash/);
    assert.match(queuedFollowup.message, /force-ended/);
  }

  // Runtime emits abort-induced idle: continuation followup is dispatched, task remains running
  fake.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => fake.prompts.length > 1);
  assert.equal((await projectService.getTask(task.id)).status, "running");
  assert.match(fake.prompts[1]!.prompt, /bash.*force-ended/);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("RunService.abortToolCall on ctx-hosted invoke does not call service.abort, leaves turn running, and emits error event", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Abort ctx tool call live",
    checkCommand: "",
  });

  // Delay listCandidates so the ctx tool call remains in flight
  let resolveList: () => void = () => undefined;
  const originalListCandidates = projectService.listCandidates.bind(projectService);
  projectService.listCandidates = async (taskId: string) => {
    await new Promise<void>((resolve) => { resolveList = resolve; });
    return originalListCandidates(taskId);
  };

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = fake.starts[0]?.toolSession;
  assert.ok(tools);

  // In-flight ctx tool invocation that waits for listCandidates
  let invokeError: unknown;
  const invokePromise = tools.invoke("list_candidates", {}, "ctx-call-1").catch((err: unknown) => {
    invokeError = err;
  });

  // Emit running tool event
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "list_candidates",
    status: "running",
    callId: "ctx-call-1",
    title: "List candidates",
    detail: "fetching candidates",
  });
  await pause();
  const runningToolEvent = emittedEvents.find((event) => event.kind === "tool" && event.status === "running");
  assert.equal(runningToolEvent?.kind === "tool" ? runningToolEvent.abortScope : null, "tool");

  // Call abortToolCall
  const result = await runService.abortToolCall({ taskId: task.id, callId: "ctx-call-1" });
  assert.match(result, /Force-ended tool call list_candidates/);

  // Runtime service.abort was NOT called
  assert.deepEqual(fake.aborts, []);

  // In-flight invoke promise was rejected
  await invokePromise;
  assert.ok(invokeError instanceof Error);
  assert.match(invokeError.message, /Tool call aborted/);

  // Task is STILL running
  assert.equal((await projectService.getTask(task.id)).status, "running");

  // Emitted event includes error tool event with Force-ended
  const toolErrorEvent = emittedEvents.find((e) => e.kind === "tool" && e.status === "error");
  assert.ok(toolErrorEvent);
  if (toolErrorEvent?.kind === "tool") {
    assert.equal(toolErrorEvent.callId, "ctx-call-1");
    assert.match(toolErrorEvent.detail ?? "", /Force-ended/);
  }

  // No continuation follow-up was queued (turn stays running)
  assert.equal(emittedEvents.some((e) => e.kind === "followup" && e.status === "queued"), false);

  resolveList();
  await runService.stopTask(task.id).catch(() => undefined);
});

test("RunService.abortToolCall on squad member native tool does not complete assignment on abort-induced idle, dispatches continuation, and completes on later genuine idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-abort-idle-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Member Squad Idle",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Member abort tool idle",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });

  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const services = [leader, builder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  // Builder is running a native bash tool
  builder.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "bash",
    status: "running",
    callId: "call-member-idle-1",
    title: "sleep 1000",
    detail: "bash -c 'sleep 1000'",
  });
  await pause();

  const leaderPromptsBefore = leader.prompts.length;

  // Abort tool call on the member run
  const abortResult = await runService.abortToolCall({
    taskId: task.id,
    runId: memberRun.id,
    callId: "call-member-idle-1",
  });
  assert.match(abortResult, /Force-ended tool call bash/);
  assert.deepEqual(builder.aborts, ["session-run"]);

  // Member assignment is STILL running
  const assignmentsMid = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsMid.find((item) => item.memberRunId === memberRun.id)?.status, "running");

  // Continuation follow-up was queued on member run
  const followupQueued = emittedEvents.find(
    (e) => e.kind === "followup" && e.runId === memberRun.id && e.status === "queued",
  );
  assert.ok(followupQueued);

  // Runtime emits abort-induced idle: continuation is dispatched to builder
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => builder.prompts.length > 1);
  assert.match(builder.prompts[1]!.prompt, /bash.*force-ended/);

  // Member assignment remains running; leader did NOT receive squad assignment result
  const assignmentsAfterAbortIdle = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsAfterAbortIdle.find((item) => item.memberRunId === memberRun.id)?.status, "running");
  assert.equal(leader.prompts.length, leaderPromptsBefore);

  // Later genuine member idle completes the assignment
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((p) => p.prompt.includes("Squad assignment result")));
  const assignmentsFinal = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsFinal.find((item) => item.memberRunId === memberRun.id)?.status, "completed");
});

test("RunService.abortToolCall on squad member native tool does not fail assignment on abort-induced error, dispatches continuation, and completes on later genuine idle", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-abort-error-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Member Squad Error",
    description: "",
    icon: "hammer",
    color: "#e07a3f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_builder"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Member abort tool error",
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });

  const leader = new FakeOpenCodeRun();
  const builder = new FakeOpenCodeRun();
  const services = [leader, builder];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: "agent_builder", goal: "Implement feature" });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));

  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);

  // Builder is running a native bash tool
  builder.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "bash",
    status: "running",
    callId: "call-member-error-1",
    title: "sleep 1000",
    detail: "bash -c 'sleep 1000'",
  });
  await pause();

  // Abort tool call on the member run
  const abortResult = await runService.abortToolCall({
    taskId: task.id,
    runId: memberRun.id,
    callId: "call-member-error-1",
  });
  assert.match(abortResult, /Force-ended tool call bash/);
  assert.deepEqual(builder.aborts, ["session-run"]);

  // Builder emits abort-induced error
  builder.emit({ kind: "error", sessionId: "session-run", message: "This operation was aborted" });

  // Continuation follow-up was dispatched to builder
  await waitForCondition(() => builder.prompts.length > 1);
  assert.match(builder.prompts[1]!.prompt, /bash.*force-ended/);

  // Member run did NOT fail, assignment remains running
  const memberRunAfterError = (await runService.listTaskAgentRuns(task.id)).find((run) => run.id === memberRun.id);
  assert.equal(memberRunAfterError?.status, "running");
  const assignmentsAfterAbortError = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsAfterAbortError.find((item) => item.memberRunId === memberRun.id)?.status, "running");

  // Later genuine member idle completes the assignment
  builder.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => leader.prompts.some((p) => p.prompt.includes("Squad assignment result")));
  const assignmentsFinal = await runService.listTaskAssignments(task.id);
  assert.equal(assignmentsFinal.find((item) => item.memberRunId === memberRun.id)?.status, "completed");
});

test("RunService.abortToolCall on a dead run appends error event with matching sessionId and callId without rewriting JSONL", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Abort tool call dead",
    checkCommand: "",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);

  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "read",
    status: "running",
    callId: "call-dead-1",
    title: "src/stuck.ts",
    detail: "reading file",
  });
  await pause();

  // Stop the session so run is dead
  await runService.stopTask(task.id);
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.length, 1);
  const runId = runs[0]!.id;

  const emittedEvents: TaskRunEvent[] = [];
  runService.subscribe((event) => emittedEvents.push(event));

  // Abort on dead run
  const result = await runService.abortToolCall({ taskId: task.id, runId, callId: "call-dead-1" });
  assert.match(result, /Force-ended tool call read/);

  // Check event store: append-only, stuck running event is retained and error event is appended
  const events = await runService.listRunEvents(runId);
  const runningEvents = events.filter((e) => e.kind === "tool" && (e.payload as { status?: string }).status === "running");
  assert.equal(runningEvents.length, 1);

  const errorEvents = events.filter((e) => e.kind === "tool" && (e.payload as { status?: string }).status === "error");
  assert.equal(errorEvents.length, 1);
  const errorPayload = errorEvents[0]!.payload as { sessionId?: string; callId?: string; detail?: string };
  assert.equal(errorPayload.sessionId, "session-run");
  assert.equal(errorPayload.callId, "call-dead-1");
  assert.match(errorPayload.detail ?? "", /Force-ended/);

  // Emitted event was sent
  const emittedError = emittedEvents.find((e) => e.kind === "tool" && e.status === "error");
  assert.ok(emittedError);
  if (emittedError?.kind === "tool") {
    assert.equal(emittedError.sessionId, "session-run");
    assert.equal(emittedError.callId, "call-dead-1");
    assert.match(emittedError.detail ?? "", /Force-ended/);
  }
});

test("RunService.abortToolCall keys on (sessionId, callId) and disallows retargeting across sessions with reused callId", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Abort tool call reused callId",
    checkCommand: "",
  });
  const eventStore = new RunEventStore({ stateRoot });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake), undefined, undefined, eventStore);
  await runService.runTask(task.id);

  const runs = await runService.listTaskAgentRuns(task.id);
  const runId = runs[0]!.id;

  // Prior session in this run has a running tool with callId: "reused-call"
  await eventStore.append({
    runId,
    taskId: task.id,
    kind: "tool",
    payload: {
      sessionId: "session-1",
      tool: "bash",
      status: "running",
      callId: "reused-call",
      title: "sleep 100",
      detail: "in session 1",
    },
  });

  // Current live session also has a running tool with the same callId: "reused-call"
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "bash",
    status: "running",
    callId: "reused-call",
    title: "sleep 200",
    detail: "in session 2",
  });
  await pause();

  // 1) Calling without sessionId when multiple sessions have same callId rejects
  await assert.rejects(
    runService.abortToolCall({ taskId: task.id, callId: "reused-call" }),
    /Multiple running tool calls found with callId: reused-call; sessionId is required/,
  );

  // 2) Caller passing non-existent or mismatched sessionId fails to match and cannot retarget
  await assert.rejects(
    runService.abortToolCall({ taskId: task.id, callId: "reused-call", sessionId: "session-fake" }),
    /No running tool call found with callId: reused-call/,
  );
  assert.equal(fake.aborts.length, 0);

  // 3) Target session-1 specifically
  const result1 = await runService.abortToolCall({ taskId: task.id, callId: "reused-call", sessionId: "session-1" });
  assert.match(result1, /Force-ended tool call bash/);
  assert.deepEqual(fake.aborts, ["session-1"]);

  // 4) Now only session-run is running with that callId; aborting without sessionId targets session-run uniquely
  const result2 = await runService.abortToolCall({ taskId: task.id, callId: "reused-call" });
  assert.match(result2, /Force-ended tool call bash/);
  assert.deepEqual(fake.aborts, ["session-1", "session-run"]);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("RunService.abortToolCall without callId targets unique (sessionId, tool) without aborting other in-flight tool invokes", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Abort tool call no callId",
    checkCommand: "",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);

  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  let toolSessionAbortCalled = false;
  const originalAbort = toolSession.abort.bind(toolSession);
  toolSession.abort = (id: string) => {
    toolSessionAbortCalled = true;
    return originalAbort(id);
  };

  // Emit 2 running tools without callId (different tools: read and write)
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "read",
    status: "running",
    title: "readme.txt",
    detail: "reading...",
  });
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "write",
    status: "running",
    title: "out.txt",
    detail: "writing...",
  });
  await pause();

  // Without callId and without uniqueness, rejects
  await assert.rejects(
    runService.abortToolCall({ taskId: task.id }),
    /Multiple running tool calls found; callId is required/,
  );

  // Complete one tool so only one is running
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "write",
    status: "completed",
    title: "out.txt",
    detail: "done",
  });
  await pause();

  // Now unique (session-run, read) is running. Aborting without callId succeeds.
  const result = await runService.abortToolCall({ taskId: task.id });
  assert.match(result, /Force-ended tool call read/);

  // toolSession.abort was NOT called because callId was absent
  assert.equal(toolSessionAbortCalled, false);

  // runtime service.abort was called for the matched session
  assert.deepEqual(fake.aborts, ["session-run"]);

  // Persisted event has sessionId: "session-run" and callId: null
  const runs = await runService.listTaskAgentRuns(task.id);
  const events = await runService.listRunEvents(runs[0]!.id);
  const errorEvent = events.find((e) => e.kind === "tool" && (e.payload as { status?: string }).status === "error");
  assert.ok(errorEvent);
  const payload = errorEvent.payload as { sessionId?: string; callId?: unknown; detail?: string };
  assert.equal(payload.sessionId, "session-run");
  assert.equal(payload.callId, null);
  assert.match(payload.detail ?? "", /Force-ended/);

  await runService.stopTask(task.id).catch(() => undefined);
});

test("built-in abort_tool_call tool defaults to current task and rejects cross-project target", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Abort tool call built-in",
    checkCommand: "",
  });
  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  await runService.runTask(task.id);

  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  // Emit a running tool event
  fake.emit({
    kind: "tool",
    sessionId: "session-run",
    tool: "bash",
    status: "running",
    callId: "call-builtin-1",
    title: "sleep 100",
    detail: "slow",
  });
  await pause();

  // Cross-project task
  const otherRepo = makeRepo();
  const otherPreflight = await projectService.selectRepository(otherRepo);
  const otherTask = await projectService.createTask({
    repoId: otherPreflight.repoId,
    title: "Other project task",
    checkCommand: "",
  });

  await assert.rejects(
    toolSession.invoke("abort_tool_call", { taskId: otherTask.id, callId: "any" }),
    /Task is not in this project/,
  );

  // Built-in tool invocation with no taskId defaults to current task
  const res = await toolSession.invoke("abort_tool_call", { callId: "call-builtin-1" });
  assert.match(res, /Force-ended tool call bash/);
  assert.deepEqual(fake.aborts, ["session-run"]);
  assert.equal((await projectService.getTask(task.id)).status, "running");

  await runService.stopTask(task.id).catch(() => undefined);
});

test("TaskRunService manages Context tools with human approval, permission intercept, and fail-closed stop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Context task",
    checkCommand: "pnpm test",
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "openai", modelId: "gpt-5" } },
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  // 1. list_context (auto-approved):
  const contextList = await toolSession.invoke("list_context", {});
  assert.match(contextList, /No Context claims found in this worktree/);

  // 2. save_claim with rejection:
  const rejectedSave = assert.rejects(
    toolSession.invoke("save_claim", {
      id: "test.claim",
      claim: "A test claim",
      type: "architecture_fact",
      policy: "advisory",
      anchors: "README.md",
    }),
    /save_claim requires human approval/,
  );
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "save_claim"));
  const savePermEvent = [...runEvents].reverse().find((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } => e.kind === "permission" && e.request.action === "save_claim");
  assert.ok(savePermEvent);
  assert.equal(savePermEvent.request.resources[0], "test.claim");

  await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: savePermEvent.request.sessionId,
    requestId: savePermEvent.request.requestId,
    reply: "reject",
  });
  await rejectedSave;
  await waitForStatus(projectService, task.id, "running");

  // 3. save_claim with Allow once:
  const allowedSave = toolSession.invoke("save_claim", {
    id: "test.claim",
    claim: "A test claim",
    type: "architecture_fact",
    policy: "advisory",
    anchors: "README.md",
  });
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "save_claim" && e.request.requestId !== savePermEvent.request.requestId));
  const savePermEvent2 = [...runEvents].reverse().find((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } => e.kind === "permission" && e.request.action === "save_claim" && e.request.requestId !== savePermEvent.request.requestId);
  assert.ok(savePermEvent2);
  const respResult = await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: savePermEvent2.request.sessionId,
    requestId: savePermEvent2.request.requestId,
    reply: "once",
  });
  assert.equal(respResult, true);
  const saveResult = await allowedSave;
  assert.match(saveResult, /Saved claim test\.claim/);
  await waitForStatus(projectService, task.id, "running");

  // 4. list_context shows the saved claim:
  const updatedContext = await toolSession.invoke("list_context", {});
  assert.match(updatedContext, /test\.claim/);

  // 5. verify_claim with Allow once:
  const verifyCall = toolSession.invoke("verify_claim", { claimId: "test.claim" });
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "verify_claim"));
  const verifyPermEvent = [...runEvents].reverse().find((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } => e.kind === "permission" && e.request.action === "verify_claim");
  assert.ok(verifyPermEvent);
  await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: verifyPermEvent.request.sessionId,
    requestId: verifyPermEvent.request.requestId,
    reply: "once",
  });
  const verifyResult = await verifyCall;
  assert.match(verifyResult, /Verified claim test\.claim/);

  // 6. import candidates, list_candidates, and protect_candidate:
  const readmeContent = readFileSync(path.join(task.worktreePath, "README.md"), "utf8");
  const importRes = await projectService.importCandidateDrafts(task.id, [{
    claim: "Candidate claim",
    risk: "high",
    type: "decision",
    policy: "blocking",
    evidence: {
      path: "README.md",
      lineStart: 1,
      lineEnd: 1,
      quote: "# run",
      fileSha256: sha256Text(readmeContent),
    },
  }]);
  const candidate = importRes.candidates[0]!;
  assert.ok(candidate);

  const candList = await toolSession.invoke("list_candidates", {});
  assert.match(candList, /Candidate claim/);

  const protectCall = toolSession.invoke("protect_candidate", { candidateId: candidate.id });
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "protect_candidate"));
  const protectPermEvent = [...runEvents].reverse().find((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } => e.kind === "permission" && e.request.action === "protect_candidate");
  assert.ok(protectPermEvent);
  assert.equal(protectPermEvent.request.resources[0], candidate.id);
  await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: protectPermEvent.request.sessionId,
    requestId: protectPermEvent.request.requestId,
    reply: "once",
  });
  const protectResult = await protectCall;
  assert.match(protectResult, /Protected candidate/);
  const protectedCandidate = (await projectService.listCandidates(task.id)).find((c) => c.id === candidate.id);
  assert.equal(protectedCandidate?.decision, "protected");

  // 7. use_candidate_for_task and ignore_candidate:
  const importMore = await projectService.importCandidateDrafts(task.id, [
    {
      claim: "Candidate task only",
      risk: "medium",
      type: "constraint",
      policy: "advisory",
      evidence: {
        path: "README.md",
        lineStart: 1,
        lineEnd: 1,
        quote: "# run",
        fileSha256: sha256Text(readmeContent),
      },
    },
    {
      claim: "Candidate ignored",
      risk: "low",
      type: "architecture_fact",
      policy: "advisory",
      evidence: {
        path: "README.md",
        lineStart: 1,
        lineEnd: 1,
        quote: "# run",
        fileSha256: sha256Text(readmeContent),
      },
    },
  ]);
  const taskOnlyCand = importMore.candidates[0]!;
  const ignoredCand = importMore.candidates[1]!;
  assert.ok(taskOnlyCand);
  assert.ok(ignoredCand);

  const useCall = toolSession.invoke("use_candidate_for_task", { candidateId: taskOnlyCand.id });
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "use_candidate_for_task"));
  const usePermEvent = [...runEvents].reverse().find((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } => e.kind === "permission" && e.request.action === "use_candidate_for_task");
  assert.ok(usePermEvent);
  await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: usePermEvent.request.sessionId,
    requestId: usePermEvent.request.requestId,
    reply: "once",
  });
  const useResult = await useCall;
  assert.match(useResult, /task-only context/);

  const ignoreCall = toolSession.invoke("ignore_candidate", { candidateId: ignoredCand.id });
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "ignore_candidate"));
  const ignorePermEvent = [...runEvents].reverse().find((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } => e.kind === "permission" && e.request.action === "ignore_candidate");
  assert.ok(ignorePermEvent);
  await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: ignorePermEvent.request.sessionId,
    requestId: ignorePermEvent.request.requestId,
    reply: "once",
  });
  const ignoreResult = await ignoreCall;
  assert.match(ignoreResult, /Ignored candidate/);

  // 8. delete_claim with fail closed on stop:
  const deleteCall = assert.rejects(
    toolSession.invoke("delete_claim", { claimId: "test.claim" }),
    /delete_claim requires human approval/,
  );
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "delete_claim"));
  await runService.stopTask(task.id);
  await deleteCall;
  const lastReplyEvent = [...runEvents].reverse().find((e) => e.kind === "permission-replied");
  assert.ok(lastReplyEvent);
  assert.equal((lastReplyEvent as { reply?: string }).reply, "reject");
});

test("verify_claim during delivery_review records a resolution via verifyImpactedClaim", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Delivery review verify task",
    checkCommand: "",
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "openai", modelId: "gpt-5" } },
    accessMode: "auto",
  });
  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));
  const result = await runService.runTask(task.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);
  try {
    const claim: ContextClaimDraft = {
      id: "delivery.blocking-claim",
      claim: "Must hold across changes",
      type: "decision",
      lifecycle: "active",
      policy: "blocking",
      why: "Important",
      owner: "Owner",
      anchors: [{ path: "README.md", watch: "lines", lineStart: 1, lineEnd: 1, note: null }],
      edges: [],
      tags: [],
    };
    await projectService.saveTaskClaim(task.id, claim);
    await projectService.verifyTaskClaim(task.id, claim.id);

    writeFileSync(path.join(task.worktreePath, "README.md"), "# modified\n");
    const reviewBefore = await projectService.runDeliveryReview(task.id);
    assert.equal(reviewBefore.impacts.some((i) => i.claimId === claim.id), true);
    assert.equal(reviewBefore.resolutions.length, 0);
    assert.equal((await projectService.getTask(task.id)).status, "delivery_review");

    const verifyCall = toolSession.invoke("verify_claim", { claimId: claim.id });
    await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "verify_claim"));
    const verifyPerm = [...runEvents].reverse().find(
      (e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } =>
        e.kind === "permission" && e.request.action === "verify_claim",
    );
    assert.ok(verifyPerm);

    const approved = await runService.respondPermission({
      taskId: task.id,
      runId: result.runId!,
      sessionId: verifyPerm.request.sessionId,
      requestId: verifyPerm.request.requestId,
      reply: "once",
    });
    assert.equal(approved, true);
    const verifyResult = await verifyCall;
    assert.match(verifyResult, /Verified claim delivery\.blocking-claim/);
    assert.equal((await projectService.getTask(task.id)).status, "delivery_review");

    const reviewAfter = await projectService.getLatestDeliveryReview(task.id);
    assert.ok(reviewAfter);
    assert.equal(reviewAfter.resolutions.length, 1);
    assert.equal(reviewAfter.resolutions[0]?.claimId, claim.id);
    assert.equal(reviewAfter.impacts.length, 0);
  } finally {
    await runService.stopTask(task.id).catch(() => undefined);
  }
});

test("protect_candidate, use_candidate_for_task, and ignore_candidate reject candidate ids not on this task", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task1 = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Task 1",
    checkCommand: "",
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "openai", modelId: "gpt-5" } },
    accessMode: "auto",
  });
  const task2 = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Task 2",
    checkCommand: "",
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "openai", modelId: "gpt-5" } },
    accessMode: "auto",
  });

  const readmeContent = readFileSync(path.join(task2.worktreePath, "README.md"), "utf8");
  const importOther = await projectService.importCandidateDrafts(task2.id, [{
    claim: "Other task candidate",
    risk: "high",
    type: "decision",
    policy: "blocking",
    evidence: {
      path: "README.md",
      lineStart: 1,
      lineEnd: 1,
      quote: "# run",
      fileSha256: sha256Text(readmeContent),
    },
  }]);
  const candidateOther = importOther.candidates[0]!;
  assert.ok(candidateOther);

  const fake = new FakeOpenCodeRun();
  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task1.id);
  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);

  async function expectToolRejected(
    toolName: "protect_candidate" | "use_candidate_for_task" | "ignore_candidate",
    candidateId: string,
  ) {
    const seen = new Set(
      runEvents
        .filter((e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } =>
          e.kind === "permission" && e.request.action === toolName)
        .map((e) => e.request.requestId),
    );
    const rejectedCall = assert.rejects(
      toolSession!.invoke(toolName, { candidateId }),
      new RegExp(`Candidate ${candidateId} does not belong to task ${task1.id}`),
    );
    await waitForCondition(() =>
      runEvents.some((e) =>
        e.kind === "permission" && e.request.action === toolName && !seen.has(e.request.requestId)),
    );
    const permEvent = [...runEvents].reverse().find(
      (e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } =>
        e.kind === "permission" && e.request.action === toolName && !seen.has(e.request.requestId),
    );
    assert.ok(permEvent);
    await runService.respondPermission({
      taskId: task1.id,
      runId: result.runId!,
      sessionId: permEvent.request.sessionId,
      requestId: permEvent.request.requestId,
      reply: "once",
    });
    await rejectedCall;
  }

  await expectToolRejected("protect_candidate", candidateOther.id);
  await expectToolRejected("use_candidate_for_task", candidateOther.id);
  await expectToolRejected("ignore_candidate", candidateOther.id);

  await expectToolRejected("protect_candidate", "candidate_kickoff_fake");
  await expectToolRejected("use_candidate_for_task", "candidate_kickoff_fake");
  await expectToolRejected("ignore_candidate", "candidate_kickoff_fake");
  await runService.stopTask(task1.id).catch(() => undefined);
});

test("approveToolCall fail-closes without sessionId and does not fall back to runId", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Session ID test",
    checkCommand: "",
    runtimeTarget: { ...DEFAULT_TARGET, model: { providerId: "openai", modelId: "gpt-5" } },
    accessMode: "auto",
  });

  const fake = new FakeOpenCodeRun();
  let invokeErrorWithoutSession: Error | null = null;
  fake.startHook = async (options) => {
    try {
      await options.toolSession?.invoke("verify_claim", { claimId: "some.claim" });
    } catch (err) {
      invokeErrorWithoutSession = err as Error;
    }
  };

  const runEvents: TaskRunEvent[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);
  assert.ok(invokeErrorWithoutSession);
  assert.match((invokeErrorWithoutSession as Error).message, /verify_claim requires human approval/);
  assert.equal(runEvents.some((e) => e.kind === "permission"), false);

  const toolSession = fake.starts[0]?.toolSession;
  assert.ok(toolSession);
  const claim: ContextClaimDraft = {
    id: "session.claim",
    claim: "Claim for session test",
    type: "architecture_fact",
    lifecycle: "active",
    policy: "advisory",
    why: null,
    owner: null,
    anchors: [{ path: "README.md", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [],
    tags: [],
  };
  await projectService.saveTaskClaim(task.id, claim);

  const verifyCall = toolSession.invoke("verify_claim", { claimId: claim.id });
  await waitForCondition(() => runEvents.some((e) => e.kind === "permission" && e.request.action === "verify_claim"));
  const permEvent = [...runEvents].reverse().find(
    (e): e is TaskRunEvent & { kind: "permission"; request: TaskPermissionRequest } =>
      e.kind === "permission" && e.request.action === "verify_claim",
  );
  assert.ok(permEvent);
  assert.equal(permEvent.request.sessionId, "session-run");
  assert.notEqual(permEvent.request.sessionId, result.runId);

  const replied = await runService.respondPermission({
    taskId: task.id,
    runId: result.runId!,
    sessionId: permEvent.request.sessionId,
    requestId: permEvent.request.requestId,
    reply: "once",
  });
  assert.equal(replied, true);
  const verifyResult = await verifyCall;
  assert.match(verifyResult, /Verified claim session\.claim/);
  await runService.stopTask(task.id).catch(() => undefined);
});

test("mention follow-up records on the main timeline, never queues the owner, and starts a read-only direct run", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-direct-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Simplify the header", checkCommand: "" });
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const fake = new FakeOpenCodeRun();
    services.push(fake);
    return fake;
  }));

  await runService.runTask(task.id);
  const owner = services[0]!;
  assert.equal(owner.prompts.length, 1);

  // A plain follow-up queues for the owner; the @ message must not.
  await runService.sendFollowup({ taskId: task.id, message: "先把标题收窄一点" });
  owner.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => owner.prompts.length === 2);
  owner.emit({ kind: "text", sessionId: "session-run", text: "收到，先改一版。", delta: "收到，先改一版。" });
  owner.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  await runService.sendFollowup({
    taskId: task.id,
    message: "这个方案你觉得怎么样",
    mentions: [{ agentId: "agent_builder", name: "Builder" }],
  });

  // The owner was never woken: still exactly one dispatched follow-up prompt,
  // and the task status is untouched by the direct run.
  assert.equal(owner.prompts.length, 2);
  assert.equal(owner.prompts.every((entry) => !entry.prompt.includes("这个方案你觉得怎么样")), true);
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");

  const directRuns = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct");
  assert.equal(directRuns.length, 1);
  const directRun = directRuns[0]!;
  assert.equal(directRun.agent.agentId, "agent_builder");
  // Read-only is forced regardless of Builder's read_write roster mode.
  assert.equal(directRun.effectiveAccessMode, "ask");
  assert.equal(directRun.agent.workspaceMode, "read_only");
  assert.equal(directRun.invitedBy, undefined);
  const direct = services[1]!;
  assert.equal(direct.starts[0]?.workspaceMode, "read_only");
  assert.equal(direct.starts[0]?.accessMode, "ask");
  // The prompt carries the @ message plus recent parent-lane messages.
  assert.match(direct.prompts[0]?.prompt ?? "", /这个方案你觉得怎么样/);
  assert.match(direct.prompts[0]?.prompt ?? "", /Recent main conversation/);
  assert.match(direct.prompts[0]?.prompt ?? "", /User: 先把标题收窄一点/);
  assert.match(direct.prompts[0]?.system ?? "", /direct @ conversation/i);

  // The parent timeline shows the sent message with structured mentions.
  const mainRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "main")!;
  const mainEvents = await runService.listRunEvents(mainRun.id);
  const mentionEvent = mainEvents.find((event) => event.kind === "followup" && event.payload.source === "direct-mention");
  assert.equal(mentionEvent?.payload.status, "sent");
  assert.deepEqual(mentionEvent?.payload.mentions, [{ agentId: "agent_builder", name: "Builder" }]);
  // No queued/cancelled copy of the mention message ever landed on the owner.
  assert.equal(mainEvents.some((event) => event.kind === "followup" && event.payload.message === "这个方案你觉得怎么样" && event.payload.status === "queued"), false);

  // Re-@ while the direct session is live continues the same run.
  direct.emit({ kind: "text", sessionId: "session-run", text: "我建议先收窄到一行。", delta: "我建议先收窄到一行。" });
  direct.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.id === directRun.id && run.status === "idle"));
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");

  await runService.sendFollowup({
    taskId: task.id,
    message: "再想想边界情况",
    mentions: [{ agentId: "agent_builder", name: "Builder" }],
  });
  assert.equal((await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct").length, 1);
  assert.equal(direct.prompts.at(-1)?.prompt, "再想想边界情况");
  direct.emit({ kind: "text", sessionId: "session-run", text: "补充：注意空状态。", delta: "补充：注意空状态。" });
  direct.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.id === directRun.id && run.status === "idle"));

  // The owner's next plain message gets one compact notice, not a transcript.
  await runService.sendFollowup({ taskId: task.id, message: "继续" });
  await waitForCondition(() => owner.prompts.length === 3);
  assert.match(owner.prompts[2]?.prompt ?? "", /Since your last turn, the user talked directly with Builder \(4 messages\)/);
  assert.match(owner.prompts[2]?.prompt ?? "", /not accepted Context/);
  assert.doesNotMatch(owner.prompts[2]?.prompt ?? "", /我建议先收窄到一行/);
  owner.emit({ kind: "idle", sessionId: "session-run" });
  await waitForStatus(projectService, task.id, "delivery_review");

  // After shutdown the live session is gone; a card follow-up resumes the same run id.
  await runService.shutdown();
  assert.equal((await projectService.getTask(task.id)).status, "delivery_review");
  const restarted = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const fake = new FakeOpenCodeRun();
    services.push(fake);
    return fake;
  }));
  await restarted.sendFollowup({ taskId: task.id, message: "卡片追问一句", runId: directRun.id });
  assert.equal((await restarted.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct").length, 1);
  const resumedService = services.at(-1)!;
  assert.equal(resumedService.resumes.includes("session-run"), true);
  assert.equal(resumedService.prompts.at(-1)?.prompt, "卡片追问一句");
  const directEvents = await restarted.listRunEvents(directRun.id);
  assert.equal(directEvents.some((event) => event.kind === "followup" && event.payload.message === "卡片追问一句" && event.payload.source === "direct-mention"), true);
  await restarted.shutdown();
});

test("direct mention starts with runtime override, inherits when omitted, and preserves session on re-mention or card followup", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-direct-override-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Mention override test", checkCommand: "" });
  const services: FakeOpenCodeRun[] = [];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("pi", "Pi"),
        fakeRuntimeDescriptor("omp", "Oh My Pi"),
      ],
    }),
    createService: () => {
      const fake = new FakeOpenCodeRun();
      services.push(fake);
      return fake as unknown as AgentRuntimeService;
    },
  };
  const runService = new TaskRunService(projectService, factory);
  await runService.runTask(task.id);

  // 1. Direct mention WITH runtimeOverride -> direct run starts with override
  await runService.sendFollowup({
    taskId: task.id,
    message: "Check on Pi",
    mentions: [{
      agentId: "agent_builder",
      name: "Builder",
      runtimeOverride: {
        runtimeId: "pi",
        profileId: null,
        model: { providerId: "openai", modelId: "gpt-5" },
        reasoningEffort: "high",
      },
    }],
  });

  const directRuns = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct");
  assert.equal(directRuns.length, 1);
  const builderDirectRun = directRuns[0]!;
  assert.deepEqual(builderDirectRun.runtimeTarget, {
    runtimeId: "pi",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: "high",
  });

  // 2. Re-mention Builder while idle with a different override: user path may switch runtime; one card remains.
  const builderDirect = services[1]!;
  builderDirect.emit({ kind: "text", sessionId: "session-run", text: "Pi reply" });
  builderDirect.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.id === builderDirectRun.id && run.status === "idle"));

  await runService.sendFollowup({
    taskId: task.id,
    message: "Followup to Builder with omp override",
    mentions: [{
      agentId: "agent_builder",
      name: "Builder",
      runtimeOverride: {
        runtimeId: "omp",
        profileId: null,
        model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
        reasoningEffort: null,
      },
    }],
  });
  const directRunsAfter = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct");
  assert.equal(directRunsAfter.length, 1);
  assert.deepEqual(directRunsAfter[0]?.runtimeTarget, {
    runtimeId: "omp",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
    reasoningEffort: null,
  });

  // 3. Card follow-up to Builder after shutdown resumes on the same run and preserves runtimeTarget
  await runService.shutdown();
  const restarted = new TaskRunService(projectService, factory);
  await restarted.sendFollowup({ taskId: task.id, message: "Card followup to Builder", runId: builderDirectRun.id });
  const restartedDirectRun = (await restarted.listTaskAgentRuns(task.id)).find((run) => run.id === builderDirectRun.id);
  assert.deepEqual(restartedDirectRun?.runtimeTarget, {
    runtimeId: "omp",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
    reasoningEffort: null,
  });

  // 4. Mention a different agent (Reviewer) WITHOUT override -> uses Reviewer's defaults
  await restarted.sendFollowup({
    taskId: task.id,
    message: "Reviewer check with defaults",
    mentions: [{ agentId: "agent_reviewer", name: "Reviewer" }],
  });
  const reviewerDirectRun = (await restarted.listTaskAgentRuns(task.id)).find((run) => run.lane === "direct" && run.agent.agentId === "agent_reviewer");
  assert.ok(reviewerDirectRun);
  assert.deepEqual(reviewerDirectRun.runtimeTarget, {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  });

  await restarted.shutdown();
});

test("owner text @mentions spawn direct runs once the turn is idle; code blocks never spawn", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-direct-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Review the plan", checkCommand: "" });
  let spawnedCount = 0;
  const owner = new FakeOpenCodeRun();
  const services: FakeOpenCodeRun[] = [owner];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    if (spawnedCount === 0) {
      spawnedCount += 1;
      return owner;
    }
    const fake = new FakeOpenCodeRun();
    services.push(fake);
    return fake;
  }));
  const events: TaskRunEvent[] = [];
  runService.subscribe((event) => events.push(event));

  await runService.runTask(task.id);
  owner.emit({
    kind: "text",
    sessionId: "session-run",
    text: "这个方案我建议让 @Builder 过一遍边界。\n\n```\n@QA 代码块里的不算\n```\n\n另外 @Ghost 并不存在。",
    delta: "这个方案我建议让 @Builder 过一遍边界。\n\n```\n@QA 代码块里的不算\n```\n\n另外 @Ghost 并不存在。",
  });
  owner.emit({ kind: "idle", sessionId: "session-run" });

  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "direct"));
  const directRuns = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct");
  assert.equal(directRuns.length, 1);
  assert.equal(directRuns[0]?.agent.agentId, "agent_builder");
  assert.equal(directRuns[0]?.invitedBy, "Generalist");
  await waitForCondition(() => (services[1]?.prompts.length ?? 0) > 0);
  const builderDirect = services[1]!;
  assert.match(builderDirect.prompts[0]?.prompt ?? "", /过一遍边界/);
  assert.match(builderDirect.prompts[0]?.prompt ?? "", /Generalist, the owning Agent of this task, mentioned you/);
  assert.equal(builderDirect.starts[0]?.workspaceMode, "read_only");
  // The unresolved token left a note on the owner run instead of spawning.
  const ownerNote = events.find((event) => event.kind === "status" && /Ghost/.test(event.message ?? "") && event.lane === "main");
  assert.ok(ownerNote);
  await runService.shutdown();
});

test("owner text @Builder:pi/openai/gpt-5 spawns direct run with matching runtimeTarget", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-owner-mention-override-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Review with override", checkCommand: "" });
  let spawnedCount = 0;
  const owner = new FakeOpenCodeRun();
  const services: FakeOpenCodeRun[] = [owner];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({
      runtimes: [
        fakeRuntimeDescriptor("opencode", "OpenCode"),
        fakeRuntimeDescriptor("pi", "Pi"),
      ],
    }),
    createService: () => {
      if (spawnedCount === 0) {
        spawnedCount += 1;
        return owner as unknown as AgentRuntimeService;
      }
      const fake = new FakeOpenCodeRun();
      services.push(fake);
      return fake as unknown as AgentRuntimeService;
    },
  };
  const runService = new TaskRunService(projectService, factory);
  await runService.runTask(task.id);

  owner.emit({
    kind: "text",
    sessionId: "session-run",
    text: "让 @Builder:pi/openai/gpt-5 过一遍边界，另外 @QA:please 也看一下。",
    delta: "让 @Builder:pi/openai/gpt-5 过一遍边界，另外 @QA:please 也看一下。",
  });
  owner.emit({ kind: "idle", sessionId: "session-run" });

  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct").length === 2);
  const directRuns = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct");
  const builderRun = directRuns.find((run) => run.agent.agentId === "agent_builder");
  const qaRun = directRuns.find((run) => run.agent.agentId === "agent_qa");
  assert.ok(builderRun);
  assert.ok(qaRun);

  // Builder has overridden runtimeTarget
  assert.deepEqual(builderRun.runtimeTarget, {
    runtimeId: "pi",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: null,
  });

  // QA had :please, which is not a known runtimeId, so it uses QA's default runtime without override
  assert.deepEqual(qaRun.runtimeTarget, {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  });

  await runService.shutdown();
});

test("read_parent_transcript is the only direct tool and only sees this task's main lane", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-direct-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Transcript visibility", checkCommand: "" });
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const fake = new FakeOpenCodeRun();
    services.push(fake);
    return fake;
  }));

  // A side chat first: its transcript must stay invisible to the direct tool.
  const sideRun = await runService.startSideChat({ taskId: task.id, agentId: "agent_reviewer", message: "side-secret-question" });
  const side = services[0]!;
  side.emit({ kind: "text", sessionId: "session-run", text: "side-secret-answer", delta: "side-secret-answer" });
  side.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.id === sideRun.id && run.status === "idle"));

  await runService.runTask(task.id);
  const owner = services[1]!;
  await runService.sendFollowup({ taskId: task.id, message: "主对话第一条" });
  owner.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => owner.prompts.length === 2);
  owner.emit({ kind: "text", sessionId: "session-run", text: "owner-reply-content", delta: "owner-reply-content" });

  // Another task's main lane must stay invisible too.
  const otherTask = await projectService.createTask({ repoId: preflight.repoId, title: "Other task", checkCommand: "" });
  await runService.runTask(otherTask.id);
  const other = services[2]!;
  await runService.sendFollowup({ taskId: otherTask.id, message: "other-task-secret" });
  other.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(() => other.prompts.length === 2);

  await runService.sendFollowup({
    taskId: task.id,
    message: "看一下上面的讨论",
    mentions: [{ agentId: "agent_builder", name: "Builder" }],
  });
  const directRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "direct")!;
  const direct = services[3]!;
  const toolSession = direct.starts[0]?.toolSession;
  assert.ok(toolSession);

  // Only read_parent_transcript is attached.
  await assert.rejects(() => toolSession.invoke("rename_task", { title: "x", label: "feat" }), /Unknown tool/);
  await assert.rejects(() => toolSession.invoke("assign_agent_work", { agentId: "agent_qa", goal: "x" }), /Unknown tool/);

  const page = await toolSession.invoke("read_parent_transcript", {});
  assert.match(page, /主对话第一条/);
  assert.match(page, /Generalist: owner-reply-content/);
  assert.match(page, /看一下上面的讨论/);
  assert.doesNotMatch(page, /side-secret/);
  assert.doesNotMatch(page, /other-task-secret/);

  // Paging backwards from the oldest row yields nothing more.
  const oldest = /\[([^\]]+)\]/.exec(page)?.[1];
  assert.ok(oldest);
  const earlier = await toolSession.invoke("read_parent_transcript", { before: oldest });
  assert.equal(earlier, "No earlier main-conversation messages.");
  await runService.shutdown();
});

test("mention input rejects the owner, unknown agents, and a task that never started", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-direct-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Guard rails", checkCommand: "" });
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));

  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "hi", mentions: [{ agentId: "agent_builder", name: "Builder" }] }),
    /Start the task before @-mentioning Agents/,
  );
  await runService.runTask(task.id);
  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "hi", mentions: [{ agentId: "agent_generalist", name: "Generalist" }] }),
    /not the task owner/,
  );
  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "hi", mentions: [{ agentId: "agent_missing", name: "Ghost" }] }),
    /not on the active roster/,
  );
  // A card follow-up cannot target the main run.
  const mainRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "main")!;
  await assert.rejects(
    () => runService.sendFollowup({ taskId: task.id, message: "hi", runId: mainRun.id }),
    /direct @ conversation run/,
  );
  await runService.sendFollowup({
    taskId: task.id,
    message: "ask builder",
    mentions: [{ agentId: "agent_builder", name: "Builder" }],
  });
  const directRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "direct")!;
  await assert.rejects(
    () => runService.retryAgentRun(directRun.id),
    /card follow-up/,
  );
  await runService.shutdown();
});

function makeRepo(): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-run-repo-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# run\n");
  initializeProject(repo);
  git(repo, "add", "README.md", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  return repo;
}

function fakeTask(id: string, status: TaskRecord["status"]): TaskRecord {
  return {
    id,
    repoId: "repo_fake",
    title: "Fake task",
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: "agent_generalist",
    agentSnapshot: null,
    status,
    ctxInit: "initialized",
    branchName: "ctx/task-fake",
    baseHead: "0".repeat(40),
    worktreePath: process.cwd(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    issue: null,
  };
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
    return `run${index}`;
  };
}

async function waitForStatus(projectService: ProjectService, taskId: string, status: string): Promise<void> {
  // Delivery checks use real Git processes. Bound failure reporting without
  // mistaking a loaded host's slow check for a state-transition failure.
  const deadline = Date.now() + 60_000;
  let current = await projectService.getTask(taskId);
  while (Date.now() < deadline) {
    if (current.status === status) return;
    await pause();
    current = await projectService.getTask(taskId);
  }
  assert.fail(`task did not reach ${status}; current=${current.status}; issue=${current.issue ?? "none"}`);
}

async function waitForCondition(predicate: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await pause();
  }
  assert.fail("condition was not met within 60 seconds");
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

async function parkedSquadWithReviewer(input: {
  title: string;
  goal: string;
  member?: FakeOpenCodeRun;
  extraMembers?: FakeOpenCodeRun[];
  memberAgentId?: string;
}): Promise<{
  projectService: ProjectService;
  runService: TaskRunService;
  task: TaskRecord;
  leader: FakeOpenCodeRun;
  member: FakeOpenCodeRun;
  memberRun: { id: string };
  tools: NonNullable<StartOptions["toolSession"]>;
}> {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-squad-summary-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const agents = new AgentService(projectService.getStateStore());
  const squad = await agents.createSquad({
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", input.memberAgentId ?? "agent_reviewer"],
  });
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: input.title,
    checkCommand: "",
    owner: { type: "squad", id: squad.id },
  });
  const leader = new FakeOpenCodeRun();
  const member = input.member ?? new FakeOpenCodeRun();
  const services = [leader, member, ...(input.extraMembers ?? [])];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => services.shift()!));
  await runService.runTask(task.id);
  const tools = leader.starts[0]?.toolSession;
  assert.ok(tools);
  await tools.invoke("assign_agent_work", { agentId: input.memberAgentId ?? "agent_reviewer", goal: input.goal });
  leader.emit({ kind: "idle", sessionId: "session-run" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).some((run) => run.lane === "member" && run.status === "running"));
  const memberRun = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "member");
  assert.ok(memberRun);
  return { projectService, runService, task, leader, member, memberRun, tools };
}


test("direct mentions change models in the same runtime session and resume it after stop", async () => {
  const repo = makeRepo();
  const projectService = new ProjectService({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-mention-model-")), idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Mention model", checkCommand: "" });
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const fake = new FakeOpenCodeRun(); services.push(fake); return fake;
  }));
  try {
    await runService.runTask(task.id);
    const target = { runtimeId: "opencode" as const, profileId: null, model: { providerId: "test", modelId: "custom-model" }, reasoningEffort: null };
    const mention = { agentId: "agent_builder", name: "Builder", runtimeOverride: target };
    await runService.sendFollowup({ taskId: task.id, message: "custom question", mentions: [mention] });
    const direct = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "direct")!;
    assert.deepEqual(services[1]!.starts[0]?.target?.model, target.model);
    const changed = { ...target, model: { providerId: "another-provider", modelId: "another-model" } };
    await runService.sendFollowup({ taskId: task.id, message: "new model, same session", mentions: [{ ...mention, runtimeOverride: changed }] });
    services[1]!.emit({ kind: "idle", sessionId: "session-run" });
    await waitForCondition(() => services[1]!.prompts.length === 2);
    assert.deepEqual(services[1]!.prompts[1]!.model, changed.model);
    assert.equal(services[1]!.sessions.length, 1);
    assert.equal(services.length, 2);
    await runService.stopAgentRun(direct.id);
    await runService.sendFollowup({ taskId: task.id, message: "default question", mentions: [{ agentId: "agent_builder", name: "Builder" }] });
    const runs = (await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct");
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.id, direct.id);
    assert.notDeepEqual(runs[0]!.runtimeTarget.model, changed.model);
    assert.deepEqual(services[2]!.resumes, ["session-run"]);
    assert.equal(services[2]!.sessions.length, 0);
    assert.equal(services[2]!.prompts[0]!.prompt, "default question");
  } finally {
    await runService.shutdown();
  }
});

test("a runtime-declared model boundary sends a direct conversation through handoff", async () => {
  const projectService = new ProjectService({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-direct-model-boundary-")), idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(makeRepo());
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Model boundary", checkCommand: "" });
  const owner = new FakeOpenCodeRun();
  const previous = new FakeOpenCodeRun();
  const next = new FakeOpenCodeRun();
  const services = [owner, previous, next];
  const factory: AgentRuntimeFactory = {
    inspectAll: async () => ({ runtimes: [fakeRuntimeDescriptor("opencode", "OpenCode")] }),
    createService: () => services.shift()! as unknown as AgentRuntimeService,
    supportsConversationResume: () => true,
    canReuseConversation: (before, after) => before.runtimeId === after.runtimeId
      && before.profileId === after.profileId
      && before.model?.modelId === after.model?.modelId,
  };
  const runService = new TaskRunService(projectService, factory);
  const first = {
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "opencode" as const, profileId: null, model: { providerId: "test", modelId: "small" }, reasoningEffort: null },
  };
  try {
    await runService.runTask(task.id);
    await runService.sendFollowup({ taskId: task.id, message: "Start small", mentions: [first] });
    const direct = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "direct")!;
    previous.emit({ kind: "text", sessionId: "session-run", text: "Keep the existing contract." });
    previous.emit({ kind: "idle", sessionId: "session-run" });
    await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((run) => run.id === direct.id)?.status === "idle");
    previous.promptHook = async (sessionId, prompt) => {
      if (!prompt.includes("handing this task off")) return;
      previous.emit({ kind: "text", sessionId, text: "Boundary handoff: preserve the contract." });
      previous.emit({ kind: "idle", sessionId });
    };
    await runService.sendFollowup({
      taskId: task.id,
      message: "Continue on the large model",
      mentions: [{
        ...first,
        runtimeOverride: { ...first.runtimeOverride, model: { providerId: "test", modelId: "large" } },
      }],
    });
    assert.equal((await runService.listTaskAgentRuns(task.id)).filter((run) => run.lane === "direct").length, 1);
    assert.equal(next.resumes.length, 0);
    assert.equal(next.sessions.length, 1);
    assert.match(next.prompts[0]?.prompt ?? "", /Boundary handoff: preserve the contract/);
    assert.match(next.prompts[0]?.prompt ?? "", /Continue on the large model/);
  } finally {
    await runService.shutdown();
  }
});

for (const scenario of ["live-summary", "offline-summary", "lost-session", "summary-timeout"] as const) {
  test(`direct runtime handoff uses shared continuity: ${scenario}`, async () => {
    const projectService = new ProjectService({ stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-direct-handoff-")), idGenerator: deterministicIds() });
    const preflight = await projectService.selectRepository(makeRepo());
    const task = await projectService.createTask({ repoId: preflight.repoId, title: "Direct handoff", checkCommand: "" });
    const owner = new FakeOpenCodeRun();
    const previous = new FakeOpenCodeRun();
    const summary = new FakeOpenCodeRun();
    const next = new FakeOpenCodeRun();
    const originals = [owner, previous, summary];
    const factory: AgentRuntimeFactory = {
      inspectAll: async () => ({ runtimes: [fakeRuntimeDescriptor("opencode", "OpenCode"), fakeRuntimeDescriptor("pi", "Pi")] }),
      createService: (target) => (target.runtimeId === "pi" ? next : originals.shift()!) as unknown as AgentRuntimeService,
      supportsConversationResume: () => true,
    };
    const runService = new TaskRunService(projectService, factory, undefined, undefined, undefined, { handoffSummaryTimeoutMs: 30 });
    const mention = { agentId: "agent_builder", name: "Builder" };
    try {
      await runService.runTask(task.id);
      await runService.sendFollowup({ taskId: task.id, message: "Keep this sent decision", mentions: [mention] });
      const direct = (await runService.listTaskAgentRuns(task.id)).find((run) => run.lane === "direct")!;
      const switched = { ...mention, runtimeOverride: { runtimeId: "pi" as const, profileId: null, model: null, reasoningEffort: null } };
      await assert.rejects(runService.sendFollowup({ taskId: task.id, message: "Cannot switch mid-turn", mentions: [switched] }), /still replying/);
      previous.emit({ kind: "text", sessionId: "session-run", text: "Preserve the cache boundary." });
      if (scenario === "live-summary") {
        previous.emit({ kind: "idle", sessionId: "session-run" });
        await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((run) => run.id === direct.id)?.status === "idle");
      } else {
        await runService.sendFollowup({ taskId: task.id, message: "UNSENT private draft", mentions: [mention] });
        await runService.stopAgentRun(direct.id);
      }
      const summarizer = scenario === "live-summary" ? previous : summary;
      if (scenario === "lost-session") summarizer.resumeSession = async () => { throw new Error("Session expired"); };
      if (scenario === "live-summary" || scenario === "offline-summary") {
        summarizer.promptHook = async (sessionId, prompt) => {
          if (!prompt.includes("handing this task off")) return;
          summarizer.emit({ kind: "text", sessionId, text: "Shared handoff: preserve the cache boundary." });
          summarizer.emit({ kind: "idle", sessionId });
        };
      }
      await runService.sendFollowup({ taskId: task.id, message: "Continue on Pi", mentions: [switched] });
      assert.equal(next.resumes.length, 0);
      assert.equal(next.sessions.length, 1);
      const prompt = next.prompts[0]!.prompt;
      assert.match(prompt, /Continue on Pi/);
      assert.match(prompt, /[Pp]reserve the cache boundary/);
      assert.doesNotMatch(prompt, /UNSENT private draft|Cannot switch mid-turn/);
      if (scenario === "live-summary" || scenario === "offline-summary") {
        assert.match(prompt, /Shared handoff/);
      } else {
        assert.match(prompt, /Conversation transcript excerpt/);
        assert.equal(prompt.split("Keep this sent decision").length - 1, 1);
      }
    } finally {
      await runService.shutdown();
    }
  });
}

test("runTask automatically rebases an unstarted legacy todo without an agentSnapshot field", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-rebase-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const initialHead = preflight.head!;

  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Queued task to auto-rebase",
    checkCommand: "",
  });
  assert.equal(task.baseHead, initialHead);
  assert.equal(fs.existsSync(path.join(task.worktreePath, "feature.txt")), false);

  // Older persisted todos can predate agentSnapshot; like the other unstarted
  // task predicates, starting one must treat a missing field as never started.
  await projectService.getStateStore().update((state) => {
    delete (state.tasks[task.id] as unknown as Record<string, unknown>).agentSnapshot;
  });

  // Advance primary repo with a new commit while the task is queued
  writeFileSync(path.join(repo, "feature.txt"), "feature from upstream\n");
  git(repo, "add", "feature.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "upstream commit");
  const advancedPrimaryHead = git(repo, "rev-parse", "HEAD").trim();
  assert.notEqual(advancedPrimaryHead, initialHead);

  const fake = new FakeOpenCodeRun();
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => fake));

  await runService.runTask(task.id);

  // Task worktree was automatically rebased before the agent started
  const rebasedTask = await projectService.getTask(task.id);
  assert.equal(rebasedTask.baseHead, advancedPrimaryHead);
  assert.equal(fs.readFileSync(path.join(task.worktreePath, "feature.txt"), "utf8"), "feature from upstream\n");
  assert.equal(rebasedTask.status, "running");
  assert.ok(rebasedTask.agentSnapshot);
  assert.equal(fake.starts.length, 1);
  assert.equal(fake.starts[0]?.cwd, task.worktreePath);
});

for (const action of ["accept", "abandon"] as const) {
  test(`${action} auto-removal terminates task PTYs before deleting the workspace`, async (t) => {
    const repo = makeRepo();
    const terminals = new TerminalService(() => undefined, "/bin/sh");
    t.after(() => terminals.stopAll());
    let sessionId = "";
    let removals = 0;
    const projectService = new ProjectService({
      stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-auto-removal-")),
      idGenerator: deterministicIds(),
      withWorkspaceTeardown: (cwd, remove) => terminals.withWorkspaceTeardown(cwd, async () => {
        assert.equal(fs.existsSync(cwd), true);
        assert.throws(() => terminals.write(sessionId, "echo orphan\n", 1), /not running/);
        removals++;
        await remove();
      }),
    });
    const preflight = await projectService.selectRepository(repo);
    const task = await projectService.createTask({ repoId: preflight.repoId, title: "Terminal cleanup", checkCommand: "" });
    await projectService.updateAppSettings({ deleteWorktreeOnAccept: true });
    sessionId = (await terminals.start({ webContentsId: 1, repoId: preflight.repoId, taskId: task.id, cwd: task.worktreePath })).sessionId;
    const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => new FakeOpenCodeRun()));
    t.after(() => runService.shutdown());
    if (action === "accept") {
      await projectService.runDeliveryReview(task.id);
      await runService.acceptDelivery(task.id, { skipCheck: true, skipMerge: true });
    } else await runService.abandonTask(task.id);
    assert.equal(removals, 1);
    assert.equal(fs.existsSync(task.worktreePath), false);
  });
}
