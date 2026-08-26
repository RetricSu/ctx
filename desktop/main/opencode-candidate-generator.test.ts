import assert from "node:assert/strict";
import test from "node:test";
import { sha256Text } from "../../src/core.js";
import type { OpenCodeServiceEvent, StartOptions } from "./opencode-service.js";
import { OpenCodeService, OpenCodeStructuredOutputError } from "./opencode-service.js";
import { OpenCodeCandidateGenerator } from "./opencode-candidate-generator.js";
import type { OpenCodeModelRef, SourceInventory, TaskRecord } from "../shared/ipc.js";

class FakeOpenCodeForCandidates {
  starts: StartOptions[] = [];
  prompts: Array<{ sessionId: string; prompt: string; schema: Record<string, unknown>; system?: string; model?: OpenCodeModelRef }> = [];
  textPrompts: Array<{ sessionId: string; prompt: string; system?: string; model?: OpenCodeModelRef }> = [];
  stopped = false;
  private listeners = new Set<(event: OpenCodeServiceEvent) => void>();

  constructor(
    private readonly crashInsteadOfCompleting = false,
    private readonly rejectStructuredOutput = false,
    private readonly promptDelayMs = 0,
    private readonly activityEveryMs = 0,
  ) {}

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

  async promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: OpenCodeModelRef,
  ): Promise<unknown> {
    this.prompts.push({ sessionId, prompt, schema, ...(system ? { system } : {}), ...(model ? { model } : {}) });
    if (this.crashInsteadOfCompleting) {
      this.emit({
        kind: "server",
        status: "crashed",
        detail: "OpenCode event stream ended unexpectedly.",
      });
      return new Promise(() => undefined);
    }
    if (this.rejectStructuredOutput) {
      this.emit({
        kind: "error",
        sessionId,
        message: JSON.stringify({
          name: "APIError",
          data: { message: "tool_choice 'required' is incompatible with thinking enabled" },
        }),
      });
      throw new OpenCodeStructuredOutputError("tool_choice required is incompatible with thinking");
    }
    await this.delayWithActivity(sessionId);
    const properties = schema.properties as Record<string, unknown> | undefined;
    if (properties?.opening) {
      return {
        opening: "Let's clarify the recovery boundary.",
        outline: [{ id: "recovery", title: "Recovery", uncertainty: "Ownership is unclear.", why: "It affects durable state." }],
        next: { decision: "ask", topic_id: "recovery", question: "Who owns recovery?", why: "It sets the boundary." },
      };
    }
    if (properties?.next) {
      return {
        next: { decision: "ask", topic_id: "recovery", question: "What must survive restart?", why: "It clarifies recovery." },
      };
    }
    return {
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
    };
  }

  async promptText(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: OpenCodeModelRef,
  ): Promise<string> {
    this.textPrompts.push({ sessionId, prompt, ...(system ? { system } : {}), ...(model ? { model } : {}) });
    if (this.crashInsteadOfCompleting) {
      this.emit({
        kind: "server",
        status: "crashed",
        detail: "OpenCode event stream ended unexpectedly.",
      });
      return new Promise(() => undefined);
    }
    return JSON.stringify({
      candidates: [{
        claim: "Claims must not be auto-verified.",
        why: "The source says so.",
        risk: "Blind verification hides stale context.",
        type: "constraint",
        evidence: {
          path: "AGENTS.md",
          line_start: 2,
          line_end: 2,
          quote: "Never auto-verify claims.",
          file_sha256: sha256Text("# Rules\nNever auto-verify claims.\n"),
        },
      }],
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  private emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private async delayWithActivity(sessionId: string): Promise<void> {
    if (this.promptDelayMs <= 0) return;
    const interval = this.activityEveryMs > 0
      ? setInterval(() => this.emit({ kind: "session-status", sessionId, status: "working" }), this.activityEveryMs)
      : null;
    try {
      await new Promise((resolve) => setTimeout(resolve, this.promptDelayMs));
    } finally {
      if (interval) clearInterval(interval);
    }
  }
}

test("OpenCode candidate generator uses native structured output with a final-text fallback", async () => {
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
    runtimeTarget: {
      runtimeId: "opencode",
      profileId: null,
      model: { providerId: "openai", modelId: "gpt-5" },
      reasoningEffort: null,
    },
    runtimeSelection: { mode: "override", target: { runtimeId: "opencode", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null } },
    ownerAgentId: "agent_generalist",
    workflowRunId: null,
    agentSnapshot: null,
  };
  const inventory: SourceInventory = {
    repoId: task.repoId,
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

  assert.deepEqual(fake.starts, [{ cwd: "/tmp/worktree", mode: "candidate", target: task.runtimeTarget }]);
  assert.equal(fake.prompts[0]?.prompt.includes("file_sha256"), true);
  assert.equal(fake.prompts[0]?.schema.type, "object");
  assert.deepEqual(fake.prompts[0]?.model, { providerId: "openai", modelId: "gpt-5" });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.claim, "Claims must not be auto-verified.");
  assert.equal(fake.stopped, true);

  const fallback = new FakeOpenCodeForCandidates(false, true);
  const fallbackDrafts = await new OpenCodeCandidateGenerator(
    () => fallback as unknown as OpenCodeService,
    1_000,
  ).generate({
    task,
    inventory,
    sources: [{ ...inventory.sources[0]!, content: "# Rules\nNever auto-verify claims.\n" }],
  });
  assert.equal(fallbackDrafts.length, 1);
  assert.equal(fallback.stopped, true);

  const interviewFake = new FakeOpenCodeForCandidates();
  const interviewGenerator = new OpenCodeCandidateGenerator(
    () => interviewFake as unknown as OpenCodeService,
    1_000,
  );
  const interviewInput = {
    task,
    inventory,
    sources: [{ ...inventory.sources[0]!, content: "# Rules\nNever auto-verify claims.\n" }],
    overview: { entries: ["AGENTS.md"], sourceCount: 1, excerptChars: 39, limits: { maxSources: 10, maxExcerptCharsPerSource: 2_400, maxQuestions: 6 } },
  };
  const plan = await interviewGenerator.planInterview(interviewInput);
  assert.equal(plan.outline[0]?.id, "recovery");
  assert.equal(plan.firstQuestion?.question, "Who owns recovery?");
  const step = await interviewGenerator.continueInterview({
    ...interviewInput,
    outline: plan.outline,
    turns: [{ ...plan.firstQuestion!, answer: "The player store." }],
  });
  assert.equal(step.question?.kind, "follow_up");
  assert.equal(step.question?.question, "What must survive restart?");
  assert.equal(interviewFake.starts.length, 1);
  assert.equal(interviewFake.stopped, false);
  assert.doesNotMatch(interviewFake.prompts[1]?.prompt ?? "", /Never auto-verify claims/);
  const interviewDrafts = await interviewGenerator.synthesize({
    ...interviewInput,
    outline: plan.outline,
    turns: [{ ...plan.firstQuestion!, answer: "The player store." }],
  });
  assert.equal(interviewDrafts.length, 1);
  assert.equal(interviewFake.starts.length, 1);
  assert.equal(interviewFake.stopped, true);

  const activeSlowProvider = new FakeOpenCodeForCandidates(false, false, 70, 10);
  const activeSlowDrafts = await new OpenCodeCandidateGenerator(
    () => activeSlowProvider as unknown as OpenCodeService,
    25,
    250,
  ).generate({
    task,
    inventory,
    sources: [{ ...inventory.sources[0]!, content: "# Rules\nNever auto-verify claims.\n" }],
  });
  assert.equal(activeSlowDrafts.length, 1);

  const silentSlowProvider = new FakeOpenCodeForCandidates(false, false, 70);
  await assert.rejects(
    new OpenCodeCandidateGenerator(
      () => silentSlowProvider as unknown as OpenCodeService,
      20,
      250,
    ).generate({
      task,
      inventory,
      sources: [{ ...inventory.sources[0]!, content: "# Rules\nNever auto-verify claims.\n" }],
    }),
    /no provider activity for 20 ms/,
  );
});

test("OpenCode candidate generator sends K2.7 directly through text mode", async () => {
  const fake = new FakeOpenCodeForCandidates(false, true);
  const model = { providerId: "kimi-for-coding", modelId: "k2p7" };
  const generator = new OpenCodeCandidateGenerator(
    () => fake as unknown as OpenCodeService,
    1_000,
  );
  const sourceText = "# Rules\nNever auto-verify claims.\n";
  const task: TaskRecord = {
    id: "task_k27",
    repoId: "repo_one",
    title: "K2.7 project memory",
    checkCommand: "",
    status: "ready_to_run",
    ctxInit: "not_needed",
    branchName: "ctx/task-k27",
    baseHead: "abc123",
    worktreePath: "/tmp/worktree",
    createdAt: "2026-08-23T00:00:00.000Z",
    updatedAt: "2026-08-23T00:00:00.000Z",
    issue: null,
    runtimeTarget: { runtimeId: "opencode", profileId: null, model, reasoningEffort: null },
    runtimeSelection: { mode: "override", target: { runtimeId: "opencode", profileId: null, model, reasoningEffort: null } },
    ownerAgentId: "agent_generalist",
    workflowRunId: null,
    agentSnapshot: null,
  };
  const inventory: SourceInventory = {
    repoId: task.repoId,
    taskId: task.id,
    worktreePath: task.worktreePath,
    inventoryHash: sha256Text(JSON.stringify([{ path: "AGENTS.md", sha256: sha256Text(sourceText) }])),
    previewToken: "preview-k27",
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

  const drafts = await generator.generate({
    task,
    inventory,
    sources: [{ ...inventory.sources[0]!, content: sourceText }],
    runtimeTarget: { runtimeId: "opencode", profileId: null, model, reasoningEffort: null },
  });

  assert.equal(drafts.length, 1);
  assert.equal(fake.prompts.length, 0);
  assert.equal(fake.textPrompts.length, 1);
  assert.deepEqual(fake.textPrompts[0]?.model, model);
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
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: "agent_generalist",
    workflowRunId: null,
    agentSnapshot: null,
  };
  const sourceText = "# Rules\nNever auto-verify claims.\n";
  const inventory: SourceInventory = {
    repoId: task.repoId,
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
