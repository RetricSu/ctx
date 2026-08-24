import assert from "node:assert/strict";
import test from "node:test";
import { sha256Text } from "../../src/core.js";
import type { OpenCodeServiceEvent, StartOptions } from "./opencode-service.js";
import { OpenCodeService } from "./opencode-service.js";
import { OpenCodeCandidateGenerator } from "./opencode-candidate-generator.js";
import type { SourceInventory, TaskRecord } from "../shared/ipc.js";

class FakeOpenCodeForCandidates {
  starts: StartOptions[] = [];
  prompts: Array<{ sessionId: string; prompt: string; system?: string }> = [];
  stopped = false;
  private listeners = new Set<(event: OpenCodeServiceEvent) => void>();

  constructor(private readonly crashInsteadOfCompleting = false) {}

  subscribe(listener: (event: OpenCodeServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(options: StartOptions): Promise<void> {
    this.starts.push(options);
  }

  async createSession(): Promise<string> {
    return "session-candidate";
  }

  async prompt(sessionId: string, prompt: string, system?: string): Promise<void> {
    this.prompts.push({ sessionId, prompt, ...(system ? { system } : {}) });
    if (this.crashInsteadOfCompleting) {
      this.emit({
        kind: "server",
        status: "crashed",
        detail: "OpenCode event stream ended unexpectedly.",
      });
      return;
    }
    const output = JSON.stringify({
      candidates: [{
        claim: "Claims must not be auto-verified.",
        why: "The source says so.",
        risk: "Blind verification hides stale context.",
        type: "constraint",
        policy: "advisory",
        evidence: {
          path: "AGENTS.md",
          line_start: 2,
          line_end: 2,
          quote: "Never auto-verify claims.",
          file_sha256: sha256Text("# Rules\nNever auto-verify claims.\n"),
        },
      }],
    });
    this.emit({ kind: "text", sessionId, text: output, delta: output });
    this.emit({ kind: "idle", sessionId });
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  private emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

test("OpenCode candidate generator runs in candidate mode and parses strict JSON", async () => {
  const fake = new FakeOpenCodeForCandidates();
  const generator = new OpenCodeCandidateGenerator(() => fake as unknown as OpenCodeService, 1_000);
  const task: TaskRecord = {
    id: "task_one",
    repoId: "repo_one",
    title: "Auto verification task",
    checkCommand: "",
    status: "ready_to_run",
    ctxInit: "not_needed",
    branchName: "ctx/task-one",
    baseHead: "abc123",
    worktreePath: "/tmp/worktree",
    createdAt: "2026-08-23T00:00:00.000Z",
    updatedAt: "2026-08-23T00:00:00.000Z",
    issue: null,
  };
  const inventory: SourceInventory = {
    taskId: task.id,
    worktreePath: task.worktreePath,
    inventoryHash: sha256Text(JSON.stringify([{ path: "AGENTS.md", sha256: sha256Text("# Rules\nNever auto-verify claims.\n") }])),
    previewToken: "preview-one",
    sources: [{
      path: "AGENTS.md",
      kind: "agent_rules",
      reason: "rules",
      bytes: 40,
      lineCount: 2,
      sha256: sha256Text("# Rules\nNever auto-verify claims.\n"),
      excerpt: "# Rules\nNever auto-verify claims.\n",
      excerptTruncated: false,
    }],
  };

  const drafts = await generator.generate({
    task,
    inventory,
    sources: [{ ...inventory.sources[0]!, content: "# Rules\nNever auto-verify claims.\n" }],
  });

  assert.deepEqual(fake.starts, [{ cwd: "/tmp/worktree", mode: "candidate" }]);
  assert.equal(fake.prompts[0]?.prompt.includes("file_sha256"), true);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.claim, "Claims must not be auto-verified.");
  assert.equal(fake.stopped, true);
});

test("OpenCode candidate generator fails immediately when its server crashes", async () => {
  const fake = new FakeOpenCodeForCandidates(true);
  const generator = new OpenCodeCandidateGenerator(
    () => fake as unknown as OpenCodeService,
    60_000,
  );
  const task: TaskRecord = {
    id: "task_crash",
    repoId: "repo_one",
    title: "Candidate crash",
    checkCommand: "",
    status: "ready_to_run",
    ctxInit: "not_needed",
    branchName: "ctx/task-crash",
    baseHead: "abc123",
    worktreePath: "/tmp/worktree",
    createdAt: "2026-08-23T00:00:00.000Z",
    updatedAt: "2026-08-23T00:00:00.000Z",
    issue: null,
  };
  const sourceText = "# Rules\nNever auto-verify claims.\n";
  const inventory: SourceInventory = {
    taskId: task.id,
    worktreePath: task.worktreePath,
    inventoryHash: sha256Text(JSON.stringify([{ path: "AGENTS.md", sha256: sha256Text(sourceText) }])),
    previewToken: "preview-crash",
    sources: [{
      path: "AGENTS.md",
      kind: "agent_rules",
      reason: "rules",
      bytes: Buffer.byteLength(sourceText),
      lineCount: 2,
      sha256: sha256Text(sourceText),
      excerpt: sourceText,
      excerptTruncated: false,
    }],
  };

  await assert.rejects(
    generator.generate({
      task,
      inventory,
      sources: [{ ...inventory.sources[0]!, content: sourceText }],
    }),
    /event stream ended unexpectedly/,
  );
  assert.equal(fake.stopped, true);
});
