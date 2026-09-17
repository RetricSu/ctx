import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  type CandidateGenerationResult,
  type CandidateRecord,
  type CandidateDraft,
  type CheckResult,
  type MemoryInterviewOutlineItem,
  type ChangedFileSummary,
  type CreateTaskInput,
  type CtxDiagnosticCard,
  type CtxInitPreview,
  type CtxInitPreviewFile,
  type CtxInitState,
  type CtxStatus,
  type ContextClaimDraft,
  type ContextGraphNode,
  type DeliveryImpactCard,
  type DeliveryCheckEvent,
  type DeliveryReceipt,
  type DeliveryResolution,
  type DeliveryReview,
  type MemoryInterview,
  type MemoryInterviewTurn,
  type RuntimeId,
  type RuntimeTarget,
  type ProjectKind,
  type ProjectPreflight,
  type ProjectOverview,
  type ProjectContextSnapshot,
  type ProvisionalDecision,
  type SavedProject,
  type SourceInventory,
  isInboxProject,
  type SourceInventoryItem,
  type ProjectFilePreview,
  type ProjectFileTree,
  type ProjectWorktreeSnapshot,
  type WorktreeDiffSummary,
  type TaskBriefing,
  type TaskConversationOutboxMessage,
  type TaskConversationState,
  type TaskDiffLedger,
  type ImageAttachmentMetadata,
  type TaskPlacement,
  type TaskLabel,
  type TaskRecord,
  type TaskStatus,
  type AppSettings,
  applyTaskStatus,
  canChangeTaskAccessMode,
  canChangeTaskOwner,
  canDeleteTask,
  taskOccupiesPrimaryCheckout,
} from "../shared/ipc.js";
import { deleteClaimObject, initializeProject, inspectProject, upsertClaimObject, verifyClaims } from "../../src/core.js";
import { runtimeProcessEnvironment } from "./runtime-binary.js";
import type { ContextClaim } from "../../src/types.js";
import {
  acceptCandidateAsClaim,
  buildProjectOverview,
  MAX_MEMORY_QUESTIONS,
  buildBriefing,
  type CandidateGeneratorPort,
  discoverHighSignalSources,
  readInventorySourceContents,
  sourceInventoryHash,
  validateCandidateDraft,
} from "./candidates.js";
import { defaultRuntimeTarget } from "./agent-runtime.js";
import { DesktopStateStore, reviewCheckLogPath, type DesktopStateV4, type ProjectRecord } from "./desktop-state-store.js";
import { AppSettingsStore } from "./app-settings-store.js";
import { CHECK_RESULT_STREAM_CHARS, formatCheckLogRead, splitLogLines, truncateTailWithNotice } from "../shared/check-log.js";
import { assertSquadRunnable, snapshotSquad } from "./agent-service.js";
import { AD_HOC_SQUAD_ID_PREFIX, AD_HOC_SQUAD_NAME, isRosterOwner, type RosterOwner, type SquadSnapshot } from "../shared/ipc.js";
import {
  bulkRemovableWorktrees,
  inspectProjectFilePreview,
  inspectProjectFileTree,
  inspectProjectWorktrees,
  inspectWorktreeDiffSummary,
  removeInspectedWorktree,
  treeFromDiffFiles,
} from "./workspace-view.js";

const execFileAsync = promisify(execFile);
const MAX_RECORDED_CANDIDATES = 12;
const MIN_ACCEPT_CHECK_TIMEOUT_MS = 1_000;
const MAX_ACCEPT_CHECK_TIMEOUT_MS = 24 * 60 * 60 * 1_000;

interface MemoryInterviewSession {
  repoId: string;
  taskId: string | null;
  inventoryHash: string;
  opening: string;
  outline: MemoryInterviewOutlineItem[];
  turns: MemoryInterviewTurn[];
  overview: ProjectOverview;
  runtimeTarget: RuntimeTarget;
  locale: string;
  startedAt: string;
  pending: boolean;
}

export interface ProjectServiceOptions {
  stateRoot: string;
  store?: DesktopStateStore;
  appSettingsStore?: AppSettingsStore;
  now?: () => Date;
  idGenerator?: () => string;
  candidateGenerator?: CandidateGeneratorPort;
  checkTimeoutMs?: number;
  checkEnvironment?: NodeJS.ProcessEnv;
}

export interface CapturedDeliverySnapshot {
  taskId: string;
  baseHead: string;
  repositoryHead: string | null;
  changedFiles: ChangedFileSummary[];
  diffStat: string;
  diffText: string;
  impacts: DeliveryImpactCard[];
  ctxDiagnostics: CtxDiagnosticCard[];
  worktreeFingerprint: string;
  snapshotStable: boolean;
  capturedAt: string;
}

export class ProjectService {
  private readonly stateRoot: string;
  private readonly store: DesktopStateStore;
  private readonly appSettingsStore: AppSettingsStore;
  private readonly now: () => Date;
  private readonly idGenerator: () => string;
  private readonly candidateGenerator: CandidateGeneratorPort | null;
  private readonly checkTimeoutMs: number;
  private readonly checkEnvironment: NodeJS.ProcessEnv | undefined;
  private readonly candidatePreviews = new Map<string, {
    repoId: string;
    taskId: string | null;
    inventoryHash: string;
    overviewHash: string;
  }>();
  private readonly memoryInterviews = new Map<string, MemoryInterviewSession>();

  constructor(options: ProjectServiceOptions) {
    this.stateRoot = options.stateRoot;
    this.now = options.now ?? (() => new Date());
    this.store = options.store ?? new DesktopStateStore({ stateRoot: options.stateRoot, now: this.now });
    this.appSettingsStore = options.appSettingsStore ?? new AppSettingsStore({ stateRoot: options.stateRoot });
    this.idGenerator = options.idGenerator ?? (() => randomBytes(5).toString("hex"));
    this.candidateGenerator = options.candidateGenerator ?? null;
    this.checkTimeoutMs = options.checkTimeoutMs ?? 120_000;
    this.checkEnvironment = options.checkEnvironment;
  }

  async getAppSettings(): Promise<AppSettings> {
    return this.appSettingsStore.read();
  }

  async updateAppSettings(settings: AppSettings): Promise<AppSettings> {
    return this.appSettingsStore.update(settings);
  }

  /**
   * Removes an accepted task's isolated worktree. A no-op when the task uses the
   * primary checkout (which can never be removed) or when called on a task that
   * is not yet accepted. Callers should invoke this only after the run is
   * released so the acceptance evidence can still be read from the worktree.
   */
  async removeAcceptedTaskWorktree(taskId: string): Promise<void> {
    const task = await this.requireTask(taskId);
    if (task.status !== "accepted") throw new Error("Only accepted tasks can have their worktree removed.");
    const snapshot = await this.listProjectWorktrees(task.repoId);
    const requested = await realpath(task.worktreePath).catch(() => path.resolve(task.worktreePath));
    const target = snapshot.worktrees.find((worktree) => worktree.path === requested
      || path.resolve(worktree.path) === path.resolve(task.worktreePath));
    if (!target) return; // Already gone.
    if (target.kind === "primary" || task.placement === "primary") return; // The primary checkout can never be removed.
    await removeInspectedWorktree({
      repoRoot: snapshot.repoRoot,
      snapshot,
      worktreePath: task.worktreePath,
      force: true,
    });
  }

  async selectRepository(inputPath: string): Promise<ProjectPreflight> {
    const repoRoot = await resolveGitRoot(inputPath);
    const preflight = await this.inspectRepository(repoRoot);
    const state = await this.loadState();
    state.repos[preflight.repoId] = this.projectRecordFromPreflight(preflight, state.repos[preflight.repoId], this.isoNow());
    await this.saveState(state);
    return preflight;
  }

  async refreshRepository(repoId: string): Promise<ProjectPreflight> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const preflight = await this.inspectRepository(repo.repoRoot);
    state.repos[repoId] = this.projectRecordFromPreflight(preflight, repo, this.isoNow());
    await this.saveState(state);
    return preflight;
  }

  async listProjects(): Promise<SavedProject[]> {
    const state = await this.loadState();
    return Object.values(state.repos)
      .map((repo) => this.toSavedProject(repo))
      .sort((left, right) => {
        if (left.kind !== right.kind) return left.kind === "inbox" ? -1 : 1;
        return right.updatedAt.localeCompare(left.updatedAt);
      });
  }

  async ensureInboxProject(): Promise<SavedProject> {
    const repoRoot = await this.prepareInboxRepo();
    const preflight = await this.inspectRepository(repoRoot);
    const state = await this.loadState();
    const existing = state.repos[preflight.repoId];
    const now = this.isoNow();
    state.repos[preflight.repoId] = this.projectRecordFromPreflight(preflight, existing, existing?.updatedAt ?? now);
    await this.saveState(state);
    return this.toSavedProject(state.repos[preflight.repoId]!);
  }

  async listTasks(): Promise<TaskRecord[]> {
    const state = await this.loadState();
    return Object.values(state.tasks).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async recoverTransientTasksAfterRestart(): Promise<TaskRecord[]> {
    const state = await this.loadState();
    const recovered: TaskRecord[] = [];
    for (const task of Object.values(state.tasks)) {
      if (task.status === "context_review" && task.ctxInit === "pending") {
        const updated = applyTaskStatus(task, "ready_to_run", this.isoNow(), null);
        state.tasks[task.id] = updated;
        recovered.push(updated);
        continue;
      }
      if (!["running", "needs_permission", "needs_input", "checking"].includes(task.status)) continue;
      const updated = applyTaskStatus(
        task,
        "needs_attention",
        this.isoNow(),
        "App restarted while this task was active. Inspect the worktree before resuming.",
      );
      state.tasks[task.id] = updated;
      recovered.push(updated);
    }
    if (recovered.length > 0) await this.saveState(state);
    return recovered;
  }

  async getTask(taskId: string): Promise<TaskRecord> {
    return this.requireTask(taskId);
  }

  getStateStore(): DesktopStateStore {
    return this.store;
  }

  async getRepositoryRoot(repoId: string): Promise<string> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    return repo.repoRoot;
  }

  async updateProjectAcceptCheck(repoId: string, acceptCheck: string, acceptCheckTimeoutMs?: number): Promise<SavedProject> {
    const trimmed = acceptCheck.trim().slice(0, 2_000);
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    if (this.projectKind(repo) === "inbox") throw new Error("Inbox has no acceptance check.");
    const timeoutMs = acceptCheckTimeoutMs === undefined
      ? repo.acceptCheckTimeoutMs ?? this.checkTimeoutMs
      : validateAcceptCheckTimeoutMs(acceptCheckTimeoutMs);
    state.repos[repoId] = {
      ...repo,
      ...(trimmed ? { acceptCheck: trimmed } : {}),
      acceptCheckTimeoutMs: timeoutMs,
      updatedAt: this.isoNow(),
    };
    if (!trimmed) delete state.repos[repoId]!.acceptCheck;
    await this.saveState(state);
    return this.toSavedProject(state.repos[repoId]!);
  }

  async removeProject(repoId: string): Promise<void> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    if (this.projectKind(repo) === "inbox") throw new Error("Inbox cannot be removed.");
    const active = Object.values(state.tasks).find((task) =>
      task.repoId === repoId
      && ["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status));
    if (active) throw new Error(`Cannot remove “${repo.name}” while “${active.title}” is ${active.status.replaceAll("_", " ")}.`);
    delete state.repos[repoId];
    await this.saveState(state);
  }

  async setTaskTitle(taskId: string, title: string, label?: TaskLabel): Promise<TaskRecord> {
    const trimmed = title.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!trimmed) throw new Error("Task title is required.");
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and its title can no longer be changed.`);
    }
    const nextLabel = label !== undefined ? label : task.label;
    const updated: TaskRecord = {
      ...task,
      title: trimmed,
      initialMessage: task.initialMessage ?? task.title,
      ...(nextLabel !== undefined ? { label: nextLabel } : {}),
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskInitialMessage(taskId: string, initialMessage: string): Promise<TaskRecord> {
    const trimmed = initialMessage.trim();
    if (!trimmed) throw new Error("Task initial message is required.");
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status !== "ready_to_run" || task.agentSnapshot !== null) {
      throw new Error(`Task initial message can only be changed before the task has started; task is ${task.status}.`);
    }
    const updated: TaskRecord = {
      ...task,
      initialMessage: trimmed,
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskOwner(taskId: string, owner: RosterOwner): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (!canChangeTaskOwner(task.status)) {
      throw new Error(`Task owner cannot be changed while the task is ${task.status}.`);
    }

    let ownerAgentId: string;
    let squadSnapshot: SquadSnapshot | null = null;
    if (owner.type === "squad") {
      const squad = assertSquadRunnable(state.agentSquads[owner.id], state.agents, owner.id);
      ownerAgentId = squad.leaderAgentId;
      squadSnapshot = snapshotSquad(squad, state.agents, this.isoNow());
    } else {
      const agent = state.agents[owner.id];
      if (!agent || agent.status !== "active") throw new Error(`Task owner must be an active Agent: ${owner.id}`);
      ownerAgentId = agent.id;
    }

    const ownerAgent = state.agents[ownerAgentId];
    if (!ownerAgent || ownerAgent.status !== "active") {
      throw new Error(`Task owner must be an active Agent: ${ownerAgentId}`);
    }
    const squadOwner = owner.type === "squad";
    const runtimeSelection: TaskRecord["runtimeSelection"] = squadOwner
      ? { mode: "inherit", target: null }
      : task.runtimeSelection;
    const runtimeTarget = squadOwner || runtimeSelection.mode === "inherit"
      ? ownerAgent.runtimeDefaults ?? defaultRuntimeTarget()
      : task.runtimeTarget ?? ownerAgent.runtimeDefaults ?? defaultRuntimeTarget();
    const updated: TaskRecord = {
      ...task,
      owner: { ...owner },
      ownerAgentId,
      squadSnapshot,
      runtimeTarget,
      runtimeSelection,
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  /**
   * Pulls a roster Agent into a task's ad-hoc team. Agent-owned tasks carry no
   * squad snapshot until the lead Agent invites someone; the first invite
   * synthesizes an ad-hoc snapshot led by the task owner Agent. Squad-owned
   * tasks keep the fixed snapshot captured at creation. Runs inside
   * store.update so parallel invites cannot lose members.
   */
  async inviteTaskAgent(taskId: string, agentId: string): Promise<{ task: TaskRecord; memberName: string; alreadyMember: boolean }> {
    return this.store.update((state) => {
      const task = state.tasks[taskId];
      if (!task) throw new Error(`Unknown task: ${taskId}`);
      if (task.owner?.type === "squad") {
        throw new Error("This task is owned by a squad with a fixed snapshot. Start a task owned by a single Agent for ad-hoc teaming.");
      }
      if (task.status === "accepted" || task.status === "abandoned") {
        throw new Error(`Task is ${task.status} and its team can no longer be changed.`);
      }
      const agent = state.agents[agentId];
      if (!agent || agent.status !== "active") throw new Error(`Invite an active Agent from the roster: ${agentId}`);
      if (agentId === task.ownerAgentId) {
        return { task: structuredClone(task), memberName: agent.name, alreadyMember: true };
      }
      const leaderAgent = state.agents[task.ownerAgentId];
      if (!leaderAgent) throw new Error(`Task ${taskId} references an unknown Agent.`);
      const existing = task.squadSnapshot ?? null;
      if (existing?.members.some((member) => member.agentId === agentId)) {
        return { task: structuredClone(task), memberName: agent.name, alreadyMember: true };
      }
      const members = existing
        ? [...existing.members]
        : [{ agentId: leaderAgent.id, name: leaderAgent.name, workspaceMode: leaderAgent.workspaceMode }];
      members.push({ agentId: agent.id, name: agent.name, workspaceMode: agent.workspaceMode });
      const squadSnapshot: SquadSnapshot = existing
        ? { ...existing, members }
        : {
          squadId: `${AD_HOC_SQUAD_ID_PREFIX}${taskId}`,
          name: AD_HOC_SQUAD_NAME,
          leaderAgentId: leaderAgent.id,
          members,
          protocol: "leader_dispatch",
          capturedAt: this.isoNow(),
        };
      const updated: TaskRecord = { ...task, squadSnapshot, updatedAt: this.isoNow() };
      state.tasks[taskId] = updated;
      return { task: structuredClone(updated), memberName: agent.name, alreadyMember: false };
    });
  }

  async setTaskStatus(taskId: string, status: TaskStatus, issue: string | null = null): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if ((task.status === "accepted" || task.status === "abandoned") && status !== task.status) {
      return { ...task };
    }
    const repo = state.repos[task.repoId];
    const diffBaseHead = repo
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot)
      : task.baseHead;
    const captured = (status === "accepted" || status === "abandoned")
      ? await this.readLiveDiffLedger(task, status === "accepted" ? "accept" : "abandon", diffBaseHead)
      : null;
    const updated = {
      ...applyTaskStatus(task, status, this.isoNow(), issue),
      ...(captured ? { diffLedger: captured } : {}),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskRuntimeTarget(taskId: string, runtimeTarget: RuntimeTarget): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const updated: TaskRecord = {
      ...task,
      runtimeTarget,
      runtimeSelection: { mode: "override", target: runtimeTarget },
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskRuntimeSelection(taskId: string, runtimeSelection: TaskRecord["runtimeSelection"]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (!["ready_to_run", "needs_attention", "context_review"].includes(task.status)) {
      throw new Error(`Task runtime cannot be changed while the task is ${task.status}.`);
    }
    const owner = state.agents[task.ownerAgentId];
    if (!owner) throw new Error(`Task Agent no longer exists: ${task.ownerAgentId}`);
    const resolved = runtimeSelection.mode === "override"
      ? runtimeSelection.target
      : owner.runtimeDefaults ?? defaultRuntimeTarget();
    if (!resolved) throw new Error("An overridden runtime target is required.");
    const updated: TaskRecord = {
      ...task,
      runtimeTarget: resolved,
      runtimeSelection,
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskConversation(taskId: string, conversation: TaskConversationState | null): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const updated: TaskRecord = {
      ...task,
      conversation,
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskConversationOutbox(taskId: string, outbox: TaskConversationOutboxMessage[]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const updated: TaskRecord = {
      ...task,
      conversationOutbox: outbox,
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  /** Parks (or clears) the image attachments a queued todo sends with its first run. */
  async setTaskPendingInitialAttachments(taskId: string, metadata: ImageAttachmentMetadata[]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const updated: TaskRecord = { ...task, updatedAt: this.isoNow() };
    if (metadata.length) updated.pendingInitialAttachments = metadata;
    else delete updated.pendingInitialAttachments;
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async setTaskAccessMode(taskId: string, accessMode: TaskRecord["accessMode"]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (!canChangeTaskAccessMode(task.status)) {
      throw new Error(`Task access cannot be changed while the task is ${task.status}.`);
    }
    const updated: TaskRecord = {
      ...task,
      accessMode: accessMode ?? "ask",
      updatedAt: this.isoNow(),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async createTask(input: CreateTaskInput): Promise<TaskRecord> {
    const state = await this.loadState();
    const repo = state.repos[input.repoId];
    if (!repo) throw new Error(`Unknown repository: ${input.repoId}`);

    const preflight = await this.inspectRepository(repo.repoRoot);
    const placement: TaskPlacement = input.placement === "primary" ? "primary" : "isolated";
    if (!preflight.head) {
      throw new Error(preflight.issue ?? "Repository is not ready for a task.");
    }
    if (isInboxProject(preflight) && placement === "primary") {
      throw new Error("Inbox tasks cannot use the project checkout.");
    }
    if (placement === "primary") {
      this.assertCanCreatePrimaryTask(preflight, state);
    } else if (!preflight.canCreateTask) {
      throw new Error(preflight.issue ?? "Repository is not ready for a task.");
    }

    const title = input.title.trim();
    if (!title) throw new Error("Task title is required.");
    const startMode = input.startMode ?? "manual";
    if (startMode !== "manual" && startMode !== "scheduled") {
      throw new Error("Task start mode must be manual or scheduled.");
    }
    const requestedSchedule = input.scheduledAt?.trim() ?? "";
    let scheduledAt: string | undefined;
    if (startMode === "scheduled") {
      if (!requestedSchedule) throw new Error("A scheduled task needs a start time.");
      const timestamp = Date.parse(requestedSchedule);
      if (!Number.isFinite(timestamp)) throw new Error("The scheduled start time is invalid.");
      if (timestamp <= this.now().getTime()) throw new Error("The scheduled start time must be in the future.");
      scheduledAt = new Date(timestamp).toISOString();
    } else if (requestedSchedule) {
      throw new Error("Only scheduled tasks may include a start time.");
    }
    const owner = resolveCreateTaskOwner(input.owner, input.ownerAgentId, state.preferences.defaultOwner, state.preferences.defaultAgentId);
    let ownerAgentId: string;
    let squadSnapshot: SquadSnapshot | null = null;
    if (owner.type === "squad") {
      const squad = assertSquadRunnable(state.agentSquads[owner.id], state.agents, owner.id);
      ownerAgentId = squad.leaderAgentId;
      squadSnapshot = snapshotSquad(squad, state.agents, this.isoNow());
    } else {
      ownerAgentId = owner.id;
    }
    const ownerAgent = state.agents[ownerAgentId];
    if (!ownerAgent || ownerAgent.status !== "active") {
      throw new Error(`New tasks require an active Agent: ${ownerAgentId}`);
    }

    const taskId = `task_${this.idGenerator()}`;
    const branchName = placement === "primary"
      ? preflight.branch ?? "HEAD"
      : `ctx/task-${taskId.replace(/^task_/, "")}`;
    const worktreePath = placement === "primary"
      ? preflight.repoRoot
      : path.join(this.stateRoot, "worktrees", taskId, preflight.name);
    if (placement === "isolated") {
      await mkdir(path.dirname(worktreePath), { recursive: true });
      await git(preflight.repoRoot, [
        "worktree",
        "add",
        "-b",
        branchName,
        worktreePath,
        preflight.head,
      ]);
      if (preflight.ctxStatus !== "uninitialized") {
        initializeProject(worktreePath);
      }
    }

    const ctxInit: CtxInitState =
      preflight.ctxStatus === "uninitialized" ? "pending" : "not_needed";
    const status: TaskStatus = "ready_to_run";
    const now = this.isoNow();
    const squadOwner = owner?.type === "squad";
    const runtimeTarget = squadOwner || !input.runtimeTarget
      ? ownerAgent.runtimeDefaults ?? defaultRuntimeTarget()
      : input.runtimeTarget;
    const runtimeSelection: TaskRecord["runtimeSelection"] = squadOwner || !input.runtimeTarget
      ? { mode: "inherit", target: null }
      : { mode: "override", target: input.runtimeTarget };
    const task: TaskRecord = {
      id: taskId,
      repoId: preflight.repoId,
      title,
      initialMessage: title,
      checkCommand: input.checkCommand?.trim() ?? "",
      runtimeTarget,
      runtimeSelection,
      accessMode: input.accessMode ?? "ask",
      ownerAgentId,
      owner,
      agentSnapshot: null,
      squadSnapshot,
      status,
      ctxInit,
      branchName,
      baseHead: preflight.head,
      worktreePath,
      placement,
      createdAt: now,
      updatedAt: now,
      statusChangedAt: now,
      startMode,
      ...(scheduledAt ? { scheduledAt } : {}),
      issue: null,
    };

    state.repos[preflight.repoId] = this.projectRecordFromPreflight(preflight, state.repos[preflight.repoId], now);
    state.tasks[task.id] = task;
    await this.saveState(state);
    return task;
  }

  async deleteTask(taskId: string): Promise<TaskRecord> {
    const { task, repoRoot } = await this.store.update((state) => {
      const current = state.tasks[taskId];
      if (!current) throw new Error(`Unknown task: ${taskId}`);
      if (!canDeleteTask(current)) {
        if (current.status !== "ready_to_run") {
          throw new Error(`Only queued todo tasks (ready_to_run) can be deleted; found ${current.status}.`);
        }
        throw new Error("Task has already started and cannot be deleted.");
      }

      if (current.handedOffFromTaskId && state.tasks[current.handedOffFromTaskId]) {
        state.tasks[current.handedOffFromTaskId] = {
          ...state.tasks[current.handedOffFromTaskId]!,
          handedOffToTaskId: null,
        };
      }
      if (current.handedOffToTaskId && state.tasks[current.handedOffToTaskId]) {
        state.tasks[current.handedOffToTaskId] = {
          ...state.tasks[current.handedOffToTaskId]!,
          handedOffFromTaskId: null,
        };
      }

      for (const [candidateId, candidate] of Object.entries(state.candidates)) {
        if (candidate.taskId === taskId) delete state.candidates[candidateId];
      }
      delete state.briefings[taskId];
      delete state.deliveryReviews[taskId];
      delete state.deliveryReceipts[taskId];

      for (const [runId, run] of Object.entries(state.agentRuns)) {
        if (run.taskId === taskId) delete state.agentRuns[runId];
      }
      for (const [handoffId, handoff] of Object.entries(state.handoffs)) {
        if (handoff.taskId === taskId) delete state.handoffs[handoffId];
      }
      for (const [assignmentId, assignment] of Object.entries(state.squadAssignments)) {
        if (assignment.taskId === taskId) delete state.squadAssignments[assignmentId];
      }

      delete state.tasks[taskId];
      const repo = state.repos[current.repoId];
      return { task: current, repoRoot: repo?.repoRoot ?? null };
    });

    if (task.placement === "isolated" && repoRoot) {
      await git(repoRoot, ["worktree", "remove", "--force", task.worktreePath]).catch(() => "");
      await git(repoRoot, ["worktree", "prune"]).catch(() => "");
      if (task.branchName) {
        await git(repoRoot, ["branch", "-D", task.branchName]).catch(() => "");
      }
      const taskWorktreeDir = path.join(this.stateRoot, "worktrees", task.id);
      await rm(taskWorktreeDir, { recursive: true, force: true }).catch(() => "");
    }

    const reviewDir = path.join(this.stateRoot, "reviews", task.id);
    await rm(reviewDir, { recursive: true, force: true }).catch(() => "");
    const reviewArchive = path.join(this.stateRoot, "reviews", "archive", `${task.id}.json`);
    await rm(reviewArchive, { force: true }).catch(() => "");

    return task;
  }

  /**
   * Replays the source task's exact worktree change set (tracked diff plus
   * untracked files) into a freshly created target worktree, so a handoff task
   * starts from the carried changes instead of the bare repository head.
   */
  async carryWorktreeChanges(sourceTaskId: string, targetWorktree: string): Promise<void> {
    const task = await this.requireTask(sourceTaskId);
    const patch = await git(task.worktreePath, ["diff", "--binary", "--full-index", "--no-ext-diff", task.baseHead, "--"]);
    if (patch.trim()) {
      const temporary = await mkdtemp(path.join(os.tmpdir(), "ctx-handoff-"));
      const patchPath = path.join(temporary, "handoff.patch");
      await writeFile(patchPath, patch);
      try {
        await execFileAsync("git", ["apply", "--binary", "--3way", "--whitespace=nowarn", patchPath], {
          cwd: targetWorktree,
          encoding: "utf8",
          maxBuffer: 10 * 1024 * 1024,
        });
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    }
    const untracked = await git(task.worktreePath, ["ls-files", "--others", "--exclude-standard", "-z"]);
    for (const repoPath of untracked.split("\0").filter(Boolean)) {
      const sourcePath = path.join(task.worktreePath, repoPath);
      const entry = await stat(sourcePath).catch(() => null);
      if (!entry?.isFile()) continue;
      const targetPath = path.join(targetWorktree, repoPath);
      await mkdir(path.dirname(targetPath), { recursive: true });
      await fs.promises.copyFile(sourcePath, targetPath);
    }
  }

  async linkHandoffTasks(sourceTaskId: string, targetTaskId: string): Promise<void> {
    const state = await this.loadState();
    const source = state.tasks[sourceTaskId];
    const target = state.tasks[targetTaskId];
    if (!source) throw new Error(`Unknown task: ${sourceTaskId}`);
    if (!target) throw new Error(`Unknown task: ${targetTaskId}`);
    const now = this.isoNow();
    state.tasks[sourceTaskId] = { ...source, handedOffToTaskId: targetTaskId, updatedAt: now };
    state.tasks[targetTaskId] = { ...target, handedOffFromTaskId: sourceTaskId, updatedAt: now };
    await this.saveState(state);
  }

  async previewCtxInit(taskId: string): Promise<CtxInitPreview> {
    const task = await this.requireTask(taskId);
    if (task.ctxInit !== "pending") {
      return { taskId, worktreePath: task.worktreePath, required: false, files: [] };
    }

    const temporary = await mkdtemp(path.join(os.tmpdir(), "ctx-init-preview-"));
    try {
      initializeProject(temporary);
      const ctxRoot = path.join(temporary, ".ctx");
      const files = await listPreviewFiles(ctxRoot);
      return { taskId, worktreePath: task.worktreePath, required: true, files };
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }

  async confirmCtxInit(taskId: string): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.ctxInit !== "pending") return task;

    await assertDirectory(task.worktreePath);
    initializeProject(task.worktreePath);
    const updated: TaskRecord = {
      ...applyTaskStatus(task, "ready_to_run", this.isoNow(), null),
      ctxInit: "initialized",
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async discoverSources(taskId: string): Promise<SourceInventory> {
    const task = await this.requireTask(taskId);
    const inventory = await discoverHighSignalSources(task);
    const overview = await buildProjectOverview(task.worktreePath, inventory);
    const previewToken = randomBytes(24).toString("hex");
    this.candidatePreviews.set(previewToken, {
      repoId: task.repoId,
      taskId,
      inventoryHash: inventory.inventoryHash,
      overviewHash: projectOverviewHash(overview),
    });
    return { ...inventory, previewToken, overview };
  }

  async discoverProjectSources(repoId: string): Promise<SourceInventory> {
    const subject = await this.projectMemorySubject(repoId, true);
    const inventory = await discoverHighSignalSources(subject);
    const overview = await buildProjectOverview(subject.worktreePath, inventory);
    const previewToken = randomBytes(24).toString("hex");
    this.candidatePreviews.set(previewToken, {
      repoId,
      taskId: null,
      inventoryHash: inventory.inventoryHash,
      overviewHash: projectOverviewHash(overview),
    });
    return { ...inventory, taskId: null, previewToken, overview };
  }

  async startMemoryInterview(
    taskId: string,
    approvedInventoryHash: string,
    previewToken: string,
    runtimeTarget: RuntimeTarget | null = null,
    locale = "en-US",
  ): Promise<MemoryInterview> {
    const task = await this.requireCandidatePreview(taskId, approvedInventoryHash, previewToken);
    return this.startInterview(task, taskId, approvedInventoryHash, previewToken, runtimeTarget ?? taskRuntimeTarget(task), locale);
  }

  async startProjectMemoryInterview(
    repoId: string,
    approvedInventoryHash: string,
    previewToken: string,
    runtimeTarget: RuntimeTarget = defaultRuntimeTarget(),
    locale = "en-US",
  ): Promise<MemoryInterview> {
    const subject = await this.requireProjectCandidatePreview(repoId, approvedInventoryHash, previewToken);
    return this.startInterview(subject, null, approvedInventoryHash, previewToken, runtimeTarget, locale);
  }

  private async startInterview(
    task: TaskRecord,
    taskId: string | null,
    approvedInventoryHash: string,
    previewToken: string,
    runtimeTarget: RuntimeTarget,
    locale: string,
  ): Promise<MemoryInterview> {
    if (!this.candidateGenerator?.planInterview) {
      throw new Error("Project Context interview is not configured.");
    }
    const inventory = await discoverHighSignalSources(task);
    if (inventory.inventoryHash !== approvedInventoryHash) {
      throw new Error("Project sources changed since preview. Scan the project again before continuing.");
    }
    const approvedInventory = { ...inventory, previewToken };
    const [sources, overview] = await Promise.all([
      readInventorySourceContents(task.worktreePath, inventory),
      buildProjectOverview(task.worktreePath, inventory),
    ]);
    if (this.candidatePreviews.get(previewToken)?.overviewHash !== projectOverviewHash(overview)) {
      throw new Error("Project structure changed since preview. Scan the project again before continuing.");
    }
    const plan = await this.candidateGenerator.planInterview({
      task,
      inventory: approvedInventory,
      sources,
      overview,
      runtimeTarget,
      locale,
    });
    await this.assertInterviewTargetStillValid(task.repoId, taskId);
    const turns: MemoryInterviewTurn[] = plan.firstQuestion
      ? [{ ...plan.firstQuestion, answer: null }]
      : [];
    const session: MemoryInterviewSession = {
      repoId: task.repoId,
      taskId,
      inventoryHash: approvedInventoryHash,
      opening: plan.opening,
      outline: plan.outline,
      turns,
      overview,
      runtimeTarget,
      locale,
      startedAt: this.isoNow(),
      pending: false,
    };
    this.memoryInterviews.set(previewToken, session);
    return memoryInterviewView(session, previewToken);
  }

  async answerMemoryInterview(
    taskId: string,
    approvedInventoryHash: string,
    previewToken: string,
    questionId: string,
    answer: string,
  ): Promise<MemoryInterview> {
    return this.answerInterview(taskId, null, approvedInventoryHash, previewToken, questionId, answer);
  }

  async answerProjectMemoryInterview(
    repoId: string,
    approvedInventoryHash: string,
    previewToken: string,
    questionId: string,
    answer: string,
  ): Promise<MemoryInterview> {
    return this.answerInterview(null, repoId, approvedInventoryHash, previewToken, questionId, answer);
  }

  private async answerInterview(
    taskId: string | null,
    repoId: string | null,
    approvedInventoryHash: string,
    previewToken: string,
    questionId: string,
    answer: string,
  ): Promise<MemoryInterview> {
    if (!this.candidateGenerator?.continueInterview) {
      throw new Error("Adaptive project Context interview is not configured.");
    }
    const session = this.requireMemoryInterview(taskId, repoId, approvedInventoryHash, previewToken);
    if (session.pending) throw new Error("The kickoff meeting is already processing an answer.");
    const current = session.turns.at(-1);
    if (!current || current.answer !== null) throw new Error("The kickoff meeting has no question waiting for an answer.");
    if (current.id !== questionId) throw new Error("The kickoff answer does not match the current question.");
    session.pending = true;
    const answeredTurns = session.turns.map((turn) => turn.id === questionId
      ? { ...turn, answer: answer.trim() }
      : turn);
    try {
      const { task, inventory, sources, overview } = await this.reloadInterviewContext(
        session,
        approvedInventoryHash,
        previewToken,
        "during the interview",
      );
      let turns = answeredTurns;
      if (turns.length < MAX_MEMORY_QUESTIONS) {
        const step = await this.candidateGenerator.continueInterview({
          task,
          inventory,
          sources,
          overview,
          outline: session.outline,
          turns,
          runtimeTarget: session.runtimeTarget,
          locale: session.locale,
        });
        if (step.decision === "ask" && step.question) {
          turns = [...turns, { id: `q${turns.length + 1}`, ...step.question, answer: null }];
        }
      }
      await this.assertInterviewTargetStillValid(session.repoId, session.taskId);
      session.turns = turns;
      session.overview = overview;
      return memoryInterviewView(session, previewToken);
    } finally {
      session.pending = false;
    }
  }

  async completeMemoryInterview(
    taskId: string,
    approvedInventoryHash: string,
    previewToken: string,
  ): Promise<CandidateGenerationResult> {
    return this.completeInterview(taskId, null, approvedInventoryHash, previewToken);
  }

  async completeProjectMemoryInterview(
    repoId: string,
    approvedInventoryHash: string,
    previewToken: string,
  ): Promise<CandidateGenerationResult> {
    return this.completeInterview(null, repoId, approvedInventoryHash, previewToken);
  }

  private async completeInterview(
    taskId: string | null,
    repoId: string | null,
    approvedInventoryHash: string,
    previewToken: string,
  ): Promise<CandidateGenerationResult> {
    if (!this.candidateGenerator?.synthesize) {
      throw new Error("Project Context synthesis is not configured.");
    }
    const session = this.requireMemoryInterview(taskId, repoId, approvedInventoryHash, previewToken);
    if (session.pending) throw new Error("Wait for the current kickoff answer before wrapping up.");
    session.pending = true;
    try {
      const completedTurns = session.turns.filter((turn) => turn.answer !== null);
      const { task, inventory, sources, overview } = await this.reloadInterviewContext(
        session,
        approvedInventoryHash,
        previewToken,
        "during the interview",
      );
      const meeting = completedTurns.some((turn) => Boolean(turn.answer?.trim()))
        ? kickoffMeetingSource(task, session, completedTurns)
        : null;
      const approvedInventory: SourceInventory = meeting
        ? {
            ...inventory,
            previewToken,
            sources: [...inventory.sources, meeting.item].sort((left, right) => left.path.localeCompare(right.path)),
            inventoryHash: sourceInventoryHash([...inventory.sources, meeting.item]),
        }
        : { ...inventory, previewToken };
      const synthesisSources = meeting ? [...sources, { ...meeting.item, content: meeting.content }] : sources;
      const synthesisOverview = meeting
        ? {
            ...overview,
            sourceCount: overview.sourceCount + 1,
            excerptChars: overview.excerptChars + meeting.content.length,
          }
        : overview;
      const drafts = await this.candidateGenerator.synthesize({
        task,
        inventory: approvedInventory,
        sources: synthesisSources,
        overview: synthesisOverview,
        outline: session.outline,
        turns: completedTurns,
        runtimeTarget: session.runtimeTarget,
        locale: session.locale,
      });
      const latestState = await this.loadState();
      await this.assertInterviewTargetStillValid(session.repoId, session.taskId, latestState);
      const latestTask = session.taskId ? latestState.tasks[session.taskId] : task;
      if (!latestTask) throw new Error("Project kickoff target disappeared during memory synthesis.");
      if (session.taskId === null) initializeProject(task.worktreePath);
      if (meeting) await writeKickoffMeeting(task.worktreePath, meeting.item.path, meeting.content);
      const result = await this.recordCandidateDrafts(
        latestState,
        latestTask,
        drafts,
        session.runtimeTarget.runtimeId,
        approvedInventory,
        session.taskId,
      );
      this.memoryInterviews.delete(previewToken);
      return result;
    } finally {
      session.pending = false;
    }
  }

  private requireMemoryInterview(
    taskId: string | null,
    repoId: string | null,
    approvedInventoryHash: string,
    previewToken: string,
  ): MemoryInterviewSession {
    const session = this.memoryInterviews.get(previewToken);
    if (
      !session ||
      session.taskId !== taskId ||
      (repoId !== null && session.repoId !== repoId) ||
      session.inventoryHash !== approvedInventoryHash
    ) {
      throw new Error("Project Context interview is missing, stale, or belongs to another project. Start again.");
    }
    return session;
  }

  private async reloadInterviewContext(
    session: MemoryInterviewSession,
    approvedInventoryHash: string,
    previewToken: string,
    timing: string,
  ): Promise<{
    task: TaskRecord;
    inventory: SourceInventory;
    sources: Array<SourceInventoryItem & { content: string }>;
    overview: ProjectOverview;
  }> {
    const task = session.taskId
      ? await this.requireCandidatePreview(session.taskId, approvedInventoryHash, previewToken)
      : await this.requireProjectCandidatePreview(session.repoId, approvedInventoryHash, previewToken);
    const inventory = await discoverHighSignalSources(task);
    if (inventory.inventoryHash !== approvedInventoryHash) {
      throw new Error(`Project sources changed ${timing}. Start again with a fresh scan.`);
    }
    const [sources, overview] = await Promise.all([
      readInventorySourceContents(task.worktreePath, inventory),
      buildProjectOverview(task.worktreePath, inventory),
    ]);
    if (this.candidatePreviews.get(previewToken)?.overviewHash !== projectOverviewHash(overview)) {
      throw new Error(`Project structure changed ${timing}. Start again with a fresh scan.`);
    }
    return { task, inventory: { ...inventory, taskId: session.taskId, previewToken }, sources, overview };
  }

  async generateCandidates(
    taskId: string,
    approvedInventoryHash: string,
    previewToken: string,
  ): Promise<CandidateGenerationResult> {
    if (!this.candidateGenerator) {
      throw new Error("Candidate generator is not configured.");
    }
    if (!approvedInventoryHash?.trim() || !previewToken?.trim()) {
      throw new Error("Discover and preview context sources before generating candidates.");
    }
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (!canGenerateCandidates(task)) {
      throw new Error(`Task status ${task.status} does not allow candidate generation.`);
    }

    const approvedPreview = this.candidatePreviews.get(previewToken);
    if (
      !approvedPreview ||
      approvedPreview.taskId !== taskId ||
      approvedPreview.inventoryHash !== approvedInventoryHash
    ) {
      throw new Error("Candidate source preview is missing, stale, or belongs to another task. Discover sources again.");
    }

    const inventory = await discoverHighSignalSources(task);
    if (inventory.inventoryHash !== approvedInventoryHash) {
      throw new Error("Context sources changed since preview. Discover sources again before generating candidates.");
    }
    const sources = await readInventorySourceContents(task.worktreePath, inventory);
    const approvedInventory = { ...inventory, previewToken };
    const drafts = await this.candidateGenerator.generate({ task, inventory: approvedInventory, sources });

    // Candidate generation can take a while. Reload instead of saving the pre-provider
    // snapshot, which could otherwise overwrite a newer task status or review.
    const latestState = await this.loadState();
    const latestTask = latestState.tasks[taskId];
    if (!latestTask) throw new Error(`Unknown task: ${taskId}`);
    if (!canGenerateCandidates(latestTask)) {
      throw new Error(`Task status changed to ${latestTask.status} during candidate generation; results were discarded.`);
    }
    return this.recordCandidateDrafts(latestState, latestTask, drafts, taskRuntimeTarget(latestTask).runtimeId, approvedInventory);
  }

  async importCandidateDrafts(taskId: string, drafts: CandidateDraft[], origin: RuntimeId | "imported" = "imported"): Promise<CandidateGenerationResult> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    assertTaskContextMutable(task, "import candidates");
    const inventory = await discoverHighSignalSources(task);
    return this.recordCandidateDrafts(state, task, drafts, origin, inventory);
  }

  async listCandidates(taskId: string): Promise<CandidateRecord[]> {
    await this.requireTask(taskId);
    const state = await this.loadState();
    return Object.values(state.candidates)
      .filter((candidate) => candidate.taskId === taskId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async listProjectCandidates(repoId: string): Promise<CandidateRecord[]> {
    await this.projectMemorySubject(repoId);
    const state = await this.loadState();
    return Object.values(state.candidates)
      .filter((candidate) => candidate.repoId === repoId && candidate.taskId === null)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async protectCandidate(candidateId: string): Promise<CandidateRecord> {
    const state = await this.loadState();
    const candidate = state.candidates[candidateId];
    if (!candidate) throw new Error(`Unknown candidate: ${candidateId}`);
    if (candidate.decision !== "pending") throw new Error(`Candidate is already ${candidate.decision}.`);
    const task = candidate.taskId ? state.tasks[candidate.taskId] : null;
    if (candidate.taskId && !task) throw new Error(`Unknown task: ${candidate.taskId}`);
    if (task) assertTaskContextMutable(task, "protect a candidate");
    const subject = task ?? await this.projectMemorySubject(candidate.repoId);
    const inventory = inventoryFromCandidate(subject, candidate);
    const validation = validateCandidateDraft(subject.worktreePath, candidate, inventory);
    if (!validation.ok) {
      throw new Error(`Candidate evidence is stale or invalid: ${validation.issue}`);
    }
    if (!task || task.ctxInit === "pending") initializeProject(subject.worktreePath);
    const acceptedClaimId = acceptCandidateAsClaim(subject.worktreePath, candidate);
    const updated: CandidateRecord = {
      ...candidate,
      decision: "protected",
      acceptedClaimId,
      updatedAt: this.isoNow(),
    };
    state.candidates[candidateId] = updated;
    if (task?.ctxInit === "pending") {
      state.tasks[task.id] = { ...task, ctxInit: "initialized", updatedAt: this.isoNow() };
    }
    await this.saveState(state);
    return updated;
  }

  async useCandidateForTask(candidateId: string): Promise<CandidateRecord> {
    const state = await this.loadState();
    const candidate = state.candidates[candidateId];
    if (!candidate) throw new Error(`Unknown candidate: ${candidateId}`);
    if (candidate.taskId === null) throw new Error("Project kickoff memory cannot be limited to a task.");
    return this.updateCandidateDecision(candidateId, "task_only", { revalidate: true });
  }

  async ignoreCandidate(candidateId: string): Promise<CandidateRecord> {
    return this.updateCandidateDecision(candidateId, "ignored");
  }

  async buildTaskBriefing(taskId: string): Promise<TaskBriefing> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    assertTaskContextMutable(task, "build a task briefing");
    const candidates = Object.values(state.candidates).filter((candidate) => candidate.taskId === taskId);
    for (const candidate of candidates.filter((item) => item.decision === "task_only")) {
      const validation = validateCandidateDraft(task.worktreePath, candidate, inventoryFromCandidate(task, candidate));
      if (!validation.ok) {
        throw new Error(`Task-only candidate evidence is stale or invalid: ${validation.issue}`);
      }
    }
    const briefing = buildBriefing(task, candidates);
    const saved: TaskBriefing = { ...briefing, createdAt: this.isoNow() };
    state.briefings[taskId] = saved;
    await this.saveState(state);
    return saved;
  }

  async getTaskBriefing(taskId: string): Promise<TaskBriefing | null> {
    const state = await this.loadState();
    if (!state.tasks[taskId]) throw new Error(`Unknown task: ${taskId}`);
    return structuredClone(state.briefings[taskId] ?? null);
  }

  async getTaskContext(taskId: string): Promise<ProjectContextSnapshot> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    return projectContextSnapshot(task.repoId, task.worktreePath, this.isoNow());
  }

  async verifyTaskClaim(taskId: string, claimId: string): Promise<string[]> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    assertTaskContextMutable(task, "verify a claim");
    if (task.status === "delivery_review") {
      await this.verifyImpactedClaim(taskId, claimId);
      return [claimId];
    }
    return verifyClaims(task.worktreePath, [claimId]);
  }

  async saveTaskClaim(
    taskId: string,
    claim: ContextClaimDraft,
    previousId: string | null = null,
  ): Promise<string> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    assertTaskContextMutable(task, "save a claim");
    return upsertClaimObject(task.worktreePath, contextClaimFromDraft(claim), previousId);
  }

  async deleteTaskClaim(taskId: string, claimId: string): Promise<string> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    assertTaskContextMutable(task, "delete a claim");
    return deleteClaimObject(task.worktreePath, claimId);
  }

  async getLatestDeliveryReview(taskId: string): Promise<DeliveryReview | null> {
    const state = await this.loadState();
    if (!state.tasks[taskId]) throw new Error(`Unknown task: ${taskId}`);
    return this.store.getDeliveryReview(taskId);
  }

  async readCheckLog(taskId: string, input: { startLine: number; lineCount: number }): Promise<string> {
    const state = await this.loadState();
    if (!state.tasks[taskId]) throw new Error(`Unknown task: ${taskId}`);
    const review = await this.store.getDeliveryReview(taskId);
    if (!review || review.check.ran === false) {
      throw new Error("No acceptance check log for this task yet.");
    }
    let text = "";
    try {
      text = await readFile(reviewCheckLogPath(this.stateRoot, taskId), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      text = [review.check.stdout, review.check.stderr].filter(Boolean).join("\n");
    }
    return formatCheckLogRead({
      command: review.check.command,
      text,
      totalBytes: review.check.logBytes ?? Buffer.byteLength(text, "utf8"),
      startLine: input.startLine,
      lineCount: input.lineCount,
    });
  }

  async getWorktreeFingerprint(taskId: string): Promise<string> {
    const task = await this.requireTask(taskId);
    await assertDirectory(task.worktreePath);
    return computeWorktreeFingerprint(task.worktreePath, task.baseHead);
  }

  async captureDeliverySnapshot(taskId: string): Promise<CapturedDeliverySnapshot> {
    const task = await this.requireTask(taskId);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot capture delivery evidence.`);
    }
    await assertDirectory(task.worktreePath);
    const snapshot = await collectDeliverySnapshot(task.worktreePath, task.baseHead, task.ctxInit === "pending");
    return {
      taskId,
      baseHead: task.baseHead,
      repositoryHead: await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => null),
      changedFiles: snapshot.changedFiles,
      diffStat: snapshot.diffStat,
      diffText: snapshot.diffText,
      impacts: snapshot.ctx.impacts,
      ctxDiagnostics: snapshot.ctx.diagnostics,
      worktreeFingerprint: snapshot.fingerprint,
      snapshotStable: snapshot.stable,
      capturedAt: this.isoNow(),
    };
  }

  async runConfiguredProjectCheck(
    taskId: string,
    options: { signal?: AbortSignal; onEvent?: (event: DeliveryCheckEvent) => void } = {},
  ): Promise<CheckResult> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    // A task-level check command wins; otherwise fall back to the project's acceptance check.
    const command = task.checkCommand.trim() || state.repos[task.repoId]?.acceptCheck?.trim() || "";
    const timeoutMs = state.repos[task.repoId]?.acceptCheckTimeoutMs ?? this.checkTimeoutMs;
    const baseEnvironment = this.checkEnvironment ?? await runtimeProcessEnvironment();
    const currentBranch = await git(task.worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"])
      .then((value) => value.trim())
      .catch(() => task.branchName);
    options.onEvent?.({ taskId, kind: "started", command, timeoutMs });
    return runCheckCommand(task.worktreePath, command, {
      timeoutMs,
      env: {
        ...baseEnvironment,
        CTX_WORKTREE: task.worktreePath,
        CTX_BRANCH: currentBranch,
      },
      logPath: reviewCheckLogPath(this.stateRoot, taskId),
      onOutput: (stream, text) => options.onEvent?.({ taskId, kind: "output", stream, text }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  }

  async assembleDeliveryReview(
    taskId: string,
    snapshot: CapturedDeliverySnapshot,
    check: CheckResult,
  ): Promise<DeliveryReview> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (snapshot.taskId !== taskId || snapshot.baseHead !== task.baseHead) {
      throw new Error("Delivery snapshot does not belong to this task baseline.");
    }
    const previous = state.deliveryReviews[taskId] ?? null;
    const provisionalDecision = previous?.provisionalDecision ?? null;
    const reviewBlockers = deliveryAcceptBlockers(snapshot.impacts, snapshot.ctxDiagnostics, snapshot.snapshotStable);
    const acceptBlockers = [...reviewBlockers, ...checkCommandBlockers(check)];
    const now = this.isoNow();
    const review: DeliveryReview = {
      id: previous?.id ?? `review_${this.idGenerator()}`,
      taskId,
      baseHead: task.baseHead,
      worktreePath: task.worktreePath,
      check,
      changedFiles: snapshot.changedFiles,
      diffStat: snapshot.diffStat,
      diffText: snapshot.diffText,
      impacts: snapshot.impacts,
      ctxDiagnostics: snapshot.ctxDiagnostics,
      worktreeFingerprint: snapshot.worktreeFingerprint,
      snapshotStable: snapshot.snapshotStable,
      resolutions: previous?.resolutions ?? [],
      provisionalDecision,
      canAccept: reviewBlockers.length === 0,
      acceptBlockers,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    await this.store.update((live) => {
      const current = live.tasks[taskId];
      if (!current) throw new Error(`Unknown task: ${taskId}`);
      live.deliveryReviews[taskId] = review;
      if (current.status === "accepted" || current.status === "abandoned") return;
      live.tasks[taskId] = applyTaskStatus(
        current,
        "delivery_review",
        now,
        reviewBlockers.length > 0 ? reviewBlockers.join(" ") : null,
      );
    });
    return review;
  }

  async runDeliveryReview(taskId: string, options: { signal?: AbortSignal } = {}): Promise<DeliveryReview> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot enter delivery review again.`);
    }
    await assertDirectory(task.worktreePath);

    await this.store.update((live) => {
      const current = live.tasks[taskId];
      if (!current) throw new Error(`Unknown task: ${taskId}`);
      if (current.status === "accepted" || current.status === "abandoned") {
        throw new Error(`Task is ${current.status} and cannot enter delivery review again.`);
      }
      live.tasks[taskId] = applyTaskStatus(current, "checking", this.isoNow(), null);
    });

    if (options.signal?.aborted) {
      await this.setTaskStatus(taskId, "needs_attention", "Delivery review was cancelled.");
      throw new Error("Delivery review was cancelled.");
    }
    const command = task.checkCommand.trim() || state.repos[task.repoId]?.acceptCheck?.trim() || "";
    const snapshot = await this.captureDeliverySnapshot(taskId);
    if (options.signal?.aborted) {
      await this.setTaskStatus(taskId, "needs_attention", "Delivery review was cancelled.");
      throw new Error("Delivery review was cancelled.");
    }
    return this.assembleDeliveryReview(taskId, snapshot, pendingCheckResult(command));
  }

  async recordProvisionalDecision(taskId: string, decision: ProvisionalDecision): Promise<DeliveryReview> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status !== "delivery_review") {
      throw new Error(`Task must be in delivery_review before recording a provisional decision; found ${task.status}.`);
    }
    const review = state.deliveryReviews[taskId];
    if (!review) throw new Error("Run delivery review before recording a provisional decision.");
    const reviewBlockers = deliveryAcceptBlockers(review.impacts, review.ctxDiagnostics, review.snapshotStable);
    const acceptBlockers = [...reviewBlockers, ...checkCommandBlockers(review.check)];
    const updated: DeliveryReview = {
      ...review,
      provisionalDecision: decision,
      canAccept: reviewBlockers.length === 0,
      acceptBlockers,
      updatedAt: this.isoNow(),
    };
    state.deliveryReviews[taskId] = updated;
    await this.saveState(state);
    return (await this.store.getDeliveryReview(taskId)) ?? updated;
  }

  async verifyImpactedClaim(taskId: string, claimId: string): Promise<DeliveryReview> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status !== "delivery_review") {
      throw new Error(`Task must be in delivery_review before verifying an impacted claim; found ${task.status}.`);
    }
    const existing = state.deliveryReviews[taskId];
    if (!existing) throw new Error("Run delivery review before verifying an impacted claim.");
    const before = existing.impacts.find((impact) => impact.claimId === claimId);
    if (!before) throw new Error(`Claim is not currently impacted in this review: ${claimId}`);
    verifyClaims(task.worktreePath, [claimId]);
    const reviewed = await this.runDeliveryReview(taskId);
    const latest = await this.loadState();
    const current = latest.deliveryReviews[taskId] ?? reviewed;
    const resolution: DeliveryResolution = {
      id: `resolution_${this.idGenerator()}`,
      claimId,
      resolvedAt: this.isoNow(),
      before,
      afterImpacts: current.impacts.filter((impact) => impact.claimId === claimId),
    };
    const updated: DeliveryReview = {
      ...current,
      resolutions: [...current.resolutions, resolution],
    };
    const reviewBlockers = deliveryAcceptBlockers(updated.impacts, updated.ctxDiagnostics, updated.snapshotStable);
    updated.acceptBlockers = [...reviewBlockers, ...checkCommandBlockers(updated.check)];
    updated.canAccept = reviewBlockers.length === 0;
    updated.updatedAt = this.isoNow();
    latest.deliveryReviews[taskId] = updated;
    const liveTask = latest.tasks[taskId] ?? task;
    if (liveTask.status !== "accepted" && liveTask.status !== "abandoned") {
      latest.tasks[taskId] = applyTaskStatus(
        liveTask,
        "delivery_review",
        updated.updatedAt,
        reviewBlockers.length > 0 ? reviewBlockers.join(" ") : null,
      );
    }
    await this.saveState(latest);
    return (await this.store.getDeliveryReview(taskId)) ?? updated;
  }

  async acceptDelivery(
    taskId: string,
    options: {
      onCheckEvent?: (event: DeliveryCheckEvent) => void;
      signal?: AbortSignal;
      skipCheck?: boolean;
    } = {},
  ): Promise<DeliveryReceipt> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status !== "delivery_review") {
      throw new Error(`Task must be in delivery_review before accepting delivery; found ${task.status}.`);
    }
    const review = state.deliveryReviews[taskId];
    if (!review) throw new Error("Run delivery review before accepting delivery.");
    const currentFingerprint = await computeWorktreeFingerprint(task.worktreePath, task.baseHead);
    const fingerprintBlocker = currentFingerprint === review.worktreeFingerprint
      ? []
      : ["Worktree changed after the last delivery review. Run delivery review again."];
    const reviewBlockers = [
      ...deliveryAcceptBlockers(review.impacts, review.ctxDiagnostics, review.snapshotStable),
      ...fingerprintBlocker,
    ];
    if (reviewBlockers.length > 0) {
      throw new Error(`Delivery cannot be accepted: ${reviewBlockers.join(" ")}`);
    }

    const check = options.skipCheck
      ? skippedCheckResult(task.checkCommand.trim() || state.repos[task.repoId]?.acceptCheck?.trim() || "")
      : await this.runConfiguredProjectCheck(taskId, {
          ...(options.onCheckEvent ? { onEvent: options.onCheckEvent } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        });
    const checkBlockers = checkCommandBlockers(check);
    const now = this.isoNow();
    const updated: DeliveryReview = {
      ...review,
      check,
      acceptBlockers: [...reviewBlockers, ...checkBlockers],
      canAccept: reviewBlockers.length === 0,
      updatedAt: now,
    };
    state.deliveryReviews[taskId] = updated;
    if (checkBlockers.length > 0) {
      state.tasks[taskId] = applyTaskStatus(task, "delivery_review", now, checkBlockers.join(" "));
      await this.saveState(state);
      throw new Error(`Delivery cannot be accepted: ${checkBlockers.join(" ")}`);
    }

    const receipt: DeliveryReceipt = {
      id: `receipt_${this.idGenerator()}`,
      taskId,
      acceptedAt: now,
      baseHead: review.baseHead,
      worktreePath: review.worktreePath,
      checkCommand: check.command,
      checkExitCode: check.exitCode,
      ...(check.skipped ? { checkSkipped: true } : {}),
      changedFiles: review.changedFiles,
      impacts: review.impacts,
      ctxDiagnostics: review.ctxDiagnostics,
      worktreeFingerprint: review.worktreeFingerprint,
      reviewId: review.id,
      resolutions: review.resolutions,
      provisionalDecision: review.provisionalDecision,
      finalDecision: "accepted",
    };
    const repo = state.repos[task.repoId];
    const diffBaseHead = repo
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot)
      : task.baseHead;
    const captured = await this.readLiveDiffLedger(task, "accept", diffBaseHead);
    state.deliveryReceipts[receipt.id] = receipt;
    state.tasks[taskId] = {
      ...applyTaskStatus(task, "accepted", receipt.acceptedAt, null),
      ...(captured ? { diffLedger: captured } : {}),
    };
    await this.saveState(state);
    return receipt;
  }

  async listProjectWorktrees(repoId: string): Promise<ProjectWorktreeSnapshot> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const tasks = Object.values(state.tasks).filter((task) => task.repoId === repoId);
    return inspectProjectWorktrees({
      repoId,
      repoRoot: repo.repoRoot,
      tasks,
      loadedAt: this.isoNow(),
    });
  }

  async removeProjectWorktree(repoId: string, worktreePath: string, force = false): Promise<ProjectWorktreeSnapshot> {
    const snapshot = await this.listProjectWorktrees(repoId);
    await removeInspectedWorktree({
      repoRoot: snapshot.repoRoot,
      snapshot,
      worktreePath,
      force,
    });
    return this.listProjectWorktrees(repoId);
  }

  async removeStaleProjectWorktrees(repoId: string): Promise<ProjectWorktreeSnapshot> {
    const snapshot = await this.listProjectWorktrees(repoId);
    const failures: string[] = [];
    for (const worktree of bulkRemovableWorktrees(snapshot)) {
      try {
        await removeInspectedWorktree({
          repoRoot: snapshot.repoRoot,
          snapshot,
          worktreePath: worktree.path,
          force: worktree.dirty,
        });
      } catch (error) {
        failures.push(`${path.basename(worktree.path)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const next = await this.listProjectWorktrees(repoId);
    if (failures.length > 0) {
      throw new Error(`Could not remove ${failures.length} worktree${failures.length === 1 ? "" : "s"}. ${failures.join(" ")}`);
    }
    return next;
  }

  async listProjectFileTree(repoId: string, taskId: string | null, view?: "changes" | "all"): Promise<ProjectFileTree> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);

    if (!taskId) {
      await assertDirectory(repo.repoRoot);
      return inspectProjectFileTree({
        repoId,
        cwd: repo.repoRoot,
        rootName: repo.name,
      });
    }

    const task = state.tasks[taskId];
    if (!task || task.repoId !== repoId) throw new Error(`Unknown task: ${taskId}`);

    const worktree = await stat(task.worktreePath).catch(() => null);
    if (!worktree?.isDirectory()) {
      const ledger = task.diffLedger;
      if (ledger?.files && ledger.files.length > 0) {
        return treeFromDiffFiles({
          repoId,
          cwd: task.worktreePath,
          rootName: repo.name,
          files: ledger.files,
          totalChanged: ledger.changed,
          totalAdditions: ledger.additions,
          totalDeletions: ledger.deletions,
          ...(ledger.dirty !== undefined ? { dirty: ledger.dirty } : {}),
        });
      }
      return {
        repoId,
        cwd: task.worktreePath,
        rootName: repo.name,
        truncated: false,
        entries: [],
        stats: {
          files: 0,
          changed: ledger?.changed ?? 0,
          additions: ledger?.additions ?? 0,
          deletions: ledger?.deletions ?? 0,
        },
        view: "changes",
        dirty: ledger?.dirty ?? false,
        frozen: true,
        note: ledger ? "Diff snapshot recorded without file list." : "Task worktree is no longer available.",
      };
    }

    const cold = task.status === "accepted" || task.status === "abandoned";
    const source = cold ? (task.status === "accepted" ? "accept" : "abandon") : "inspect";
    const diffBaseHead = await this.resolveTaskDiffBaseHead(task, repo.repoRoot);
    const captured = await this.readLiveDiffLedger(task, source, diffBaseHead);
    if (captured && (cold || !taskDiffLedgerPayloadEqual(task.diffLedger, captured))) {
      state.tasks[taskId] = { ...task, diffLedger: captured };
      await this.saveState(state);
    }

    return inspectProjectFileTree({
      repoId,
      cwd: task.worktreePath,
      rootName: repo.name,
      baseHead: diffBaseHead,
      view: view ?? "changes",
    });
  }

  async listWorktreeDiffSummary(repoId: string, taskId: string | null): Promise<WorktreeDiffSummary> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    if (!taskId) {
      await assertDirectory(repo.repoRoot);
      return inspectWorktreeDiffSummary({ repoId, cwd: repo.repoRoot });
    }
    const task = state.tasks[taskId];
    if (!task || task.repoId !== repoId) throw new Error(`Unknown task: ${taskId}`);
    const cold = task.status === "accepted" || task.status === "abandoned";
    if (cold && task.diffLedger) return worktreeDiffSummaryFromLedger(task, task.diffLedger);

    const source = cold ? (task.status === "accepted" ? "accept" : "abandon") : "inspect";
    const diffBaseHead = await this.resolveTaskDiffBaseHead(task, repo.repoRoot);
    const captured = await this.readLiveDiffLedger(task, source, diffBaseHead);
    if (!captured) {
      if (task.diffLedger) return worktreeDiffSummaryFromLedger(task, task.diffLedger);
      return {
        repoId,
        cwd: task.worktreePath,
        changed: 0,
        untracked: 0,
        additions: 0,
        deletions: 0,
        dirty: false,
        frozen: true,
        capturedAt: null,
        baseHead: task.baseHead,
        tipHead: null,
      };
    }
    if (cold || !taskDiffLedgerPayloadEqual(task.diffLedger, captured)) {
      state.tasks[taskId] = { ...task, diffLedger: captured };
      await this.saveState(state);
    }
    if (cold) return worktreeDiffSummaryFromLedger({ ...task, diffLedger: captured }, captured);
    return {
      repoId,
      cwd: task.worktreePath,
      changed: captured.changed,
      untracked: captured.untracked,
      additions: captured.additions,
      deletions: captured.deletions,
      dirty: captured.dirty ?? false,
      frozen: false,
      capturedAt: captured.capturedAt,
      baseHead: captured.baseHead,
      tipHead: captured.tipHead,
    };
  }

  private async readLiveDiffLedger(
    task: TaskRecord,
    source: TaskDiffLedger["source"],
    baseHead = task.baseHead,
  ): Promise<TaskDiffLedger | null> {
    const worktree = await stat(task.worktreePath).catch(() => null);
    if (!worktree?.isDirectory()) return null;
    const tipHead = (await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => "")) || null;
    if (!tipHead) return null;
    const live = await inspectWorktreeDiffSummary({
      repoId: task.repoId,
      cwd: task.worktreePath,
      baseHead,
    });
    return {
      baseHead,
      tipHead,
      capturedAt: this.isoNow(),
      source,
      changed: live.changed,
      untracked: live.untracked,
      additions: live.additions,
      deletions: live.deletions,
      dirty: live.dirty,
      ...(live.files ? { files: live.files } : {}),
    };
  }

  private async resolveTaskDiffBaseHead(task: TaskRecord, repoRoot: string): Promise<string> {
    if (path.resolve(task.worktreePath) === path.resolve(repoRoot)) return task.baseHead;

    const primaryHead = await git(repoRoot, ["rev-parse", "--verify", "HEAD"])
      .then((value) => value.trim())
      .catch(() => "");
    if (!primaryHead || primaryHead === task.baseHead) return task.baseHead;

    const taskHead = await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"])
      .then((value) => value.trim())
      .catch(() => "");
    if (!taskHead) return task.baseHead;

    const primaryAdvancedFromBase = await git(repoRoot, [
      "merge-base",
      "--is-ancestor",
      task.baseHead,
      primaryHead,
    ]).then(() => true).catch(() => false);
    if (!primaryAdvancedFromBase) return task.baseHead;

    const taskContainsPrimary = await git(repoRoot, [
      "merge-base",
      "--is-ancestor",
      primaryHead,
      taskHead,
    ]).then(() => true).catch(() => false);
    return taskContainsPrimary ? primaryHead : task.baseHead;
  }

  async previewProjectFile(repoId: string, taskId: string | null, relativePath: string): Promise<ProjectFilePreview> {
    if (!taskId) {
      const state = await this.loadState();
      const repo = state.repos[repoId];
      if (!repo) throw new Error(`Unknown repository: ${repoId}`);
      await assertDirectory(repo.repoRoot);
      return inspectProjectFilePreview({
        repoId,
        cwd: repo.repoRoot,
        path: relativePath,
      });
    }

    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const task = state.tasks[taskId];
    if (!task || task.repoId !== repoId) throw new Error(`Unknown task: ${taskId}`);

    const worktree = await stat(task.worktreePath).catch(() => null);
    if (!worktree?.isDirectory()) {
      throw new Error("Task worktree is no longer available.");
    }

    return inspectProjectFilePreview({
      repoId,
      cwd: task.worktreePath,
      path: relativePath,
      baseHead: await this.resolveTaskDiffBaseHead(task, repo.repoRoot),
    });
  }

  async resolveWorkspacePath(repoId: string, taskId: string | null): Promise<{ cwd: string; name: string; repoRoot: string }> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    if (!taskId) {
      await assertDirectory(repo.repoRoot);
      return { cwd: repo.repoRoot, name: repo.name, repoRoot: repo.repoRoot };
    }
    const task = state.tasks[taskId];
    if (!task || task.repoId !== repoId) throw new Error(`Unknown task: ${taskId}`);
    const worktree = await stat(task.worktreePath).catch(() => null);
    if (worktree?.isDirectory()) {
      return { cwd: task.worktreePath, name: repo.name, repoRoot: repo.repoRoot };
    }
    await assertDirectory(repo.repoRoot);
    return { cwd: repo.repoRoot, name: repo.name, repoRoot: repo.repoRoot };
  }

  async getProjectContext(repoId: string): Promise<ProjectContextSnapshot> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    return projectContextSnapshot(repoId, repo.repoRoot, this.isoNow());
  }

  async saveProjectClaim(
    repoId: string,
    previousId: string | null,
    expectedFileHash: string | null,
    draft: ContextClaimDraft,
  ): Promise<ProjectContextSnapshot> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    assertProjectContextIdle(state, repoId);

    const current = inspectProject(repo.repoRoot).claims.find((loaded) => loaded.claim.id === previousId);
    if (previousId !== null) {
      if (!current) throw new Error(`Claim no longer exists: ${previousId}`);
      const currentHash = hashFile(current.file_path);
      if (expectedFileHash === null || currentHash !== expectedFileHash) {
        throw new Error("This claim changed on disk. Reload Context before saving your edits.");
      }
    } else if (expectedFileHash !== null) {
      throw new Error("New claims cannot include an existing file hash.");
    }

    upsertClaimObject(repo.repoRoot, contextClaimFromDraft(draft), previousId);
    await this.refreshRepository(repoId);
    return this.getProjectContext(repoId);
  }

  async deleteProjectClaim(
    repoId: string,
    claimId: string,
    expectedFileHash: string,
  ): Promise<ProjectContextSnapshot> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    assertProjectContextIdle(state, repoId);

    const current = inspectProject(repo.repoRoot).claims.find((loaded) => loaded.claim.id === claimId);
    if (!current) throw new Error(`Claim no longer exists: ${claimId}`);
    const currentHash = hashFile(current.file_path);
    if (currentHash !== expectedFileHash) {
      throw new Error("This claim changed on disk. Reload Context before deleting it.");
    }

    deleteClaimObject(repo.repoRoot, claimId);
    await this.refreshRepository(repoId);
    return this.getProjectContext(repoId);
  }

  async verifyProjectClaim(repoId: string, claimId: string): Promise<ProjectContextSnapshot> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    assertProjectContextIdle(state, repoId);
    verifyClaims(repo.repoRoot, [claimId]);
    await this.refreshRepository(repoId);
    return this.getProjectContext(repoId);
  }

  async inspectRepository(repoRoot: string): Promise<ProjectPreflight> {
    const resolvedRoot = await resolveGitRoot(repoRoot);
    const [head, branch, dirtySummary] = await Promise.all([
      git(resolvedRoot, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => null),
      git(resolvedRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).then((value) => value.trim()).catch(() => null),
      gitStatusPorcelain(resolvedRoot),
    ]);
    const ctx = inspectCtx(resolvedRoot);
    const dirty = dirtySummary.length > 0;
    const hasCommit = Boolean(head);
    const inbox = await this.isInboxRepoRoot(resolvedRoot);
    const ctxRemoved = isCtxRemovalDirty(ctx.status, dirtySummary);
    const issue = !hasCommit
      ? "Repository must have at least one commit before creating a task."
      : inbox
        ? null
        : dirty
          ? ctxRemoved
            ? "ctx was removed in this checkout. Restore it from git, or start a new kickoff."
            : "Primary checkout is dirty. Commit, stash, or discard changes before creating a task."
          : ctx.status === "needs_attention"
            ? ctx.summary
            : null;

    return {
      repoId: repoIdForRoot(resolvedRoot),
      repoRoot: resolvedRoot,
      name: inbox ? "Inbox" : path.basename(resolvedRoot) || "repository",
      kind: inbox ? "inbox" : "repo",
      branch,
      head,
      hasCommit,
      dirty,
      dirtySummary,
      ctxStatus: ctx.status,
      ctxSummary: ctx.summary,
      canCreateTask: hasCommit && (inbox || (!dirty && ctx.status !== "needs_attention")),
      canStartKickoff: hasCommit && (inbox || ctxRemoved || (!dirty && ctx.status !== "needs_attention")),
      issue,
      checkedAt: this.isoNow(),
    };
  }

  private assertCanCreatePrimaryTask(preflight: ProjectPreflight, state: DesktopStateV4): void {
    if (!preflight.hasCommit || !preflight.head) {
      throw new Error("Repository must have at least one commit before creating a task.");
    }
    if (preflight.ctxStatus === "needs_attention") {
      throw new Error(preflight.issue ?? preflight.ctxSummary);
    }
    const occupant = Object.values(state.tasks).find((task) => (
      task.repoId === preflight.repoId && taskOccupiesPrimaryCheckout(task)
    ));
    if (occupant) {
      throw new Error(`“${occupant.title}” is already using this checkout.`);
    }
  }

  private async requireTask(taskId: string): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    return task;
  }

  private async projectMemorySubject(repoId: string, requireClean = false): Promise<TaskRecord> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const preflight = requireClean ? await this.inspectRepository(repo.repoRoot) : repo.lastPreflight;
    if (requireClean && !preflight.canStartKickoff) {
      throw new Error(preflight.issue ?? "Commit or stash project changes before starting the kickoff meeting.");
    }
    const now = this.isoNow();
    return {
      id: `project_${repoId}`,
      repoId,
      title: `Project kickoff for ${repo.name}`,
      checkCommand: "",
      runtimeTarget: defaultRuntimeTarget(),
      runtimeSelection: { mode: "override", target: defaultRuntimeTarget() },
      accessMode: "ask",
      ownerAgentId: state.preferences.defaultAgentId,
      agentSnapshot: null,
      status: "ready_to_run",
      ctxInit: preflight.ctxStatus === "uninitialized" ? "pending" : "not_needed",
      branchName: preflight.branch ?? "current",
      baseHead: preflight.head ?? "",
      worktreePath: repo.repoRoot,
      placement: "primary",
      createdAt: now,
      updatedAt: now,
      statusChangedAt: now,
      issue: null,
    };
  }

  private async requireProjectCandidatePreview(
    repoId: string,
    approvedInventoryHash: string,
    previewToken: string,
  ): Promise<TaskRecord> {
    if (!approvedInventoryHash?.trim() || !previewToken?.trim()) {
      throw new Error("Scan and preview project sources before continuing.");
    }
    const subject = await this.projectMemorySubject(repoId, true);
    const approvedPreview = this.candidatePreviews.get(previewToken);
    if (
      !approvedPreview ||
      approvedPreview.repoId !== repoId ||
      approvedPreview.taskId !== null ||
      approvedPreview.inventoryHash !== approvedInventoryHash
    ) {
      throw new Error("Project source preview is missing, stale, or belongs to another project. Scan again.");
    }
    return subject;
  }

  private async assertInterviewTargetStillValid(
    repoId: string,
    taskId: string | null,
    state?: DesktopStateV4,
  ): Promise<void> {
    if (taskId) {
      const task = state?.tasks[taskId] ?? await this.requireTask(taskId);
      if (!task || !canGenerateCandidates(task)) {
        throw new Error(`Task status changed during the project interview; results were discarded.`);
      }
      return;
    }
    await this.projectMemorySubject(repoId, true);
  }

  private async requireCandidatePreview(
    taskId: string,
    approvedInventoryHash: string,
    previewToken: string,
  ): Promise<TaskRecord> {
    if (!approvedInventoryHash?.trim() || !previewToken?.trim()) {
      throw new Error("Scan and preview project sources before continuing.");
    }
    const task = await this.requireTask(taskId);
    if (!canGenerateCandidates(task)) {
      throw new Error(`Task status ${task.status} does not allow project Context changes.`);
    }
    const approvedPreview = this.candidatePreviews.get(previewToken);
    if (
      !approvedPreview ||
      approvedPreview.repoId !== task.repoId ||
      approvedPreview.taskId !== taskId ||
      approvedPreview.inventoryHash !== approvedInventoryHash
    ) {
      throw new Error("Project source preview is missing, stale, or belongs to another task. Scan again.");
    }
    return task;
  }

  private async loadState(): Promise<DesktopStateV4> {
    return this.store.read();
  }

  private async saveState(state: DesktopStateV4): Promise<void> {
    await this.store.commit(state);
  }

  private isoNow(): string {
    return this.now().toISOString();
  }

  private inboxRoot(): string {
    return path.join(this.stateRoot, "inbox");
  }

  private async isInboxRepoRoot(repoRoot: string): Promise<boolean> {
    const [left, right] = await Promise.all([
      fs.promises.realpath(repoRoot).catch(() => path.resolve(repoRoot)),
      fs.promises.realpath(this.inboxRoot()).catch(() => path.resolve(this.inboxRoot())),
    ]);
    return left === right;
  }

  private projectKind(repo: ProjectRecord): ProjectKind {
    return repo.kind === "inbox" || repo.lastPreflight.kind === "inbox" ? "inbox" : "repo";
  }

  private toSavedProject(repo: ProjectRecord): SavedProject {
    const kind = this.projectKind(repo);
    return {
      ...repo.lastPreflight,
      name: kind === "inbox" ? "Inbox" : repo.lastPreflight.name,
      kind,
      canStartKickoff: repo.lastPreflight.canStartKickoff ?? repo.lastPreflight.canCreateTask,
      updatedAt: repo.updatedAt,
      acceptCheck: repo.acceptCheck ?? "",
      acceptCheckTimeoutMs: repo.acceptCheckTimeoutMs ?? this.checkTimeoutMs,
    };
  }

  private projectRecordFromPreflight(preflight: ProjectPreflight, existing: ProjectRecord | undefined, updatedAt: string): ProjectRecord {
    const kind: ProjectKind = preflight.kind === "inbox" ? "inbox" : "repo";
    const name = kind === "inbox" ? "Inbox" : preflight.name;
    return {
      id: preflight.repoId,
      repoRoot: preflight.repoRoot,
      name,
      kind,
      createdAt: existing?.createdAt ?? updatedAt,
      updatedAt,
      lastPreflight: { ...preflight, name, kind },
      // Project settings (e.g. the acceptance check) survive preflight rebuilds.
      ...(existing?.acceptCheck ? { acceptCheck: existing.acceptCheck } : {}),
      ...(existing?.acceptCheckTimeoutMs !== undefined ? { acceptCheckTimeoutMs: existing.acceptCheckTimeoutMs } : {}),
    };
  }

  private async prepareInboxRepo(): Promise<string> {
    const inboxRoot = this.inboxRoot();
    await mkdir(inboxRoot, { recursive: true });
    const resolvedInbox = await fs.promises.realpath(inboxRoot).catch(() => path.resolve(inboxRoot));
    const toplevel = await git(inboxRoot, ["rev-parse", "--show-toplevel"])
      .then((value) => fs.promises.realpath(value.trim()).catch(() => path.resolve(value.trim())))
      .catch(() => null);
    if (!toplevel || toplevel !== resolvedInbox) await git(inboxRoot, ["init"]);
    const head = await git(inboxRoot, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => null);
    if (!head) {
      await writeFile(path.join(inboxRoot, "README.md"), "# Inbox\n\nScratch workspace for tasks that do not belong to a project.\n");
      await git(inboxRoot, ["add", "README.md"]);
      await git(inboxRoot, [
        "-c", "commit.gpgsign=false",
        "-c", "user.name=ctx",
        "-c", "user.email=ctx@example.invalid",
        "commit",
        "-m",
        "Initialize inbox",
      ]);
    }
    return resolveGitRoot(inboxRoot);
  }

  private async recordCandidateDrafts(
    state: DesktopStateV4,
    task: TaskRecord,
    drafts: CandidateDraft[],
    origin: RuntimeId | "imported",
    inventory: SourceInventory,
    taskId: string | null = task.id,
  ): Promise<CandidateGenerationResult> {
    const now = this.isoNow();
    const existing = new Set(
      Object.values(state.candidates)
        .filter((candidate) => candidate.repoId === task.repoId && candidate.taskId === taskId)
        .map((candidate) => candidateSignature(candidate)),
    );
    const candidates: CandidateRecord[] = [];
    const rejected: CandidateGenerationResult["rejected"] = [];

    for (const draft of drafts.slice(0, MAX_RECORDED_CANDIDATES)) {
      const validation = validateCandidateDraft(task.worktreePath, draft, inventory);
      if (!validation.ok) {
        rejected.push({ claim: typeof draft.claim === "string" ? draft.claim : null, issue: validation.issue });
        continue;
      }
      const signature = candidateSignature(validation.draft);
      if (existing.has(signature)) continue;
      existing.add(signature);
      const id = `cand_${this.idGenerator()}`;
      const record: CandidateRecord = {
        ...validation.draft,
        id,
        repoId: task.repoId,
        taskId,
        inventoryHash: inventory.inventoryHash,
        inventorySources: inventory.sources.map((source) => ({ path: source.path, sha256: source.sha256 })),
        decision: "pending",
        origin,
        acceptedClaimId: null,
        createdAt: now,
        updatedAt: now,
      };
      state.candidates[id] = record;
      candidates.push(record);
    }

    await this.saveState(state);
    return { repoId: task.repoId, taskId, sourceCount: inventory.sources.length, candidates, rejected };
  }

  private async updateCandidateDecision(
    candidateId: string,
    decision: "task_only" | "ignored",
    options: { revalidate?: boolean } = {},
  ): Promise<CandidateRecord> {
    const state = await this.loadState();
    const candidate = state.candidates[candidateId];
    if (!candidate) throw new Error(`Unknown candidate: ${candidateId}`);
    if (candidate.decision !== "pending") throw new Error(`Candidate is already ${candidate.decision}.`);
    if (options.revalidate) {
      if (!candidate.taskId) throw new Error("Project kickoff candidates cannot be task-only.");
      const task = state.tasks[candidate.taskId];
      if (!task) throw new Error(`Unknown task: ${candidate.taskId}`);
      assertTaskContextMutable(task, "use a candidate for the task");
      const validation = validateCandidateDraft(task.worktreePath, candidate, inventoryFromCandidate(task, candidate));
      if (!validation.ok) {
        throw new Error(`Candidate evidence is stale or invalid: ${validation.issue}`);
      }
    }
    const updated: CandidateRecord = {
      ...candidate,
      decision,
      updatedAt: this.isoNow(),
    };
    state.candidates[candidateId] = updated;
    await this.saveState(state);
    return updated;
  }
}

function memoryInterviewView(session: MemoryInterviewSession, previewToken: string): MemoryInterview {
  const current = session.turns.at(-1);
  return {
    repoId: session.repoId,
    taskId: session.taskId,
    inventoryHash: session.inventoryHash,
    previewToken,
    overview: session.overview,
    opening: session.opening,
    outline: session.outline.map((item) => ({ ...item })),
    turns: session.turns.map((turn) => ({ ...turn })),
    status: current && current.answer === null ? "asking" : "ready_to_synthesize",
    maxTurns: MAX_MEMORY_QUESTIONS,
  };
}

function kickoffMeetingSource(
  task: TaskRecord,
  session: MemoryInterviewSession,
  turns: MemoryInterviewTurn[],
): { item: SourceInventoryItem; content: string } {
  const meetingId = session.taskId
    ? session.taskId.replace(/[^a-zA-Z0-9._-]+/g, "-")
    : session.startedAt.replace(/[^0-9]+/g, "-").replace(/^-|-$/g, "");
  const meetingPath = session.taskId
    ? `.ctx/meetings/${meetingId}-kickoff.md`
    : `.ctx/meetings/project-kickoff-${meetingId}.md`;
  const agenda = session.outline.map((item) => "- **" + singleLine(item.title) + "**: " + singleLine(item.uncertainty));
  const transcript = turns.flatMap((turn, index) => [
    "## " + (index + 1) + ". " + singleLine(turn.question),
    "",
    "Topic: " + singleLine(session.outline.find((item) => item.id === turn.topicId)?.title ?? turn.topicId),
    "",
    ...(turn.answer?.trim()
      ? turn.answer.replace(/\r\n?/g, "\n").split("\n").map((line) => "> " + line)
      : ["> (skipped)"]),
    "",
  ]);
  const content = [
    "# Project kickoff",
    "",
    ...(session.taskId ? ["Task: " + singleLine(task.title)] : []),
    "Started: " + session.startedAt,
    "",
    "## Agenda",
    "",
    ...(agenda.length > 0 ? agenda : ["- No unresolved durable topics were identified."]),
    "",
    "## Transcript",
    "",
    ...transcript,
  ].join("\n").trimEnd() + "\n";
  return {
    content,
    item: {
      path: meetingPath,
      kind: "kickoff_meeting",
      reason: "Owner-confirmed answers from the guided ctx project kickoff.",
      bytes: Buffer.byteLength(content),
      lineCount: content.split("\n").length,
      sha256: `sha256:${createHash("sha256").update(content).digest("hex")}`,
      excerpt: content,
      excerptTruncated: false,
    },
  };
}

async function writeKickoffMeeting(worktreePath: string, meetingPath: string, content: string): Promise<void> {
  const absolute = path.join(worktreePath, ...meetingPath.split("/"));
  await mkdir(path.dirname(absolute), { recursive: true });
  const temporary = absolute + "." + process.pid + "." + randomBytes(4).toString("hex") + ".tmp";
  await writeFile(temporary, content, "utf8");
  await rename(temporary, absolute);
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function candidateSignature(candidate: Pick<CandidateRecord | CandidateDraft, "claim" | "evidence">): string {
  return [
    candidate.claim.trim(),
    candidate.evidence.path,
    candidate.evidence.lineStart,
    candidate.evidence.lineEnd,
    candidate.evidence.quote,
  ].join("\0");
}

function projectOverviewHash(overview: ProjectOverview): string {
  return createHash("sha256").update(JSON.stringify(overview.entries)).digest("hex");
}

function inventoryFromCandidate(task: TaskRecord, candidate: CandidateRecord): SourceInventory {
  const sources: SourceInventoryItem[] = candidate.inventorySources.map((source) => ({
    path: source.path,
    sha256: source.sha256,
    kind: "user_selected",
    reason: "Candidate source inventory snapshot.",
    bytes: 0,
    lineCount: 0,
    excerpt: "",
    excerptTruncated: false,
  }));
  const inventoryHash = sourceInventoryHash(sources);
  if (candidate.inventoryHash !== inventoryHash) {
    throw new Error(`Candidate inventory snapshot is invalid for ${candidate.id}.`);
  }
  return {
    repoId: task.repoId,
    taskId: candidate.taskId,
    worktreePath: task.worktreePath,
    inventoryHash,
    previewToken: "",
    sources,
  };
}

function canGenerateCandidates(task: TaskRecord): boolean {
  return ["ready_to_run", "needs_attention"].includes(task.status);
}

function taskRuntimeTarget(task: TaskRecord): RuntimeTarget {
  if (task.runtimeTarget) return task.runtimeTarget;
  return {
    ...defaultRuntimeTarget(),
    model: task.model ? { providerId: task.model.providerId, modelId: task.model.modelId } : null,
  };
}

function assertTaskContextMutable(task: TaskRecord, action: string): void {
  if (task.status === "accepted" || task.status === "abandoned") {
    throw new Error(`Task is ${task.status} and cannot ${action}.`);
  }
}

function taskDiffLedgerPayloadEqual(left: TaskDiffLedger | null | undefined, right: TaskDiffLedger): boolean {
  if (!left) return false;
  const baseEqual = left.baseHead === right.baseHead
    && left.tipHead === right.tipHead
    && left.source === right.source
    && left.changed === right.changed
    && left.untracked === right.untracked
    && left.additions === right.additions
    && left.deletions === right.deletions
    && (left.dirty ?? false) === (right.dirty ?? false);
  if (!baseEqual) return false;
  if (left.files === right.files) return true;
  if (!left.files || !right.files) return false;
  if (left.files.length !== right.files.length) return false;
  for (let i = 0; i < left.files.length; i++) {
    const l = left.files[i]!;
    const r = right.files[i]!;
    if (l.path !== r.path || l.status !== r.status || l.additions !== r.additions || l.deletions !== r.deletions) {
      return false;
    }
  }
  return true;
}

function worktreeDiffSummaryFromLedger(task: TaskRecord, ledger: TaskDiffLedger): WorktreeDiffSummary {
  return {
    repoId: task.repoId,
    cwd: task.worktreePath,
    changed: ledger.changed,
    untracked: ledger.untracked,
    additions: ledger.additions,
    deletions: ledger.deletions,
    dirty: ledger.dirty ?? false,
    frozen: true,
    capturedAt: ledger.capturedAt,
    baseHead: ledger.baseHead,
    tipHead: ledger.tipHead,
    ...(ledger.files ? { files: ledger.files } : {}),
  };
}

async function runCheckCommand(
  worktreePath: string,
  command: string,
  options: {
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    logPath?: string;
    onOutput?: (stream: "stdout" | "stderr", text: string) => void;
  },
) {
  const started = new Date();
  const startMs = Date.now();
  const trimmed = command.trim();
  if (!trimmed) {
    const completed = new Date();
    if (options.logPath) await rm(options.logPath, { force: true }).catch(() => undefined);
    return {
      command: "",
      exitCode: 0,
      stdout: "No check command configured.\n",
      stderr: "",
      durationMs: Date.now() - startMs,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
      timedOut: false,
      ran: true,
    };
  }

  return new Promise<CheckResult>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let stopped = false;
    let stdout = "";
    let stderr = "";
    let log = "";
    const child = spawn("/bin/zsh", ["-c", trimmed], {
      cwd: worktreePath,
      detached: true,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timeout = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child.pid);
    }, options.timeoutMs);
    timeout.unref();

    const finish = (exitCode: number, extraStderr = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
      const completed = new Date();
      const logText = extraStderr ? boundedAppend(log, extraStderr) : log;
      const result: CheckResult = {
        command: trimmed,
        exitCode,
        stdout: truncateTailWithNotice(stdout, CHECK_RESULT_STREAM_CHARS),
        stderr: truncateTailWithNotice(`${stderr}${extraStderr}`, CHECK_RESULT_STREAM_CHARS),
        durationMs: Date.now() - startMs,
        startedAt: started.toISOString(),
        completedAt: completed.toISOString(),
        timedOut,
        stopped,
        ran: true,
      };
      void persistCheckLog(options.logPath, logText).then(
        (stats) => resolve(stats ? { ...result, logBytes: stats.logBytes, logLines: stats.logLines } : result),
        () => resolve(result),
      );
    };

    const abort = () => {
      if (settled) return;
      stopped = true;
      killProcessGroup(child.pid);
      finish(1, "Check command was stopped by the user.\n");
    };

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      const text = String(chunk);
      stdout = boundedAppend(stdout, text);
      log = boundedAppend(log, text);
      options.onOutput?.("stdout", text);
    });
    child.stderr?.on("data", (chunk) => {
      const text = String(chunk);
      stderr = boundedAppend(stderr, text);
      log = boundedAppend(log, text);
      options.onOutput?.("stderr", text);
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
      reject(error);
    });
    child.on("exit", (code, signal) => {
      killProcessGroup(child.pid);
      const timeoutMessage = timedOut ? `Check command timed out after ${options.timeoutMs}ms.\n` : "";
      const signalMessage = signal ? `Process exited via ${signal}.\n` : "";
      finish(typeof code === "number" ? code : timedOut ? 124 : 1, `${timeoutMessage}${signalMessage}`);
    });
    if (options.signal?.aborted) {
      abort();
    } else {
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
    }
  });
}

function validateAcceptCheckTimeoutMs(value: number): number {
  if (!Number.isInteger(value) || value < MIN_ACCEPT_CHECK_TIMEOUT_MS || value > MAX_ACCEPT_CHECK_TIMEOUT_MS) {
    throw new Error("Acceptance check timeout must be an integer from 1 second to 24 hours.");
  }
  return value;
}

function boundedAppend(current: string, chunk: string): string {
  const limit = 10 * 1024 * 1024;
  const next = current + chunk;
  return next.length > limit ? next.slice(-limit) : next;
}

async function persistCheckLog(logPath: string | undefined, text: string): Promise<{ logBytes: number; logLines: number } | null> {
  if (!logPath) return null;
  await mkdir(path.dirname(logPath), { recursive: true });
  await writeFile(logPath, text);
  return { logBytes: Buffer.byteLength(text, "utf8"), logLines: splitLogLines(text).length };
}

function killProcessGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
  }
  setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already exited
      }
    }
  }, 1_000).unref();
}

async function listChangedFiles(worktreePath: string, baseHead: string): Promise<ChangedFileSummary[]> {
  const tracked = await git(worktreePath, ["diff", "--name-status", baseHead, "--"]).catch(() => "");
  const untracked = await git(worktreePath, ["ls-files", "--others", "--exclude-standard"]).catch(() => "");
  const numstat = await git(worktreePath, ["diff", "--numstat", baseHead, "--"]).catch(() => "");
  const binaryTracked = new Set(
    numstat
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((line) => line.startsWith("-\t-"))
      .map((line) => line.split("\t").at(-1))
      .filter((value): value is string => Boolean(value)),
  );
  const output: ChangedFileSummary[] = [];

  for (const line of tracked.split(/\r?\n/).filter(Boolean)) {
    const [statusCode, ...rest] = line.split("\t");
    const filePath = rest.at(-1);
    if (!statusCode || !filePath) continue;
    const bytes = await fileBytes(worktreePath, filePath);
    output.push({
      path: filePath,
      status: statusCode,
      tracked: true,
      binary: binaryTracked.has(filePath),
      bytes,
      large: (bytes ?? 0) > 512_000,
    });
  }

  for (const filePath of untracked.split(/\r?\n/).filter(Boolean)) {
    const bytes = await fileBytes(worktreePath, filePath);
    output.push({
      path: filePath,
      status: "??",
      tracked: false,
      binary: await isLikelyBinary(path.join(worktreePath, filePath)),
      bytes,
      large: (bytes ?? 0) > 512_000,
    });
  }

  return output.sort((left, right) => left.path.localeCompare(right.path));
}

async function collectDeliverySnapshot(
  worktreePath: string,
  baseHead: string,
  allowMissingCtx: boolean,
): Promise<{
  changedFiles: ChangedFileSummary[];
  diffStat: string;
  diffText: string;
  ctx: { impacts: DeliveryImpactCard[]; diagnostics: CtxDiagnosticCard[] };
  fingerprint: string;
  stable: boolean;
}> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = await computeWorktreeFingerprint(worktreePath, baseHead);
    const changedFiles = await listChangedFiles(worktreePath, baseHead);
    const diffStat = await git(worktreePath, ["diff", "--stat", baseHead, "--"]).catch((error) => String(error));
    const diffText = await collectExactDiffText(worktreePath, baseHead, changedFiles);
    const ctx = await deliveryCtxState(worktreePath, allowMissingCtx);
    const after = await computeWorktreeFingerprint(worktreePath, baseHead);
    if (before === after) {
      return { changedFiles, diffStat, diffText, ctx, fingerprint: after, stable: true };
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 75));
  }

  const fingerprint = await computeWorktreeFingerprint(worktreePath, baseHead);
  return {
    changedFiles: await listChangedFiles(worktreePath, baseHead),
    diffStat: await git(worktreePath, ["diff", "--stat", baseHead, "--"]).catch((error) => String(error)),
    diffText: await collectExactDiffText(
      worktreePath,
      baseHead,
      await listChangedFiles(worktreePath, baseHead),
    ),
    ctx: await deliveryCtxState(worktreePath, allowMissingCtx),
    fingerprint,
    stable: false,
  };
}

async function collectExactDiffText(
  worktreePath: string,
  baseHead: string,
  changedFiles: ChangedFileSummary[],
): Promise<string> {
  const trackedDiff = await git(
    worktreePath,
    ["diff", "--no-ext-diff", "--no-color", "--find-renames", baseHead, "--"],
  ).catch((error) => String(error));
  const untrackedSnapshots: string[] = [];

  for (const file of changedFiles.filter((candidate) => !candidate.tracked)) {
    const header = `diff --ctx-untracked a/${file.path} b/${file.path}\n--- /dev/null\n+++ b/${file.path}`;
    if (file.binary) {
      untrackedSnapshots.push(`${header}\n[untracked binary file: ${file.bytes ?? "unknown"} bytes]`);
      continue;
    }
    const contents = await readFile(path.join(worktreePath, file.path), "utf8")
      .catch((error) => `[unable to read untracked file: ${String(error)}]`);
    untrackedSnapshots.push(`${header}\n${contents}`);
  }

  return truncateText([trackedDiff, ...untrackedSnapshots].filter(Boolean).join("\n"));
}

async function deliveryCtxState(
  worktreePath: string,
  allowMissingCtx: boolean,
): Promise<{ impacts: DeliveryImpactCard[]; diagnostics: CtxDiagnosticCard[] }> {
  if (allowMissingCtx && !fs.existsSync(path.join(worktreePath, ".ctx"))) {
    return { impacts: [], diagnostics: [] };
  }
  const state = inspectProject(worktreePath);
  const claimsById = new Map(state.claims.map((loaded) => [loaded.claim.id, loaded.claim]));
  return {
    diagnostics: state.diagnostics.map((diagnostic): CtxDiagnosticCard => ({
      level: diagnostic.level,
      code: diagnostic.code,
      message: diagnostic.message,
      claimId: diagnostic.claim_id ?? null,
      filePath: diagnostic.file_path ?? null,
    })),
    impacts: state.impacts.map((impact): DeliveryImpactCard => {
      const claim = claimsById.get(impact.claim_id);
      return {
        claimId: impact.claim_id,
        policy: impact.policy,
        claim: claim?.claim ?? null,
        why: claim?.why ?? null,
        causes: impact.causes.map((cause) => ({
          reason: cause.reason,
          anchor: cause.anchor ?? null,
          via: cause.via ?? null,
        })),
      };
    }),
  };
}

function skippedCheckResult(command: string): CheckResult {
  const now = new Date().toISOString();
  return {
    command: command.trim(),
    exitCode: 0,
    stdout: "Acceptance check skipped by the user.\n",
    stderr: "",
    durationMs: 0,
    startedAt: now,
    completedAt: now,
    timedOut: false,
    ran: true,
    skipped: true,
  };
}

function pendingCheckResult(command: string): CheckResult {
  const now = new Date().toISOString();
  const trimmed = command.trim();
  if (!trimmed) {
    return {
      command: "",
      exitCode: 0,
      stdout: "No check command configured.\n",
      stderr: "",
      durationMs: 0,
      startedAt: now,
      completedAt: now,
      timedOut: false,
      ran: true,
    };
  }
  return {
    command: trimmed,
    exitCode: 0,
    stdout: "",
    stderr: "",
    durationMs: 0,
    startedAt: now,
    completedAt: now,
    timedOut: false,
    ran: false,
  };
}

function checkCommandBlockers(check: CheckResult): string[] {
  if (check.ran === false) return [];
  if (check.stopped) return ["Check command was stopped."];
  const blockers: string[] = [];
  if (check.exitCode !== 0) blockers.push(`Check command exited ${check.exitCode}.`);
  if (check.timedOut) blockers.push("Check command timed out.");
  return blockers;
}

function deliveryAcceptBlockers(
  impacts: DeliveryImpactCard[],
  diagnostics: CtxDiagnosticCard[],
  snapshotStable: boolean,
): string[] {
  const blockers: string[] = [];
  if (!snapshotStable) blockers.push("Worktree changed during delivery evidence collection. Run delivery review again.");
  const diagnosticErrors = diagnostics.filter((diagnostic) => diagnostic.level === "error");
  if (diagnosticErrors.length > 0) blockers.push(`${diagnosticErrors.length} ctx error(s) must be fixed before accepting.`);
  const blockingImpacts = impacts.filter((impact) => impact.policy === "blocking");
  if (blockingImpacts.length > 0) blockers.push(`${blockingImpacts.length} blocking ctx impact(s) unresolved.`);
  return blockers;
}

async function computeWorktreeFingerprint(worktreePath: string, baseHead: string): Promise<string> {
  const hash = createHash("sha256");
  hash.update(`base\0${baseHead}\0`);
  const status = await git(worktreePath, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).catch((error) => String(error));
  hash.update("status\0");
  hash.update(status);
  hash.update("\0diff\0");
  const diff = await git(worktreePath, ["diff", "--binary", "--full-index", "--no-ext-diff", baseHead, "--"]).catch((error) => String(error));
  hash.update(diff);
  const untracked = await git(worktreePath, ["ls-files", "--others", "--exclude-standard", "-z"]).catch(() => "");
  const paths = untracked.split("\0").filter(Boolean).sort();
  for (const repoPath of paths) {
    hash.update(`\0untracked\0${repoPath}\0`);
    const absolute = path.join(worktreePath, repoPath);
    const entry = await stat(absolute).catch(() => null);
    if (!entry?.isFile()) {
      hash.update("missing");
      continue;
    }
    hash.update(await fs.promises.readFile(absolute));
  }
  return `sha256:${hash.digest("hex")}`;
}

async function fileBytes(worktreePath: string, repoPath: string): Promise<number | null> {
  const entry = await stat(path.join(worktreePath, repoPath)).catch(() => null);
  return entry?.isFile() ? entry.size : null;
}

async function isLikelyBinary(absolutePath: string): Promise<boolean> {
  const entry = await stat(absolutePath).catch(() => null);
  if (!entry?.isFile()) return false;
  const handle = await fs.promises.open(absolutePath, "r").catch(() => null);
  if (!handle) return false;
  try {
    const buffer = Buffer.alloc(8_000);
    const result = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, result.bytesRead).includes(0);
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

function truncateText(value: string): string {
  const limit = 40_000;
  return value.length > limit ? `${value.slice(0, limit)}\n[truncated]\n` : value;
}

async function resolveGitRoot(inputPath: string): Promise<string> {
  const resolved = path.resolve(inputPath);
  await assertDirectory(resolved);
  const root = await git(resolved, ["rev-parse", "--show-toplevel"]);
  return path.resolve(root.trim());
}

async function assertDirectory(directory: string): Promise<void> {
  const entry = await stat(directory).catch(() => null);
  if (!entry?.isDirectory()) throw new Error(`Directory does not exist: ${directory}`);
}

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return result.stdout;
}

async function gitStatusPorcelain(repoRoot: string): Promise<string[]> {
  const output = await git(repoRoot, ["status", "--porcelain=v1", "-z"]);
  return output
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.trim());
}

function isCtxScopedDirtyEntry(entry: string): boolean {
  const match = /^(?:[ MADRCU?!]{2}|[MADRCU?!]) (.*)$/.exec(entry);
  const filePath = (match?.[1] ?? entry).replaceAll("\\", "/");
  return filePath === ".ctx" || filePath.startsWith(".ctx/");
}

function isCtxRemovalDirty(status: CtxStatus, dirtySummary: string[]): boolean {
  return status === "uninitialized" && dirtySummary.length > 0 && dirtySummary.every(isCtxScopedDirtyEntry);
}

function inspectCtx(repoRoot: string): { status: CtxStatus; summary: string } {
  if (!fs.existsSync(path.join(repoRoot, ".ctx"))) {
    return { status: "uninitialized", summary: "ctx is not initialized." };
  }

  const state = inspectProject(repoRoot);
  const errors = state.diagnostics.filter((diagnostic) => diagnostic.level === "error");
  if (errors.length > 0) {
    return { status: "needs_attention", summary: errors[0]?.message ?? "ctx has validation errors." };
  }
  if (state.impacts.length > 0) {
    return {
      status: "needs_attention",
      summary: `${state.impacts.length} ctx impact(s) need attention.`,
    };
  }
  if (state.claims.length === 0) {
    return { status: "empty", summary: "ctx is initialized with zero claims." };
  }
  return { status: "clean", summary: "ctx graph is clean." };
}

function projectContextSnapshot(repoId: string, repoRoot: string, loadedAt: string): ProjectContextSnapshot {
  const state = inspectProject(repoRoot);
  const contextStatus = inspectCtx(repoRoot);
  const impactsById = new Map(state.impacts.map((impact) => [impact.claim_id, impact]));
  const invalidIds = new Set(
    state.diagnostics
      .filter((diagnostic) => diagnostic.level === "error" && diagnostic.claim_id)
      .map((diagnostic) => diagnostic.claim_id as string),
  );
  const nodes = state.claims.flatMap((loaded): ContextGraphNode[] => {
    const raw = loaded.claim as unknown;
    if (!isRecordValue(raw) || typeof raw.id !== "string" || typeof raw.claim !== "string") return [];
    const type: ContextGraphNode["type"] = raw.type === "decision" || raw.type === "constraint" || raw.type === "architecture_fact"
      ? raw.type
      : "architecture_fact";
    const lifecycle: ContextGraphNode["lifecycle"] = raw.lifecycle === "active" || raw.lifecycle === "superseded" || raw.lifecycle === "revoked"
      ? raw.lifecycle
      : "active";
    const policy: ContextGraphNode["policy"] = raw.policy === "blocking" || raw.policy === "advisory" ? raw.policy : "advisory";
    const impact = impactsById.get(raw.id);
    const health: ContextGraphNode["health"] = lifecycle !== "active"
      ? "inactive"
      : invalidIds.has(raw.id)
        ? "invalid"
        : impact
          ? "impacted"
          : "clean";
    const anchors = Array.isArray(raw.anchors) ? raw.anchors.flatMap((anchor) => {
      if (!isRecordValue(anchor) || typeof anchor.path !== "string") return [];
      const watch: ContextGraphNode["anchors"][number]["watch"] = anchor.watch === "none" || anchor.watch === "file" || anchor.watch === "lines" ? anchor.watch : "none";
      return [{
        path: anchor.path,
        watch,
        lineStart: typeof anchor.line_start === "number" ? anchor.line_start : null,
        lineEnd: typeof anchor.line_end === "number" ? anchor.line_end : null,
        note: typeof anchor.note === "string" ? anchor.note : null,
      }];
    }) : [];
    const edgeTypes = new Set(["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"]);
    const edges = Array.isArray(raw.edges) ? raw.edges.flatMap((edge) => {
      if (!isRecordValue(edge) || typeof edge.type !== "string" || !edgeTypes.has(edge.type) || typeof edge.target !== "string") return [];
      return [{
        type: edge.type as ContextGraphNode["edges"][number]["type"],
        target: edge.target,
        note: typeof edge.note === "string" ? edge.note : null,
      }];
    }) : [];
    return [{
      id: raw.id,
      type,
      lifecycle,
      policy,
      claim: raw.claim,
      why: typeof raw.why === "string" ? raw.why : null,
      owner: typeof raw.owner === "string" ? raw.owner : null,
      anchors,
      edges,
      tags: Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : [],
      health,
      causes: (impact?.causes ?? []).map((cause) => ({
        reason: cause.reason,
        anchor: cause.anchor ?? null,
        via: cause.via ?? null,
      })),
      filePath: path.relative(repoRoot, loaded.file_path),
      fileHash: hashFile(loaded.file_path),
    }];
  });
  const impacted = nodes.filter((node) => node.health === "impacted");
  return {
    repoId,
    repoRoot,
    status: contextStatus.status,
    summary: contextStatus.summary,
    nodes,
    edges: nodes.flatMap((node) => node.edges.map((edge) => ({ ...edge, source: node.id }))),
    diagnostics: state.diagnostics.map((diagnostic) => ({
      level: diagnostic.level,
      code: diagnostic.code,
      message: diagnostic.message,
      claimId: diagnostic.claim_id ?? null,
      filePath: diagnostic.file_path ? path.relative(repoRoot, diagnostic.file_path) : null,
    })),
    counts: {
      total: nodes.length,
      active: nodes.filter((node) => node.lifecycle === "active").length,
      impacted: impacted.length,
      blockingImpacted: impacted.filter((node) => node.policy === "blocking").length,
    },
    loadedAt,
  };
}

function contextClaimFromDraft(draft: ContextClaimDraft): ContextClaim {
  return {
    schema_version: 1,
    id: draft.id.trim(),
    type: draft.type,
    lifecycle: draft.lifecycle,
    policy: draft.policy,
    claim: draft.claim.trim(),
    ...(draft.why?.trim() ? { why: draft.why.trim() } : {}),
    ...(draft.owner?.trim() ? { owner: draft.owner.trim() } : {}),
    anchors: draft.anchors.map((anchor) => ({
      kind: "file" as const,
      path: anchor.path.trim(),
      watch: anchor.watch,
      ...(anchor.lineStart !== null ? { line_start: anchor.lineStart } : {}),
      ...(anchor.lineEnd !== null ? { line_end: anchor.lineEnd } : {}),
      ...(anchor.note?.trim() ? { note: anchor.note.trim() } : {}),
    })),
    ...(draft.edges.length > 0 ? {
      edges: draft.edges.map((edge) => ({
        type: edge.type,
        target: edge.target.trim(),
        ...(edge.note?.trim() ? { note: edge.note.trim() } : {}),
      })),
    } : {}),
    ...(draft.tags.length > 0 ? { tags: draft.tags.map((tag) => tag.trim()).filter(Boolean) } : {}),
  };
}

function resolveCreateTaskOwner(
  owner: RosterOwner | undefined,
  ownerAgentId: string | undefined,
  defaultOwner: RosterOwner | undefined,
  defaultAgentId: string,
): RosterOwner {
  if (owner) {
    if (!isRosterOwner(owner)) throw new Error("Task owner is invalid.");
    return owner;
  }
  if (ownerAgentId) return { type: "agent", id: ownerAgentId };
  if (defaultOwner && isRosterOwner(defaultOwner)) return defaultOwner;
  return { type: "agent", id: defaultAgentId };
}

function hashFile(filePath: string): string {
  return `sha256:${createHash("sha256").update(fs.readFileSync(filePath)).digest("hex")}`;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertProjectContextIdle(state: DesktopStateV4, repoId: string): void {
  const active = Object.values(state.tasks).find((task) => task.repoId === repoId
    && ["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status));
  if (active) {
    throw new Error(`Context is read-only while “${active.title}” is ${active.status.replaceAll("_", " ")}.`);
  }
}

function repoIdForRoot(repoRoot: string): string {
  return `repo_${Buffer.from(repoRoot, "utf8").toString("base64url")}`;
}

async function listPreviewFiles(ctxRoot: string): Promise<CtxInitPreviewFile[]> {
  const output: CtxInitPreviewFile[] = [];
  await walk(ctxRoot, ".ctx", output);
  return output.sort((left, right) => left.path.localeCompare(right.path));
}

async function walk(absolute: string, repoPath: string, output: CtxInitPreviewFile[]): Promise<void> {
  const entries = await fs.promises.readdir(absolute, { withFileTypes: true });
  output.push({ path: repoPath, kind: "directory", bytes: 0, preview: null });
  for (const entry of entries) {
    const childAbsolute = path.join(absolute, entry.name);
    const childPath = path.posix.join(repoPath, entry.name);
    if (entry.isDirectory()) {
      await walk(childAbsolute, childPath, output);
      continue;
    }
    if (!entry.isFile()) continue;
    const content = await readFile(childAbsolute, "utf8");
    output.push({
      path: childPath,
      kind: "file",
      bytes: Buffer.byteLength(content),
      preview: content.length > 400 ? `${content.slice(0, 400)}\n...` : content,
    });
  }
}
