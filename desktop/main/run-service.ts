import {
  OpenCodeService,
  type OpenCodeServiceEvent,
  type PermissionReply,
} from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import type {
  TaskFollowupInput,
  TaskPermissionResponseInput,
  TaskRecord,
  TaskRunEvent,
  TaskRunResult,
} from "../shared/ipc.js";

interface ActiveRun {
  taskId: string;
  sessionId: string | null;
  service: OpenCodeService;
  unsubscribe: () => void;
}

export class TaskRunService {
  private active: ActiveRun | null = null;
  private readonly listeners = new Set<(event: TaskRunEvent) => void>();

  constructor(
    private readonly projectService: ProjectService,
    private readonly createOpenCodeService: () => OpenCodeService = () => new OpenCodeService(),
  ) {}

  subscribe(listener: (event: TaskRunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async runTask(taskId: string): Promise<TaskRunResult> {
    if (this.active && this.active.taskId !== taskId) {
      throw new Error("Desktop v0 supports one active task at a time.");
    }
    if (this.active?.sessionId) {
      return {
        task: await this.projectService.getTask(taskId),
        sessionId: this.active.sessionId,
      };
    }

    const task = await this.projectService.getTask(taskId);
    if (task.ctxInit === "pending" || task.status === "context_review") {
      throw new Error("Confirm ctx init before starting OpenCode.");
    }
    if (task.status === "needs_attention") {
      throw new Error(task.issue ?? "Resolve task attention before starting OpenCode.");
    }

    const briefing = await this.projectService.buildTaskBriefing(taskId);
    const service = this.createOpenCodeService();
    const active: ActiveRun = {
      taskId,
      sessionId: null,
      service,
      unsubscribe: () => undefined,
    };
    active.unsubscribe = service.subscribe((event) => {
      void this.handleServiceEvent(taskId, event);
    });
    this.active = active;

    try {
      await service.start({ cwd: task.worktreePath, mode: "implementation" });
      const sessionId = await service.createSession(task.title);
      active.sessionId = sessionId;
      const updated = await this.projectService.setTaskStatus(taskId, "running");
      this.emit({ taskId, kind: "status", status: "running", message: "OpenCode implementation session started." });
      await service.prompt(sessionId, briefing.prompt);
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
    if (!active.sessionId) throw new Error("OpenCode session is not ready.");
    await this.projectService.setTaskStatus(input.taskId, "running");
    this.emit({ taskId: input.taskId, kind: "status", status: "running", message: "Follow-up sent to the same OpenCode session." });
    await active.service.prompt(active.sessionId, message);
  }

  async respondPermission(input: TaskPermissionResponseInput): Promise<boolean> {
    const active = this.requireActive(input.taskId);
    if (active.sessionId !== input.sessionId) {
      throw new Error("Permission response does not match the active task session.");
    }
    const reply = input.reply satisfies PermissionReply;
    const result = await active.service.respondPermission(input.sessionId, input.requestId, reply);
    await this.projectService.setTaskStatus(input.taskId, "running");
    return result;
  }

  async stopTask(taskId: string): Promise<TaskRecord> {
    const active = this.requireActive(taskId);
    if (active.sessionId) {
      await active.service.abort(active.sessionId).catch(() => false);
    }
    await active.service.stop();
    active.unsubscribe();
    this.active = null;
    const task = await this.projectService.setTaskStatus(taskId, "needs_attention", "OpenCode session was stopped by the user.");
    this.emit({ taskId, kind: "status", status: "needs_attention", message: task.issue ?? "Task needs attention." });
    return task;
  }

  async shutdown(): Promise<void> {
    const active = this.active;
    if (!active) return;
    await active.service.stop().catch(() => undefined);
    active.unsubscribe();
    await this.projectService.setTaskStatus(active.taskId, "needs_attention", "App shut down while the OpenCode session was active. Re-run or inspect before continuing.").catch(() => undefined);
    this.active = null;
  }

  private requireActive(taskId: string): ActiveRun {
    if (!this.active || this.active.taskId !== taskId) {
      throw new Error("No active OpenCode session for this task.");
    }
    return this.active;
  }

  private async handleServiceEvent(taskId: string, event: OpenCodeServiceEvent): Promise<void> {
    if (event.kind === "text") {
      this.emit({ taskId, kind: "text", sessionId: event.sessionId, text: event.delta ?? event.text });
      return;
    }
    if (event.kind === "tool") {
      this.emit({ taskId, kind: "tool", sessionId: event.sessionId, tool: event.tool, status: event.status, title: event.title ?? null });
      return;
    }
    if (event.kind === "permission") {
      await this.projectService.setTaskStatus(taskId, "needs_permission");
      this.emit({ taskId, kind: "permission", request: event.request });
      return;
    }
    if (event.kind === "permission-replied") {
      await this.projectService.setTaskStatus(taskId, "running");
      this.emit({ taskId, kind: "permission-replied", sessionId: event.sessionId, requestId: event.requestId, reply: event.reply });
      return;
    }
    if (event.kind === "idle") {
      this.emit({ taskId, kind: "idle", sessionId: event.sessionId });
      this.emit({ taskId, kind: "status", status: "checking", message: "OpenCode is idle. Running the saved check command." });
      try {
        const review = await this.projectService.runDeliveryReview(taskId);
        this.emit({ taskId, kind: "delivery-review", review });
        this.emit({
          taskId,
          kind: "status",
          status: "delivery_review",
          message: review.canAccept
            ? "Delivery review is ready."
            : `Delivery review is blocked: ${review.acceptBlockers.join(" ")}`,
        });
      } catch (error) {
        await this.failActiveTask(taskId, error);
      }
      return;
    }
    if (event.kind === "error" || (event.kind === "server" && event.status === "crashed")) {
      await this.failActiveTask(taskId, event.kind === "error" ? event.message : event.detail ?? "OpenCode server crashed.");
    }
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

  private emit(event: TaskRunEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
