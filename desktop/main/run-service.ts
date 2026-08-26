import {
  runtimeTargetKey,
  type AgentRuntimeEvent,
  type AgentRuntimeFactory,
  type AgentRuntimePermissionReply,
  type AgentRuntimeService,
} from "./agent-runtime.js";
import { ProjectService } from "./project-service.js";
import { AgentService } from "./agent-service.js";
import { AgentPromptBuilder } from "./agent-prompt-builder.js";
import type {
  DeliveryReceipt,
  DeliveryReview,
  RuntimeModelCatalog,
  RuntimeTarget,
  ProvisionalDecision,
  TaskFollowupInput,
  TaskPermissionResponseInput,
  TaskRecord,
  TaskRunEvent,
  TaskRunResult,
  UpdateTaskRuntimeTargetInput,
  UpdateTaskRuntimeSelectionInput,
} from "../shared/ipc.js";

interface ActiveRun {
  taskId: string;
  sessionId: string | null;
  service: AgentRuntimeService;
  unsubscribe: () => void;
  checkAbort: AbortController | null;
  sessionIdle: boolean;
  stopping: boolean;
  target: RuntimeTarget;
}

export class TaskRunService {
  private active: ActiveRun | null = null;
  private readonly listeners = new Set<(event: TaskRunEvent) => void>();
  private readonly modelCatalogRequests = new Map<string, Promise<RuntimeModelCatalog>>();
  private readonly agentService: AgentService;
  private readonly promptBuilder = new AgentPromptBuilder();

  constructor(
    private readonly projectService: ProjectService,
    private readonly runtimeFactory: AgentRuntimeFactory,
    agentService?: AgentService,
  ) {
    this.agentService = agentService ?? new AgentService(projectService.getStateStore());
  }

  subscribe(listener: (event: TaskRunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  inspectRuntimes() {
    return this.runtimeFactory.inspectAll();
  }

  async listModels(repoId: string, target: RuntimeTarget): Promise<RuntimeModelCatalog> {
    const key = `${repoId}:${runtimeTargetKey(target)}`;
    const current = this.modelCatalogRequests.get(key);
    if (current) return current;
    const request = this.loadModels(repoId, target).finally(() => {
      if (this.modelCatalogRequests.get(key) === request) this.modelCatalogRequests.delete(key);
    });
    this.modelCatalogRequests.set(key, request);
    return request;
  }

  private async loadModels(repoId: string, target: RuntimeTarget): Promise<RuntimeModelCatalog> {
    const cwd = await this.projectService.getRepositoryRoot(repoId);
    const service = this.runtimeFactory.createService(target);
    try {
      await service.start({ cwd, mode: "implementation", target });
      return await service.listModels();
    } finally {
      await service.stop().catch(() => undefined);
    }
  }

  async runTask(taskId: string): Promise<TaskRunResult> {
    if (this.active && this.active.taskId !== taskId) {
      throw new Error("Ctx supports one active task at a time.");
    }
    const task = await this.projectService.getTask(taskId);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot be started again.`);
    }
    if (this.active?.sessionId) {
      return {
        task,
        sessionId: this.active.sessionId,
      };
    }

    if (task.status !== "ready_to_run" && task.status !== "needs_attention") {
      throw new Error(`Task must be ready_to_run or needs_attention before starting an agent; found ${task.status}.`);
    }
    const briefing = await this.projectService.buildTaskBriefing(taskId);
    const inventory = await this.runtimeFactory.inspectAll();
    const prepared = await this.agentService.prepareTaskRun(taskId, inventory);
    const target = prepared.runtimeTarget;
    const prompt = this.promptBuilder.build({ task: prepared.task, briefing, agent: prepared.snapshot });
    const service = this.runtimeFactory.createService(target);
    const active: ActiveRun = {
      taskId,
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target,
    };
    active.unsubscribe = service.subscribe((event) => {
      void this.handleServiceEvent(taskId, event);
    });
    this.active = active;

    try {
      await service.start({
        cwd: task.worktreePath,
        mode: "implementation",
        accessMode: prepared.effectiveAccessMode,
        workspaceMode: prepared.snapshot.workspaceMode,
        target,
      });
      const sessionId = await service.createSession(task.title.split(/\r?\n/, 1)[0]?.slice(0, 120) || "ctx task");
      active.sessionId = sessionId;
      const updated = await this.projectService.setTaskStatus(taskId, "running");
      this.emit({ taskId, kind: "status", status: "running", message: `${prepared.snapshot.name} started with ${runtimeLabel(target)}.` });
      await service.prompt(sessionId, prompt.prompt, prompt.system, active.target.model ?? undefined);
      return { task: updated, sessionId };
    } catch (error) {
      await this.failActiveTask(taskId, error);
      throw error;
    }
  }

  async sendFollowup(input: TaskFollowupInput): Promise<void> {
    const message = input.message.trim();
    if (!message) throw new Error("Follow-up message is required.");
    const active = this.requireActive(input.taskId);
    if (!active.sessionId) throw new Error("Agent session is not ready.");
    active.sessionIdle = false;
    await this.projectService.setTaskStatus(input.taskId, "running");
    this.emit({ taskId: input.taskId, kind: "status", status: "running", message: "Follow-up sent to the same agent session." });
    await active.service.prompt(active.sessionId, message, undefined, active.target.model ?? undefined);
  }

  async updateTaskRuntimeTarget(input: UpdateTaskRuntimeTargetInput): Promise<TaskRecord> {
    const task = await this.projectService.getTask(input.taskId);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and its conversation model can no longer be changed.`);
    }
    const active = this.active?.taskId === input.taskId ? this.active : null;
    if (active && active.target.runtimeId !== input.runtimeTarget.runtimeId) {
      throw new Error("Runtime cannot be changed after an agent session has started.");
    }
    if (active && active.target.profileId !== input.runtimeTarget.profileId) {
      throw new Error("Codex profile cannot be changed after an agent session has started.");
    }
    const updated = await this.projectService.setTaskRuntimeTarget(input.taskId, input.runtimeTarget);
    if (active) active.target = input.runtimeTarget;
    return updated;
  }

  async updateTaskRuntimeSelection(input: UpdateTaskRuntimeSelectionInput): Promise<TaskRecord> {
    const task = await this.projectService.getTask(input.taskId);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and its runtime can no longer be changed.`);
    }
    if (this.active?.taskId === input.taskId) {
      throw new Error("Runtime inheritance cannot be changed after an Agent session has started.");
    }
    return this.projectService.setTaskRuntimeSelection(input.taskId, input.runtimeSelection);
  }

  async respondPermission(input: TaskPermissionResponseInput): Promise<boolean> {
    const active = this.requireActive(input.taskId);
    if (active.sessionId !== input.sessionId) {
      throw new Error("Permission response does not match the active task session.");
    }
    const reply = input.reply satisfies AgentRuntimePermissionReply;
    const result = await active.service.respondPermission(input.sessionId, input.requestId, reply);
    if (result) {
      await this.projectService.setTaskStatus(input.taskId, "running");
    }
    return result;
  }

  async runDeliveryReview(taskId: string): Promise<DeliveryReview> {
    const active = this.active;
    if (active) {
      if (active.taskId !== taskId) throw new Error("Another agent session is active.");
      if (!active.sessionIdle) throw new Error("Agent session is not idle; wait for idle or stop before reviewing delivery.");
      return this.reviewActiveRun(active);
    }
    const task = await this.projectService.getTask(taskId);
    if (["running", "needs_permission", "checking"].includes(task.status)) {
      throw new Error(`Task is ${task.status}; delivery review must be owned by the active agent session.`);
    }
    return this.projectService.runDeliveryReview(taskId);
  }

  async recordProvisionalDecision(taskId: string, decision: ProvisionalDecision): Promise<DeliveryReview> {
    this.assertDeliveryInspectionAllowed(taskId);
    return this.projectService.recordProvisionalDecision(taskId, decision);
  }

  async verifyImpactedClaim(taskId: string, claimId: string): Promise<DeliveryReview> {
    this.assertDeliveryInspectionAllowed(taskId);
    return this.projectService.verifyImpactedClaim(taskId, claimId);
  }

  async acceptDelivery(taskId: string): Promise<DeliveryReceipt> {
    this.assertDeliveryInspectionAllowed(taskId);
    const receipt = await this.projectService.acceptDelivery(taskId);
    if (this.active?.taskId === taskId) {
      await this.finalizeActiveTask(taskId);
    }
    return receipt;
  }

  async stopTask(taskId: string): Promise<TaskRecord> {
    const active = this.requireActive(taskId);
    active.stopping = true;
    active.checkAbort?.abort();
    if (active.sessionId) {
      await active.service.abort(active.sessionId).catch(() => false);
    }
    await active.service.stop();
    active.unsubscribe();
    this.active = null;
    const task = await this.projectService.setTaskStatus(taskId, "needs_attention", "Agent session was stopped by the user.");
    this.emit({ taskId, kind: "status", status: "needs_attention", message: task.issue ?? "Task needs attention." });
    return task;
  }

  async shutdown(): Promise<void> {
    const active = this.active;
    if (!active) return;
    active.stopping = true;
    active.checkAbort?.abort();
    await active.service.stop().catch(() => undefined);
    active.unsubscribe();
    await this.projectService.setTaskStatus(active.taskId, "needs_attention", "App shut down while the agent session was active. Re-run or inspect before continuing.").catch(() => undefined);
    this.active = null;
  }

  private requireActive(taskId: string): ActiveRun {
    if (!this.active || this.active.taskId !== taskId) {
      throw new Error("No active agent session for this task.");
    }
    return this.active;
  }

  private async handleServiceEvent(taskId: string, event: AgentRuntimeEvent): Promise<void> {
    if (event.kind === "text") {
      if (!this.isActiveSessionEvent(taskId, event.sessionId)) return;
      this.emit({ taskId, kind: "text", sessionId: event.sessionId, text: event.delta ?? event.text });
      return;
    }
    if (event.kind === "tool") {
      if (!this.isActiveSessionEvent(taskId, event.sessionId)) return;
      this.emit({ taskId, kind: "tool", sessionId: event.sessionId, tool: event.tool, status: event.status, title: event.title ?? null });
      return;
    }
    if (event.kind === "permission") {
      if (!this.isActiveSessionEvent(taskId, event.request.sessionId)) return;
      await this.projectService.setTaskStatus(taskId, "needs_permission");
      this.emit({ taskId, kind: "permission", request: event.request });
      return;
    }
    if (event.kind === "permission-replied") {
      if (!this.isActiveSessionEvent(taskId, event.sessionId)) return;
      const active = this.active?.taskId === taskId ? this.active : null;
      if (active) active.sessionIdle = false;
      await this.projectService.setTaskStatus(taskId, "running");
      this.emit({ taskId, kind: "permission-replied", sessionId: event.sessionId, requestId: event.requestId, reply: event.reply });
      return;
    }
    if (event.kind === "idle") {
      if (!this.isActiveSessionEvent(taskId, event.sessionId)) return;
      const active = this.active?.taskId === taskId ? this.active : null;
      if (active) active.sessionIdle = true;
      try {
        await this.projectService.setTaskStatus(taskId, "checking");
        if (active?.stopping) return;
        this.emit({ taskId, kind: "idle", sessionId: event.sessionId });
        this.emit({ taskId, kind: "status", status: "checking", message: "Agent is idle. Summarizing changes and checking ctx." });
        const review = active
          ? await this.reviewActiveRun(active)
          : await this.projectService.runDeliveryReview(taskId);
        if (active?.stopping) return;
        this.emit({ taskId, kind: "delivery-review", review });
        this.emit({
          taskId,
          kind: "status",
          status: "delivery_review",
          message: review.impacts.length > 0
            ? `${review.changedFiles.length} file(s) changed. ${review.impacts.length} ctx item(s) may need attention.`
            : `${review.changedFiles.length} file(s) changed. No accepted Context claim was affected.`,
        });
      } catch (error) {
        if (active?.stopping) return;
        await this.failActiveTask(taskId, error);
      }
      return;
    }
    if (event.kind === "error" || (event.kind === "server" && event.status === "crashed")) {
      if (event.kind === "error" && event.sessionId && !this.isActiveSessionEvent(taskId, event.sessionId)) return;
      await this.failActiveTask(taskId, event.kind === "error" ? event.message : event.detail ?? "Agent runtime crashed.");
    }
  }

  private async reviewActiveRun(active: ActiveRun): Promise<DeliveryReview> {
    const checkAbort = new AbortController();
    active.checkAbort = checkAbort;
    try {
      return await this.projectService.runDeliveryReview(active.taskId, { signal: checkAbort.signal });
    } finally {
      if (this.active === active) active.checkAbort = null;
    }
  }

  private assertDeliveryInspectionAllowed(taskId: string): void {
    const active = this.active;
    if (!active) return;
    if (active.taskId !== taskId) throw new Error("Another agent session is active.");
    if (!active.sessionIdle) throw new Error("Agent session is not idle; delivery inspection is not available yet.");
  }

  private isActiveSessionEvent(taskId: string, sessionId: string): boolean {
    return Boolean(this.active && this.active.taskId === taskId && this.active.sessionId === sessionId);
  }

  private async failActiveTask(taskId: string, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    await this.projectService.setTaskStatus(taskId, "needs_attention", message).catch(() => undefined);
    this.emit({ taskId, kind: "error", sessionId: null, message });
    this.emit({ taskId, kind: "status", status: "needs_attention", message });
    if (this.active?.taskId === taskId) {
      await this.active.service.stop().catch(() => undefined);
      this.active.unsubscribe();
      this.active = null;
    }
  }

  private async finalizeActiveTask(taskId: string): Promise<void> {
    if (this.active?.taskId !== taskId) return;
    const active = this.active;
    active.checkAbort = null;
    await active.service.stop().catch(() => undefined);
    active.unsubscribe();
    if (this.active === active) this.active = null;
  }

  private emit(event: TaskRunEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

function runtimeLabel(target: RuntimeTarget): string {
  if (target.runtimeId === "codex") {
    return target.profileId ? `Codex (${target.profileId})` : "Codex";
  }
  return "OpenCode";
}
