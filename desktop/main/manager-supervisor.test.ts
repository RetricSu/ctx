import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject } from "../../src/core.js";
import { deskTaskId, type OpenCodeModelRef, type RuntimeTarget } from "../shared/ipc.js";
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
    const sessionId = `session-${this.sessionCount}`;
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

function makeRepo(): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-repo-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# supervisor\n");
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
    return `sup${index}`;
  };
}

// Integration waits here poll real git-backed state; on a loaded machine a
// delivery review or worktree creation can take tens of seconds. The budget
// only bounds failure reporting — passing runs return as soon as the
// condition holds.
async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 60000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("condition was not met within timeout");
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

function fakeRuntimeFactory(creator: () => FakeOpenCodeRun): AgentRuntimeFactory {
  return {
    async inspectAll() {
      return { runtimes: [fakeRuntimeDescriptor("opencode", "OpenCode")] };
    },
    createService(): AgentRuntimeService {
      return creator() as unknown as AgentRuntimeService;
    },
  };
}

test("supervisor off means zero Manager calls", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-off-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // Create a task and run it
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Construction task", checkCommand: "" });
  await runService.runTask(task.id);
  const workerService = services[0]!;
  workerService.emit({ kind: "idle", sessionId: workerService.sessions[0]! });

  // Task enters delivery_review
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // Mode is off by default: no desk service or prompts are created
  assert.equal(services.length, 1);
  const deskRuns = await runService.listTaskAgentRuns(deskTaskId(preflight.repoId));
  assert.equal(deskRuns.length, 0);

  await runService.shutdown();
});

test("supervisor delivery review: Manager accepts delivery", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-accept-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // Create and run task
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Feature work", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[0]!;
  worker.emit({ kind: "text", sessionId: worker.sessions[0]!, text: "done code", delta: "done code" });
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });

  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // Supervisor should wake Manager desk
  await waitFor(() => services.length >= 2 && services[1]!.prompts.length >= 1);
  const manager = services[1]!;
  assert.match(manager.prompts[0]!.prompt, /\[Manager Supervisor\]/);
  assert.match(manager.prompts[0]!.prompt, /entered delivery_review/);

  // Manager inspects and accepts the task
  const deskTools = manager.starts[0]!.toolSession!;
  const acceptResult = await deskTools.invoke("accept_task", { taskId: task.id });
  assert.match(acceptResult, /Accepted delivery/);
  assert.equal((await projectService.getTask(task.id)).status, "accepted");

  // Manager goes idle
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });
  await waitFor(async () => (await runService.listTaskAgentRuns(deskTaskId(preflight.repoId))).at(-1)?.status === "idle");

  await runService.shutdown();
});

test("supervisor delivery review: Manager intervenes on failed delivery", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-intervene-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Buggy task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[0]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  await waitFor(() => services.length >= 2 && services[1]!.prompts.length >= 1);
  const manager = services[1]!;

  // Manager sends message_task_owner intervention
  const deskTools = manager.starts[0]!.toolSession!;
  const msgResult = await deskTools.invoke("message_task_owner", {
    taskId: task.id,
    message: "Fix the edge case.",
    reason: "Missing tests.",
  });
  assert.match(msgResult, /"status":"sent"/);

  // Worker receives the intervention
  await waitFor(() => worker.prompts.some((p) => p.prompt.includes("[Intervention from Manager]")));
  assert.ok(worker.prompts.some((p) => p.prompt.includes("Reason: Missing tests.")));

  await runService.shutdown();
});

test("accepted task leads to starting next Todo after desk-idle reconcile", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-next-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // Create Task 1 (will run and deliver) and Task 2 (queued Todo)
  const task1 = await projectService.createTask({ repoId: preflight.repoId, title: "Task 1", checkCommand: "" });
  const task2 = await projectService.createTask({ repoId: preflight.repoId, title: "Task 2 Todo", checkCommand: "" });

  // Run Task 1
  await runService.runTask(task1.id);
  const worker1 = services[0]!;
  worker1.emit({ kind: "idle", sessionId: worker1.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task1.id)).status === "delivery_review");

  // Manager desk woken for delivery
  await waitFor(() => services.length >= 2);
  const manager = services[1]!;
  await waitFor(() => manager.prompts.length >= 1);

  // Manager accepts delivery
  await manager.starts[0]!.toolSession!.invoke("accept_task", { taskId: task1.id });
  assert.equal((await projectService.getTask(task1.id)).status, "accepted");

  // Manager goes idle -> triggers next reconcile
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });

  // Reconcile should now pick Task 2 (oldest Todo) and prompt Manager to start it
  await waitFor(() => manager.prompts.length >= 2);
  assert.match(manager.prompts[1]!.prompt, /Task "Task 2 Todo"/);
  assert.match(manager.prompts[1]!.prompt, /oldest manual Todo and one slot is free/);

  // Manager calls start_task
  await manager.starts[0]!.toolSession!.invoke("start_task", { taskId: task2.id });
  await waitFor(async () => (await projectService.getTask(task2.id)).status === "running");

  await runService.shutdown();
});

test("fast redelivery creates a new revision and is handled immediately", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-fast-redelivery-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Fast task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker1 = services[0]!;
  worker1.emit({ kind: "idle", sessionId: worker1.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  await waitFor(() => services.length >= 2);
  const manager = services[1]!;
  await waitFor(() => manager.prompts.length >= 1);

  // Manager sends intervention to fix something
  await manager.starts[0]!.toolSession!.invoke("message_task_owner", { taskId: task.id, message: "Redo" });
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });

  // Worker works and finishes quickly (new idle -> new delivery_review revision)
  await waitFor(() => worker1.prompts.length >= 2);
  worker1.emit({ kind: "text", sessionId: worker1.sessions[0]!, text: "done fix", delta: "done fix" });
  worker1.emit({ kind: "idle", sessionId: worker1.sessions[0]! });

  // Manager should immediately receive the new delivery prompt (prompt count increases to 2)
  await waitFor(() => manager.prompts.length >= 2);
  assert.match(manager.prompts[1]!.prompt, /entered delivery_review at revision/);

  await runService.shutdown();
});

test("busy human desk is not interrupted by supervisor", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-human-busy-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // User talks to Manager desk first
  await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Human conversation in progress",
    runtimeTarget: DEFAULT_TARGET,
  });
  const manager = services[0]!;
  assert.equal(manager.prompts.length, 1);
  // Manager is NOT idle yet (human turn in progress)

  // Meanwhile, a task enters delivery_review
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Background task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[1]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // Manager desk is busy with human: supervisor must NOT interrupt or send prompt
  assert.equal(manager.prompts.length, 1);

  // Now Manager finishes the human turn and becomes idle
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });

  // Once idle, supervisor steps in and prompts Manager for the delivery review
  await waitFor(() => manager.prompts.length >= 2);
  assert.match(manager.prompts[1]!.prompt, /\[Manager Supervisor\]/);

  await runService.shutdown();
});

test("disallowed auto-approved tools are deterministically rejected during supervisor turns", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-tool-gate-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Review task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[0]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // Supervisor wakes Manager desk with actionClass: "delivery"
  await waitFor(() => services.length >= 2 && services[1]!.prompts.length >= 1);
  const manager = services[1]!;
  const deskTools = manager.starts[0]!.toolSession!;

  // In a delivery turn, start_task is disallowed (even though it's normally auto-approved)
  await assert.rejects(
    deskTools.invoke("start_task", { taskId: task.id }),
    /Tool "start_task" is not permitted during a Manager Supervisor delivery turn/,
  );

  // inspect_floor is also disallowed in a narrow delivery turn
  await assert.rejects(
    deskTools.invoke("inspect_floor", {}),
    /Tool "inspect_floor" is not permitted during a Manager Supervisor delivery turn/,
  );

  // But inspect_task IS allowed
  const inspectResult = await deskTools.invoke("inspect_task", { taskId: task.id });
  assert.match(inspectResult, /Review task/);

  await runService.shutdown();
});

test("no-tool or provider-failure cases do not infinite-loop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-no-loop-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "No-op task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[0]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  await waitFor(() => services.length >= 2 && services[1]!.prompts.length >= 1);
  const manager = services[1]!;

  // Manager replies with plain text without calling any tools, then goes idle
  manager.emit({ kind: "text", sessionId: manager.sessions[0]!, text: "I looked at it but did nothing.", delta: "I looked at it but did nothing." });
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });

  // Wait a short while to ensure no further prompts are sent
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(manager.prompts.length, 1);

  await runService.shutdown();
});

test("supervisor targets explicitly bound desk conversation and sends observation prompt", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-bound-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // Create an initial desk conversation
  const firstDeskRun = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Initial context discussion about architecture",
    runtimeTarget: DEFAULT_TARGET,
  });
  const manager = services[0]!;
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });

  // Bind supervisor to this conversation
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue", 1, firstDeskRun.id);

  // Create a delivery_review task
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Review task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[1]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // Reconcile wakes Manager in the SAME desk run
  await waitFor(() => manager.prompts.length >= 2);
  assert.match(manager.prompts[1]!.prompt, /Project supervision is active for this conversation/);
  assert.match(manager.prompts[1]!.prompt, /Default to silent execution without conversational fluff/);

  await runService.shutdown();
});

test("Manager enables supervisor mode via set_supervisor_mode and supervision starts", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-tool-enable-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // Human asks the Manager desk to take over the board. Mode is off by default.
  const deskRun = await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Watch the board for me.",
    runtimeTarget: DEFAULT_TARGET,
  });
  const manager = services[0]!;
  await waitFor(() => Boolean(manager.starts[0]?.toolSession));
  const deskTools = manager.starts[0]!.toolSession!;
  assert.ok(deskTools.ownsTool("set_supervisor_mode"));

  // Invalid input is rejected before any write.
  await assert.rejects(deskTools.invoke("set_supervisor_mode", { mode: "on" }), /mode must be/);
  await assert.rejects(deskTools.invoke("set_supervisor_mode", {}), /mode must be/);
  await assert.rejects(deskTools.invoke("set_supervisor_mode", { mode: "review_and_continue", maxConcurrent: 0 }), /maxConcurrent must be >= 1/);

  const enabled = await deskTools.invoke("set_supervisor_mode", { mode: "review_and_continue", maxConcurrent: 2 });
  assert.match(enabled, /Manager Supervisor is now enabled \(review_and_continue, max 2 concurrent\)/);
  const project = (await projectService.listProjects()).find((item) => item.repoId === preflight.repoId);
  assert.equal(project?.managerSupervisorMode, "review_and_continue");
  assert.equal(project?.managerSupervisorMaxConcurrent, 2);
  // Enabling binds supervision to this desk conversation, so the UI toggle
  // highlights it and restarts resume it instead of opening a blank one.
  assert.equal(project?.managerSupervisorTargetRunId, deskRun.id);

  // A delivered task is picked up by the supervisor once the desk goes idle.
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Watched task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[1]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });
  await waitFor(() => manager.prompts.length >= 2);
  assert.match(manager.prompts[1]!.prompt, /\[Manager Supervisor\]/);
  assert.match(manager.prompts[1]!.prompt, /entered delivery_review/);

  await runService.shutdown();
});

test("Manager disables supervisor mode via set_supervisor_mode and no automated turn is dispatched", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-tool-disable-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  // Human desk conversation keeps the Manager busy.
  await runService.sendManagerDesk({
    repoId: preflight.repoId,
    message: "Stop watching the board.",
    runtimeTarget: DEFAULT_TARGET,
  });
  const manager = services[0]!;
  await waitFor(() => Boolean(manager.starts[0]?.toolSession));

  // A task delivers while the desk is busy: the supervisor must wait, not interrupt.
  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Late delivery", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[1]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");
  assert.equal(manager.prompts.length, 1);

  // The Manager turns supervision off mid-conversation.
  const disabled = await manager.starts[0]!.toolSession!.invoke("set_supervisor_mode", { mode: "off" });
  assert.match(disabled, /Manager Supervisor is now disabled/);
  const project = (await projectService.listProjects()).find((item) => item.repoId === preflight.repoId);
  assert.equal(project?.managerSupervisorMode, "off");
  assert.equal(project?.managerSupervisorTargetRunId ?? null, null);

  // Desk goes idle: the pending delivery must NOT wake a supervisor turn.
  manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(manager.prompts.length, 1);

  await runService.shutdown();
});

test("set_supervisor_mode is deterministically rejected during supervisor turns", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-supervisor-tool-gate-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  await projectService.updateProjectSupervisorMode(preflight.repoId, "review_and_continue");

  const services: FakeOpenCodeRun[] = [];
  const runService = new TaskRunService(projectService, fakeRuntimeFactory(() => {
    const service = new FakeOpenCodeRun();
    services.push(service);
    return service;
  }));

  const task = await projectService.createTask({ repoId: preflight.repoId, title: "Gate task", checkCommand: "" });
  await runService.runTask(task.id);
  const worker = services[0]!;
  worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
  await waitFor(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // Supervisor wakes the Manager desk with actionClass: "delivery".
  await waitFor(() => services.length >= 2 && services[1]!.prompts.length >= 1);
  const manager = services[1]!;
  const deskTools = manager.starts[0]!.toolSession!;

  // The supervisor switch itself is outside the delivery allowlist.
  await assert.rejects(
    deskTools.invoke("set_supervisor_mode", { mode: "off" }),
    /Tool "set_supervisor_mode" is not permitted during a Manager Supervisor delivery turn/,
  );

  // The rejected call must not have mutated the setting.
  const project = (await projectService.listProjects()).find((item) => item.repoId === preflight.repoId);
  assert.equal(project?.managerSupervisorMode, "review_and_continue");

  await runService.shutdown();
});
