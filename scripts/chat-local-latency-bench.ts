// Real local task preparation/storage/queues and Codex adapter, fake stdio RPC child.
// No Electron, real CLI, provider requests, or personal task database.
// node --import tsx scripts/chat-local-latency-bench.ts > result.jsonl
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { initializeProject } from "../src/core.js";
import { ProjectService } from "../desktop/main/project-service.js";
import { TaskRunService } from "../desktop/main/run-service.js";
import { AgentService } from "../desktop/main/agent-service.js";
import { WorkflowService } from "../desktop/main/workflow-service.js";
import { RunEventStore } from "../desktop/main/run-event-store.js";
import { CodexCliService } from "../desktop/main/codex-cli-service.js";
import type { AgentRuntimeFactory } from "../desktop/main/agent-runtime.js";
import type { RuntimeTarget } from "../desktop/shared/ipc.js";

interface Sample {
  scenario: string; round: number; submitted: number; sent?: number; received?: number; broadcast?: number;
  phases: Array<{ name: string; ms: number }>;
}
let current: Sample | null = null;
// Benchmark-only wrappers; nested timings are inclusive and must not be added together.
function trace(prototype: object, names: string[], prefix: string) {
  const methods = prototype as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const name of names) {
    const original = methods[name]!;
    assert.equal(typeof original, "function", `${prefix}.${name}`);
    methods[name] = async function (...args) {
      const sample = current;
      const start = performance.now();
      try { return await original.apply(this, args); }
      finally { if (sample && !sample.broadcast) sample.phases.push({ name: `${prefix}.${name}`, ms: performance.now() - start }); }
    };
  }
}
trace(ProjectService.prototype, ["rebaseTaskWorktree", "getWorktreeFingerprint", "getTaskBriefing", "buildTaskBriefing", "captureDeliverySnapshot"], "project");
trace(AgentService.prototype, ["prepareTaskRun", "prepareAgentRun", "prepareDeskRun"], "agent");
trace(WorkflowService.prototype, ["createAgentRun", "updateAgentRun"], "workflow");
trace(RunEventStore.prototype, ["append"], "events");
trace(TaskRunService.prototype, ["attachToolSession"], "tools");
trace(CodexCliService.prototype, ["start", "createSession"], "runtime");

const root = mkdtempSync(path.join(os.tmpdir(), "ctx-chat-local-bench-"));
const repo = path.join(root, "repo");
const binary = path.join(root, "fake-codex.cjs");
execFileSync("git", ["init", "-q", repo]);
writeFileSync(path.join(repo, "README.md"), "# Synthetic chat latency repository\n");
initializeProject(repo);
execFileSync("git", ["-C", repo, "add", "."]);
execFileSync("git", ["-C", repo, "-c", "user.name=bench", "-c", "user.email=bench@example.invalid", "commit", "-qm", "fixture"]);
writeFileSync(binary, `#!/usr/bin/env node
const readline = require("node:readline");
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
let turn = 0;
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id == null) return;
  const result = msg.method === "thread/start" ? { thread: { id: "bench-thread" } }
    : msg.method === "turn/start" ? { turn: { id: "turn-" + (++turn) } } : {};
  send({ id: msg.id, result });
  if (msg.method === "turn/start") setImmediate(() => {
    const params = { threadId: "bench-thread", turnId: result.turn.id };
    send({ method: "item/agentMessage/delta", params: { ...params, delta: "Local benchmark reply." } });
    send({ method: "turn/completed", params: { ...params, turn: { id: result.turn.id, status: "completed" } } });
  });
});
`);
chmodSync(binary, 0o755);
const target: RuntimeTarget = { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null };
const installation = { installed: true, compatible: true, expectedVersion: "0.0.0", binaryPath: binary, version: "99.0.0", issue: null };
const factory: AgentRuntimeFactory = {
  inspectAll: async () => ({ runtimes: [{ ...installation, id: "codex", label: "Fake Codex", profiles: [], supportsConversationResume: true }] }),
  createService: () => {
    const service = new CodexCliService({ binaryPath: binary, requestTimeoutMs: 5_000 });
    const start = service.start.bind(service);
    service.start = (options) => start({ ...options, installation });
    const wire = service as unknown as { write(message: Record<string, unknown>): void };
    const write = wire.write.bind(service);
    wire.write = (message) => {
      write(message);
      if (message.method === "turn/start" && current && current.sent === undefined) current.sent = performance.now();
    };
    service.subscribe((event) => {
      if (event.kind === "text" && current && current.received === undefined) current.received = performance.now();
    });
    return service;
  },
  supportsConversationResume: () => true,
};
const projects = new ProjectService({ stateRoot: path.join(root, "state") });
const workflow = new WorkflowService(projects.getStateStore());
const runs = new TaskRunService(projects, factory, undefined, workflow);
runs.subscribe((event) => {
  if (event.kind === "text" && current && current.broadcast === undefined) current.broadcast = performance.now();
});
async function waitFor(predicate: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 30_000;
  while (!await predicate()) {
    if (performance.now() > deadline) throw new Error("Benchmark did not settle");
    await delay(2);
  }
}
async function measure(scenario: string, round: number, action: () => Promise<unknown>) {
  const sample: Sample = { scenario, round, submitted: performance.now(), phases: [] };
  current = sample;
  await action();
  await waitFor(() => sample.broadcast !== undefined);
  current = null;
  assert.ok(sample.sent !== undefined && sample.received !== undefined && sample.broadcast !== undefined);
  console.log(JSON.stringify({ scenario, round, warmup: round < 0,
    beforeSendMs: sample.sent - sample.submitted,
    receiveToBroadcastMs: sample.broadcast - sample.received,
    phases: sample.phases,
  }));
}
console.log(JSON.stringify({ probe: "environment", revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version, platform: process.platform, arch: process.arch,
  boundary: "service entry to queued turn/start; runtime text callback to persisted broadcast; fake stdio peer" }));
try {
  const preflight = await projects.selectRepository(repo);
  // Setup/creation is outside timing: these samples model Send/Start on an existing Todo.
  for (let round = -1; round < 5; round++) {
    const task = await projects.createTask({ repoId: preflight.repoId, title: `Main ${round}`, checkCommand: "" });
    await projects.setTaskRuntimeSelection(task.id, { mode: "override", target });
    let runId = "";
    await measure("main-cold", round, async () => { runId = (await runs.runTask(task.id)).runId!; });
    await waitFor(async () => (await workflow.getAgentRun(runId)).status === "idle");
    await delay(5); // Outside timing: let the post-turn delivery handler finish.
    if (round === 0) {
      for (let followup = -1; followup < 10; followup++) {
        await measure("main-warm", followup, () => runs.sendFollowup({ taskId: task.id, message: "Continue." }));
        await waitFor(async () => (await workflow.getAgentRun(runId)).status === "idle");
        await delay(5);
      }
    }
    await runs.stopTask(task.id);
  }
  for (let round = -1; round < 5; round++) {
    let runId = "";
    await measure("manager-cold", round, async () => {
      runId = (await runs.sendManagerDesk({ repoId: preflight.repoId, message: "Hello.", runtimeTarget: target })).id;
    });
    await waitFor(async () => (await workflow.getAgentRun(runId)).status === "idle");
    await delay(5);
    if (round === 0) {
      for (let followup = -1; followup < 10; followup++) {
        await measure("manager-warm", followup, () => runs.sendManagerDesk({ repoId: preflight.repoId, message: "Continue." }));
        await waitFor(async () => (await workflow.getAgentRun(runId)).status === "idle");
        await delay(5);
      }
    }
    await runs.releaseManagerDesk(preflight.repoId);
  }
} finally {
  await runs.shutdown();
  rmSync(root, { recursive: true, force: true });
}
