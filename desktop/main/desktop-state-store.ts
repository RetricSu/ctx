import { assertManagerFollowup, DEFAULT_STALL_LIMIT, type ManagerFollowup } from "../shared/manager-followups.js";
import type { GovernorState } from "./entrustment-governor.js";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  AgentAvatarRef,
  AgentContinuityEntry,
  AgentDefinition,
  AgentRun,
  AgentPreferences,
  AgentSquad,
  CandidateRecord,
  DeliveryReceipt,
  DeliveryReview,
  HandoffArtifact,
  ManagerSupervisorMode,
  ProjectKind,
  ProjectPreflight,
  RosterOwner,
  RuntimeTarget,
  SquadAssignment,
  SquadSnapshot,
  TaskBriefing,
  TaskDiffLedger,
  TaskDiffLedgerFile,
  TaskRecord,
} from "../shared/ipc.js";
import { isDeskTaskId, isRosterOwner, MANAGER_AGENT_ID } from "../shared/ipc.js";
import { defaultRuntimeTarget } from "./agent-runtime.js";

export const DESKTOP_STATE_SCHEMA_VERSION = 10;
export const GENERALIST_AGENT_ID = "agent_generalist";
export { MANAGER_AGENT_ID };
const COLD_TASK_STATUSES = new Set(["accepted", "abandoned"]);

export interface ProjectRecord {
  id: string;
  repoRoot: string;
  name: string;
  kind?: ProjectKind;
  createdAt: string;
  updatedAt: string;
  lastPreflight: ProjectPreflight;
  /** Trusted project-level acceptance check command; runs in each task worktree when accepting delivery. */
  acceptCheck?: string;
  /** Project-level acceptance check timeout. Missing records use the application default. */
  acceptCheckTimeoutMs?: number;
  managerFollowupMigrationNotice?: string;
  managerSupervisorMode?: ManagerSupervisorMode;
  managerSupervisorMaxConcurrent?: number;
  managerSupervisorTargetRunId?: string | null;
  /** Manual sidebar position among non-inbox projects; lower sorts first. Missing means "order by recency". */
  sidebarOrder?: number;
}

export interface DesktopStateV10 {
  schemaVersion: 10;
  managerFollowups: Record<string, ManagerFollowup>;
  /** Entrustment governor state, keyed `${repoId}:${usageProviderId}`. */
  entrustmentGovernor: Record<string, GovernorState>;
  repos: Record<string, ProjectRecord>;
  tasks: Record<string, TaskRecord>;
  candidates: Record<string, CandidateRecord>;
  briefings: Record<string, TaskBriefing>;
  deliveryReviews: Record<string, DeliveryReview>;
  deliveryReceipts: Record<string, DeliveryReceipt>;
  agents: Record<string, AgentDefinition>;
  agentSquads: Record<string, AgentSquad>;
  agentContinuity: Record<string, AgentContinuityEntry>;
  agentRuns: Record<string, AgentRun>;
  handoffs: Record<string, HandoffArtifact>;
  squadAssignments: Record<string, SquadAssignment>;
  preferences: AgentPreferences;
}

/** @deprecated Use DesktopStateV10. Kept as aliases so existing service imports compile during the bump. */
export type DesktopStateV9 = DesktopStateV10;
export type DesktopStateV7 = DesktopStateV10;
export type DesktopStateV6 = DesktopStateV10;
export type DesktopStateV5 = DesktopStateV10;
export type DesktopStateV4 = DesktopStateV10;

type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export interface DesktopStateStoreOptions {
  stateRoot: string;
  now?: () => Date;
  writeFile?: typeof writeFile;
  rename?: typeof rename;
}

export class DesktopStateStore {
  readonly stateRoot: string;
  readonly statePath: string;
  private readonly now: () => Date;
  private readonly writeFileImpl: typeof writeFile;
  private readonly renameImpl: typeof rename;
  private readonly baselines = new WeakMap<object, DesktopStateV4>();
  private readonly changeListeners = new Set<(repoIds: string[], followupsChanged: boolean) => void>();

  subscribeChanges(listener: (repoIds: string[], followupsChanged: boolean) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private tail: Promise<void> = Promise.resolve();
  private cached: DesktopStateV4 | null = null;

  /** Current in-memory snapshot for synchronous eligibility checks. */
  get cachedState(): DesktopStateV4 | null {
    return this.cached;
  }

  constructor(options: DesktopStateStoreOptions) {
    this.stateRoot = options.stateRoot;
    this.statePath = path.join(options.stateRoot, "desktop-state.json");
    this.now = options.now ?? (() => new Date());
    this.writeFileImpl = options.writeFile ?? writeFile;
    this.renameImpl = options.rename ?? rename;
  }

  /** Detached read-only query result; unlike read(), cannot be used with commit(). */
  readSection<K extends keyof DesktopStateV4>(key: K): Promise<DesktopStateV4[K]> {
    return this.query<DesktopStateV4[K]>((state) => state[key]);
  }

  /** Main-process read-only selector. Only the selected result is copied;
   * selectors must be synchronous and must not mutate or retain the cache. */
  query<T>(select: (state: DeepReadonly<DesktopStateV4>) => DeepReadonly<T>): Promise<T> {
    return this.serialized(async () => {
      const loaded = await this.load();
      if (loaded.needsWrite) await this.write(loaded.state);
      return structuredClone(select(this.requireCache())) as T;
    });
  }

  read(): Promise<DesktopStateV4> {
    return this.serialized(async () => {
      const loaded = await this.load();
      if (loaded.needsWrite) await this.write(loaded.state);
      const state = this.requireCache();
      const snapshot = structuredClone(state);
      // The cached state is never mutated in place; retain it as the immutable
      // merge baseline instead of deep-cloning the entire workspace twice.
      this.baselines.set(snapshot, state);
      return snapshot;
    });
  }

  update<T>(mutator: (state: DesktopStateV4) => T | Promise<T>): Promise<T> {
    return this.serialized(async () => {
      const { state } = await this.load();
      const draft = structuredClone(state);
      const result = await mutator(draft);
      assertDesktopStateV4(draft);
      if (!isDeepStrictEqual(draft, state)) await this.write(draft);
      return result;
    });
  }

  /**
   * Commits only fields changed since read(). This compatibility bridge lets the
   * existing ProjectService keep its load/mutate/save shape while other services
   * use update(), without a stale snapshot overwriting concurrent mutations.
   */
  commit(state: DesktopStateV4): Promise<void> {
    const baseline = this.baselines.get(state);
    if (!baseline) throw new Error("Desktop state must be read from this store before it can be committed.");
    return this.serialized(async () => {
      const { state: current } = await this.load();
      const merged = mergeChangedFields(baseline, state, current) as DesktopStateV4;
      assertDesktopStateV4(merged);
      await this.write(merged);
      const live = this.requireCache();
      refreshSnapshot(state as unknown as Record<string, unknown>, live as unknown as Record<string, unknown>);
      this.baselines.set(state, live);
    });
  }

  async getDeliveryReview(taskId: string): Promise<DeliveryReview | null> {
    return this.serialized(async () => {
      const { state } = await this.load();
      const hot = state.deliveryReviews[taskId];
      const review = hot ? structuredClone(hot) : await this.readArchivedReview(taskId);
      if (!review) return null;
      review.diffText = await this.readTextSidecar(reviewDiffPath(this.stateRoot, taskId), review.diffText ?? "");
      return review;
    });
  }

  async hydrateHandoff(handoff: HandoffArtifact): Promise<HandoffArtifact> {
    if (handoff.exactDiff) return structuredClone(handoff);
    const exactDiff = await this.readTextSidecar(handoffDiffPath(this.stateRoot, handoff.id), "");
    return { ...structuredClone(handoff), exactDiff };
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  private requireCache(): DesktopStateV4 {
    if (!this.cached) throw new Error("Desktop state cache is missing.");
    return this.cached;
  }

  private async load(): Promise<{ state: DesktopStateV4; needsWrite: boolean }> {
    if (this.cached) return { state: this.cached, needsWrite: false };
    await mkdir(this.stateRoot, { recursive: true });
    try {
      const raw = JSON.parse(await readFile(this.statePath, "utf8")) as unknown;
      if (isRecord(raw) && raw.schemaVersion === DESKTOP_STATE_SCHEMA_VERSION) {
        const stripped = stripLegacyAgentFields(raw);
        const seeded = ensureSeededManager(raw, this.now().toISOString());
        assertDesktopStateV4(raw);
        this.cached = raw;
        return { state: raw, needsWrite: stripped || seeded || needsExternalization(raw) };
      }
      const now = this.now().toISOString();
      const migrated = migrateDesktopState(raw, now);
      stripLegacyAgentFields(migrated as unknown as Record<string, unknown>);
      ensureSeededManager(migrated as unknown as Record<string, unknown>, now);
      assertDesktopStateV4(migrated);
      this.cached = migrated;
      return { state: migrated, needsWrite: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const state = emptyDesktopState(this.now().toISOString());
      assertDesktopStateV4(state);
      this.cached = state;
      return { state, needsWrite: true };
    }
  }

  private async write(state: DesktopStateV4): Promise<void> {
    await mkdir(this.stateRoot, { recursive: true });
    stripLegacyAgentFields(state as unknown as Record<string, unknown>);
    const sorted = sortDesktopState(state);
    assertDesktopStateV4(sorted);
    const persisted = await this.persistExternal(sorted);
    assertDesktopStateV4(persisted);
    const temporary = `${this.statePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await this.writeFileImpl(temporary, `${JSON.stringify(persisted, null, 2)}\n`, "utf8");
      await this.renameImpl(temporary, this.statePath);
      const before = this.cached;
      this.cached = persisted;
      const repoIds = new Set<string>();
      for (const id of new Set([...Object.keys(before?.tasks ?? {}), ...Object.keys(persisted.tasks)])) {
        if (!isDeepStrictEqual(before?.tasks[id], persisted.tasks[id])) {
          const repoId = persisted.tasks[id]?.repoId ?? before?.tasks[id]?.repoId;
          if (repoId) repoIds.add(repoId);
        }
      }
      const followupsChanged = !isDeepStrictEqual(before?.managerFollowups, persisted.managerFollowups)
        || !isDeepStrictEqual(before?.entrustmentGovernor, persisted.entrustmentGovernor);
      if (repoIds.size || followupsChanged) queueMicrotask(() => {
        for (const listener of this.changeListeners) listener([...repoIds], followupsChanged);
      });
    } catch (error) {
      this.cached = null;
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async persistExternal(state: DesktopStateV4): Promise<DesktopStateV4> {
    const deliveryReviews: Record<string, DeliveryReview> = {};
    for (const [taskId, review] of Object.entries(state.deliveryReviews)) {
      if (!review) continue;
      if (review.diffText) await this.atomicWriteText(reviewDiffPath(this.stateRoot, taskId), review.diffText);
      const stripped: DeliveryReview = review.diffText ? { ...review, diffText: "" } : review;
      const task = state.tasks[taskId];
      if (task && COLD_TASK_STATUSES.has(task.status)) {
        await this.atomicWriteText(reviewArchivePath(this.stateRoot, taskId), `${JSON.stringify(stripped)}\n`);
        continue;
      }
      deliveryReviews[taskId] = stripped;
    }
    const handoffs: Record<string, HandoffArtifact> = {};
    for (const [id, handoff] of Object.entries(state.handoffs)) {
      if (!handoff) continue;
      if (handoff.exactDiff) await this.atomicWriteText(handoffDiffPath(this.stateRoot, id), handoff.exactDiff);
      handoffs[id] = handoff.exactDiff ? { ...handoff, exactDiff: "" } : handoff;
    }
    return { ...state, schemaVersion: DESKTOP_STATE_SCHEMA_VERSION, deliveryReviews, handoffs };
  }

  private async atomicWriteText(filePath: string, contents: string): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await this.writeFileImpl(temporary, contents, "utf8");
      await this.renameImpl(temporary, filePath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async readArchivedReview(taskId: string): Promise<DeliveryReview | null> {
    try {
      const raw = JSON.parse(await readFile(reviewArchivePath(this.stateRoot, taskId), "utf8")) as unknown;
      if (!isRecord(raw) || raw.taskId !== taskId) return null;
      return structuredClone(raw) as unknown as DeliveryReview;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  private async readTextSidecar(filePath: string, fallback: string): Promise<string> {
    try {
      return await readFile(filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw error;
    }
  }
}

export function reviewDiffPath(stateRoot: string, taskId: string): string {
  assertSafeId(taskId, "Task id");
  return path.join(stateRoot, "reviews", taskId, "diff.txt");
}

export function reviewCheckLogPath(stateRoot: string, taskId: string): string {
  assertSafeId(taskId, "Task id");
  return path.join(stateRoot, "reviews", taskId, "check.log");
}

export function reviewArchivePath(stateRoot: string, taskId: string): string {
  assertSafeId(taskId, "Task id");
  return path.join(stateRoot, "reviews", "archive", `${taskId}.json`);
}

export function handoffDiffPath(stateRoot: string, handoffId: string): string {
  assertSafeId(handoffId, "Handoff id");
  return path.join(stateRoot, "handoffs", handoffId, "exact-diff.txt");
}

export function seedAgentRoster(now: string): Record<string, AgentDefinition> {
  const definitions: AgentDefinition[] = [
    {
      id: GENERALIST_AGENT_ID,
      name: "Generalist",
      description: "A flexible collaborator for planning, implementation, and everyday repository work.",
      instructions: "Work as a pragmatic generalist. Inspect current evidence, keep changes scoped, and surface uncertainty clearly.",
      outputContract: "Return a concise summary of the work, changed files, checks run, and any unresolved risks.",
      icon: "sparkles",
      color: "#5b6ee1",
      status: "active",
      workspaceMode: "read_write",
      accessCeiling: "full",
      runtimeDefaults: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "agent_builder",
      name: "Builder",
      description: "Implementation-focused teammate for making bounded, verified code changes.",
      instructions: "Implement the requested outcome against current repository evidence. Prefer focused changes and verify them proportionally.",
      outputContract: "Return the implementation result, exact changed files, checks run, and remaining delivery risks.",
      icon: "hammer",
      color: "#e07a3f",
      status: "active",
      workspaceMode: "read_write",
      accessCeiling: "full",
      runtimeDefaults: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "agent_reviewer",
      name: "Reviewer",
      description: "Independent reviewer focused on correctness, regressions, and Context alignment.",
      instructions: "Review independently from exact repository evidence. Do not modify the worktree or make delivery decisions.",
      outputContract: "Return prioritized findings with concrete evidence, followed by checks and residual risks.",
      icon: "search",
      color: "#8a63d2",
      status: "active",
      workspaceMode: "read_only",
      accessCeiling: "ask",
      runtimeDefaults: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "agent_qa",
      name: "QA",
      description: "Verification-focused teammate for interpreting trusted checks and testing evidence.",
      instructions: "Evaluate behavior and stored check evidence. Stay read-only and distinguish observed results from assumptions.",
      outputContract: "Return tested scenarios, observed results, failures, and gaps that still need human attention.",
      icon: "check",
      color: "#27856f",
      status: "active",
      workspaceMode: "read_only",
      accessCeiling: "ask",
      runtimeDefaults: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: MANAGER_AGENT_ID,
      name: "Manager",
      description: "Project Manager for turning intent into coordinated progress and verified outcomes across the whole project.",
      instructions: "Manage the project for outcomes, not for the task board. Clarify goals and priorities, coordinate owners, track dependencies and risks, steer work, and follow it through delivery. Use the board when execution state matters. Do not write code.",
      outputContract: "Return the current judgment, decisions or actions taken, resulting project state, and anything that still needs the human.",
      icon: "sparkles",
      color: "#3d6b8a",
      status: "active",
      workspaceMode: "read_write",
      accessCeiling: "full",
      runtimeDefaults: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
  return Object.fromEntries(definitions.map((definition) => [definition.id, definition]));
}

export function emptyDesktopState(now: string): DesktopStateV4 {
  return {
    schemaVersion: DESKTOP_STATE_SCHEMA_VERSION,
    managerFollowups: {},
    entrustmentGovernor: {},
    repos: {},
    tasks: {},
    candidates: {},
    briefings: {},
    deliveryReviews: {},
    deliveryReceipts: {},
    agents: seedAgentRoster(now),
    agentSquads: {},
    agentContinuity: {},
    agentRuns: {},
    handoffs: {},
    squadAssignments: {},
    preferences: {
      defaultAgentId: GENERALIST_AGENT_ID,
      defaultOwner: { type: "agent", id: GENERALIST_AGENT_ID },
    },
  };
}

export function migrateDesktopState(value: unknown, now: string): DesktopStateV4 {
  if (isRecord(value) && value.schemaVersion === 9) {
    const cloned = structuredClone(value);
    cloned.schemaVersion = DESKTOP_STATE_SCHEMA_VERSION;
    cloned.entrustmentGovernor = {};
    for (const record of Object.values(cloned.managerFollowups as Record<string, Record<string, unknown>>)) {
      // v9 follow-ups predate standing entrustments: new switches default off,
      // no inherited auto-accept or task-creation authority.
      record.autoAccept ??= false;
      record.createTasks ??= false;
      record.budgetShare ??= null;
      record.stallLimit ??= DEFAULT_STALL_LIMIT;
      record.declinedTaskIds ??= [];
      record.needsTriage ??= false;
      record.triage ??= null;
      record.standing ??= false;
      for (const t of record.tasks as Record<string, unknown>[]) {
        t.stallCount ??= 0;
        t.stallEvaluatedActionId ??= null;
        const action = t.action as Record<string, unknown> | null;
        if (action) action.progressKey ??= null;
      }
    }
    return cloned as unknown as DesktopStateV4;
  }
  if (isRecord(value) && (value.schemaVersion === 7 || value.schemaVersion === 8)) {
    const cloned = structuredClone(value);
    cloned.schemaVersion = DESKTOP_STATE_SCHEMA_VERSION;
    cloned.managerFollowups = {};
    cloned.entrustmentGovernor = {};
    // Keep historical capacity data readable, but never inherit its execution authority.
    cloned.legacyCapacityRecovery = value.capacityRecoveries ?? {};
    const recoveries = isRecord(value.capacityRecoveries) ? value.capacityRecoveries : {};
    const policies = isRecord(value.capacityRecoveryPolicies) ? value.capacityRecoveryPolicies : {};
    for (const [id, repo] of Object.entries(cloned.repos as Record<string, Record<string, unknown>>)) {
      const policy = policies[id];
      const hadCapacityWait = Object.values(recoveries).some((r) => isRecord(r) && r.repoId === id && ["claiming", "waiting", "resuming"].includes(String(r.state)));
      if (repo.managerSupervisorMode === "review_and_continue" || hadCapacityWait || (isRecord(policy) && policy.enabled === true)) {
        repo.managerSupervisorMode = "off";
        repo.managerFollowupMigrationNotice = "旧监督/容量托管已停用，未继承为新授权。请向 Manager 明确交代任务范围后开始跟进。";
      }
    }
    return cloned as unknown as DesktopStateV4;
  }
  if (isRecord(value) && value.schemaVersion === 6) return migrateDesktopStateV6(value);
  if (isRecord(value) && value.schemaVersion === 5) return migrateDesktopStateV5(value);
  if (isRecord(value) && value.schemaVersion === 4) return migrateDesktopStateV5(migrateDesktopStateV4(value));
  if (isRecord(value) && value.schemaVersion === 3) return migrateDesktopStateV5(migrateDesktopStateV4(migrateDesktopStateV3(value)));
  if (isRecord(value) && value.schemaVersion === 2) return migrateDesktopStateV5(migrateDesktopStateV4(migrateDesktopStateV2(value, now)));
  if (!isRecord(value) || value.schemaVersion !== 1) {
    throw new Error("Invalid desktop state.");
  }
  for (const key of ["repos", "tasks"] as const) {
    if (!isRecord(value[key])) throw new Error(`Invalid desktop state ${key}.`);
  }
  const agents = seedAgentRoster(now);
  const rawTasks = value.tasks as Record<string, unknown>;
  const tasks = Object.fromEntries(Object.entries(rawTasks).map(([id, rawTask]) => {
    if (!isRecord(rawTask)) throw new Error(`Invalid desktop task: ${id}`);
    const runtimeTarget = normalizeLegacyRuntimeTarget(rawTask);
    return [id, {
      ...rawTask,
      runtimeTarget,
      runtimeSelection: { mode: "override", target: runtimeTarget },
      accessMode: isTaskAccessMode(rawTask.accessMode) ? rawTask.accessMode : "ask",
      ownerAgentId: GENERALIST_AGENT_ID,
      agentSnapshot: null,
    } as unknown as TaskRecord];
  }));
  const candidates = isRecord(value.candidates) ? value.candidates : {};
  const normalizedCandidates = Object.fromEntries(Object.entries(candidates).map(([id, rawCandidate]) => {
    if (!isRecord(rawCandidate)) throw new Error(`Invalid desktop candidate: ${id}`);
    const taskId = typeof rawCandidate.taskId === "string" ? rawCandidate.taskId : null;
    return [id, {
      ...rawCandidate,
      repoId: typeof rawCandidate.repoId === "string"
        ? rawCandidate.repoId
        : taskId
          ? tasks[taskId]?.repoId ?? ""
          : "",
    } as unknown as CandidateRecord];
  }));
  const migrated = {
    schemaVersion: DESKTOP_STATE_SCHEMA_VERSION,
    repos: value.repos as unknown as Record<string, ProjectRecord>,
    tasks,
    candidates: normalizedCandidates,
    briefings: recordOrEmpty(value.briefings) as unknown as Record<string, TaskBriefing>,
    deliveryReviews: recordOrEmpty(value.deliveryReviews) as unknown as Record<string, DeliveryReview>,
    deliveryReceipts: recordOrEmpty(value.deliveryReceipts) as unknown as Record<string, DeliveryReceipt>,
    agents,
    agentContinuity: {},
    agentRuns: {},
    handoffs: {},
    preferences: { defaultAgentId: GENERALIST_AGENT_ID },
  } as unknown as Record<string, unknown>;
  return migrateDesktopStateV5(migrateDesktopStateV4(migrateDesktopStateV3(upgradeDesktopStateV2ToV3(migrated))));
}

export function migrateDesktopStateV2(value: Record<string, unknown>, now: string): Record<string, unknown> {
  void now;
  return migrateDesktopStateV3(upgradeDesktopStateV2ToV3(value));
}

function upgradeDesktopStateV2ToV3(value: Record<string, unknown>): Record<string, unknown> {
  const cloned = structuredClone(value);
  const agentRuns = recordOrEmpty(cloned.agentRuns);
  for (const run of Object.values(agentRuns)) {
    if (!isRecord(run)) continue;
    if (run.lane !== "side") run.lane = "main";
  }
  const tasks = recordOrEmpty(cloned.tasks);
  for (const task of Object.values(tasks)) {
    if (!isRecord(task)) continue;
    if (task.handedOffToTaskId === undefined) task.handedOffToTaskId = null;
    if (task.handedOffFromTaskId === undefined) task.handedOffFromTaskId = null;
  }
  cloned.agentRuns = agentRuns;
  cloned.tasks = tasks;
  cloned.schemaVersion = 3;
  return cloned;
}

function migrateDesktopStateV3(value: Record<string, unknown>): Record<string, unknown> {
  const cloned = structuredClone(value);
  delete cloned.workflows;
  delete cloned.workflowRuns;
  const preferences = isRecord(cloned.preferences) ? { ...cloned.preferences } : {};
  delete preferences.defaultWorkflowId;
  cloned.preferences = preferences;
  const tasks = recordOrEmpty(cloned.tasks);
  for (const task of Object.values(tasks)) {
    if (isRecord(task)) delete task.workflowRunId;
  }
  cloned.tasks = tasks;
  const agentRuns = recordOrEmpty(cloned.agentRuns);
  for (const run of Object.values(agentRuns)) {
    if (!isRecord(run)) continue;
    delete run.workflowRunId;
    delete run.stepId;
  }
  cloned.agentRuns = agentRuns;
  cloned.schemaVersion = 4;
  return cloned;
}

function migrateDesktopStateV4(value: Record<string, unknown>): Record<string, unknown> {
  const cloned = structuredClone(value);
  const preferences = isRecord(cloned.preferences) ? { ...cloned.preferences } : {};
  const defaultAgentId = typeof preferences.defaultAgentId === "string" ? preferences.defaultAgentId : GENERALIST_AGENT_ID;
  const defaultOwner: RosterOwner = isRosterOwner(preferences.defaultOwner)
    ? preferences.defaultOwner
    : { type: "agent", id: defaultAgentId };
  cloned.preferences = { defaultAgentId, defaultOwner };
  cloned.agentSquads = isRecord(cloned.agentSquads) ? cloned.agentSquads : {};
  cloned.squadAssignments = isRecord(cloned.squadAssignments) ? cloned.squadAssignments : {};
  const tasks = recordOrEmpty(cloned.tasks);
  for (const task of Object.values(tasks)) {
    if (!isRecord(task)) continue;
    const ownerAgentId = typeof task.ownerAgentId === "string" ? task.ownerAgentId : GENERALIST_AGENT_ID;
    if (!isRosterOwner(task.owner)) task.owner = { type: "agent", id: ownerAgentId };
    if (task.squadSnapshot === undefined) task.squadSnapshot = null;
  }
  cloned.tasks = tasks;
  cloned.schemaVersion = 5;
  return cloned;
}

function migrateDesktopStateV5(value: Record<string, unknown>): DesktopStateV4 {
  const cloned = structuredClone(value);
  stripLegacyAgentFields(cloned);
  cloned.managerFollowups ??= {};
  cloned.entrustmentGovernor ??= {};
  cloned.schemaVersion = DESKTOP_STATE_SCHEMA_VERSION;
  return cloned as unknown as DesktopStateV4;
}

function migrateDesktopStateV6(value: Record<string, unknown>): DesktopStateV4 {
  const cloned = structuredClone(value);
  stripLegacyAgentFields(cloned);
  cloned.managerFollowups ??= {};
  cloned.entrustmentGovernor ??= {};
  cloned.schemaVersion = DESKTOP_STATE_SCHEMA_VERSION;
  return cloned as unknown as DesktopStateV4;
}

export function assertDesktopStateV4(value: unknown): asserts value is DesktopStateV4 {
  if (!isRecord(value) || value.schemaVersion !== DESKTOP_STATE_SCHEMA_VERSION) {
    throw new Error("Invalid desktop state schema.");
  }
  for (const key of [
    "managerFollowups",
    "entrustmentGovernor",
    "repos",
    "tasks",
    "candidates",
    "briefings",
    "deliveryReviews",
    "deliveryReceipts",
    "agents",
    "agentSquads",
    "agentContinuity",
    "agentRuns",
    "handoffs",
    "squadAssignments",
  ] as const) {
    if (!isRecord(value[key])) throw new Error(`Invalid desktop state ${key}.`);
    for (const [id, record] of Object.entries(value[key] as Record<string, unknown>)) {
      if (record === undefined) throw new Error(`Invalid desktop state ${key}: ${id} is undefined.`);
    }
  }
  if (!isRecord(value.preferences) || typeof value.preferences.defaultAgentId !== "string" || !isRosterOwner(value.preferences.defaultOwner)) {
    throw new Error("Invalid desktop Agent preferences.");
  }
  for (const [id, record] of Object.entries(value.managerFollowups as Record<string, unknown>)) {
    assertManagerFollowup(record);
    if (record.id !== id || !isRuntimeTarget(record.target)) throw new Error("Manager follow-up id or runtime target is invalid.");
  }
  const agents = value.agents as Record<string, unknown>;
  const squads = value.agentSquads as Record<string, unknown>;
  const activeAgents = Object.values(agents).filter((agent) => isAgentDefinition(agent) && agent.status === "active");
  if (activeAgents.length === 0) throw new Error("Desktop state must contain at least one active Agent.");
  const defaultAgent = agents[value.preferences.defaultAgentId];
  if (!isAgentDefinition(defaultAgent) || defaultAgent.status !== "active") {
    throw new Error("The default Agent must reference an active Agent.");
  }
  const defaultOwner = value.preferences.defaultOwner;
  if (defaultOwner.type === "agent") {
    if (defaultOwner.id !== value.preferences.defaultAgentId) throw new Error("The default owner Agent must match defaultAgentId.");
  } else {
    const defaultSquad = squads[defaultOwner.id];
    if (!isAgentSquad(defaultSquad) || defaultSquad.status !== "active") {
      throw new Error("The default squad must reference an active squad.");
    }
    if (defaultSquad.leaderAgentId !== value.preferences.defaultAgentId) {
      throw new Error("The default Agent must be the default squad leader.");
    }
  }
  for (const [id, rawAgent] of Object.entries(agents)) {
    if (!isAgentDefinition(rawAgent) || rawAgent.id !== id) throw new Error(`Invalid Agent definition: ${id}`);
  }
  for (const [id, rawSquad] of Object.entries(squads)) {
    if (!isAgentSquad(rawSquad) || rawSquad.id !== id) throw new Error(`Invalid Agent squad: ${id}`);
    if (!agents[rawSquad.leaderAgentId]) throw new Error(`Squad ${id} references an unknown leader.`);
    for (const memberId of rawSquad.memberAgentIds) {
      if (!agents[memberId]) throw new Error(`Squad ${id} references an unknown member.`);
    }
  }
  for (const [id, rawTask] of Object.entries(value.tasks as Record<string, unknown>)) {
    if (!isRecord(rawTask) || typeof rawTask.ownerAgentId !== "string" || !agents[rawTask.ownerAgentId]) {
      throw new Error(`Task ${id} references an unknown Agent.`);
    }
    if (rawTask.owner !== undefined && !isRosterOwner(rawTask.owner)) {
      throw new Error(`Task ${id} has an invalid owner.`);
    }
    if (isRosterOwner(rawTask.owner) && rawTask.owner.type === "squad" && !squads[rawTask.owner.id] && !isSquadSnapshot(rawTask.squadSnapshot)) {
      throw new Error(`Task ${id} references an unknown squad.`);
    }
    if (rawTask.squadSnapshot != null && !isSquadSnapshot(rawTask.squadSnapshot)) {
      throw new Error(`Task ${id} has an invalid squad snapshot.`);
    }
    if (rawTask.handedOffToTaskId !== undefined && rawTask.handedOffToTaskId !== null && typeof rawTask.handedOffToTaskId !== "string") {
      throw new Error(`Task ${id} has an invalid handoff target.`);
    }
    if (rawTask.handedOffFromTaskId !== undefined && rawTask.handedOffFromTaskId !== null && typeof rawTask.handedOffFromTaskId !== "string") {
      throw new Error(`Task ${id} has an invalid handoff source.`);
    }
    if (!isRuntimeSelection(rawTask.runtimeSelection)) throw new Error(`Task ${id} has an invalid runtime selection.`);
    if (rawTask.diffLedger != null && !isTaskDiffLedger(rawTask.diffLedger)) {
      throw new Error(`Task ${id} has an invalid diff ledger.`);
    }
    if (rawTask.pendingInitialAttachments !== undefined && !isImageAttachmentMetadataList(rawTask.pendingInitialAttachments)) {
      throw new Error(`Task ${id} has invalid pending initial attachments.`);
    }
  }
  for (const [id, entry] of Object.entries(value.agentContinuity as Record<string, unknown>)) {
    if (!isAgentContinuityEntry(entry) || entry.id !== id || !agents[entry.agentId]) {
      throw new Error(`Invalid Agent continuity entry: ${id}`);
    }
  }
  for (const [id, run] of Object.entries(value.agentRuns as Record<string, unknown>)) {
    if (!isAgentRun(run) || run.id !== id || (!(value.tasks as Record<string, unknown>)[run.taskId] && !isDeskTaskId(run.taskId))) {
      throw new Error(`Invalid Agent run: ${id}`);
    }
  }
  for (const [id, handoff] of Object.entries(value.handoffs as Record<string, unknown>)) {
    if (!isHandoffArtifact(handoff) || handoff.id !== id || !(value.tasks as Record<string, unknown>)[handoff.taskId]) {
      throw new Error(`Invalid handoff artifact: ${id}`);
    }
  }
  for (const [id, assignment] of Object.entries(value.squadAssignments as Record<string, unknown>)) {
    if (!isSquadAssignment(assignment) || assignment.id !== id || !(value.tasks as Record<string, unknown>)[assignment.taskId]) {
      throw new Error(`Invalid squad assignment: ${id}`);
    }
  }
}

function sortDesktopState(state: DesktopStateV4): DesktopStateV4 {
  const sort = <T>(records: Record<string, T>): Record<string, T> =>
    Object.fromEntries(
      Object.entries(records)
        .filter(([, value]) => value !== undefined)
        .sort(([left], [right]) => left.localeCompare(right)),
    );
  return {
    schemaVersion: DESKTOP_STATE_SCHEMA_VERSION,
    managerFollowups: sort(state.managerFollowups),
    entrustmentGovernor: sort(state.entrustmentGovernor),
    ...("legacyCapacityRecovery" in state ? { legacyCapacityRecovery: state.legacyCapacityRecovery } : {}),
    repos: sort(state.repos),
    tasks: sort(state.tasks),
    candidates: sort(state.candidates),
    briefings: sort(state.briefings),
    deliveryReviews: sort(state.deliveryReviews),
    deliveryReceipts: sort(state.deliveryReceipts),
    agents: sort(state.agents),
    agentSquads: sort(state.agentSquads),
    agentContinuity: sort(state.agentContinuity),
    agentRuns: sort(state.agentRuns),
    handoffs: sort(state.handoffs),
    squadAssignments: sort(state.squadAssignments),
    preferences: { ...state.preferences, defaultOwner: { ...state.preferences.defaultOwner } },
  };
}

function normalizeLegacyRuntimeTarget(task: Record<string, unknown>): RuntimeTarget {
  if (isRuntimeTarget(task.runtimeTarget)) return structuredClone(task.runtimeTarget);
  const target = defaultRuntimeTarget();
  if (isRecord(task.model) && typeof task.model.providerId === "string" && typeof task.model.modelId === "string") {
    target.model = { providerId: task.model.providerId, modelId: task.model.modelId };
  }
  return target;
}

function isAgentDefinition(value: unknown): value is AgentDefinition {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && typeof value.name === "string"
    && typeof value.description === "string"
    && typeof value.instructions === "string"
    && typeof value.outputContract === "string"
    && typeof value.icon === "string"
    && typeof value.color === "string"
    && (value.status === "active" || value.status === "archived")
    && (value.workspaceMode === "read_only" || value.workspaceMode === "read_write")
    && isTaskAccessMode(value.accessCeiling)
    && (value.runtimeDefaults === null || isRuntimeTarget(value.runtimeDefaults))
    && (value.continuityEnabled === undefined || typeof value.continuityEnabled === "boolean")
    && (value.avatar === undefined || value.avatar === null || isAgentAvatarRef(value.avatar))
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string";
}

function isAgentAvatarRef(value: unknown): value is AgentAvatarRef {
  return isRecord(value)
    && /^[0-9a-f]{64}$/.test(String(value.storageId))
    && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(String(value.mimeType));
}

function isRuntimeSelection(value: unknown): boolean {
  if (!isRecord(value) || (value.mode !== "inherit" && value.mode !== "override")) return false;
  return value.mode === "inherit" ? value.target === null : isRuntimeTarget(value.target);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isImageAttachmentMetadataList(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every((entry) => isRecord(entry)
    && typeof entry.name === "string"
    && entry.name.length > 0
    && entry.name.length <= 160
    && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(String(entry.mimeType))
    && typeof entry.size === "number"
    && Number.isFinite(entry.size)
    && entry.size >= 0
    && (entry.storageId === undefined || /^[0-9a-f]{64}$/.test(String(entry.storageId))));
}

function isTaskDiffLedgerFile(value: unknown): value is TaskDiffLedgerFile {
  if (!isRecord(value)) return false;
  return typeof value.path === "string"
    && value.path.length > 0
    && (value.originalPath === undefined || (typeof value.originalPath === "string" && value.originalPath.length > 0))
    && typeof value.status === "string"
    && ["clean", "modified", "added", "deleted", "untracked", "conflict", "renamed"].includes(value.status)
    && isNonNegativeInt(value.additions)
    && isNonNegativeInt(value.deletions)
    && (value.previewHash === undefined || (typeof value.previewHash === "string" && /^[0-9a-f]{64}$/.test(value.previewHash)));
}

function isTaskDiffLedger(value: unknown): value is TaskDiffLedger {
  if (!isRecord(value)) return false;
  return typeof value.baseHead === "string"
    && (value.tipHead === null || typeof value.tipHead === "string")
    && typeof value.capturedAt === "string"
    && (value.source === "inspect" || value.source === "accept" || value.source === "abandon")
    && isNonNegativeInt(value.changed)
    && isNonNegativeInt(value.untracked)
    && isNonNegativeInt(value.additions)
    && isNonNegativeInt(value.deletions)
    && (value.dirty === undefined || typeof value.dirty === "boolean")
    && (value.files === undefined || (Array.isArray(value.files) && value.files.length <= 500 && value.files.every(isTaskDiffLedgerFile)));
}

function isRuntimeTarget(value: unknown): value is RuntimeTarget {
  if (!isRecord(value) || (value.runtimeId !== "opencode" && value.runtimeId !== "codex" && value.runtimeId !== "pi" && value.runtimeId !== "omp" && value.runtimeId !== "dsh" && value.runtimeId !== "agy")) return false;
  if (value.profileId !== null && typeof value.profileId !== "string") return false;
  if (value.reasoningEffort !== null && typeof value.reasoningEffort !== "string") return false;
  return value.model === null || (isRecord(value.model)
    && (value.model.providerId === null || typeof value.model.providerId === "string")
    && typeof value.model.modelId === "string");
}

function isAgentContinuityEntry(value: unknown): value is AgentContinuityEntry {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.agentId === "string"
    && ["collaboration_preference", "working_pattern", "role_lesson"].includes(String(value.kind))
    && typeof value.text === "string"
    && (value.sourceTaskId === null || typeof value.sourceTaskId === "string")
    && (value.sourceRunId === null || typeof value.sourceRunId === "string")
    && ["candidate", "retained", "dismissed"].includes(String(value.status))
    && typeof value.createdAt === "string"
    && (value.decidedAt === null || typeof value.decidedAt === "string");
}

function isAgentRun(value: unknown): value is AgentRun {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.taskId === "string"
    && Number.isInteger(value.attempt)
    && (value.lane === "main" || value.lane === "side" || value.lane === "member" || value.lane === "direct" || value.lane === "pair")
    && isRecord(value.agent)
    && isRuntimeTarget(value.runtimeTarget)
    && isTaskAccessMode(value.effectiveAccessMode)
    && ["pending", "starting", "running", "needs_permission", "needs_input", "idle", "checking", "completed", "failed", "stopped", "stale", "needs_attention"].includes(String(value.status))
    && (value.sessionId === null || typeof value.sessionId === "string")
    && typeof value.baseHead === "string"
    && typeof value.inputFingerprint === "string"
    && (value.outputFingerprint === null || typeof value.outputFingerprint === "string")
    && Array.isArray(value.inputArtifactIds)
    && Array.isArray(value.outputArtifactIds)
    && (value.startedAt === null || typeof value.startedAt === "string")
    && typeof value.updatedAt === "string"
    && (value.completedAt === null || typeof value.completedAt === "string")
    && (value.issue === null || typeof value.issue === "string")
    && (value.activeMs === undefined || (typeof value.activeMs === "number" && Number.isFinite(value.activeMs) && value.activeMs >= 0))
    && (value.promptStartedAt === undefined || typeof value.promptStartedAt === "string")
    && (value.busyStartedAt === undefined || value.busyStartedAt === null || typeof value.busyStartedAt === "string")
    && (value.invitedBy === undefined || value.invitedBy === null || typeof value.invitedBy === "string");
}

function isHandoffArtifact(value: unknown): value is HandoffArtifact {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.taskId === "string"
    && (value.fromRunId === null || typeof value.fromRunId === "string")
    && (value.toAgentId === null || typeof value.toAgentId === "string")
    && typeof value.goal === "string"
    && Array.isArray(value.successCriteria)
    && (value.summaryDocument === undefined || value.summaryDocument === null || typeof value.summaryDocument === "string")
    && typeof value.baseHead === "string"
    && typeof value.worktreeFingerprint === "string"
    && typeof value.ctxBriefingHash === "string"
    && Array.isArray(value.changedFiles)
    && Array.isArray(value.checkResultIds)
    && Array.isArray(value.impactedClaimIds)
    && Array.isArray(value.findings)
    && Array.isArray(value.unresolved)
    && typeof value.exactDiff === "string"
    && typeof value.createdAt === "string";
}

function isAgentSquad(value: unknown): value is AgentSquad {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && typeof value.name === "string"
    && typeof value.description === "string"
    && typeof value.icon === "string"
    && typeof value.color === "string"
    && (value.status === "active" || value.status === "archived")
    && typeof value.leaderAgentId === "string"
    && Array.isArray(value.memberAgentIds)
    && value.memberAgentIds.every((member) => typeof member === "string")
    && value.memberAgentIds.includes(value.leaderAgentId)
    && value.memberAgentIds.length >= 2
    && value.protocol === "leader_dispatch"
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string";
}

function isSquadSnapshot(value: unknown): value is SquadSnapshot {
  if (!isRecord(value)) return false;
  return typeof value.squadId === "string"
    && typeof value.name === "string"
    && typeof value.leaderAgentId === "string"
    && value.protocol === "leader_dispatch"
    && typeof value.capturedAt === "string"
    && Array.isArray(value.members)
    && value.members.every((member) => isRecord(member)
      && typeof member.agentId === "string"
      && typeof member.name === "string"
      && (member.workspaceMode === "read_only" || member.workspaceMode === "read_write"));
}

function isSquadAssignment(value: unknown): value is SquadAssignment {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.taskId === "string"
    && typeof value.squadId === "string"
    && typeof value.fromRunId === "string"
    && typeof value.toAgentId === "string"
    && (value.memberRunId === null || typeof value.memberRunId === "string")
    && (value.runtimeOverride === undefined || value.runtimeOverride === null || isRuntimeTarget(value.runtimeOverride))
    && typeof value.goal === "string"
    && Array.isArray(value.successCriteria)
    && typeof value.inputFingerprint === "string"
    && (value.outputFingerprint === null || typeof value.outputFingerprint === "string")
    && (value.resultSummary === null || typeof value.resultSummary === "string")
    && ["pending", "running", "completed", "failed", "stopped", "stale"].includes(String(value.status))
    && typeof value.createdAt === "string"
    && (value.completedAt === null || typeof value.completedAt === "string");
}

function isTaskAccessMode(value: unknown): value is "ask" | "auto" | "full" {
  return value === "ask" || value === "auto" || value === "full";
}

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSafeId(id: string, label: string): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error(`${label} has an invalid format.`);
}

function ensureSeededManager(state: Record<string, unknown>, now: string): boolean {
  if (!isRecord(state.agents) || state.agents[MANAGER_AGENT_ID]) return false;
  const manager = seedAgentRoster(now)[MANAGER_AGENT_ID];
  if (!manager) return false;
  state.agents[MANAGER_AGENT_ID] = manager;
  return true;
}

function stripLegacyAgentFields(state: Record<string, unknown>): boolean {
  let changed = false;
  const agents = isRecord(state.agents) ? state.agents : {};
  const stripRole = (record: Record<string, unknown>): void => {
    if (!("role" in record)) return;
    delete record.role;
    changed = true;
  };
  const workspaceModeOf = (agentId: unknown, current: unknown): "read_only" | "read_write" => {
    if (current === "read_only" || current === "read_write") return current;
    const agent = typeof agentId === "string" ? agents[agentId] : undefined;
    if (isRecord(agent) && (agent.workspaceMode === "read_only" || agent.workspaceMode === "read_write")) {
      return agent.workspaceMode;
    }
    return "read_write";
  };
  for (const agent of Object.values(agents)) {
    if (isRecord(agent)) stripRole(agent);
  }
  if (isRecord(state.tasks)) {
    for (const task of Object.values(state.tasks)) {
      if (!isRecord(task)) continue;
      if (isRecord(task.agentSnapshot)) stripRole(task.agentSnapshot);
      if (!isRecord(task.squadSnapshot) || !Array.isArray(task.squadSnapshot.members)) continue;
      for (const member of task.squadSnapshot.members) {
        if (!isRecord(member)) continue;
        stripRole(member);
        const mode = workspaceModeOf(member.agentId, member.workspaceMode);
        if (member.workspaceMode !== mode) {
          member.workspaceMode = mode;
          changed = true;
        }
      }
    }
  }
  if (isRecord(state.agentRuns)) {
    for (const run of Object.values(state.agentRuns)) {
      if (!isRecord(run)) continue;
      if (isRecord(run.agent)) stripRole(run.agent);
      // Preserve the old read-only guarantee while removing the semantic purpose field.
      if ((run.purpose === "review" || run.purpose === "test") && isRecord(run.agent) && run.agent.workspaceMode === "read_write") {
        run.agent.workspaceMode = "read_only";
        changed = true;
      }
      if ("purpose" in run) {
        delete run.purpose;
        changed = true;
      }
    }
  }
  return changed;
}

function needsExternalization(state: DesktopStateV4): boolean {
  for (const [taskId, review] of Object.entries(state.deliveryReviews)) {
    if (!review) continue;
    if (review.diffText) return true;
    const task = state.tasks[taskId];
    if (task && COLD_TASK_STATUSES.has(task.status)) return true;
  }
  return Object.values(state.handoffs).some((handoff) => Boolean(handoff?.exactDiff));
}

function mergeChangedFields(base: unknown, next: unknown, current: unknown): unknown {
  // Cached snapshots are immutable. Reuse untouched branches instead of cloning
  // the entire current tree at every level of the three-way merge. Changed data
  // from the caller is still copied so it cannot alias the cache after commit.
  if (isDeepStrictEqual(base, next)) return current;
  if (current === undefined) return structuredClone(next);
  if (isRecord(base) && isRecord(next)) {
    const output: Record<string, unknown> = {};
    if (isRecord(current)) {
      for (const [key, value] of Object.entries(current)) {
        if (value !== undefined) output[key] = value;
      }
    }
    const keys = new Set([...Object.keys(base), ...Object.keys(next)]);
    for (const key of keys) {
      if (!(key in next)) {
        delete output[key];
        continue;
      }
      if (!(key in base)) {
        output[key] = structuredClone(next[key]);
        continue;
      }
      const currentVal = isRecord(current) && key in current && current[key] !== undefined ? current[key] : undefined;
      const merged = mergeChangedFields(base[key], next[key], currentVal);
      if (merged === undefined) {
        delete output[key];
      } else {
        output[key] = merged;
      }
    }
    return output;
  }
  return structuredClone(next);
}

/** Bring the caller-owned snapshot up to date without cloning its unchanged
 * branches again. Never install references from the immutable live cache. */
function refreshSnapshot(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const key of Object.keys(target)) {
    if (!(key in source)) delete target[key];
  }
  for (const [key, value] of Object.entries(source)) {
    if (key in target && isDeepStrictEqual(target[key], value)) continue;
    if (isRecord(target[key]) && isRecord(value)) refreshSnapshot(target[key], value);
    else target[key] = structuredClone(value);
  }
}
