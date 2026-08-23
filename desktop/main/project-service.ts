import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  type CandidateGenerationResult,
  type CandidateRecord,
  type CandidateDraft,
  type ChangedFileSummary,
  type CreateTaskInput,
  type CtxInitPreview,
  type CtxInitPreviewFile,
  type CtxInitState,
  type CtxStatus,
  type DeliveryImpactCard,
  type DeliveryReceipt,
  type DeliveryReview,
  type ProjectPreflight,
  type ProvisionalDecision,
  type SourceInventory,
  type TaskBriefing,
  type TaskRecord,
  type TaskStatus,
} from "../shared/ipc.js";
import { initializeProject, inspectProject, verifyClaims } from "../../src/core.js";
import {
  acceptCandidateAsClaim,
  buildBriefing,
  type CandidateGeneratorPort,
  discoverHighSignalSources,
  readInventorySourceContents,
  validateCandidateDraft,
} from "./candidates.js";

const execFileAsync = promisify(execFile);
const STATE_SCHEMA_VERSION = 1;

interface ProjectRecord {
  id: string;
  repoRoot: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  lastPreflight: ProjectPreflight;
}

interface DesktopState {
  schemaVersion: 1;
  repos: Record<string, ProjectRecord>;
  tasks: Record<string, TaskRecord>;
  candidates: Record<string, CandidateRecord>;
  briefings: Record<string, TaskBriefing>;
  deliveryReviews: Record<string, DeliveryReview>;
  deliveryReceipts: Record<string, DeliveryReceipt>;
}

export interface ProjectServiceOptions {
  stateRoot: string;
  now?: () => Date;
  idGenerator?: () => string;
  candidateGenerator?: CandidateGeneratorPort;
}

export class ProjectService {
  private readonly stateRoot: string;
  private readonly statePath: string;
  private readonly now: () => Date;
  private readonly idGenerator: () => string;
  private readonly candidateGenerator: CandidateGeneratorPort | null;

  constructor(options: ProjectServiceOptions) {
    this.stateRoot = options.stateRoot;
    this.statePath = path.join(this.stateRoot, "desktop-state.json");
    this.now = options.now ?? (() => new Date());
    this.idGenerator = options.idGenerator ?? (() => randomBytes(5).toString("hex"));
    this.candidateGenerator = options.candidateGenerator ?? null;
  }

  async selectRepository(inputPath: string): Promise<ProjectPreflight> {
    const repoRoot = await resolveGitRoot(inputPath);
    const preflight = await this.inspectRepository(repoRoot);
    const state = await this.loadState();
    state.repos[preflight.repoId] = {
      id: preflight.repoId,
      repoRoot: preflight.repoRoot,
      name: preflight.name,
      createdAt: state.repos[preflight.repoId]?.createdAt ?? this.isoNow(),
      updatedAt: this.isoNow(),
      lastPreflight: preflight,
    };
    await this.saveState(state);
    return preflight;
  }

  async refreshRepository(repoId: string): Promise<ProjectPreflight> {
    const state = await this.loadState();
    const repo = state.repos[repoId];
    if (!repo) throw new Error(`Unknown repository: ${repoId}`);
    const preflight = await this.inspectRepository(repo.repoRoot);
    state.repos[repoId] = {
      ...repo,
      name: preflight.name,
      updatedAt: this.isoNow(),
      lastPreflight: preflight,
    };
    await this.saveState(state);
    return preflight;
  }

  async listTasks(): Promise<TaskRecord[]> {
    const state = await this.loadState();
    return Object.values(state.tasks).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async recoverTransientTasksAfterRestart(): Promise<TaskRecord[]> {
    const state = await this.loadState();
    const recovered: TaskRecord[] = [];
    for (const task of Object.values(state.tasks)) {
      if (!["running", "needs_permission", "checking"].includes(task.status)) continue;
      const updated: TaskRecord = {
        ...task,
        status: "needs_attention",
        issue: "App restarted while this task was active. Inspect the worktree before resuming.",
        updatedAt: this.isoNow(),
      };
      state.tasks[task.id] = updated;
      recovered.push(updated);
    }
    if (recovered.length > 0) await this.saveState(state);
    return recovered;
  }

  async getTask(taskId: string): Promise<TaskRecord> {
    return this.requireTask(taskId);
  }

  async setTaskStatus(taskId: string, status: TaskStatus, issue: string | null = null): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const updated: TaskRecord = {
      ...task,
      status,
      issue,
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
    if (!preflight.canCreateTask || !preflight.head) {
      throw new Error(preflight.issue ?? "Repository is not ready for a task.");
    }

    const title = input.title.trim();
    if (!title) throw new Error("Task title is required.");

    const taskId = `task_${this.idGenerator()}`;
    const branchName = `ctx/task-${taskId.replace(/^task_/, "")}`;
    const worktreePath = path.join(this.stateRoot, "worktrees", taskId, preflight.name);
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

    const ctxInit: CtxInitState =
      preflight.ctxStatus === "uninitialized" ? "pending" : "not_needed";
    const status: TaskStatus = ctxInit === "pending" ? "context_review" : "ready_to_run";
    const now = this.isoNow();
    const task: TaskRecord = {
      id: taskId,
      repoId: preflight.repoId,
      title,
      checkCommand: input.checkCommand.trim(),
      status,
      ctxInit,
      branchName,
      baseHead: preflight.head,
      worktreePath,
      createdAt: now,
      updatedAt: now,
      issue: null,
    };

    state.repos[preflight.repoId] = {
      id: preflight.repoId,
      repoRoot: preflight.repoRoot,
      name: preflight.name,
      createdAt: state.repos[preflight.repoId]?.createdAt ?? now,
      updatedAt: now,
      lastPreflight: preflight,
    };
    state.tasks[task.id] = task;
    await this.saveState(state);
    return task;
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
      ...task,
      ctxInit: "initialized",
      status: "ready_to_run",
      updatedAt: this.isoNow(),
      issue: null,
    };
    state.tasks[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async discoverSources(taskId: string): Promise<SourceInventory> {
    const task = await this.requireTask(taskId);
    return discoverHighSignalSources(task);
  }

  async generateCandidates(taskId: string): Promise<CandidateGenerationResult> {
    if (!this.candidateGenerator) {
      throw new Error("Candidate generator is not configured.");
    }
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status === "context_review" || task.ctxInit === "pending") {
      throw new Error("Confirm ctx init before generating candidates.");
    }

    const inventory = await discoverHighSignalSources(task);
    const sources = await readInventorySourceContents(task.worktreePath, inventory);
    const drafts = await this.candidateGenerator.generate({ task, inventory, sources });
    return this.recordCandidateDrafts(state, task, drafts, "opencode", inventory.sources.length);
  }

  async importCandidateDrafts(taskId: string, drafts: CandidateDraft[], origin: "opencode" | "imported" = "imported"): Promise<CandidateGenerationResult> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const inventory = await discoverHighSignalSources(task);
    return this.recordCandidateDrafts(state, task, drafts, origin, inventory.sources.length);
  }

  async listCandidates(taskId: string): Promise<CandidateRecord[]> {
    await this.requireTask(taskId);
    const state = await this.loadState();
    return Object.values(state.candidates)
      .filter((candidate) => candidate.taskId === taskId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async protectCandidate(candidateId: string): Promise<CandidateRecord> {
    const state = await this.loadState();
    const candidate = state.candidates[candidateId];
    if (!candidate) throw new Error(`Unknown candidate: ${candidateId}`);
    if (candidate.decision !== "pending") throw new Error(`Candidate is already ${candidate.decision}.`);
    const task = state.tasks[candidate.taskId];
    if (!task) throw new Error(`Unknown task: ${candidate.taskId}`);
    if (task.status === "context_review" || task.ctxInit === "pending") {
      throw new Error("Confirm ctx init before protecting a candidate.");
    }

    const acceptedClaimId = acceptCandidateAsClaim(task.worktreePath, candidate);
    const updated: CandidateRecord = {
      ...candidate,
      decision: "protected",
      acceptedClaimId,
      updatedAt: this.isoNow(),
    };
    state.candidates[candidateId] = updated;
    await this.saveState(state);
    return updated;
  }

  async useCandidateForTask(candidateId: string): Promise<CandidateRecord> {
    return this.updateCandidateDecision(candidateId, "task_only");
  }

  async ignoreCandidate(candidateId: string): Promise<CandidateRecord> {
    return this.updateCandidateDecision(candidateId, "ignored");
  }

  async buildTaskBriefing(taskId: string): Promise<TaskBriefing> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.status === "context_review" || task.ctxInit === "pending") {
      throw new Error("Confirm ctx init before building a task briefing.");
    }
    const candidates = Object.values(state.candidates).filter((candidate) => candidate.taskId === taskId);
    const briefing = buildBriefing(task, candidates);
    const saved: TaskBriefing = { ...briefing, createdAt: this.isoNow() };
    state.briefings[taskId] = saved;
    await this.saveState(state);
    return saved;
  }

  async runDeliveryReview(taskId: string): Promise<DeliveryReview> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    if (task.ctxInit === "pending" || task.status === "context_review") {
      throw new Error("Confirm ctx init before running delivery review.");
    }
    await assertDirectory(task.worktreePath);

    state.tasks[taskId] = {
      ...task,
      status: "checking",
      issue: null,
      updatedAt: this.isoNow(),
    };
    await this.saveState(state);

    const previous = state.deliveryReviews[taskId] ?? null;
    const [check, changedFiles, diffStat, diffText, impacts] = await Promise.all([
      runCheckCommand(task.worktreePath, task.checkCommand),
      listChangedFiles(task.worktreePath, task.baseHead),
      git(task.worktreePath, ["diff", "--stat", task.baseHead, "--"]).catch((error) => String(error)),
      git(task.worktreePath, ["diff", "--no-ext-diff", "--no-color", "--find-renames", task.baseHead, "--"]).then(truncateText).catch((error) => String(error)),
      deliveryImpacts(task.worktreePath),
    ]);
    const acceptBlockers = deliveryAcceptBlockers(check.exitCode, impacts);
    const now = this.isoNow();
    const review: DeliveryReview = {
      taskId,
      baseHead: task.baseHead,
      worktreePath: task.worktreePath,
      check,
      changedFiles,
      diffStat,
      diffText,
      impacts,
      provisionalDecision: previous?.provisionalDecision ?? null,
      canAccept: acceptBlockers.length === 0,
      acceptBlockers,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };

    const latest = await this.loadState();
    latest.deliveryReviews[taskId] = review;
    latest.tasks[taskId] = {
      ...(latest.tasks[taskId] ?? task),
      status: "delivery_review",
      issue: acceptBlockers.length > 0 ? acceptBlockers.join(" ") : null,
      updatedAt: now,
    };
    await this.saveState(latest);
    return review;
  }

  async recordProvisionalDecision(taskId: string, decision: ProvisionalDecision): Promise<DeliveryReview> {
    const state = await this.loadState();
    const review = state.deliveryReviews[taskId];
    if (!review) throw new Error("Run delivery review before recording a provisional decision.");
    const updated: DeliveryReview = {
      ...review,
      provisionalDecision: decision,
      updatedAt: this.isoNow(),
    };
    state.deliveryReviews[taskId] = updated;
    await this.saveState(state);
    return updated;
  }

  async verifyImpactedClaim(taskId: string, claimId: string): Promise<DeliveryReview> {
    const task = await this.requireTask(taskId);
    verifyClaims(task.worktreePath, [claimId]);
    return this.runDeliveryReview(taskId);
  }

  async acceptDelivery(taskId: string): Promise<DeliveryReceipt> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    const review = state.deliveryReviews[taskId];
    if (!review) throw new Error("Run delivery review before accepting delivery.");
    if (task.status !== "delivery_review") {
      throw new Error(`Task must be in delivery_review before accepting delivery; found ${task.status}.`);
    }
    const acceptBlockers = deliveryAcceptBlockers(review.check.exitCode, review.impacts);
    if (acceptBlockers.length > 0) {
      throw new Error(`Delivery cannot be accepted: ${acceptBlockers.join(" ")}`);
    }

    const receipt: DeliveryReceipt = {
      id: `receipt_${this.idGenerator()}`,
      taskId,
      acceptedAt: this.isoNow(),
      baseHead: review.baseHead,
      worktreePath: review.worktreePath,
      checkCommand: review.check.command,
      checkExitCode: review.check.exitCode,
      changedFiles: review.changedFiles,
      impacts: review.impacts,
      provisionalDecision: review.provisionalDecision,
      finalDecision: "accepted",
    };
    state.deliveryReceipts[receipt.id] = receipt;
    state.tasks[taskId] = {
      ...task,
      status: "accepted",
      issue: null,
      updatedAt: receipt.acceptedAt,
    };
    await this.saveState(state);
    return receipt;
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
    const issue = !hasCommit
      ? "Repository must have at least one commit before creating a task."
      : dirty
        ? "Primary checkout is dirty. Commit, stash, or discard changes before creating a task."
        : ctx.status === "needs_attention"
          ? ctx.summary
          : null;

    return {
      repoId: repoIdForRoot(resolvedRoot),
      repoRoot: resolvedRoot,
      name: path.basename(resolvedRoot) || "repository",
      branch,
      head,
      hasCommit,
      dirty,
      dirtySummary,
      ctxStatus: ctx.status,
      ctxSummary: ctx.summary,
      canCreateTask: hasCommit && !dirty && ctx.status !== "needs_attention",
      issue,
      checkedAt: this.isoNow(),
    };
  }

  private async requireTask(taskId: string): Promise<TaskRecord> {
    const state = await this.loadState();
    const task = state.tasks[taskId];
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    return task;
  }

  private async loadState(): Promise<DesktopState> {
    await mkdir(this.stateRoot, { recursive: true });
    try {
      const raw = JSON.parse(await readFile(this.statePath, "utf8")) as unknown;
      if (!isDesktopState(raw)) throw new Error("Invalid desktop state.");
      return {
        ...raw,
        candidates: raw.candidates ?? {},
        briefings: raw.briefings ?? {},
        deliveryReviews: raw.deliveryReviews ?? {},
        deliveryReceipts: raw.deliveryReceipts ?? {},
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
      throw error;
    }
  }

  private async saveState(state: DesktopState): Promise<void> {
    await mkdir(this.stateRoot, { recursive: true });
    const tmp = `${this.statePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmp, `${JSON.stringify(sortState(state), null, 2)}\n`, "utf8");
    await rename(tmp, this.statePath);
  }

  private isoNow(): string {
    return this.now().toISOString();
  }

  private async recordCandidateDrafts(
    state: DesktopState,
    task: TaskRecord,
    drafts: CandidateDraft[],
    origin: "opencode" | "imported",
    sourceCount: number,
  ): Promise<CandidateGenerationResult> {
    const now = this.isoNow();
    const existing = new Set(
      Object.values(state.candidates)
        .filter((candidate) => candidate.taskId === task.id)
        .map((candidate) => candidateSignature(candidate)),
    );
    const candidates: CandidateRecord[] = [];
    const rejected: CandidateGenerationResult["rejected"] = [];

    for (const draft of drafts.slice(0, 3)) {
      const validation = validateCandidateDraft(task.worktreePath, draft);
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
        taskId: task.id,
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
    return { taskId: task.id, sourceCount, candidates, rejected };
  }

  private async updateCandidateDecision(
    candidateId: string,
    decision: "task_only" | "ignored",
  ): Promise<CandidateRecord> {
    const state = await this.loadState();
    const candidate = state.candidates[candidateId];
    if (!candidate) throw new Error(`Unknown candidate: ${candidateId}`);
    if (candidate.decision !== "pending") throw new Error(`Candidate is already ${candidate.decision}.`);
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

function emptyState(): DesktopState {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    repos: {},
    tasks: {},
    candidates: {},
    briefings: {},
    deliveryReviews: {},
    deliveryReceipts: {},
  };
}

function isDesktopState(value: unknown): value is DesktopState {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { schemaVersion?: unknown }).schemaVersion === STATE_SCHEMA_VERSION &&
    typeof (value as { repos?: unknown }).repos === "object" &&
    typeof (value as { tasks?: unknown }).tasks === "object" &&
    ((value as { candidates?: unknown }).candidates === undefined ||
      typeof (value as { candidates?: unknown }).candidates === "object") &&
    ((value as { briefings?: unknown }).briefings === undefined ||
      typeof (value as { briefings?: unknown }).briefings === "object") &&
    ((value as { deliveryReviews?: unknown }).deliveryReviews === undefined ||
      typeof (value as { deliveryReviews?: unknown }).deliveryReviews === "object") &&
    ((value as { deliveryReceipts?: unknown }).deliveryReceipts === undefined ||
      typeof (value as { deliveryReceipts?: unknown }).deliveryReceipts === "object")
  );
}

function sortState(state: DesktopState): DesktopState {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    repos: Object.fromEntries(Object.entries(state.repos).sort(([left], [right]) => left.localeCompare(right))),
    tasks: Object.fromEntries(Object.entries(state.tasks).sort(([left], [right]) => left.localeCompare(right))),
    candidates: Object.fromEntries(Object.entries(state.candidates).sort(([left], [right]) => left.localeCompare(right))),
    briefings: Object.fromEntries(Object.entries(state.briefings).sort(([left], [right]) => left.localeCompare(right))),
    deliveryReviews: Object.fromEntries(Object.entries(state.deliveryReviews).sort(([left], [right]) => left.localeCompare(right))),
    deliveryReceipts: Object.fromEntries(Object.entries(state.deliveryReceipts).sort(([left], [right]) => left.localeCompare(right))),
  };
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

async function runCheckCommand(worktreePath: string, command: string) {
  const started = new Date();
  const startMs = Date.now();
  const trimmed = command.trim();
  if (!trimmed) {
    const completed = new Date();
    return {
      command: "",
      exitCode: 0,
      stdout: "No check command configured.\n",
      stderr: "",
      durationMs: Date.now() - startMs,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
    };
  }

  try {
    const result = await execFileAsync("/bin/zsh", ["-lc", trimmed], {
      cwd: worktreePath,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    const completed = new Date();
    return {
      command: trimmed,
      exitCode: 0,
      stdout: truncateText(result.stdout),
      stderr: truncateText(result.stderr),
      durationMs: Date.now() - startMs,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
    };
  } catch (error) {
    const completed = new Date();
    const failed = error as { code?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown };
    return {
      command: trimmed,
      exitCode: typeof failed.code === "number" ? failed.code : 1,
      stdout: truncateText(typeof failed.stdout === "string" ? failed.stdout : ""),
      stderr: truncateText(typeof failed.stderr === "string" ? failed.stderr : String(failed.message ?? error)),
      durationMs: Date.now() - startMs,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
    };
  }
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

async function deliveryImpacts(worktreePath: string): Promise<DeliveryImpactCard[]> {
  const state = inspectProject(worktreePath);
  const claimsById = new Map(state.claims.map((loaded) => [loaded.claim.id, loaded.claim]));
  return state.impacts.map((impact): DeliveryImpactCard => {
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
  });
}

function deliveryAcceptBlockers(exitCode: number, impacts: DeliveryImpactCard[]): string[] {
  const blockers: string[] = [];
  if (exitCode !== 0) blockers.push(`Check command exited ${exitCode}.`);
  const blockingImpacts = impacts.filter((impact) => impact.policy === "blocking");
  if (blockingImpacts.length > 0) blockers.push(`${blockingImpacts.length} blocking ctx impact(s) unresolved.`);
  return blockers;
}

async function fileBytes(worktreePath: string, repoPath: string): Promise<number | null> {
  const entry = await stat(path.join(worktreePath, repoPath)).catch(() => null);
  return entry?.isFile() ? entry.size : null;
}

async function isLikelyBinary(absolutePath: string): Promise<boolean> {
  const handle = await fs.promises.open(absolutePath, "r").catch(() => null);
  if (!handle) return false;
  try {
    const buffer = Buffer.alloc(8_000);
    const result = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, result.bytesRead).includes(0);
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
