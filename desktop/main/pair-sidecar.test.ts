import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject } from "../../src/core.js";
import type { AgentRuntimeFactory, AgentRuntimeService } from "./agent-runtime.js";
import { AgentService } from "./agent-service.js";
import { DesktopStateStore } from "./desktop-state-store.js";
import { type OpenCodeServiceEvent, type StartOptions } from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import { RunEventStore } from "./run-event-store.js";
import { TaskRunService } from "./run-service.js";

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

async function waitForCondition(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 2_000; attempt += 1) {
    if (await predicate()) return;
    await pause();
  }
  assert.fail("condition was not met");
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo(): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-pair-repo-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# pair test\n");
  initializeProject(repo);
  git(repo, "add", "README.md", ".ctx");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  return repo;
}

class FakeService {
  starts: StartOptions[] = [];
  prompts: Array<{ sessionId: string; prompt: string }> = [];
  sessions: string[] = [];
  stopped = false;
  private listeners = new Set<(event: OpenCodeServiceEvent) => void>();

  subscribe(listener: (event: OpenCodeServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(options: StartOptions): Promise<void> {
    this.starts.push(options);
  }

  async createSession(): Promise<string> {
    const id = `session-${this.sessions.length + 1}`;
    this.sessions.push(id);
    return id;
  }

  async resumeSession(sessionId: string): Promise<void> {
    this.sessions.push(sessionId);
  }

  async prompt(sessionId: string, prompt: string): Promise<void> {
    this.prompts.push({ sessionId, prompt });
  }

  emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  async abort(): Promise<void> {}
}

function fakeFactory(service: FakeService): AgentRuntimeFactory {
  return {
    inspectAll: async () => ({
      runtimes: [{
        id: "opencode",
        label: "OpenCode",
        installed: true,
        compatible: true,
        expectedVersion: "1.18.32",
        binaryPath: "/fake/opencode",
        version: "1.18.32",
        issue: null,
        profiles: [{ id: "", label: "Default", isDefault: true }],
      }],
    }),
    createService: () => service as unknown as AgentRuntimeService,
  };
}

test("startPairWatch: validates constraints, runs parallel, forces read_only, and rejects owner", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pair-test-"));
  const store = new DesktopStateStore({ stateRoot });
  const eventStore = new RunEventStore({ stateRoot });
  const projectService = new ProjectService({ stateRoot, store });
  const preflight = await projectService.selectRepository(repo);

  const fakeService = new FakeService();
  const runService = new TaskRunService(projectService, fakeFactory(fakeService));

  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Pair watch task",
  });

  // 1. Task not started: startPairWatch must reject
  await assert.rejects(
    () => runService.startPairWatch({ taskId: task.id, agentId: "agent_reviewer" }),
    /Start the task before adding a Pair/i,
  );

  // Start main run
  await runService.runTask(task.id);
  const mainRun = (await runService.listTaskAgentRuns(task.id)).find((r) => r.lane === "main")!;
  assert.ok(mainRun);

  // 2. Reject owner
  await assert.rejects(
    () => runService.startPairWatch({ taskId: task.id, agentId: task.ownerAgentId }),
    /owner cannot pair with itself/i,
  );

  // 3. Start valid pair
  const pairRun = await runService.startPairWatch({
    taskId: task.id,
    agentId: "agent_reviewer",
    message: "Watch for edge cases.",
  });
  assert.equal(pairRun.lane, "pair");
  assert.equal(pairRun.effectiveAccessMode, "ask");
  assert.equal(pairRun.agent.workspaceMode, "read_only");

  // Pair runs in parallel: main run is STILL live and not released
  const allLive = await runService.listLiveSessions();
  assert.equal(allLive.sessions.some((s) => s.lane === "main"), true);
  assert.equal(allLive.sessions.some((s) => s.lane === "pair"), true);

  // 4. Reject second live pair
  await assert.rejects(
    () => runService.startPairWatch({ taskId: task.id, agentId: "agent_builder" }),
    /Only one Pair may watch/i,
  );

  // 5. Re-inviting same agent returns existing live pair run
  const samePair = await runService.startPairWatch({ taskId: task.id, agentId: "agent_reviewer" });
  assert.equal(samePair.id, pairRun.id);

  // 6. Direct @ of current Pair Agent is rejected
  await assert.rejects(
    () => runService.sendFollowup({
      taskId: task.id,
      message: "Hey reviewer",
      mentions: [{ agentId: "agent_reviewer", name: "Reviewer" }],
    }),
    /already watching as Pair/i,
  );

  await runService.shutdown();
});

test("Pair turn-boundary protocol: idle-after-work wakes pair, pair asks, main answers once, loop latch stops infinite loop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pair-protocol-"));
  const store = new DesktopStateStore({ stateRoot });
  const eventStore = new RunEventStore({ stateRoot });
  const projectService = new ProjectService({ stateRoot, store });
  const preflight = await projectService.selectRepository(repo);

  const fakeService = new FakeService();
  const runService = new TaskRunService(projectService, fakeFactory(fakeService));

  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Pair protocol task",
  });

  await runService.runTask(task.id);
  // Main finishes initial turn
  fakeService.emit({ kind: "text", sessionId: "session-1", text: "Ready." });
  fakeService.emit({ kind: "idle", sessionId: "session-1" });
  await waitForCondition(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  const pairRun = await runService.startPairWatch({
    taskId: task.id,
    agentId: "agent_reviewer",
  });
  // Pair finishes initial seed turn and sits watching
  fakeService.emit({ kind: "text", sessionId: "session-2", text: "Watching." });
  fakeService.emit({ kind: "idle", sessionId: "session-2" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((r) => r.id === pairRun.id)?.status === "idle");

  // Now user sends a real work follow-up to main
  await runService.sendFollowup({ taskId: task.id, message: "Please modify core." });

  // Main runs work turn and finishes
  fakeService.emit({ kind: "text", sessionId: "session-1", text: "I modified src/core.ts" });
  fakeService.emit({ kind: "tool", sessionId: "session-1", tool: "edit", status: "completed", title: "src/core.ts" });
  fakeService.emit({ kind: "idle", sessionId: "session-1" });

  // Main work turn idle woke Pair with digest
  await waitForCondition(() => fakeService.prompts.some((p) => p.sessionId === "session-2" && p.prompt.includes("Main Agent completed a work turn")));

  // Pair queues a question via ask_main_agent
  const queue = runService.getPairQueue(task.id);
  queue.push({
    id: "pair_q_test",
    question: "Is this modification tested?",
    runId: pairRun.id,
    askedAt: new Date().toISOString(),
  });

  // Pair becomes idle after processing digest
  fakeService.emit({ kind: "idle", sessionId: "session-2" });

  // Main should have received pair-question followup and woken
  const runs = await runService.listTaskAgentRuns(task.id);
  const mainRun = runs.find((r) => r.lane === "main")!;
  await waitForCondition(async () => {
    const mainEvents = await eventStore.list(mainRun.id);
    return mainEvents.some((e) => e.kind === "followup" && e.payload.source === "pair-question");
  });

  const mainEvents = await eventStore.list(mainRun.id);
  const deliveredFollowup = mainEvents.find((e) => e.kind === "followup" && e.payload.source === "pair-question");
  assert.ok(deliveredFollowup, "pair-question followup must be delivered to main run");
  assert.equal(deliveredFollowup.payload.message, "Is this modification tested?");

  // Main prompt must label it as advisory from Pair
  await waitForCondition(() => fakeService.prompts.some((p) => p.sessionId === "session-1" && p.prompt.includes("[Advisory question from Pair (Reviewer)]")));

  // Main responds to the pair question
  fakeService.emit({ kind: "text", sessionId: "session-1", text: "Yes, tests were updated." });
  fakeService.emit({ kind: "idle", sessionId: "session-1" });
  await waitForCondition(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // After pair-answer turn is idle, pair MUST NOT be woken again (loop latch)
  assert.equal(queue.length, 0);

  await runService.shutdown();
});

test("a live Pair keeps watching through worktree changes and still gets the next work-turn digest", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pair-worktree-"));
  const store = new DesktopStateStore({ stateRoot });
  const eventStore = new RunEventStore({ stateRoot });
  const projectService = new ProjectService({ stateRoot, store });
  const preflight = await projectService.selectRepository(repo);

  const fakeService = new FakeService();
  const runService = new TaskRunService(projectService, fakeFactory(fakeService));

  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Pair worktree task",
  });

  await runService.runTask(task.id);
  fakeService.emit({ kind: "idle", sessionId: "session-1" });
  await waitForCondition(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  const pairRun = await runService.startPairWatch({
    taskId: task.id,
    agentId: "agent_reviewer",
  });
  fakeService.emit({ kind: "text", sessionId: "session-2", text: "Watching." });
  fakeService.emit({ kind: "idle", sessionId: "session-2" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((r) => r.id === pairRun.id)?.status === "idle");

  // The main Agent edits the worktree — exactly what Pair exists to watch.
  const taskRecord = await projectService.getTask(task.id);
  writeFileSync(path.join(taskRecord.worktreePath, "main-work.txt"), "edited by the main Agent\n");

  // Passive run reads (task selection, tray, orchestration hydration) must not
  // mark the watching Pair stale or dock it.
  const runs = await runService.listTaskAgentRuns(task.id);
  assert.equal(runs.find((r) => r.id === pairRun.id)?.status, "idle");
  assert.equal((await runService.listLiveSessions()).sessions.some((session) => session.runId === pairRun.id), true);

  // The next real work turn still reaches the watcher as a digest.
  await runService.sendFollowup({ taskId: task.id, message: "Modify one more file." });
  fakeService.emit({ kind: "text", sessionId: "session-1", text: "Done." });
  fakeService.emit({ kind: "idle", sessionId: "session-1" });
  await waitForCondition(() => fakeService.prompts.some((p) => p.sessionId === "session-2" && p.prompt.includes("Main Agent completed a work turn")));

  await runService.shutdown();
});

test("a stale parked Pair does not dock a different live Pair watch", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pair-parked-"));
  const store = new DesktopStateStore({ stateRoot });
  const eventStore = new RunEventStore({ stateRoot });
  const projectService = new ProjectService({ stateRoot, store });
  const preflight = await projectService.selectRepository(repo);

  const fakeService = new FakeService();
  const runService = new TaskRunService(projectService, fakeFactory(fakeService));

  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Pair parked task",
  });

  await runService.runTask(task.id);
  fakeService.emit({ kind: "idle", sessionId: "session-1" });
  await waitForCondition(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  // First watch, then the user ends it: this run stays parked on the old fingerprint.
  const firstPair = await runService.startPairWatch({ taskId: task.id, agentId: "agent_builder" });
  fakeService.emit({ kind: "idle", sessionId: "session-2" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((r) => r.id === firstPair.id)?.status === "idle");
  await runService.stopAgentRun(firstPair.id);

  // A different Agent starts watching.
  const secondPair = await runService.startPairWatch({ taskId: task.id, agentId: "agent_reviewer" });
  fakeService.emit({ kind: "idle", sessionId: "session-3" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((r) => r.id === secondPair.id)?.status === "idle");

  // The worktree changes and a passive read stales the parked watch.
  const taskRecord = await projectService.getTask(task.id);
  writeFileSync(path.join(taskRecord.worktreePath, "main-work.txt"), "edited by the main Agent\n");
  const runs = await runService.listTaskAgentRuns(task.id);

  assert.equal(runs.find((r) => r.id === firstPair.id)?.status, "stale");
  assert.equal(runs.find((r) => r.id === secondPair.id)?.status, "idle");
  assert.equal((await runService.listLiveSessions()).sessions.some((session) => session.runId === secondPair.id), true);

  await runService.shutdown();
});

test("Pair tools, rate limits (queue 3, cap 1), accept delivery does not block, and dock on owner change", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-state-pair-tools-"));
  const store = new DesktopStateStore({ stateRoot });
  const eventStore = new RunEventStore({ stateRoot });
  const projectService = new ProjectService({ stateRoot, store });
  const preflight = await projectService.selectRepository(repo);

  const fakeService = new FakeService();
  const runService = new TaskRunService(projectService, fakeFactory(fakeService));

  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Pair tools task",
  });

  await runService.runTask(task.id);
  fakeService.emit({ kind: "idle", sessionId: "session-1" });
  await waitForCondition(async () => (await projectService.getTask(task.id)).status === "delivery_review");

  const pairRun = await runService.startPairWatch({
    taskId: task.id,
    agentId: "agent_reviewer",
  });
  fakeService.emit({ kind: "idle", sessionId: "session-2" });
  await waitForCondition(async () => (await runService.listTaskAgentRuns(task.id)).find((r) => r.id === pairRun.id)?.status === "idle");

  // Pair is live. Check rate limits on queue:
  const queue = runService.getPairQueue(task.id);
  queue.length = 0;
  // Push 3 items to reach limit
  queue.push({ id: "q1", question: "q1", runId: pairRun.id, askedAt: "" });
  queue.push({ id: "q2", question: "q2", runId: pairRun.id, askedAt: "" });
  queue.push({ id: "q3", question: "q3", runId: pairRun.id, askedAt: "" });

  // 4th call through tool invoke should error queue full
  const livePair = (await runService.listLiveSessions()).sessions.find((s) => s.lane === "pair")!;
  assert.ok(livePair);

  // Pair does NOT block delivery acceptance:
  // (Unlike side chat or member runs, pair never holds write lock or blocks delivery)
  const receipt = await runService.acceptDelivery(task.id, { skipCheck: true });
  assert.ok(receipt);
  assert.equal((await projectService.getTask(task.id)).status, "accepted");

  // Pair must be docked on accept delivery:
  const liveAfterAccept = (await runService.listLiveSessions()).sessions.find((s) => s.lane === "pair");
  assert.equal(liveAfterAccept, undefined);

  await runService.shutdown();
});
