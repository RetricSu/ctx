import type { AgentRun, SupervisorActionClass, TaskRecord } from "../shared/ipc.js";
import type { ProjectService } from "./project-service.js";

export type { SupervisorActionClass };

export interface SupervisorAction {
  actionClass: SupervisorActionClass;
  taskId: string;
  revision: string;
  prompt: string;
}

export const SUPERVISOR_ACTION_ALLOWED_TOOLS: Record<SupervisorActionClass, readonly string[]> = {
  delivery: [
    "inspect_task",
    "read_task_transcript",
    "accept_task",
    "message_task_owner",
  ],
  attention: [
    "inspect_task",
    "read_task_transcript",
    "message_task_owner",
  ],
  start: [
    "inspect_task",
    "start_task",
  ],
};

export const DEFAULT_MAX_HANDLED_REVISIONS = 128;

export function buildDeliveryPrompt(task: TaskRecord, revision: string): string {
  return [
    "[Manager Supervisor]",
    "Project supervision is active for this conversation.",
    `Task "${task.title}" (${task.id}) entered delivery_review at revision ${revision}.`,
    "Inspect this task's delivery against the plans, priorities, and criteria discussed in this conversation.",
    "If sufficient and project acceptance checks pass, call accept_task.",
    "If correction is needed, send one bounded message_task_owner intervention.",
    "If human judgment, approval, or review is required, explain concisely to the user.",
    "Never verify or mutate Context. Do not inspect unrelated tasks.",
    "Default to silent execution without conversational fluff when proceeding as planned; speak only if human attention, decision, or guidance is required. Stop after this action.",
  ].join("\n");
}

export function buildAttentionPrompt(task: TaskRecord, revision: string): string {
  const issue = task.issue?.trim() ? task.issue.trim().slice(0, 400) : "Inspection required.";
  return [
    "[Manager Supervisor]",
    "Project supervision is active for this conversation.",
    `Task "${task.title}" (${task.id}) needs_attention: ${issue}`,
    "Inspect this task. Only if the next correction is clear and aligns with our conversation plan, send one message_task_owner intervention.",
    "Otherwise report that human attention is required. Stop after this action.",
  ].join("\n");
}

export function buildStartPrompt(task: TaskRecord, revision: string): string {
  return [
    "[Manager Supervisor]",
    "Project supervision is active for this conversation.",
    `Task "${task.title}" (${task.id}) is the oldest manual Todo and one slot is free.`,
    "Review this against the plan, priorities, and boundaries established in this conversation.",
    "If starting it aligns with the user's intent and agreed plan, call start_task.",
    "If the user instructed to wait, review first, or prioritize differently, DO NOT start this task. Explain concisely to the user or remain idle.",
    "Default to silent execution without conversational fluff when proceeding as planned; speak only if human attention, decision, or guidance is required. Stop after this action.",
  ].join("\n");
}

export function deliveryRevision(taskId: string, mainRunId: string | null, mainRunUpdatedAt: string | null, fallbackUpdatedAt: string): string {
  return `delivery:${taskId}:${mainRunId ?? "norun"}:${mainRunUpdatedAt ?? fallbackUpdatedAt}`;
}

export function attentionRevision(taskId: string, updatedAt: string): string {
  return `attention:${taskId}:${updatedAt}`;
}

export function startRevision(taskId: string, updatedAt: string): string {
  return `start:${taskId}:${updatedAt}`;
}

export interface BoardSupervisorRunner {
  isDeskBusy(repoId: string): boolean;
  sendSupervisorDesk(input: {
    repoId: string;
    message: string;
    actionClass: SupervisorActionClass;
    targetRunId?: string | null;
  }): Promise<AgentRun>;
  listTaskAgentRuns(taskId: string): Promise<AgentRun[]>;
}

export interface RepoSupervisorState {
  reconciling: boolean;
  rerunRequested: boolean;
  inFlight: null | {
    revision: string;
    deskRunId: string;
  };
  handledRevisions: Set<string>;
}

export class BoardSupervisor {
  private readonly projectService: ProjectService;
  private readonly runner: BoardSupervisorRunner;
  private readonly maxHandledRevisions: number;
  private readonly states = new Map<string, RepoSupervisorState>();

  constructor(options: {
    projectService: ProjectService;
    runner: BoardSupervisorRunner;
    maxHandledRevisions?: number;
  }) {
    this.projectService = options.projectService;
    this.runner = options.runner;
    this.maxHandledRevisions = options.maxHandledRevisions ?? DEFAULT_MAX_HANDLED_REVISIONS;
  }

  getState(repoId: string): Readonly<RepoSupervisorState> | undefined {
    return this.states.get(repoId);
  }

  notifyRepoChanged(repoId: string): void {
    void this.reconcile(repoId);
  }

  notifyDeskStatus(repoId: string, run: AgentRun): void {
    const state = this.states.get(repoId);
    if (!state) return;
    if (["idle", "failed", "stopped", "needs_attention"].includes(run.status)) {
      if (state.inFlight?.deskRunId === run.id || !this.runner.isDeskBusy(repoId)) {
        state.inFlight = null;
      }
    }
  }

  async reconcile(repoId: string): Promise<void> {
    const state = this.getOrCreateState(repoId);
    if (state.reconciling) {
      state.rerunRequested = true;
      return;
    }
    state.reconciling = true;
    try {
      do {
        state.rerunRequested = false;
        await this.step(repoId, state);
      } while (state.rerunRequested);
    } finally {
      state.reconciling = false;
    }
  }

  async selectAction(repoId: string): Promise<SupervisorAction | null> {
    const state = this.getOrCreateState(repoId);
    const projects = await this.projectService.listProjects().catch(() => []);
    const project = projects.find((item) => item.repoId === repoId);
    const maxConcurrent = project?.managerSupervisorMaxConcurrent ?? 1;
    return this.selectActionForState(repoId, state, maxConcurrent);
  }

  private getOrCreateState(repoId: string): RepoSupervisorState {
    let state = this.states.get(repoId);
    if (!state) {
      state = {
        reconciling: false,
        rerunRequested: false,
        inFlight: null,
        handledRevisions: new Set<string>(),
      };
      this.states.set(repoId, state);
    }
    return state;
  }

  private markHandled(state: RepoSupervisorState, revision: string): void {
    state.handledRevisions.add(revision);
    if (state.handledRevisions.size > this.maxHandledRevisions) {
      const oldest = state.handledRevisions.values().next().value;
      if (oldest !== undefined) {
        state.handledRevisions.delete(oldest);
      }
    }
  }

  private async step(repoId: string, state: RepoSupervisorState): Promise<void> {
    const projects = await this.projectService.listProjects().catch(() => []);
    const project = projects.find((p) => p.repoId === repoId);
    if (!project || project.managerSupervisorMode !== "review_and_continue") {
      state.inFlight = null;
      state.rerunRequested = false;
      return;
    }

    if (state.inFlight) {
      if (this.runner.isDeskBusy(repoId)) {
        return;
      }
      state.inFlight = null;
    }

    if (this.runner.isDeskBusy(repoId)) {
      return;
    }

    const maxConcurrent = project.managerSupervisorMaxConcurrent ?? 1;
    const action = await this.selectActionForState(repoId, state, maxConcurrent);
    if (!action) return;

    this.markHandled(state, action.revision);
    try {
      const deskRun = await this.runner.sendSupervisorDesk({
        repoId,
        message: action.prompt,
        actionClass: action.actionClass,
        targetRunId: project.managerSupervisorTargetRunId ?? null,
      });
      state.inFlight = {
        revision: action.revision,
        deskRunId: deskRun.id,
      };
    } catch {
      state.inFlight = null;
    }
  }

  private async selectActionForState(
    repoId: string,
    state: RepoSupervisorState,
    maxConcurrent: number,
  ): Promise<SupervisorAction | null> {
    const allTasks = await this.projectService.listTasks();
    const tasks = allTasks.filter((task) => task.repoId === repoId);
    // Sort oldest first
    tasks.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));

    // Priority 1: delivery_review
    for (const task of tasks) {
      if (task.status !== "delivery_review") continue;
      const runs = await this.runner.listTaskAgentRuns(task.id);
      const mainRuns = runs.filter((r) => r.lane === "main");
      const latestMain = mainRuns.at(-1);
      const revision = deliveryRevision(task.id, latestMain?.id ?? null, latestMain?.updatedAt ?? null, task.updatedAt);
      if (!state.handledRevisions.has(revision) && state.inFlight?.revision !== revision) {
        return {
          actionClass: "delivery",
          taskId: task.id,
          revision,
          prompt: buildDeliveryPrompt(task, revision),
        };
      }
    }

    // Priority 2: needs_attention
    for (const task of tasks) {
      if (task.status !== "needs_attention") continue;
      const revision = attentionRevision(task.id, task.updatedAt);
      if (!state.handledRevisions.has(revision) && state.inFlight?.revision !== revision) {
        return {
          actionClass: "attention",
          taskId: task.id,
          revision,
          prompt: buildAttentionPrompt(task, revision),
        };
      }
    }

    // Priority 3: start next manual Todo if slots available
    const activeTasksCount = tasks.filter((task) =>
      ["running", "checking", "needs_permission", "needs_input"].includes(task.status),
    ).length;
    if (activeTasksCount >= maxConcurrent) {
      return null;
    }

    for (const task of tasks) {
      if (task.status !== "ready_to_run") continue;
      if (task.startMode === "scheduled") continue;
      const revision = startRevision(task.id, task.updatedAt);
      if (!state.handledRevisions.has(revision) && state.inFlight?.revision !== revision) {
        return {
          actionClass: "start",
          taskId: task.id,
          revision,
          prompt: buildStartPrompt(task, revision),
        };
      }
    }

    return null;
  }
}
