import { randomBytes } from "node:crypto";
import type {
  AgentRun,
  AgentRunStatus,
  AgentStepDefinition,
  HandoffArtifact,
  SaveWorkflowInput,
  TaskRecord,
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowRun,
  WorkflowStepDefinition,
} from "../shared/ipc.js";
import type { PreparedAgentRun } from "./agent-service.js";
import { DesktopStateStore } from "./desktop-state-store.js";

export const BUILTIN_PROTECTED_WORKFLOW_ID = "workflow_protected_delivery";

export interface WorkflowServiceOptions {
  now?: () => Date;
  idGenerator?: () => string;
}

export interface CreateAgentRunInput {
  taskId: string;
  workflowRunId: string | null;
  stepId: string | null;
  purpose: AgentRun["purpose"];
  prepared: PreparedAgentRun;
  inputFingerprint: string;
  inputArtifactIds?: string[];
  attempt?: number;
}

export class WorkflowService {
  private readonly now: () => Date;
  private readonly idGenerator: () => string;
  private readonly listeners = new Set<(event: WorkflowEvent) => void>();

  constructor(private readonly store: DesktopStateStore, options: WorkflowServiceOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.idGenerator = options.idGenerator ?? (() => randomBytes(6).toString("hex"));
  }

  subscribe(listener: (event: WorkflowEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async ensureBuiltInWorkflow(): Promise<WorkflowDefinition> {
    const existing = (await this.store.read()).workflows[BUILTIN_PROTECTED_WORKFLOW_ID];
    if (existing) return existing;
    return this.store.update((state) => {
      const current = state.workflows[BUILTIN_PROTECTED_WORKFLOW_ID];
      if (current) return structuredClone(current);
      const definition = builtInProtectedWorkflow(this.isoNow());
      validateWorkflowDefinition(definition, state.agents);
      state.workflows[definition.id] = definition;
      if (state.preferences.defaultWorkflowId === null) state.preferences.defaultWorkflowId = definition.id;
      return structuredClone(definition);
    });
  }

  async listWorkflows(): Promise<WorkflowDefinition[]> {
    await this.ensureBuiltInWorkflow();
    const state = await this.store.read();
    return Object.values(state.workflows)
      .sort((left, right) => left.status.localeCompare(right.status) || left.createdAt.localeCompare(right.createdAt));
  }

  async saveWorkflow(input: SaveWorkflowInput): Promise<WorkflowDefinition> {
    return this.store.update((state) => {
      const current = input.id ? state.workflows[input.id] : null;
      if (input.id && !current) throw new Error(`Unknown workflow: ${input.id}`);
      const now = this.isoNow();
      const id = current?.id ?? this.uniqueId("workflow", state.workflows);
      const definition: WorkflowDefinition = {
        id,
        name: bounded(input.name, "Workflow name", 100, true),
        description: bounded(input.description, "Workflow description", 800, false),
        version: (current?.version ?? 0) + 1,
        status: current?.status ?? "active",
        trigger: input.trigger,
        steps: structuredClone(input.steps),
        maxTransitions: input.maxTransitions,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      };
      validateWorkflowDefinition(definition, state.agents);
      state.workflows[id] = definition;
      return structuredClone(definition);
    });
  }

  async archiveWorkflow(id: string): Promise<WorkflowDefinition> {
    return this.store.update((state) => {
      const current = state.workflows[id];
      if (!current) throw new Error(`Unknown workflow: ${id}`);
      const updated = { ...current, status: "archived" as const, updatedAt: this.isoNow() };
      state.workflows[id] = updated;
      if (state.preferences.defaultWorkflowId === id) state.preferences.defaultWorkflowId = null;
      return structuredClone(updated);
    });
  }

  async startWorkflow(taskId: string, workflowId: string): Promise<WorkflowRun> {
    const run = await this.store.update((state) => {
      const task = state.tasks[taskId];
      if (!task) throw new Error(`Unknown task: ${taskId}`);
      if (task.workflowRunId) {
        const active = state.workflowRuns[task.workflowRunId];
        if (active && !["completed", "cancelled"].includes(active.status)) {
          throw new Error("Task already has an active workflow run.");
        }
      }
      if (["accepted", "abandoned"].includes(task.status)) throw new Error(`Task is ${task.status}.`);
      const definition = state.workflows[workflowId];
      if (!definition || definition.status !== "active") throw new Error(`Workflow must be active: ${workflowId}`);
      validateWorkflowDefinition(definition, state.agents);
      const now = this.isoNow();
      const workflowRun: WorkflowRun = {
        id: this.uniqueId("workflow_run", state.workflowRuns),
        taskId,
        definitionId: definition.id,
        definitionVersion: definition.version,
        definitionSnapshot: {
          name: definition.name,
          trigger: definition.trigger,
          steps: structuredClone(definition.steps),
          maxTransitions: definition.maxTransitions,
        },
        status: "pending",
        currentStepIndex: 0,
        transitionCount: 0,
        startedAt: now,
        updatedAt: now,
        completedAt: null,
        issue: null,
      };
      state.workflowRuns[workflowRun.id] = workflowRun;
      state.tasks[taskId] = { ...task, workflowRunId: workflowRun.id, status: "running", issue: null, updatedAt: now };
      return structuredClone(workflowRun);
    });
    this.emit({ kind: "workflow-run", taskId, workflowRun: run });
    return run;
  }

  async listTaskAgentRuns(taskId: string): Promise<AgentRun[]> {
    const state = await this.store.read();
    if (!state.tasks[taskId]) throw new Error(`Unknown task: ${taskId}`);
    return Object.values(state.agentRuns)
      .filter((run) => run.taskId === taskId)
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt) || left.id.localeCompare(right.id));
  }

  async getTaskWorkflowRun(taskId: string): Promise<WorkflowRun | null> {
    const state = await this.store.read();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    return task.workflowRunId ? structuredClone(state.workflowRuns[task.workflowRunId] ?? null) : null;
  }

  async getWorkflowRun(id: string): Promise<WorkflowRun> {
    const run = (await this.store.read()).workflowRuns[id];
    if (!run) throw new Error(`Unknown workflow run: ${id}`);
    return run;
  }

  async getAgentRun(id: string): Promise<AgentRun> {
    const run = (await this.store.read()).agentRuns[id];
    if (!run) throw new Error(`Unknown Agent Run: ${id}`);
    return run;
  }

  async latestHandoff(taskId: string, toAgentId?: string): Promise<HandoffArtifact | null> {
    const state = await this.store.read();
    return Object.values(state.handoffs)
      .filter((handoff) => handoff.taskId === taskId && (!toAgentId || handoff.toAgentId === toAgentId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id))[0] ?? null;
  }

  async createAgentRun(input: CreateAgentRunInput): Promise<AgentRun> {
    const run = await this.store.update((state) => {
      const task = state.tasks[input.taskId];
      if (!task) throw new Error(`Unknown task: ${input.taskId}`);
      if (input.workflowRunId && !state.workflowRuns[input.workflowRunId]) {
        throw new Error(`Unknown workflow run: ${input.workflowRunId}`);
      }
      const existingAttempts = Object.values(state.agentRuns).filter((candidate) =>
        candidate.workflowRunId === input.workflowRunId
        && candidate.taskId === input.taskId
        && candidate.stepId === input.stepId);
      const attempt = input.attempt ?? existingAttempts.length + 1;
      const now = this.isoNow();
      const agentRun: AgentRun = {
        id: this.uniqueId("agent_run", state.agentRuns),
        taskId: input.taskId,
        workflowRunId: input.workflowRunId,
        stepId: input.stepId,
        attempt,
        purpose: input.purpose,
        agent: structuredClone(input.prepared.snapshot),
        runtimeTarget: structuredClone(input.prepared.runtimeTarget),
        effectiveAccessMode: input.prepared.effectiveAccessMode,
        status: "pending",
        sessionId: null,
        baseHead: task.baseHead,
        inputFingerprint: input.inputFingerprint,
        outputFingerprint: null,
        inputArtifactIds: [...(input.inputArtifactIds ?? [])],
        outputArtifactIds: [],
        startedAt: null,
        updatedAt: now,
        completedAt: null,
        issue: null,
      };
      state.agentRuns[agentRun.id] = agentRun;
      state.tasks[task.id] = aggregateTaskRecord(task, state.workflowRuns[input.workflowRunId ?? ""] ?? null, [
        ...Object.values(state.agentRuns).filter((candidate) => candidate.taskId === task.id && candidate.id !== agentRun.id),
        agentRun,
      ], now);
      return structuredClone(agentRun);
    });
    this.emit({ kind: "agent-run", taskId: run.taskId, agentRun: run });
    return run;
  }

  async createHandoffRun(
    artifact: Omit<HandoffArtifact, "id" | "createdAt">,
    input: Omit<CreateAgentRunInput, "inputArtifactIds">,
  ): Promise<{ handoff: HandoffArtifact; run: AgentRun }> {
    const result = await this.store.update((state) => {
      const task = state.tasks[input.taskId];
      if (!task) throw new Error(`Unknown task: ${input.taskId}`);
      const now = this.isoNow();
      const handoff: HandoffArtifact = {
        ...structuredClone(artifact),
        id: this.uniqueId("handoff", state.handoffs),
        createdAt: now,
      };
      const agentRun: AgentRun = {
        id: this.uniqueId("agent_run", state.agentRuns),
        taskId: input.taskId,
        workflowRunId: input.workflowRunId,
        stepId: input.stepId,
        attempt: input.attempt ?? 1,
        purpose: input.purpose,
        agent: structuredClone(input.prepared.snapshot),
        runtimeTarget: structuredClone(input.prepared.runtimeTarget),
        effectiveAccessMode: input.prepared.effectiveAccessMode,
        status: "pending",
        sessionId: null,
        baseHead: task.baseHead,
        inputFingerprint: input.inputFingerprint,
        outputFingerprint: null,
        inputArtifactIds: [handoff.id],
        outputArtifactIds: [],
        startedAt: null,
        updatedAt: now,
        completedAt: null,
        issue: null,
      };
      state.handoffs[handoff.id] = handoff;
      state.agentRuns[agentRun.id] = agentRun;
      state.tasks[task.id] = {
        ...task,
        ownerAgentId: input.prepared.agent.id,
        status: "running",
        issue: null,
        updatedAt: now,
      };
      return { handoff: structuredClone(handoff), run: structuredClone(agentRun) };
    });
    this.emit({ kind: "handoff", taskId: input.taskId, handoff: result.handoff });
    this.emit({ kind: "agent-run", taskId: input.taskId, agentRun: result.run });
    return result;
  }

  async saveHandoff(artifact: Omit<HandoffArtifact, "id" | "createdAt">): Promise<HandoffArtifact> {
    const handoff = await this.store.update((state) => {
      if (!state.tasks[artifact.taskId]) throw new Error(`Unknown task: ${artifact.taskId}`);
      const saved: HandoffArtifact = {
        ...structuredClone(artifact),
        id: this.uniqueId("handoff", state.handoffs),
        createdAt: this.isoNow(),
      };
      state.handoffs[saved.id] = saved;
      return structuredClone(saved);
    });
    this.emit({ kind: "handoff", taskId: handoff.taskId, handoff });
    return handoff;
  }

  async updateAgentRun(
    id: string,
    patch: Partial<Pick<AgentRun, "status" | "sessionId" | "outputFingerprint" | "outputArtifactIds" | "startedAt" | "completedAt" | "issue">>,
  ): Promise<AgentRun> {
    const run = await this.store.update((state) => {
      const current = state.agentRuns[id];
      if (!current) throw new Error(`Unknown Agent Run: ${id}`);
      const now = this.isoNow();
      const updated: AgentRun = { ...current, ...structuredClone(patch), updatedAt: now };
      state.agentRuns[id] = updated;
      const task = state.tasks[current.taskId];
      if (task) {
        const workflow = current.workflowRunId ? state.workflowRuns[current.workflowRunId] ?? null : null;
        state.tasks[task.id] = aggregateTaskRecord(task, workflow, Object.values(state.agentRuns).filter((candidate) => candidate.taskId === task.id), now);
      }
      return structuredClone(updated);
    });
    this.emit({ kind: "agent-run", taskId: run.taskId, agentRun: run });
    return run;
  }

  async advanceWorkflowStep(workflowRunId: string, stepId: string): Promise<WorkflowRun> {
    const run = await this.store.update((state) => {
      const current = state.workflowRuns[workflowRunId];
      if (!current) throw new Error(`Unknown workflow run: ${workflowRunId}`);
      const step = current.definitionSnapshot.steps[current.currentStepIndex];
      if (!step || step.id !== stepId) throw new Error(`Workflow is not waiting on step ${stepId}.`);
      const transitions = current.transitionCount + 1;
      if (transitions > current.definitionSnapshot.maxTransitions) {
        const stopped = { ...current, status: "needs_attention" as const, transitionCount: transitions, issue: "Workflow transition limit was exceeded.", updatedAt: this.isoNow() };
        state.workflowRuns[workflowRunId] = stopped;
        syncWorkflowTask(state, stopped, this.isoNow());
        return structuredClone(stopped);
      }
      const nextIndex = current.currentStepIndex + 1;
      const completed = nextIndex >= current.definitionSnapshot.steps.length;
      const now = this.isoNow();
      const updated: WorkflowRun = {
        ...current,
        status: completed ? "completed" : "running",
        currentStepIndex: nextIndex,
        transitionCount: transitions,
        updatedAt: now,
        completedAt: completed ? now : null,
        issue: null,
      };
      state.workflowRuns[workflowRunId] = updated;
      syncWorkflowTask(state, updated, now);
      return structuredClone(updated);
    });
    this.emit({ kind: "workflow-run", taskId: run.taskId, workflowRun: run });
    return run;
  }

  async setWorkflowStatus(id: string, status: WorkflowRun["status"], issue: string | null = null): Promise<WorkflowRun> {
    const run = await this.store.update((state) => {
      const current = state.workflowRuns[id];
      if (!current) throw new Error(`Unknown workflow run: ${id}`);
      const now = this.isoNow();
      const updated: WorkflowRun = {
        ...current,
        status,
        issue,
        updatedAt: now,
        completedAt: status === "completed" || status === "cancelled" ? now : current.completedAt,
      };
      state.workflowRuns[id] = updated;
      syncWorkflowTask(state, updated, now);
      return structuredClone(updated);
    });
    this.emit({ kind: "workflow-run", taskId: run.taskId, workflowRun: run });
    return run;
  }

  async returnWorkflowToStep(id: string, targetStepId: string): Promise<WorkflowRun> {
    const run = await this.store.update((state) => {
      const current = state.workflowRuns[id];
      if (!current) throw new Error(`Unknown workflow run: ${id}`);
      const targetIndex = current.definitionSnapshot.steps.findIndex((step) => step.id === targetStepId && step.kind === "agent");
      if (targetIndex < 0 || targetIndex >= current.currentStepIndex) throw new Error("Retry target must be an earlier Agent step.");
      const target = current.definitionSnapshot.steps[targetIndex] as AgentStepDefinition;
      const attempts = Object.values(state.agentRuns).filter((run) => run.workflowRunId === id && run.stepId === target.id).length;
      if (attempts >= target.maxAttempts) throw new Error(`${target.label} reached its retry limit.`);
      const transitions = current.transitionCount + 1;
      if (transitions > current.definitionSnapshot.maxTransitions) throw new Error("Workflow transition limit was exceeded.");
      const now = this.isoNow();
      const updated: WorkflowRun = {
        ...current,
        status: "running",
        currentStepIndex: targetIndex,
        transitionCount: transitions,
        updatedAt: now,
        issue: null,
      };
      state.workflowRuns[id] = updated;
      syncWorkflowTask(state, updated, now);
      return structuredClone(updated);
    });
    this.emit({ kind: "workflow-run", taskId: run.taskId, workflowRun: run });
    return run;
  }

  async refreshStaleness(taskId: string, currentFingerprint: string): Promise<AgentRun[]> {
    const changed = await this.store.update((state) => {
      const stale: AgentRun[] = [];
      const now = this.isoNow();
      for (const run of Object.values(state.agentRuns)) {
        if (run.taskId !== taskId || !["review", "test"].includes(run.purpose) || run.status !== "completed") continue;
        if (run.inputFingerprint === currentFingerprint) continue;
        const updated: AgentRun = { ...run, status: "stale", issue: "Worktree changed after this run inspected its input.", updatedAt: now };
        state.agentRuns[run.id] = updated;
        stale.push(structuredClone(updated));
      }
      return stale;
    });
    for (const run of changed) this.emit({ kind: "agent-run", taskId, agentRun: run });
    return changed;
  }

  async recoverInterruptedRuns(): Promise<{ agentRuns: AgentRun[]; workflowRuns: WorkflowRun[] }> {
    return this.store.update((state) => {
      const now = this.isoNow();
      const agentRuns: AgentRun[] = [];
      const workflowIds = new Set<string>();
      for (const run of Object.values(state.agentRuns)) {
        if (!["starting", "running", "needs_permission", "needs_input", "checking"].includes(run.status)) continue;
        const updated: AgentRun = {
          ...run,
          status: "needs_attention",
          issue: "App restarted while this Agent Run was active. Inspect evidence and retry as a new attempt.",
          completedAt: now,
          updatedAt: now,
        };
        state.agentRuns[run.id] = updated;
        agentRuns.push(structuredClone(updated));
        if (run.workflowRunId) workflowIds.add(run.workflowRunId);
      }
      const workflowRuns: WorkflowRun[] = [];
      for (const id of workflowIds) {
        const run = state.workflowRuns[id];
        if (!run || run.status === "waiting_human") continue;
        const updated: WorkflowRun = {
          ...run,
          status: "needs_attention",
          issue: "App restarted during an Agent stage. The workflow did not advance.",
          updatedAt: now,
        };
        state.workflowRuns[id] = updated;
        workflowRuns.push(structuredClone(updated));
      }
      for (const task of Object.values(state.tasks)) {
        const relevant = agentRuns.some((run) => run.taskId === task.id);
        if (relevant) state.tasks[task.id] = { ...task, status: "needs_attention", issue: "App restarted during an Agent Run. Inspect before retrying.", updatedAt: now };
      }
      return { agentRuns, workflowRuns };
    });
  }

  private uniqueId(prefix: string, records: Record<string, unknown>): string {
    let id = `${prefix}_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    while (records[id]) id = `${prefix}_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    return id;
  }

  private isoNow(): string {
    return this.now().toISOString();
  }

  private emit(event: WorkflowEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export function validateWorkflowDefinition(
  workflow: WorkflowDefinition,
  agents: Record<string, { status: "active" | "archived" }>,
): void {
  bounded(workflow.name, "Workflow name", 100, true);
  bounded(workflow.description, "Workflow description", 800, false);
  if (workflow.trigger !== "manual" && workflow.trigger !== "task_implementation_complete") throw new Error("Workflow trigger is invalid.");
  if (workflow.steps.length === 0 || workflow.steps.length > 24) throw new Error("Workflow must contain 1 to 24 linear steps.");
  if (!Number.isInteger(workflow.maxTransitions) || workflow.maxTransitions < workflow.steps.length || workflow.maxTransitions > 64) {
    throw new Error("Workflow maxTransitions must cover its steps and be no greater than 64.");
  }
  const ids = new Set<string>();
  for (const step of workflow.steps) {
    if (!/^[a-zA-Z0-9_-]+$/.test(step.id) || ids.has(step.id)) throw new Error(`Workflow step id is invalid or duplicated: ${step.id}`);
    ids.add(step.id);
    bounded(step.label, "Workflow step label", 100, true);
    if (step.kind === "agent") {
      if (!["implement", "review", "test", "custom"].includes(step.purpose)) throw new Error(`Invalid Agent step purpose: ${step.id}`);
      if (!agents[step.agentId] || agents[step.agentId]?.status !== "active") throw new Error(`Workflow Agent must be active: ${step.agentId}`);
      if (!Number.isInteger(step.maxAttempts) || step.maxAttempts < 1 || step.maxAttempts > 3) throw new Error(`Agent step maxAttempts must be 1 to 3: ${step.id}`);
      bounded(step.instructions, "Workflow step instructions", 4_000, false);
      continue;
    }
    if (step.kind === "system") {
      if (!["build_ctx_briefing", "capture_delivery_snapshot", "run_project_checks"].includes(step.action)) throw new Error(`Invalid system workflow action: ${step.id}`);
      continue;
    }
    if (step.kind === "human_gate") {
      if (!["approve_handoff", "resolve_ctx", "accept_delivery"].includes(step.action)) throw new Error(`Invalid human gate action: ${step.id}`);
      continue;
    }
    throw new Error(`Unknown workflow step kind: ${(step as { id: string }).id}`);
  }

  const positions = {
    briefing: findStep(workflow.steps, (step) => step.kind === "system" && step.action === "build_ctx_briefing"),
    implement: findStep(workflow.steps, (step) => step.kind === "agent" && step.purpose === "implement"),
    snapshot: findStep(workflow.steps, (step) => step.kind === "system" && step.action === "capture_delivery_snapshot"),
    review: findStep(workflow.steps, (step) => step.kind === "agent" && step.purpose === "review"),
    checks: findStep(workflow.steps, (step) => step.kind === "system" && step.action === "run_project_checks"),
    test: findStep(workflow.steps, (step) => step.kind === "agent" && step.purpose === "test"),
    resolve: findStep(workflow.steps, (step) => step.kind === "human_gate" && step.action === "resolve_ctx"),
    accept: findStep(workflow.steps, (step) => step.kind === "human_gate" && step.action === "accept_delivery"),
  };
  const ordered = [positions.briefing, positions.implement, positions.snapshot, positions.review, positions.checks, positions.test, positions.resolve, positions.accept];
  if (ordered.some((position) => position < 0) || ordered.some((position, index) => index > 0 && position <= ordered[index - 1]!)) {
    throw new Error("Protected workflows must keep briefing → implementation → snapshot → review → checks → QA → Context gate → delivery gate in order.");
  }
  if (positions.accept !== workflow.steps.length - 1) throw new Error("The human delivery gate must be the final workflow step.");
}

export function aggregateTaskStatus(
  task: TaskRecord,
  workflow: WorkflowRun | null,
  runs: AgentRun[],
): Pick<TaskRecord, "status" | "issue"> {
  if (task.status === "accepted" || task.status === "abandoned") return { status: task.status, issue: task.issue };
  const latest = [...runs].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
  if (latest?.status === "needs_permission") return { status: "needs_permission", issue: latest.issue };
  if (latest?.status === "needs_input") return { status: "needs_input", issue: latest.issue };
  if (latest && ["pending", "starting", "running"].includes(latest.status)) return { status: "running", issue: null };
  if (latest?.status === "checking") return { status: "checking", issue: null };
  if (workflow?.status === "waiting_human") return { status: "delivery_review", issue: workflow.issue };
  if (workflow?.status === "needs_attention" || latest?.status === "needs_attention" || latest?.status === "failed" || latest?.status === "stopped") {
    return { status: "needs_attention", issue: workflow?.issue ?? latest?.issue ?? "Agent Run needs attention." };
  }
  if (workflow?.status === "completed") return { status: "delivery_review", issue: null };
  if (latest?.status === "completed" || latest?.status === "idle" || latest?.status === "stale") return { status: "delivery_review", issue: latest.issue };
  return { status: task.status, issue: task.issue };
}

function aggregateTaskRecord(task: TaskRecord, workflow: WorkflowRun | null, runs: AgentRun[], now: string): TaskRecord {
  return { ...task, ...aggregateTaskStatus(task, workflow, runs), updatedAt: now };
}

function syncWorkflowTask(
  state: { tasks: Record<string, TaskRecord>; agentRuns: Record<string, AgentRun> },
  workflow: WorkflowRun,
  now: string,
): void {
  const task = state.tasks[workflow.taskId];
  if (!task) return;
  state.tasks[task.id] = aggregateTaskRecord(
    task,
    workflow,
    Object.values(state.agentRuns).filter((run) => run.taskId === task.id),
    now,
  );
}

function builtInProtectedWorkflow(now: string): WorkflowDefinition {
  return {
    id: BUILTIN_PROTECTED_WORKFLOW_ID,
    name: "Protected delivery",
    description: "Builder implementation, independent review, trusted checks, QA interpretation, and explicit Context and delivery gates.",
    version: 1,
    status: "active",
    trigger: "manual",
    maxTransitions: 24,
    steps: [
      { id: "ctx_briefing", kind: "system", label: "Build Context briefing", action: "build_ctx_briefing" },
      { id: "builder", kind: "agent", label: "Builder implementation", purpose: "implement", agentId: "agent_builder", runtimeOverride: null, instructions: "Implement the task against the accepted Context briefing and current worktree.", maxAttempts: 3 },
      { id: "capture", kind: "system", label: "Capture exact change", action: "capture_delivery_snapshot" },
      { id: "reviewer", kind: "agent", label: "Independent review", purpose: "review", agentId: "agent_reviewer", runtimeOverride: null, instructions: "Review the exact captured diff and impacted claims. Return prioritized findings without modifying files.", maxAttempts: 2 },
      { id: "checks", kind: "system", label: "Run project checks", action: "run_project_checks" },
      { id: "qa", kind: "agent", label: "QA interpretation", purpose: "test", agentId: "agent_qa", runtimeOverride: null, instructions: "Interpret the trusted check result and exact snapshot. Report failures and gaps without modifying files.", maxAttempts: 2 },
      { id: "ctx_gate", kind: "human_gate", label: "Resolve Context impacts", action: "resolve_ctx" },
      { id: "delivery_gate", kind: "human_gate", label: "Accept delivery", action: "accept_delivery" },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function bounded(value: string, label: string, limit: number, required: boolean): string {
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  const normalized = value.trim();
  if (required && !normalized) throw new Error(`${label} is required.`);
  if (normalized.length > limit) throw new Error(`${label} exceeds ${limit} characters.`);
  return normalized;
}

function findStep(steps: WorkflowStepDefinition[], predicate: (step: WorkflowStepDefinition) => boolean): number {
  return steps.findIndex(predicate);
}
