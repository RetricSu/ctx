import type { TerminalTeardown } from "./terminal-service.js";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  type CandidateGenerationResult,
  type CandidateRecord,
  type CandidateDraft,
  type CheckResult,
  type ChangedFileSummary,
  type CreateProjectInput,
  type CreateTaskInput,
  type CtxDiagnosticCard,
  type CtxInitPreview,
  type CtxInitState,
  type ContextClaimDraft,
  type DeliveryImpactCard,
  type DeliveryCheckEvent,
  type DeliveryReceipt,
  type DeliveryResolution,
  type DeliveryReview,
  type MemoryInterview,
  type MemoryInterviewTurn,
  type ManagerSupervisorMode,
  isManagerSupervisorMode,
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
  type ProjectCommitHistory,
  type ProjectWorktreeSnapshot,
  type WorktreeDiffSummary,
  type TaskBriefing,
  type TaskConversationOutboxMessage,
  type TaskScheduledFollowup,
  type TaskConversationState,
  type TaskDiffLedger,
  type ImageAttachmentMetadata,
  type TaskPlacement,
  type TaskLabel,
  type TaskRecord,
  type TaskStatus,
  type TaskStartMode,
  type AppSettings,
  applyTaskStatus,
  canChangeTaskAccessMode,
  canChangeTaskOwner,
  canChangeTaskRuntime,
  canDeleteTask,
  taskOccupiesPrimaryCheckout,
  taskRosterOwner,
} from "../shared/ipc.js";
import { deleteClaimObject, initializeProject, inspectProject, upsertClaimObject, verifyClaims } from "../../src/core.js";
import { runtimeProcessEnvironment } from "./runtime-binary.js";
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
import { DiffPreviewStore } from "./diff-preview-store.js";
import { formatCheckLogRead } from "../shared/check-log.js";
import { assertSquadRunnable, snapshotSquad } from "./agent-service.js";
import { AD_HOC_SQUAD_ID_PREFIX, AD_HOC_SQUAD_NAME, type RosterOwner, type SquadSnapshot } from "../shared/ipc.js";
import {
  splitAcceptanceCommand,
  buildAcceptanceCommand,
  MERGE_COMMANDS,
} from "../shared/acceptance-check.js";
import {
  bulkRemovableWorktrees,
  inspectProjectFilePreview,
  inspectProjectFileTree,
  inspectCommitHistory,
  inspectProjectWorktrees,
  inspectWorktreeDiffSummary,
  removeInspectedWorktree,
  parseWorkspaceRelativePath,
  treeFromDiffFiles,
} from "./workspace-view.js";

import {
  assertDirectory,
  assertTaskContextMutable,
  canGenerateCandidates,
  candidateSignature,
  checkCommandBlockers,
  collectDeliverySnapshot,
  computeWorktreeFingerprint,
  contextClaimFromDraft,
  deliveryAcceptBlockers,
  git,
  gitStatusPorcelain,
  hashFile,
  inspectCtx,
  inventoryFromCandidate,
  isCtxRemovalDirty,
  isGitRepository,
  kickoffMeetingSource,
  listPreviewFiles,
  memoryInterviewView,
  pendingCheckResult,
  projectContextSnapshot,
  projectOverviewHash,
  repoIdForRoot,
  resolveCreateTaskOwner,
  resolveGitRoot,
  runCheckCommand,
  skippedCheckResult,
  taskDiffLedgerPayloadEqual,
  taskRuntimeTarget,
  type MemoryInterviewSession,
  validateAcceptCheckTimeoutMs,
  worktreeDiffSummaryFromLedger,
  writeKickoffMeeting,
} from "./project-helpers.js";

const execFileAsync = promisify(execFile);
const MAX_RECORDED_CANDIDATES = 12;

export interface ProjectServiceOptions {
  stateRoot: string;
  store?: DesktopStateStore;
  appSettingsStore?: AppSettingsStore;
  now?: () => Date;
  idGenerator?: () => string;
  candidateGenerator?: CandidateGeneratorPort;
  checkTimeoutMs?: number;
  checkEnvironment?: NodeJS.ProcessEnv;
  mergeAndAcceptScriptPath?: string;
  withTerminalTeardown?: TerminalTeardown;
  withWorkspaceTeardown?: (cwd: string, remove: () => Promise<void>) => Promise<void>;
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
  contentFingerprint?: string;
  snapshotStable: boolean;
  capturedAt: string;
}

export class ProjectService {
  private readonly withTerminalTeardown: TerminalTeardown;
  private readonly withWorkspaceTeardown: (cwd: string, remove: () => Promise<void>) => Promise<void>;
  private readonly stateRoot: string;
  private readonly store: DesktopStateStore;
  private readonly appSettingsStore: AppSettingsStore;
  private readonly diffPreviews: DiffPreviewStore;
  private readonly now: () => Date;
  private readonly idGenerator: () => string;
  private readonly candidateGenerator: CandidateGeneratorPort | null;
  private readonly checkTimeoutMs: number;
  private readonly checkEnvironment: NodeJS.ProcessEnv | undefined;
  private readonly mergeAndAcceptScriptPath: string;
  private readonly candidatePreviews = new Map<string, {
    repoId: string;
    taskId: string | null;
    inventoryHash: string;
    overviewHash: string;
  }>();
  private readonly memoryInterviews = new Map<string, MemoryInterviewSession>();

  constructor(options: ProjectServiceOptions) {
    this.withTerminalTeardown = options.withTerminalTeardown ?? (async (_owner, operation) => operation(async () => undefined));
    this.withWorkspaceTeardown = options.withWorkspaceTeardown ?? (async (_cwd, remove) => remove());
    this.stateRoot = options.stateRoot;
    this.now = options.now ?? (() => new Date());
    this.store = options.store ?? new DesktopStateStore({ stateRoot: options.stateRoot, now: this.now });
    this.appSettingsStore = options.appSettingsStore ?? new AppSettingsStore({ stateRoot: options.stateRoot });
    this.diffPreviews = new DiffPreviewStore(options.stateRoot);
    this.idGenerator = options.idGenerator ?? (() => randomBytes(5).toString("hex"));
    this.candidateGenerator = options.candidateGenerator ?? null;
    this.checkTimeoutMs = options.checkTimeoutMs ?? 120_000;
    this.checkEnvironment = options.checkEnvironment;
    this.mergeAndAcceptScriptPath = options.mergeAndAcceptScriptPath
      ?? path.resolve("scripts", "merge-and-accept.sh");
  }

  async getAppSettings(): Promise<AppSettings> {
    return this.appSettingsStore.read();
  }

  async updateAppSettings(settings: AppSettings): Promise<AppSettings> {
    return this.appSettingsStore.update(settings);
  }

  /**
   * Removes an accepted or abandoned task's isolated worktree. Never removes
   * the primary checkout. Callers must release runs before removing their workspace;
   * diff evidence is preserved before removal.
   */
  async removeClosedTaskWorktree(taskId: string): Promise<void> {
    const task = await this.requireTask(taskId);
    if (task.status !== "accepted" && task.status !== "abandoned") {
      throw new Error("Only accepted or abandoned tasks can have their worktree removed.");
    }
    const snapshot = await this.listProjectWorktrees(task.repoId);
    const requested = await realpath(task.worktreePath).catch(() => path.resolve(task.worktreePath));
    const target = snapshot.worktrees.find((worktree) => worktree.path === requested
      || path.resolve(worktree.path) === path.resolve(task.worktreePath));
    if (!target) return; // Already gone.
    if (target.kind === "primary" || task.placement === "primary") return; // The primary checkout can never be removed.
    if (target.canRemove) await this.preserveTaskDiffBeforeRemoval(task.id);
    await removeInspectedWorktree({
      withWorkspaceTeardown: this.withWorkspaceTeardown,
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

  async isGitRepository(inputPath: string): Promise<boolean> {
    return isGitRepository(inputPath);
  }

  async getDefaultProjectParent(): Promise<string> {
    const state = await this.loadState();
    const nonInbox = Object.values(state.repos).filter((r) => r.kind !== "inbox");
    if (nonInbox.length > 0) {
      const sorted = [...nonInbox].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const first = sorted[0];
      if (first) {
        const parent = path.dirname(first.repoRoot);
        const parentStat = await stat(parent).catch(() => null);
        if (parentStat?.isDirectory()) return parent;
      }
    }
    const home = os.homedir();
    const projectsDir = path.join(home, "Projects");
    const projectsStat = await stat(projectsDir).catch(() => null);
    if (projectsStat?.isDirectory()) return projectsDir;
    return home;
  }

  private async commitBaseline(cwd: string, message: string): Promise<void> {
    const userName = await git(cwd, ["config", "user.name"]).catch(() => "").then((s) => s.trim());
    const userEmail = await git(cwd, ["config", "user.email"]).catch(() => "").then((s) => s.trim());
    const args = ["-c", "commit.gpgsign=false"];
    if (!userName) {
      args.push("-c", "user.name=ctx");
    }
    if (!userEmail) {
      args.push("-c", "user.email=ctx@example.invalid");
    }
    args.push("commit", "-m", message);
    await git(cwd, args);
  }

  async createProject(input: CreateProjectInput): Promise<ProjectPreflight> {
    const name = input.name.trim();
    if (!name) throw new Error("Project name is required.");
    if (name.includes("/") || name.includes("\\") || name === "." || name === "..") {
      throw new Error("Project name contains invalid characters.");
    }
    const parentPath = path.resolve(input.parentPath.trim());
    await assertDirectory(parentPath);
    const targetDir = path.join(parentPath, name);

    const existingStat = await stat(targetDir).catch(() => null);
    if (existingStat) {
      if (!existingStat.isDirectory()) {
        throw new Error(`A file named “${name}” already exists in that location.`);
      }
      const files = await fs.promises.readdir(targetDir);
      if (files.length > 0) {
        throw new Error(`Directory “${name}” already exists and is not empty.`);
      }
    } else {
      await mkdir(targetDir, { recursive: true });
    }

    const initGit = input.initGit !== false;
    if (initGit) {
      await git(targetDir, ["init"]);
      const readmePath = path.join(targetDir, "README.md");
      const readmeStat = await stat(readmePath).catch(() => null);
      if (!readmeStat) {
        await writeFile(readmePath, `# ${name}\n\nProject created with ctx.\n`);
      }
      const gitignorePath = path.join(targetDir, ".gitignore");
      const gitignoreStat = await stat(gitignorePath).catch(() => null);
      if (!gitignoreStat) {
        await writeFile(gitignorePath, ".DS_Store\nnode_modules\n.ctx/tmp\n");
      }
      await git(targetDir, ["add", "-A"]);
      await this.commitBaseline(targetDir, "Initial commit");
    }

    const preflight = await this.inspectRepository(targetDir);
    const state = await this.loadState();
    state.repos[preflight.repoId] = this.projectRecordFromPreflight(preflight, state.repos[preflight.repoId], this.isoNow());
    await this.saveState(state);
    return preflight;
  }

  async initGitRepository(targetDir: string): Promise<ProjectPreflight> {
    const resolved = path.resolve(targetDir);
    await assertDirectory(resolved);
    const isGit = await this.isGitRepository(resolved);
    if (!isGit) {
      await git(resolved, ["init"]);
    }
    const head = await git(resolved, ["rev-parse", "--verify", "HEAD"]).then((v) => v.trim()).catch(() => null);
    if (!head) {
      const files = await fs.promises.readdir(resolved);
      const nonGitFiles = files.filter((f) => f !== ".git");
      if (nonGitFiles.length === 0) {
        const folderName = path.basename(resolved);
        const readmePath = path.join(resolved, "README.md");
        await writeFile(readmePath, `# ${folderName}\n\nProject initialized with ctx.\n`);
      }
      await git(resolved, ["add", "-A"]);
      await this.commitBaseline(resolved, "Initial commit");
    }
    const preflight = await this.inspectRepository(resolved);
    const state = await this.loadState();
    state.repos[preflight.repoId] = this.projectRecordFromPreflight(preflight, state.repos[preflight.repoId], this.isoNow());
    await this.saveState(state);
    return preflight;
  }

  async createInitialCommit(repoId: string): Promise<ProjectPreflight> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const resolved = repo.repoRoot;
    await assertDirectory(resolved);

    const head = await git(resolved, ["rev-parse", "--verify", "HEAD"]).then((v) => v.trim()).catch(() => null);
    if (!head) {
      const files = await fs.promises.readdir(resolved);
      const nonGitFiles = files.filter((f) => f !== ".git");
      if (nonGitFiles.length === 0) {
        const folderName = repo.name || path.basename(resolved);
        const readmePath = path.join(resolved, "README.md");
        await writeFile(readmePath, `# ${folderName}\n\nProject initialized with ctx.\n`);
      }
      await git(resolved, ["add", "-A"]);
      await this.commitBaseline(resolved, "Initial commit");
    }

    const preflight = await this.inspectRepository(resolved);
    state.repos[repoId] = this.projectRecordFromPreflight(preflight, repo, this.isoNow());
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
    const repos = await this.store.readSection("repos");
    return Object.values(repos)
      .map((repo) => this.toSavedProject(repo))
      .sort((left, right) => {
        if (left.kind !== right.kind) return left.kind === "inbox" ? -1 : 1;
        // Projects the user dragged into place keep that position; the rest fall back to recency.
        const orderDelta = (left.sidebarOrder ?? Number.MAX_SAFE_INTEGER) - (right.sidebarOrder ?? Number.MAX_SAFE_INTEGER);
        if (orderDelta !== 0) return orderDelta;
        return right.updatedAt.localeCompare(left.updatedAt);
      });
  }

  async reorderProjects(repoIds: string[]): Promise<SavedProject[]> {
    const state = await this.loadState();
    const nonInbox = Object.values(state.repos)
      .filter((repo) => this.projectKind(repo) !== "inbox")
      .sort((left, right) => {
        const orderDelta = (left.sidebarOrder ?? Number.MAX_SAFE_INTEGER) - (right.sidebarOrder ?? Number.MAX_SAFE_INTEGER);
        if (orderDelta !== 0) return orderDelta;
        return right.updatedAt.localeCompare(left.updatedAt);
      });
    const expected = new Set(nonInbox.map((repo) => repo.id));
    const requested = new Set(repoIds);
    if (requested.size !== repoIds.length || repoIds.some((id) => !expected.has(id))) {
      throw new Error("Reorder only accepts known non-inbox projects, each listed at most once.");
    }
    // Unmentioned projects keep their relative order after the mentioned ones.
    const orderedIds = [...repoIds, ...nonInbox.map((repo) => repo.id).filter((id) => !requested.has(id))];
    orderedIds.forEach((id, index) => {
      const repo = state.repos[id];
      if (repo) state.repos[id] = { ...repo, sidebarOrder: index };
    });
    await this.saveState(state);
    return this.listProjects();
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
    const tasks = await this.store.readSection("tasks");
    return Object.values(tasks).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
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

  async updateProjectSupervisorMode(repoId: string, mode: ManagerSupervisorMode, maxConcurrent?: number, targetRunId?: string | null): Promise<SavedProject> {
    if (!isManagerSupervisorMode(mode)) throw new Error(`Invalid supervisor mode: ${mode}`);
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const concurrent = maxConcurrent !== undefined ? Math.max(1, Math.min(16, maxConcurrent)) : (repo.managerSupervisorMaxConcurrent ?? 1);
    const resolvedTargetRunId = targetRunId !== undefined ? (targetRunId ? targetRunId.trim() : null) : (repo.managerSupervisorTargetRunId ?? null);
    state.repos[repoId] = {
      ...repo,
      managerSupervisorMode: mode,
      managerSupervisorMaxConcurrent: concurrent,
      managerSupervisorTargetRunId: mode === "off" ? null : resolvedTargetRunId,
      updatedAt: this.isoNow(),
    };
    await this.saveState(state);
    return this.toSavedProject(state.repos[repoId]!);
  }

  async removeProject(repoId: string): Promise<void> {
    await this.withTerminalTeardown({ repoId }, (stop) => this.store.update(async (state) => {
      const repo = state.repos[repoId];
      if (!repo) throw new Error(`Unknown repository: ${repoId}`);
      if (this.projectKind(repo) === "inbox") throw new Error("Inbox cannot be removed.");
      const active = Object.values(state.tasks).find((task) =>
        task.repoId === repoId
        && ["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status));
      if (active) throw new Error(`Cannot remove “${repo.name}” while “${active.title}” is ${active.status.replaceAll("_", " ")}.`);
      await stop();
      delete state.repos[repoId];
    }));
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

  async setTaskPinned(taskId: string, pinned: boolean): Promise<TaskRecord> {
    return this.store.update((state) => {
      const task = state.tasks[taskId];
      if (!task) throw new Error(`Unknown task: ${taskId}`);
      const updated: TaskRecord = { ...task, updatedAt: this.isoNow() };
      if (pinned) updated.pinnedAt = updated.updatedAt;
      else delete updated.pinnedAt;
      state.tasks[taskId] = updated;
      return updated;
    });
  }

  async setTaskInitialMessage(taskId: string, initialMessage: string): Promise<TaskRecord> {
    const trimmed = initialMessage.trim();
    if (!trimmed) throw new Error("Task initial message is required.");
    // Serialize the guard and edit with the Agent snapshot captured at first start.
    return this.store.update((state) => {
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
      return updated;
    });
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
    return this.diffPreviews.withTask(taskId, () => this.updateTaskStatus(taskId, status, issue));
  }

  private async updateTaskStatus(taskId: string, status: TaskStatus, issue: string | null): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status === "accepted" || task.status === "abandoned") {
      return { ...task };
    }
    const repo = state.repos[task.repoId];
    const diffBaseHead = repo
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot)
      : task.baseHead;
    const captured = (status === "accepted" || status === "abandoned")
      ? await this.readLiveDiffLedger(task, status === "accepted" ? "accept" : "abandon", diffBaseHead, true)
      : null;
    const updated = {
      ...applyTaskStatus(task, status, this.isoNow(), issue),
      ...(diffBaseHead !== task.baseHead ? { baseHead: diffBaseHead } : {}),
      ...(captured ? { diffLedger: captured } : {}),
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    if (captured) await this.diffPreviews.prune(taskId, captured.files ?? []);
    return updated;
  }

  async setTaskRuntimeTarget(taskId: string, runtimeTarget: RuntimeTarget): Promise<TaskRecord> {
    return this.setTaskRuntimeSelection(taskId, { mode: "override", target: runtimeTarget });
  }

  async resolveTaskRuntimeSelection(taskId: string, runtimeSelection: TaskRecord["runtimeSelection"]): Promise<RuntimeTarget> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    return this.resolveRuntimeTargetForSelection(task, runtimeSelection, state);
  }

  private resolveRuntimeTargetForSelection(
    task: TaskRecord,
    runtimeSelection: TaskRecord["runtimeSelection"],
    state: DesktopStateV4,
  ): RuntimeTarget {
    const owner = state.agents[task.ownerAgentId];
    if (!owner) throw new Error(`Task Agent no longer exists: ${task.ownerAgentId}`);
    if (taskRosterOwner(task).type === "squad" && runtimeSelection.mode === "override") {
      throw new Error("Squad owners cannot override runtime");
    }
    const resolved = runtimeSelection.mode === "override"
      ? runtimeSelection.target
      : owner.runtimeDefaults ?? defaultRuntimeTarget();
    if (!resolved) throw new Error("An overridden runtime target is required.");
    return resolved;
  }

  async setTaskRuntimeSelection(taskId: string, runtimeSelection: TaskRecord["runtimeSelection"]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const resolved = this.resolveRuntimeTargetForSelection(task, runtimeSelection, state);
    const sameRuntime = task.runtimeTarget?.runtimeId === resolved.runtimeId;
    if (!canChangeTaskRuntime(task.status) && !(task.status === "running" && sameRuntime)) {
      throw new Error(`Task runtime cannot be changed while the task is ${task.status}.`);
    }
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

  /** Follow-up messages parked for delayed delivery; each sends as a normal follow-up at its time. */
  async setTaskScheduledFollowups(taskId: string, followups: TaskScheduledFollowup[]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const updated: TaskRecord = { ...task, updatedAt: this.isoNow() };
    if (followups.length) updated.scheduledFollowups = followups;
    else delete updated.scheduledFollowups;
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  /** Parks (or clears) the image attachments a queued todo sends with its first run. */
  async setTaskPendingInitialAttachments(taskId: string, metadata: ImageAttachmentMetadata[]): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (metadata.length === 0 && (task.pendingInitialAttachments?.length ?? 0) === 0) return task;
    const updated: TaskRecord = { ...task, updatedAt: this.isoNow() };
    if (metadata.length) updated.pendingInitialAttachments = metadata;
    else delete updated.pendingInitialAttachments;
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async updateTaskSchedule(taskId: string, startMode: TaskStartMode, requestedSchedule?: string): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (!canDeleteTask(task)) {
      throw new Error("Only unstarted todo tasks can change their start time.");
    }
    let scheduledAt: string | undefined;
    if (startMode === "scheduled") {
      if (!requestedSchedule?.trim()) throw new Error("A scheduled task needs a start time.");
      const timestamp = Date.parse(requestedSchedule);
      if (!Number.isFinite(timestamp)) throw new Error("The scheduled start time is invalid.");
      if (timestamp <= this.now().getTime()) throw new Error("The scheduled start time must be in the future.");
      scheduledAt = new Date(timestamp).toISOString();
    }
    const updated: TaskRecord = {
      ...task,
      startMode,
      updatedAt: this.isoNow(),
    };
    if (scheduledAt) updated.scheduledAt = scheduledAt;
    else delete updated.scheduledAt;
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
    return this.withTerminalTeardown({ taskId }, (stop) => this.store.update(async (state) => {
      const current = state.tasks[taskId];
      if (!current) throw new Error(`Unknown task: ${taskId}`);
      if (!canDeleteTask(current)) {
        if (current.status !== "ready_to_run") {
          throw new Error(`Only queued todo tasks (ready_to_run) can be deleted; found ${current.status}.`);
        }
        throw new Error("Task has already started and cannot be deleted.");
      }

      const task = current;
      const repoRoot = state.repos[task.repoId]?.repoRoot ?? null;
      await stop();
      if (task.placement === "isolated" && repoRoot) {
        await this.withWorkspaceTeardown(task.worktreePath, async () => {
          if (fs.existsSync(task.worktreePath)) await git(repoRoot, ["worktree", "remove", "--force", task.worktreePath]);
          await git(repoRoot, ["worktree", "prune"]).catch(() => "");
          if (task.branchName) {
            await git(repoRoot, ["branch", "-D", task.branchName]).catch(() => "");
          }
          const taskWorktreeDir = path.join(this.stateRoot, "worktrees", task.id);
          await rm(taskWorktreeDir, { recursive: true, force: true });
        });
      }

      const reviewDir = path.join(this.stateRoot, "reviews", task.id);
      await rm(reviewDir, { recursive: true, force: true }).catch(() => "");
      const reviewArchive = path.join(this.stateRoot, "reviews", "archive", `${task.id}.json`);
      await rm(reviewArchive, { force: true }).catch(() => "");
      await this.diffPreviews.remove(taskId);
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
      return task;
    }));
  }

  /**
   * Replays the source task's exact worktree change set (tracked diff plus
   * untracked files) into a freshly created target worktree, so a handoff task
   * starts from the carried changes instead of the bare repository head.
   */
  async carryWorktreeChanges(sourceTaskId: string, targetWorktree: string): Promise<void> {
    const task = await this.requireTask(sourceTaskId);
    const state = await this.loadState();
    const repo = state.repos[task.repoId];
    const diffBaseHead = repo
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot)
      : task.baseHead;
    const patch = await git(task.worktreePath, ["diff", "--binary", "--full-index", "--no-ext-diff", diffBaseHead, "--"]);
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

  /**
   * Automatically rebases an unstarted todo task's isolated worktree onto the
   * current HEAD of the primary repository if upstream has advanced since the task
   * worktree was created. Updates task.baseHead and clears stale diff ledgers.
   */
  async rebaseTaskWorktree(taskId: string): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);

    // Tasks using the primary checkout do not have an isolated worktree to rebase.
    if (task.placement === "primary") return task;

    // Only unstarted queued (ready_to_run) tasks are automatically rebased.
    // In-progress or multi-turn tasks should never be rebased unexpectedly.
    if (task.status !== "ready_to_run" || (task.agentSnapshot !== null && task.agentSnapshot !== undefined)) {
      return task;
    }

    const repo = state.repos[task.repoId];
    if (!repo) throw new Error(`Unknown repository: ${task.repoId}`);

    const worktree = await stat(task.worktreePath).catch(() => null);
    if (!worktree?.isDirectory()) {
      return task;
    }

    const repoRoot = repo.repoRoot;
    const primaryHead = await git(repoRoot, ["rev-parse", "--verify", "HEAD"])
      .then((value) => value.trim())
      .catch(() => "");
    if (!primaryHead || primaryHead === task.baseHead) {
      return task;
    }

    const [taskHead, primaryAdvancedFromBase] = await Promise.all([
      git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => ""),
      git(repoRoot, ["merge-base", "--is-ancestor", task.baseHead, primaryHead]).then(() => true).catch(() => false),
    ]);
    if (!taskHead || !primaryAdvancedFromBase) {
      return task;
    }

    // If the task branch already contains primaryHead, update baseHead if needed and return.
    const taskContainsPrimary = await git(repoRoot, [
      "merge-base",
      "--is-ancestor",
      primaryHead,
      taskHead,
    ]).then(() => true).catch(() => false);

    if (taskContainsPrimary) {
      if (task.baseHead !== primaryHead) {
        const now = this.isoNow();
        const updatedTask: TaskRecord = {
          ...task,
          baseHead: primaryHead,
          diffLedger: null,
          updatedAt: now,
        };
        state.tasks[taskId] = updatedTask;
        await this.saveState(state);
        return updatedTask;
      }
      return task;
    }

    // Check for uncommitted tracked changes before attempting rebase
    const dirtySummary = await gitStatusPorcelain(task.worktreePath);
    const hasTrackedChanges = dirtySummary.some((entry) => !entry.startsWith("??"));
    if (hasTrackedChanges) {
      throw new Error(
        `Cannot auto-rebase task worktree: uncommitted changes detected in ${task.worktreePath}. Commit or stash changes before starting.`,
      );
    }

    // Ensure the task branch is checked out in the worktree
    const currentBranch = await git(task.worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"])
      .then((v) => v.trim())
      .catch(() => "");
    if (currentBranch === "HEAD" && task.branchName) {
      await git(task.worktreePath, ["checkout", task.branchName]).catch(() => "");
    }

    const hasUserName = await git(task.worktreePath, ["config", "user.name"])
      .then((v) => Boolean(v.trim()))
      .catch(() => false);
    const identArgs = hasUserName ? [] : ["-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid"];

    try {
      await git(task.worktreePath, [...identArgs, "rebase", primaryHead]);
    } catch (error) {
      await git(task.worktreePath, ["rebase", "--abort"]).catch(() => "");
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to auto-rebase task worktree onto latest project commit (${primaryHead.slice(0, 8)}): ${detail}`,
      );
    }

    let ctxInit = task.ctxInit;
    if (ctxInit === "pending" && fs.existsSync(path.join(task.worktreePath, ".ctx"))) {
      ctxInit = "not_needed";
    }

    const now = this.isoNow();
    const updatedTask: TaskRecord = {
      ...task,
      baseHead: primaryHead,
      ctxInit,
      diffLedger: null,
      updatedAt: now,
    };
    state.tasks[taskId] = updatedTask;
    await this.saveState(state);
    return updatedTask;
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
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    await assertDirectory(task.worktreePath);
    const repo = state.repos[task.repoId];
    // Start all independent reads together. The HEAD read is also the first
    // step of baseline resolution, so an unchanged base avoids another spawn.
    const taskHeadRequest = git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => "");
    const prefetched = {
      status: git(task.worktreePath, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).catch((error) => String(error)),
      untracked: git(task.worktreePath, ["ls-files", "--others", "--exclude-standard", "-z"]).catch(() => ""),
      diff: git(task.worktreePath, ["diff", "--binary", "--full-index", "--no-ext-diff", task.baseHead, "--"]).catch((error) => String(error)),
    };
    const taskHead = await taskHeadRequest;
    const diffBaseHead = repo && path.resolve(task.worktreePath) !== path.resolve(repo.repoRoot)
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot, taskHead)
      : task.baseHead;
    return computeWorktreeFingerprint(task.worktreePath, diffBaseHead, {
      status: prefetched.status,
      untracked: prefetched.untracked,
      ...(diffBaseHead === task.baseHead ? { diff: prefetched.diff } : {}),
    });
  }

  async captureDeliverySnapshot(taskId: string): Promise<CapturedDeliverySnapshot> {
    const task = await this.requireTask(taskId);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot capture delivery evidence.`);
    }
    await assertDirectory(task.worktreePath);
    const state = await this.loadState();
    const repo = state.repos[task.repoId];
    const diffBaseHead = repo
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot)
      : task.baseHead;
    if (diffBaseHead !== task.baseHead) {
      state.tasks[taskId] = { ...task, baseHead: diffBaseHead };
      await this.saveState(state);
    }
    const snapshot = await collectDeliverySnapshot(task.worktreePath, diffBaseHead, task.ctxInit === "pending");
    return {
      taskId,
      baseHead: diffBaseHead,
      repositoryHead: await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => null),
      changedFiles: snapshot.changedFiles,
      diffStat: snapshot.diffStat,
      diffText: snapshot.diffText,
      impacts: snapshot.ctx.impacts,
      ctxDiagnostics: snapshot.ctx.diagnostics,
      worktreeFingerprint: snapshot.fingerprint,
      contentFingerprint: snapshot.contentFingerprint,
      snapshotStable: snapshot.stable,
      capturedAt: this.isoNow(),
    };
  }

  async runConfiguredProjectCheck(
    taskId: string,
    options: { signal?: AbortSignal; onEvent?: (event: DeliveryCheckEvent) => void; command?: string } = {},
  ): Promise<CheckResult> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    // A task-level check command wins; otherwise fall back to the project's acceptance check.
    const command = options.command ?? (task.checkCommand.trim() || state.repos[task.repoId]?.acceptCheck?.trim() || "");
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
        CTX_MERGE_AND_ACCEPT: this.mergeAndAcceptScriptPath,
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
    const repo = state.repos[task.repoId];
    const diffBaseHead = repo
      ? await this.resolveTaskDiffBaseHead(task, repo.repoRoot)
      : task.baseHead;
    if (snapshot.taskId !== taskId || (snapshot.baseHead !== task.baseHead && snapshot.baseHead !== diffBaseHead)) {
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
      ...(snapshot.contentFingerprint ? { contentFingerprint: snapshot.contentFingerprint } : {}),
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

  acceptDelivery(
    taskId: string,
    options: {
      onCheckEvent?: (event: DeliveryCheckEvent) => void;
      signal?: AbortSignal;
      skipCheck?: boolean;
      skipMerge?: boolean;
    } = {},
  ): Promise<DeliveryReceipt> {
    return this.diffPreviews.withTask(taskId, () => this.acceptDeliveryWithDiffSnapshot(taskId, options));
  }

  private async acceptDeliveryWithDiffSnapshot(
    taskId: string,
    options: { onCheckEvent?: (event: DeliveryCheckEvent) => void; signal?: AbortSignal; skipCheck?: boolean; skipMerge?: boolean },
  ): Promise<DeliveryReceipt> {
    const state = await this.loadState();
    let task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status !== "delivery_review") {
      throw new Error(`Task must be in delivery_review before accepting delivery; found ${task.status}.`);
    }
    let review = state.deliveryReviews[taskId];
    if (!review) throw new Error("Run delivery review before accepting delivery.");
    let currentFingerprint = await computeWorktreeFingerprint(task.worktreePath, task.baseHead);
    if (currentFingerprint !== review.worktreeFingerprint && review.contentFingerprint && review.snapshotStable) {
      const snapshot = await this.captureDeliverySnapshot(taskId);
      if (snapshot.snapshotStable && snapshot.contentFingerprint === review.contentFingerprint) {
        // A commit or staging changed Git bookkeeping, but the reviewed bytes
        // are identical. Refresh evidence and re-evaluate Context blockers.
        review = await this.assembleDeliveryReview(taskId, snapshot, review.check);
        task = await this.requireTask(taskId);
        state.tasks[taskId] = task;
        currentFingerprint = snapshot.worktreeFingerprint;
      }
    }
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

    const fullCommand = task.checkCommand.trim() || state.repos[task.repoId]?.acceptCheck?.trim() || "";
    const { checkCommand, mergeStrategy } = splitAcceptanceCommand(fullCommand);
    const hasMerge = mergeStrategy !== "none";
    const mergeCommand = hasMerge ? MERGE_COMMANDS[mergeStrategy] : "";

    const shouldRunCheck = !options.skipCheck && Boolean(checkCommand);
    const shouldRunMerge = !options.skipMerge && hasMerge;

    let commandToRun = "";
    if (shouldRunCheck && shouldRunMerge) {
      commandToRun = fullCommand;
    } else if (shouldRunCheck) {
      commandToRun = checkCommand;
    } else if (shouldRunMerge) {
      commandToRun = mergeCommand;
    } else {
      commandToRun = "";
    }

    const check = commandToRun
      ? await this.runConfiguredProjectCheck(taskId, {
          command: commandToRun,
          ...(options.onCheckEvent ? { onEvent: options.onCheckEvent } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        })
      : skippedCheckResult(fullCommand);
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
      ...(check.skipped || (options.skipCheck && Boolean(checkCommand)) ? { checkSkipped: true } : {}),
      ...(options.skipMerge && hasMerge ? { mergeSkipped: true } : {}),
      changedFiles: review.changedFiles,
      impacts: review.impacts,
      ctxDiagnostics: review.ctxDiagnostics,
      worktreeFingerprint: review.worktreeFingerprint,
      reviewId: review.id,
      resolutions: review.resolutions,
      provisionalDecision: review.provisionalDecision,
      finalDecision: "accepted",
    };
    // The merge/check may have advanced the primary checkout. Preserve the reviewed baseline.
    const diffBaseHead = review.baseHead;
    const captured = await this.readLiveDiffLedger(task, "accept", diffBaseHead, true);
    state.deliveryReceipts[receipt.id] = receipt;
    state.tasks[taskId] = {
      ...applyTaskStatus(task, "accepted", receipt.acceptedAt, null),
      ...(diffBaseHead !== task.baseHead ? { baseHead: diffBaseHead } : {}),
      diffLedger: captured ?? task.diffLedger ?? null,
    };
    await this.saveState(state);
    if (captured) await this.diffPreviews.prune(taskId, captured.files ?? []);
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
    const requested = await realpath(worktreePath).catch(() => path.resolve(worktreePath));
    const target = snapshot.worktrees.find((worktree) => worktree.path === requested);
    if (target?.canRemove && target.taskId) await this.preserveTaskDiffBeforeRemoval(target.taskId);
    await removeInspectedWorktree({
      withWorkspaceTeardown: this.withWorkspaceTeardown,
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
        if (worktree.taskId) await this.preserveTaskDiffBeforeRemoval(worktree.taskId);
        await removeInspectedWorktree({
          withWorkspaceTeardown: this.withWorkspaceTeardown,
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

  private async preserveTaskDiffBeforeRemoval(taskId: string): Promise<void> {
    return this.diffPreviews.withTask(taskId, () => this.captureDiffBeforeRemoval(taskId));
  }

  private async captureDiffBeforeRemoval(taskId: string): Promise<void> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const captured = await this.readLiveDiffLedger(
      task,
      task.status === "accepted" ? "accept" : "abandon",
      task.diffLedger?.baseHead ?? task.baseHead,
      true,
    );
    if (!captured) {
      if ((await stat(task.worktreePath).catch(() => null))?.isDirectory()) {
        throw new Error("Could not preserve task diff; worktree has been kept.");
      }
      return;
    }
    state.tasks[taskId] = { ...task, diffLedger: captured };
    await this.saveState(state);
    await this.diffPreviews.prune(taskId, captured.files ?? []);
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
    const cold = task.status === "accepted" || task.status === "abandoned";
    if (!worktree?.isDirectory() || (cold && task.diffLedger?.files?.every((file) => file.previewHash))) {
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
        note: ledger?.files ? null : ledger ? "Diff snapshot recorded without file list." : "Task worktree is no longer available.",
      };
    }

    const source = cold ? (task.status === "accepted" ? "accept" : "abandon") : "inspect";
    const diffBaseHead = await this.resolveTaskDiffBaseHead(task, repo.repoRoot);
    const [captured, tree] = await Promise.all([
      this.readLiveDiffLedger(task, source, diffBaseHead),
      inspectProjectFileTree({
        repoId,
        cwd: task.worktreePath,
        rootName: repo.name,
        baseHead: diffBaseHead,
        view: view ?? "changes",
      }),
    ]);
    const baseChanged = diffBaseHead !== task.baseHead;
    if (captured && (cold || baseChanged || !taskDiffLedgerPayloadEqual(task.diffLedger, captured))) {
      state.tasks[taskId] = {
        ...task,
        ...(baseChanged ? { baseHead: diffBaseHead } : {}),
        diffLedger: captured,
      };
      await this.saveState(state);
    }

    return tree;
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
    const taskHead = (await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => "")) || null;
    const diffBaseHead = await this.resolveTaskDiffBaseHead(task, repo.repoRoot, taskHead ?? undefined);
    const captured = await this.readLiveDiffLedger(task, source, diffBaseHead, false, taskHead);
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
        baseHead: diffBaseHead,
        tipHead: null,
      };
    }
    const baseChanged = diffBaseHead !== task.baseHead;
    if (cold || baseChanged || !taskDiffLedgerPayloadEqual(task.diffLedger, captured)) {
      state.tasks[taskId] = {
        ...task,
        ...(baseChanged ? { baseHead: diffBaseHead } : {}),
        diffLedger: captured,
      };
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

  async listCommitHistory(repoId: string, taskId: string | null, limit?: number): Promise<ProjectCommitHistory> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);

    if (!taskId) {
      await assertDirectory(repo.repoRoot);
      return inspectCommitHistory({
        repoId,
        cwd: repo.repoRoot,
        taskId: null,
        ...(limit !== undefined ? { limit } : {}),
      });
    }

    const task = state.tasks[taskId];
    if (!task || task.repoId !== repoId) throw new Error(`Unknown task: ${taskId}`);

    const worktree = await stat(task.worktreePath).catch(() => null);
    const cwd = worktree?.isDirectory() ? task.worktreePath : repo.repoRoot;

    return inspectCommitHistory({
      repoId,
      cwd,
      taskId,
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  private async readLiveDiffLedger(
    task: TaskRecord,
    source: TaskDiffLedger["source"],
    baseHead = task.baseHead,
    persistPreviews = false,
    knownTipHead?: string | null,
  ): Promise<TaskDiffLedger | null> {
    const worktree = await stat(task.worktreePath).catch(() => null);
    if (!worktree?.isDirectory()) return null;
    const tipHead = knownTipHead !== undefined
      ? knownTipHead
      : (await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trim()).catch(() => "")) || null;
    if (!tipHead) return null;
    const live = await inspectWorktreeDiffSummary({
      repoId: task.repoId,
      cwd: task.worktreePath,
      baseHead,
      strict: persistPreviews,
    });
    const files = persistPreviews && live.files
      ? await this.diffPreviews.capture(task.id, live.files, (file) => inspectProjectFilePreview({
          repoId: task.repoId,
          cwd: task.worktreePath,
          path: file.path,
          baseHead,
          diffFile: file,
        }))
      : live.files;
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
      ...(files ? { files } : {}),
    };
  }

  private async resolveTaskDiffBaseHead(task: TaskRecord, repoRoot: string, knownTaskHead?: string): Promise<string> {
    if (path.resolve(task.worktreePath) === path.resolve(repoRoot)) return task.baseHead;

    const taskHead = knownTaskHead ?? await git(task.worktreePath, ["rev-parse", "--verify", "HEAD"])
      .then((value) => value.trim())
      .catch(() => "");
    if (!taskHead) return task.baseHead;
    // Every candidate merge-base is an ancestor of taskHead. If the recorded
    // base is already HEAD, no upstream/ref/reflog candidate can advance it.
    if (taskHead === task.baseHead) return task.baseHead;

    const state = await this.loadState();
    const repo = state.repos[task.repoId];
    const preflightBranch = repo?.lastPreflight?.branch?.trim();

    const candidateRefs: string[] = [];

    // 1. Primary repo HEAD
    const primaryHead = await git(repoRoot, ["rev-parse", "--verify", "HEAD"])
      .then((value) => value.trim())
      .catch(() => "");
    if (primaryHead) candidateRefs.push(primaryHead);

    // 2. Preflight branch in local and remote
    if (preflightBranch) {
      candidateRefs.push(`refs/heads/${preflightBranch}`);
      candidateRefs.push(`refs/remotes/origin/${preflightBranch}`);
      candidateRefs.push(`refs/remotes/upstream/${preflightBranch}`);
    }

    // 3. Upstream of task branch in worktree (if configured)
    const taskUpstream = await git(task.worktreePath, ["rev-parse", "--verify", "@{upstream}"])
      .then((value) => value.trim())
      .catch(() => "");
    if (taskUpstream) candidateRefs.push(taskUpstream);

    // 4. Standard default branches
    candidateRefs.push(
      "refs/heads/main",
      "refs/remotes/origin/main",
      "refs/heads/master",
      "refs/remotes/origin/master",
      "refs/remotes/origin/HEAD",
    );

    // 5. Look for rebase / pull --rebase finish targets in reflog
    const reflogOutput = await git(task.worktreePath, [
      "reflog",
      "show",
      "-n",
      "30",
      "--format=%gs",
      task.branchName || "HEAD",
    ]).catch(() => "");

    const reflogShas = new Set<string>();
    const rebaseFinishRegex = /(?:rebase|pull\s+--rebase)[^:]*\(finish\):.*onto\s+([0-9a-f]{40})/gi;
    let match: RegExpExecArray | null;
    while ((match = rebaseFinishRegex.exec(reflogOutput)) !== null) {
      if (match[1]) reflogShas.add(match[1]);
    }
    if (reflogShas.size === 0) {
      const headReflog = await git(task.worktreePath, [
        "reflog",
        "show",
        "-n",
        "30",
        "--format=%gs",
        "HEAD",
      ]).catch(() => "");
      while ((match = rebaseFinishRegex.exec(headReflog)) !== null) {
        if (match[1]) reflogShas.add(match[1]);
      }
    }

    for (const sha of reflogShas) {
      const isAncestor = await git(task.worktreePath, ["merge-base", "--is-ancestor", sha, taskHead])
        .then(() => true)
        .catch(() => false);
      if (!isAncestor) continue;

      const branches = await git(task.worktreePath, ["branch", "-a", "--contains", sha])
        .then((out) => out.split("\n").map((b) => b.replace(/^\*?\s+/, "").trim()).filter(Boolean))
        .catch(() => []);
      const isUpstream = branches.some((b) => b !== task.branchName && !b.startsWith("ctx/task-"));
      if (isUpstream) {
        candidateRefs.push(sha);
      }
    }

    const candidateBases = new Set<string>();
    if (task.baseHead) candidateBases.add(task.baseHead);

    for (const ref of candidateRefs) {
      const mb = await git(task.worktreePath, ["merge-base", ref, taskHead])
        .then((value) => value.trim())
        .catch(() => "");
      if (mb) {
        candidateBases.add(mb);
      }
    }

    let bestBase = task.baseHead;
    let baseIsAncestorOfHead = false;
    if (task.baseHead) {
      baseIsAncestorOfHead = await git(task.worktreePath, ["merge-base", "--is-ancestor", task.baseHead, taskHead])
        .then(() => true)
        .catch(() => false);
    }

    for (const candidate of candidateBases) {
      if (!candidate) continue;
      if (!bestBase || !baseIsAncestorOfHead) {
        bestBase = candidate;
        baseIsAncestorOfHead = true;
        continue;
      }
      if (candidate === bestBase) continue;

      const candidateIsDescendant = await git(task.worktreePath, ["merge-base", "--is-ancestor", bestBase, candidate])
        .then(() => true)
        .catch(() => false);
      if (candidateIsDescendant) {
        bestBase = candidate;
      }
    }

    return bestBase;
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

    const relative = parseWorkspaceRelativePath(relativePath);
    const file = task.diffLedger?.files?.find((entry) => entry.path === relative);
    const worktree = await stat(task.worktreePath).catch(() => null);
    const cold = task.status === "accepted" || task.status === "abandoned";
    if (file?.previewHash && (cold || !worktree?.isDirectory())) {
      const preview = await this.diffPreviews.read(taskId, file.previewHash);
      if (preview.repoId !== repoId || preview.path !== relative) throw new Error("Diff preview does not belong to this file.");
      return preview;
    }
    if (!worktree?.isDirectory()) {
      const ledger = task.diffLedger;
      if (file && ledger?.tipHead && ledger.dirty === false && file.status !== "untracked") {
        return inspectProjectFilePreview({
          repoId,
          cwd: repo.repoRoot,
          path: relative,
          baseHead: ledger.baseHead,
          revision: ledger.tipHead,
          diffFile: file,
        });
      }
      throw new Error("Task worktree is no longer available and no saved file preview exists.");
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
      ...(repo.managerFollowupMigrationNotice ? { managerFollowupMigrationNotice: repo.managerFollowupMigrationNotice } : {}),
      managerSupervisorMode: repo.managerSupervisorMode ?? "off",
      managerSupervisorMaxConcurrent: repo.managerSupervisorMaxConcurrent ?? 1,
      managerSupervisorTargetRunId: repo.managerSupervisorTargetRunId ?? null,
      ...(repo.sidebarOrder !== undefined ? { sidebarOrder: repo.sidebarOrder } : {}),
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
      ...(existing?.managerFollowupMigrationNotice ? { managerFollowupMigrationNotice: existing.managerFollowupMigrationNotice } : {}),
      ...(existing?.managerSupervisorMode ? { managerSupervisorMode: existing.managerSupervisorMode } : {}),
      ...(existing?.managerSupervisorMaxConcurrent !== undefined ? { managerSupervisorMaxConcurrent: existing.managerSupervisorMaxConcurrent } : {}),
      ...(existing?.managerSupervisorTargetRunId ? { managerSupervisorTargetRunId: existing.managerSupervisorTargetRunId } : {}),
      ...(existing?.sidebarOrder !== undefined ? { sidebarOrder: existing.sidebarOrder } : {}),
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
