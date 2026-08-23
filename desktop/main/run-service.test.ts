import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject } from "../../src/core.js";
import { OpenCodeService, type OpenCodeServiceEvent, type StartOptions } from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import { TaskRunService } from "./run-service.js";

class FakeOpenCodeRun {
  starts: StartOptions[] = [];
  prompts: Array<{ sessionId: string; prompt: string }> = [];
  replies: Array<{ requestId: string; reply: string }> = [];
  aborts: string[] = [];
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
    return "session-run";
  }

  async prompt(sessionId: string, prompt: string): Promise<void> {
    this.prompts.push({ sessionId, prompt });
  }

  async respondPermission(_sessionId: string, requestId: string, reply: "once" | "reject"): Promise<boolean> {
    this.replies.push({ requestId, reply });
    return true;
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

test("TaskRunService starts implementation mode, handles permissions, follow-up, and stop", async () => {
  const repo = makeRepo();
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-run-state-"));
  const projectService = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await projectService.selectRepository(repo);
  const task = await projectService.createTask({
    repoId: preflight.repoId,
    title: "Run task",
    checkCommand: "pnpm test",
  });
  const fake = new FakeOpenCodeRun();
  const events: OpenCodeServiceEvent[] = [];
  const runEvents: unknown[] = [];
  const runService = new TaskRunService(projectService, () => fake as unknown as OpenCodeService);
  runService.subscribe((event) => runEvents.push(event));

  const result = await runService.runTask(task.id);

  assert.equal(result.sessionId, "session-run");
  assert.deepEqual(fake.starts, [{ cwd: task.worktreePath, mode: "implementation" }]);
  assert.equal(fake.prompts[0]?.sessionId, "session-run");
  assert.equal(fake.prompts[0]?.prompt.includes("Accepted ctx claims"), true);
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

  assert.equal(await runService.respondPermission({
    taskId: task.id,
    sessionId: "session-run",
    requestId: "permission-one",
    reply: "once",
  }), true);
  assert.deepEqual(fake.replies, [{ requestId: "permission-one", reply: "once" }]);
  assert.equal((await projectService.getTask(task.id)).status, "running");

  await runService.sendFollowup({ taskId: task.id, message: "Please adjust the README." });
  assert.equal(fake.prompts.at(-1)?.prompt, "Please adjust the README.");

  const stopped = await runService.stopTask(task.id);
  assert.equal(stopped.status, "needs_attention");
  assert.deepEqual(fake.aborts, ["session-run"]);
  assert.equal(fake.stopped, true);
  assert.equal(runEvents.some((event) => String(JSON.stringify(event)).includes("permission-one")), true);
  assert.deepEqual(events, []);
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

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function waitForStatus(projectService: ProjectService, taskId: string, status: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await projectService.getTask(taskId)).status === status) return;
    await tick();
  }
}
