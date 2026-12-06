import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject } from "../../src/core.js";
import { deskTaskId, type OpenCodeModelRef, type RuntimeTarget } from "../shared/ipc.js";
import type { ManagerFollowup } from "../shared/manager-followups.js";
import type { AgentRuntimeFactory, AgentRuntimeService } from "./agent-runtime.js";
import { type OpenCodeServiceEvent, type StartOptions } from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import { TaskRunService } from "./run-service.js";
class FakeOpenCodeRun {
  starts: StartOptions[] = [];
  prompts: Array<{
    sessionId: string;
    prompt: string;
    system?: string;
  }> = [];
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
  async stop(): Promise<void> { }
  emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners)
      listener(event);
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
    if (await predicate())
      return;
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
async function setupFollowup(scoped = false) {
  const repo = makeRepo(), stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-manager-followup-"));
  const project = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await project.selectRepository(repo);
  const services: FakeOpenCodeRun[] = [];
  const factory = fakeRuntimeFactory(() => { const s = new FakeOpenCodeRun(); services.push(s); return s; });
  const runs = new TaskRunService(project, factory);
  const a = await project.createTask({ repoId: preflight.repoId, title: "A", checkCommand: "" });
  const b = await project.createTask({ repoId: preflight.repoId, title: "B", checkCommand: "" });
  const desk = await runs.sendManagerDesk({ repoId: preflight.repoId, ...(scoped ? { entrustment: { taskIds: [a.id, b.id], startTasks: false, repairTasks: false, autoAccept: false, createTasks: false } } : {}), message: "盯住 A/B，按优先级启动已授权任务；失败先排查，验收找我。", runtimeTarget: DEFAULT_TARGET });
  const manager = services[0]!;
  const tools = manager.starts[0]!.toolSession!;
  const create = async (taskIds = [a.id, b.id].join(","), repairTasks = true) => JSON.parse(await tools.invoke("create_manager_followup", { goal: "推进 A/B", taskIds, constraints: "原会话内修正；不自动验收", stopCondition: "完成或需要授权与产品决定", startTasks: true, repairTasks })) as ManagerFollowup;
  const idle = () => manager.emit({ kind: "idle", sessionId: manager.sessions[0]! });
  return { project, runs, preflight, a, b, desk, manager, tools, create, idle, services, factory, stateRoot };
}
test("human entrustment -> durable scope -> event wake -> existing start tool -> result -> human delivery review", async () => {
  const x = await setupFollowup();
  try {
    await x.project.setTaskInitialMessage(x.a.id, "Full human request: write the exact alpha proof file.");
    const r = await x.create([x.a.id, x.b.id].join(","), false);
    assert.deepEqual(r.tasks.map((t) => t.taskId), [x.a.id, x.b.id]);
    assert.equal(x.manager.prompts.length, 1);
    x.idle();
    await waitFor(() => x.manager.prompts.length === 2);
    await x.tools.invoke("inspect_task", { taskId: x.a.id });
    await x.tools.invoke("start_task", { taskId: x.a.id });
    assert.equal((await x.project.getTask(x.a.id)).status, "running");
    assert.equal((await x.runs.listManagerFollowups())[0]!.tasks[0]!.action!.status, "succeeded");
    const worker = x.services[1]!;
    assert.match(worker.prompts[0]!.prompt, /Full human request: write the exact alpha proof file/);
    worker.emit({ kind: "idle", sessionId: worker.sessions[0]! });
    await waitFor(async () => (await x.project.getTask(x.a.id)).status === "delivery_review");
    await x.runs.reconcileSupervisor(x.preflight.repoId);
    assert.equal((await x.runs.listManagerFollowups())[0]!.tasks[0]!.state, "needs_human");
    assert.equal((await x.project.getTask(x.a.id)).status, "delivery_review");
  }
  finally {
    await x.runs.shutdown();
  }
});
test("structured entrustment enforces the human selection and action ceiling before anything runs", async () => {
  const x = await setupFollowup(true);
  try {
    const input = { goal: "观察进展", constraints: "只观察", stopCondition: "交付找我", taskIds: [x.a.id, x.b.id].join(","), startTasks: false, repairTasks: false };
    const third = await x.project.createTask({ repoId: x.preflight.repoId, title: "unselected", checkCommand: "" });
    for (const patch of [{ taskIds: [x.b.id, x.a.id].join(",") }, { taskIds: x.a.id }, { taskIds: third.id }, { startTasks: true }, { repairTasks: true }])
      await assert.rejects(x.tools.invoke("create_manager_followup", { ...input, ...patch }), /human/);
    await assert.rejects(x.tools.invoke("start_task", { taskId: x.a.id }));
    await assert.rejects(x.tools.invoke("inspect_task", { taskId: third.id }));
    assert.deepEqual(await x.runs.listManagerFollowups(), []);
    await x.tools.invoke("create_manager_followup", input);
    x.idle();
    await waitFor(() => !x.runs.isDeskBusy(x.preflight.repoId));
    await x.runs.reconcileSupervisor(x.preflight.repoId);
    assert.equal((await x.project.getTask(x.a.id)).status, "ready_to_run");
    assert.equal(x.manager.prompts.length, 1);
    const [record] = await x.runs.listManagerFollowups();
    assert.deepEqual(record?.tasks.map((task) => task.taskId), [x.a.id, x.b.id]);
    assert.equal(record?.startTasks, false);
    await x.runs.sendManagerDesk({ repoId: x.preflight.repoId, message: "单独观察第三项", entrustment: { taskIds: [third.id], startTasks: false, repairTasks: false, autoAccept: false, createTasks: false } });
    await assert.rejects(x.tools.invoke("create_manager_followup", input), /human/);
    await x.tools.invoke("create_manager_followup", { ...input, taskIds: third.id });
    const records = await x.runs.listManagerFollowups();
    assert.equal(records.length, 2);
    assert.ok(records.every((r) => r.state === "active"));
  } finally { await x.runs.shutdown(); }
});

test("background tools cannot operate another task, accept delivery, create authority or mutate Context", async () => {
  const x = await setupFollowup();
  try {
    await x.create();
    x.idle();
    await waitFor(() => x.manager.prompts.length === 2);
    for (const [name, args] of [["inspect_task", { taskId: x.b.id }], ["start_task", { taskId: x.b.id }], ["accept_task", { taskId: x.a.id }], ["create_task", { title: "unauthorized" }], ["create_manager_followup", {}], ["update_manager_followup", {}], ["set_supervisor_mode", { mode: "review_and_continue" }]] as const)
      await assert.rejects(x.tools.invoke(name, args));
    assert.equal((await x.project.listTasks()).length, 2);
  }
  finally {
    await x.runs.shutdown();
  }
});
test("pause/cancel and newer human instructions revoke a dispatched tool before execution", async () => {
  for (const mode of ["pause", "cancel", "human"] as const) {
    const x = await setupFollowup();
    try {
      const r = await x.create();
      x.idle();
      await waitFor(() => x.manager.prompts.length === 2);
      if (mode === "human")
        await x.runs.sendManagerDesk({ repoId: x.preflight.repoId, message: "先别启动任何任务，权限收窄为只观察。" });
      else
        await x.runs.updateManagerFollowup({ id: r.id, operation: mode });
      await assert.rejects(x.tools.invoke("start_task", { taskId: x.a.id }));
      assert.equal((await x.project.getTask(x.a.id)).status, "ready_to_run");
      assert.equal(x.services.length, 1);
    }
    finally {
      await x.runs.shutdown();
    }
  }
});
test("no tool result and failed Manager turn become a concrete human request, no idle loop", async () => {
  const x = await setupFollowup();
  try {
    await x.create(x.a.id);
    x.idle();
    await waitFor(() => x.manager.prompts.length === 2);
    x.idle();
    await waitFor(async () => (await x.runs.listManagerFollowups())[0]!.tasks[0]!.state === "needs_human");
    for (let i = 0; i < 5; i++)
      await x.runs.reconcileSupervisor(x.preflight.repoId);
    assert.equal(x.manager.prompts.length, 2);
  }
  finally {
    await x.runs.shutdown();
  }
});
test("Gemini failure waits without a worker slot; B is advanced and pause stops due checks", async () => {
  const x = await setupFollowup();
  try {
    await x.project.getStateStore().update((s) => { s.tasks[x.a.id]!.status = "needs_attention"; s.tasks[x.a.id]!.issue = "Gemini 429 quota exhausted"; });
    const r = await x.create();
    x.idle();
    await waitFor(() => x.manager.prompts.length === 2);
    const items = await x.runs.listManagerFollowups();
    assert.equal(items[0]!.tasks[0]!.state, "waiting");
    assert.ok(items[0]!.tasks[0]!.nextCheckAt);
    await x.tools.invoke("start_task", { taskId: x.b.id });
    assert.equal(x.services.length, 2);
    await x.runs.updateManagerFollowup({ id: r.id, operation: "pause" });
    await x.runs.reconcileSupervisor(x.preflight.repoId);
    assert.equal((await x.runs.listManagerFollowups())[0]!.state, "paused");
  }
  finally {
    await x.runs.shutdown();
  }
});
test("owner follow-up never creates a fresh execution session after a failed run", async () => {
  const x = await setupFollowup();
  try {
    await x.runs.runTask(x.a.id);
    const worker = x.services[1]!;
    worker.emit({ kind: "error", sessionId: worker.sessions[0]!, message: "build failed" });
    await waitFor(async () => (await x.runs.listTaskAgentRuns(x.a.id)).some((r) => r.status === "failed"));
    await x.project.setTaskStatus(x.a.id, "needs_attention", "Owner session failed; review the build failure.");
    await x.create(x.a.id);
    x.idle();
    await waitFor(() => x.manager.prompts.length === 2);
    await assert.rejects(x.tools.invoke("message_task_owner", { taskId: x.a.id, message: "Inspect the build error" }), /session.*unavailable|session.*busy/);
    assert.equal(x.services.length, 2);
    assert.equal(worker.sessions.length, 1);
  }
  finally {
    await x.runs.shutdown();
  }
});
test("restart with unavailable original Manager session fails closed, zero fresh sessions", async () => {
  const x = await setupFollowup();
  await x.create(x.a.id);
  await x.runs.shutdown();
  const services: FakeOpenCodeRun[] = [];
  const factory = fakeRuntimeFactory(() => { const s = new FakeOpenCodeRun(); s.resumeSession = async () => { throw new Error("session unavailable"); }; services.push(s); return s; });
  factory.supportsConversationResume = () => true;
  const restarted = new TaskRunService(new ProjectService({ stateRoot: x.stateRoot }), factory);
  try {
    await restarted.recoverAfterRestart();
    await waitFor(async () => (await restarted.listManagerFollowups())[0]!.tasks[0]!.state === "needs_human");
    assert.equal(services.length, 1);
    assert.equal(services[0]!.sessions.length, 0);
    assert.equal(services[0]!.prompts.length, 0);
  }
  finally {
    await restarted.shutdown();
  }
});
test("legacy supervisor settings alone cannot grant auto-start or automatic acceptance", async () => {
  const x = await setupFollowup();
  try {
    await x.project.updateProjectSupervisorMode(x.preflight.repoId, "review_and_continue");
    x.idle();
    await x.runs.reconcileSupervisor(x.preflight.repoId);
    assert.equal(x.manager.prompts.length, 1);
    assert.equal(x.services.length, 1);
  }
  finally {
    await x.runs.shutdown();
  }
});
test("cancel during runtime preparation prevents actual session creation and prompt", async () => {
  const x = await setupFollowup();
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((r) => entered = r), gate = new Promise<void>((r) => release = r);
  try {
    const r = await x.create(x.a.id);
    x.idle();
    await waitFor(() => x.manager.prompts.length === 2);
    const original = x.factory.inspectAll.bind(x.factory);
    x.factory.inspectAll = async () => { entered(); await gate; return original(); };
    const start = x.tools.invoke("start_task", { taskId: x.a.id });
    await ready;
    await x.runs.updateManagerFollowup({ id: r.id, operation: "cancel" });
    release();
    await assert.rejects(start);
    assert.ok(x.services.slice(1).every((s) => s.sessions.length === 0 && s.prompts.length === 0));
  }
  finally {
    release?.();
    await x.runs.shutdown();
  }
});
test("a clear authorized correction uses the existing idle owner, records its result, and never creates a session",async()=>{
  const x=await setupFollowup();
  try{
    await x.runs.runTask(x.a.id);const owner=x.services[1]!;owner.emit({kind:"idle",sessionId:owner.sessions[0]!});
    await waitFor(async()=>(await x.project.getTask(x.a.id)).status==="delivery_review");
    await x.project.setTaskStatus(x.a.id,"needs_attention","A clear correction is required in the existing session.");
    await x.create(x.a.id);x.idle();await waitFor(()=>x.manager.prompts.length===2);
    await x.tools.invoke("message_task_owner",{taskId:x.a.id,message:"Apply the already authorized correction and recheck."});
    assert.equal(owner.sessions.length,1);assert.equal(owner.prompts.length,2);assert.match(owner.prompts[1]!.prompt,/Intervention from Manager/);assert.match(owner.prompts[1]!.prompt,/not a user order/);assert.equal(x.services.length,2);
    assert.equal((await x.runs.listManagerFollowups())[0]!.tasks[0]!.action!.status,"succeeded");
    assert.equal((await x.project.getTask(x.a.id)).status,"running");
  }finally{await x.runs.shutdown();}
});
test("a structured terminal rate-limit event becomes durable observation rather than false delivery or prompt replay",async()=>{
  const x=await setupFollowup();
  try{
    await x.runs.runTask(x.a.id);const owner=x.services[1]!;
    owner.emit({kind:"error",sessionId:owner.sessions[0]!,message:"Gemini 429 quota exhausted",runtimeError:{runtimeId:"opencode",category:"rate_limit",message:"Gemini 429 quota exhausted",retryable:false}});
    await waitFor(async()=>(await x.project.getTask(x.a.id)).status==="needs_attention");
    await x.create();x.idle();await waitFor(()=>x.manager.prompts.length===2);
    const r=(await x.runs.listManagerFollowups())[0]!;assert.equal(r.tasks[0]!.state,"waiting");assert.ok(r.tasks[0]!.nextCheckAt);assert.equal(owner.prompts.length,1);
    await x.tools.invoke("start_task",{taskId:x.b.id});assert.equal((await x.project.getTask(x.b.id)).status,"running");
  }finally{await x.runs.shutdown();}
});
test("a completed automatic turn cannot fall back to unrestricted tools on the shared desk session",async()=>{
  const x=await setupFollowup();
  try{
    await x.create(x.a.id);x.idle();await waitFor(()=>x.manager.prompts.length===2);x.idle();
    await waitFor(async()=>(await x.runs.listTaskAgentRuns(deskTaskId(x.preflight.repoId))).at(-1)?.status==="idle");
    await assert.rejects(x.tools.invoke("create_task",{title:"leaked authority"}),/turn has ended|no longer authorized/);
    assert.equal((await x.project.listTasks()).length,2);
  }finally{await x.runs.shutdown();}
});
test("a newer Desktop pause revokes the old human turn's ability to resume or recreate authority",async()=>{
  const x=await setupFollowup();
  try{
    const r=await x.create(x.a.id);
    await x.runs.updateManagerFollowup({id:r.id,operation:"pause"});
    await assert.rejects(x.tools.invoke("update_manager_followup",{id:r.id,operation:"resume"}),/turn has ended|current human/);
    await x.runs.updateManagerFollowup({id:r.id,operation:"cancel"});
    await assert.rejects(x.create(x.a.id),/turn has ended|current human/);
    assert.equal((await x.runs.listManagerFollowups())[0]!.state,"cancelled");
  }finally{await x.runs.shutdown();}
});
test("a triage turn with createTasks queues tasks without starting runs or schedules", async () => {
  const x = await setupFollowup();
  try {
    await x.tools.invoke("create_manager_followup", { goal: "盯住整个项目", taskIds: "", constraints: "权限找我", stopCondition: "需要决定时停下", startTasks: true, repairTasks: false, createTasks: true });
    x.idle();
    // The standing entrustment dispatches a triage turn for the uncovered tasks.
    await waitFor(() => x.manager.prompts.length === 2);
    assert.match(x.manager.prompts[1]!.prompt, /Manager Triage/);
    const before = x.services.length;
    const output = await x.tools.invoke("create_task", { title: "spawned-by-triage", autostart: true });
    assert.match(String(output), /without starting|does not change this task/i);
    const spawned = (await x.project.listTasks()).find((t) => t.title === "spawned-by-triage")!;
    // autostart was forced off: the dispatcher owns starts, with metering.
    assert.equal(spawned.status, "ready_to_run");
    assert.equal(x.services.length, before);
    await assert.rejects(x.tools.invoke("create_task", { title: "scheduled", startMode: "scheduled", scheduledAt: new Date(Date.now() + 60000).toISOString() }), /cannot schedule/);
    // Starting it directly is outside the triage allowlist.
    await assert.rejects(x.tools.invoke("start_task", { taskId: spawned.id }));
  }
  finally {
    await x.runs.shutdown();
  }
});
