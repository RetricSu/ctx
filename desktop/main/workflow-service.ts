import { randomBytes } from "node:crypto";
import {
  applyTaskStatus,
  isAgentRunBusy,
  isDeskTaskId,
  toFloorRun,
  type AgentRun,
  type AgentRunStatus,
  type AgentSnapshot,
  type FloorRun,
  type HandoffArtifact,
  type HandoffProgressPhase,
  type RuntimeTarget,
  type SquadAssignment,
  type TaskAccessMode,
  type TaskRecord,
  type WorkflowEvent,
} from "../shared/ipc.js";
import type { PreparedAgentRun } from "./agent-service.js";
import { DesktopStateStore } from "./desktop-state-store.js";

const MEMBER_ACTIVE_RUN_STATUSES: readonly AgentRun["status"][] = [
  "pending",
  "starting",
  "running",
  "needs_permission",
  "needs_input",
  "checking",
];

export interface WorkflowServiceOptions {
  now?: () => Date;
  idGenerator?: () => string;
}

export interface CreateAgentRunInput {
  taskId: string;
  lane?: AgentRun["lane"];
  prepared: Pick<PreparedAgentRun, "snapshot" | "runtimeTarget" | "effectiveAccessMode"> | {
    snapshot: AgentSnapshot;
    runtimeTarget: RuntimeTarget;
    effectiveAccessMode: TaskAccessMode;
  };
  inputFingerprint: string;
  inputArtifactIds?: string[];
  attempt?: number;
  baseHead?: string;
  /** Direct lane only: owner name when the owning Agent's text spawned this run; absent means the user mentioned it. */
  invitedBy?: string | null;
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

  async listTaskAgentRuns(taskId: string): Promise<AgentRun[]> {
    return this.store.query<AgentRun[]>((state) => {
      if (!isDeskTaskId(taskId) && !state.tasks[taskId]) throw new Error(`Unknown task: ${taskId}`);
      return Object.values(state.agentRuns)
        .filter((run) => run.taskId === taskId)
        .sort((left, right) => (left.startedAt ?? left.updatedAt).localeCompare(right.startedAt ?? right.updatedAt) || left.id.localeCompare(right.id));
    });
  }

  /** Read the persisted main-lane duration fields for a project in one state-store pass.
   * The floor is a read-only overview, so it deliberately skips per-task
   * worktree fingerprint refreshes performed by listTaskAgentRuns().
   */
  async listTaskFloorRuns(repoId: string): Promise<FloorRun[]> {
    return this.store.query<FloorRun[]>((state) => {
      const taskIds = new Set(
        Object.values(state.tasks)
          .filter((task) => task.repoId === repoId)
          .map((task) => task.id),
      );
      return Object.values(state.agentRuns)
        .filter((run) => run.lane === "main" && taskIds.has(run.taskId))
        .map(toFloorRun)
        .sort((left, right) => (left.startedAt ?? left.updatedAt).localeCompare(right.startedAt ?? right.updatedAt) || left.id.localeCompare(right.id));
    });
  }

  async getAgentRun(id: string): Promise<AgentRun> {
    return this.store.query<AgentRun>((state) => {
      const run = state.agentRuns[id];
      if (!run) throw new Error(`Unknown Agent Run: ${id}`);
      return run;
    });
  }

  async listTaskAssignments(taskId: string): Promise<SquadAssignment[]> {
    return this.store.query<SquadAssignment[]>((state) => {
      if (!state.tasks[taskId]) throw new Error(`Unknown task: ${taskId}`);
      return Object.values(state.squadAssignments)
        .filter((assignment) => assignment.taskId === taskId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
    });
  }

  async createAssignment(input: Omit<SquadAssignment, "id" | "createdAt">): Promise<SquadAssignment> {
    const assignment = await this.store.update((state) => {
      if (!state.tasks[input.taskId]) throw new Error(`Unknown task: ${input.taskId}`);
      const saved: SquadAssignment = {
        ...structuredClone(input),
        id: this.uniqueId("assign", state.squadAssignments),
        createdAt: this.isoNow(),
      };
      state.squadAssignments[saved.id] = saved;
      return structuredClone(saved);
    });
    this.emit({ kind: "squad-assignment", taskId: assignment.taskId, assignment });
    return assignment;
  }

  async updateAssignment(
    id: string,
    patch: Partial<Pick<SquadAssignment, "memberRunId" | "inputFingerprint" | "outputFingerprint" | "resultSummary" | "status" | "completedAt">>,
  ): Promise<SquadAssignment> {
    const assignment = await this.store.update((state) => {
      const current = state.squadAssignments[id];
      if (!current) throw new Error(`Unknown squad assignment: ${id}`);
      const updated: SquadAssignment = { ...current, ...structuredClone(patch) };
      state.squadAssignments[id] = updated;
      return structuredClone(updated);
    });
    this.emit({ kind: "squad-assignment", taskId: assignment.taskId, assignment });
    return assignment;
  }

  async latestHandoff(taskId: string, toAgentId?: string): Promise<HandoffArtifact | null> {
    const found = await this.store.query<HandoffArtifact | null>((state) => Object.values(state.handoffs)
      .filter((handoff) => handoff.taskId === taskId && (!toAgentId || handoff.toAgentId === toAgentId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id))[0] ?? null);
    return found ? this.store.hydrateHandoff(found) : null;
  }

  async createAgentRun(input: CreateAgentRunInput): Promise<AgentRun> {
    const run = await this.store.update((state) => {
      const desk = isDeskTaskId(input.taskId);
      const task = state.tasks[input.taskId];
      if (!desk && !task) throw new Error(`Unknown task: ${input.taskId}`);
      const lane = input.lane ?? "main";
      const existingAttempts = Object.values(state.agentRuns).filter((candidate) =>
        candidate.taskId === input.taskId
        && candidate.lane === lane);
      const attempt = input.attempt ?? existingAttempts.length + 1;
      const now = this.isoNow();
      const agentRun: AgentRun = {
        id: this.uniqueId("agent_run", state.agentRuns),
        taskId: input.taskId,
        attempt,
        lane,
        agent: structuredClone(input.prepared.snapshot),
        runtimeTarget: structuredClone(input.prepared.runtimeTarget),
        effectiveAccessMode: input.prepared.effectiveAccessMode,
        status: "pending",
        sessionId: null,
        baseHead: desk ? (input.baseHead ?? "") : task!.baseHead,
        inputFingerprint: input.inputFingerprint,
        outputFingerprint: null,
        inputArtifactIds: [...(input.inputArtifactIds ?? [])],
        outputArtifactIds: [],
        startedAt: null,
        updatedAt: now,
        completedAt: null,
        issue: null,
        activeMs: 0,
        busyStartedAt: null,
        ...(input.invitedBy ? { invitedBy: input.invitedBy } : {}),
      };
      state.agentRuns[agentRun.id] = agentRun;
      if (task) {
        state.tasks[task.id] = aggregateTaskRecord(task, [
          ...Object.values(state.agentRuns).filter((candidate) => candidate.taskId === task.id && candidate.id !== agentRun.id),
          agentRun,
        ], now);
      }
      return structuredClone(agentRun);
    });
    this.emit({ kind: "agent-run", taskId: run.taskId, agentRun: run });
    return run;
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

  emitHandoffProgress(taskId: string, phase: HandoffProgressPhase, message: string): void {
    this.emit({ kind: "handoff-progress", taskId, phase, message });
  }

  async updateAgentRun(
    id: string,
    patch: Partial<Pick<AgentRun, "status" | "sessionId" | "outputFingerprint" | "outputArtifactIds" | "startedAt" | "completedAt" | "issue" | "runtimeTarget" | "promptStartedAt">>,
  ): Promise<AgentRun> {
    const run = await this.store.update((state) => {
      const current = state.agentRuns[id];
      if (!current) throw new Error(`Unknown Agent Run: ${id}`);
      const now = this.isoNow();
      const timing = applyAgentRunBusyTiming(current, patch.status, now);
      const updated: AgentRun = { ...current, ...structuredClone(patch), ...timing, updatedAt: now };
      state.agentRuns[id] = updated;
      const task = state.tasks[current.taskId];
      if (task) {
        state.tasks[task.id] = aggregateTaskRecord(task, Object.values(state.agentRuns).filter((candidate) => candidate.taskId === task.id), now);
      }
      return structuredClone(updated);
    });
    this.emit({ kind: "agent-run", taskId: run.taskId, agentRun: run });
    return run;
  }

  /** Cheap in-memory gate before a passive task read spawns Git processes. */
  hasStalenessCandidates(taskId: string, skipRunIds?: ReadonlySet<string>): boolean {
    const state = this.store.cachedState;
    if (!state) return false;
    return Object.values(state.agentRuns).some((run) => run.taskId === taskId
      && !skipRunIds?.has(run.id) && shouldMarkRunStale(run))
      || Object.values(state.squadAssignments).some((assignment) => assignment.taskId === taskId
        && assignment.status === "completed"
        && (assignment.memberRunId ? state.agentRuns[assignment.memberRunId]?.agent.workspaceMode === "read_only" : false));
  }

  async refreshStaleness(taskId: string, currentFingerprint: string, skipRunIds?: ReadonlySet<string>): Promise<AgentRun[]> {
    if (this.store.cachedState && !this.hasStalenessCandidates(taskId, skipRunIds)) return [];
    const changed = await this.store.update((state) => {
      const stale: AgentRun[] = [];
      const now = this.isoNow();
      for (const run of Object.values(state.agentRuns)) {
        if (run.taskId !== taskId || run.inputFingerprint === currentFingerprint) continue;
        if (skipRunIds?.has(run.id)) continue;
        if (!shouldMarkRunStale(run)) continue;
        const timing = applyAgentRunBusyTiming(run, "stale", now);
        const updated: AgentRun = { ...run, ...timing, status: "stale", issue: "Worktree changed after this run inspected its input.", updatedAt: now };
        state.agentRuns[run.id] = updated;
        stale.push(structuredClone(updated));
      }
      for (const assignment of Object.values(state.squadAssignments)) {
        if (assignment.taskId !== taskId || assignment.status !== "completed") continue;
        const member = assignment.memberRunId ? state.agentRuns[assignment.memberRunId] : null;
        if (!member || member.agent.workspaceMode !== "read_only") continue;
        if (assignment.inputFingerprint === currentFingerprint) continue;
        state.squadAssignments[assignment.id] = { ...assignment, status: "stale" };
      }
      return stale;
    });
    // A passive read with an unchanged fingerprint must not rewrite the whole
    // desktop state (and must not trigger another workspace refresh).
    if (changed.length === 0) return [];
    for (const run of changed) this.emit({ kind: "agent-run", taskId, agentRun: run });
    return changed;
  }

  async recoverInterruptedRuns(): Promise<{ agentRuns: AgentRun[] }> {
    return this.store.update((state) => {
      const now = this.isoNow();
      const agentRuns: AgentRun[] = [];
      for (const run of Object.values(state.agentRuns)) {
        if (!["starting", "running", "needs_permission", "needs_input", "checking"].includes(run.status)) continue;
        const timing = applyAgentRunBusyTiming(run, "needs_attention", now);
        const updated: AgentRun = {
          ...run,
          ...timing,
          status: "needs_attention",
          issue: "App restarted while this Agent Run was active. Inspect evidence and retry as a new attempt.",
          completedAt: now,
          updatedAt: now,
        };
        state.agentRuns[run.id] = updated;
        agentRuns.push(structuredClone(updated));
      }
      for (const task of Object.values(state.tasks)) {
        if (task.status === "accepted" || task.status === "abandoned") continue;
        // Read-only direct @ and pair sidecar conversations never flag the task itself.
        const relevant = agentRuns.some((run) => run.taskId === task.id && run.lane !== "direct" && run.lane !== "pair");
        if (relevant) state.tasks[task.id] = applyTaskStatus(task, "needs_attention", now, "App restarted during an Agent Run. Inspect before retrying.");
      }
      this.reconcileAssignmentRecords(state, now, null, "stopped", "App restarted while this Agent Run was active. Inspect evidence and retry as a new attempt.");
      return { agentRuns };
    });
  }

  async reconcileAssignments(taskId: string, status: "stopped" | "failed", summary: string): Promise<void> {
    await this.store.update((state) => {
      this.reconcileAssignmentRecords(state, this.isoNow(), taskId, status, summary);
    });
  }

  private reconcileAssignmentRecords(
    state: { squadAssignments: Record<string, SquadAssignment>; agentRuns: Record<string, AgentRun> },
    now: string,
    taskId: string | null,
    status: "stopped" | "failed",
    summary: string,
  ): void {
    for (const assignment of Object.values(state.squadAssignments)) {
      if (taskId && assignment.taskId !== taskId) continue;
      if (assignment.status !== "pending" && assignment.status !== "running") continue;
      const run = assignment.memberRunId ? state.agentRuns[assignment.memberRunId] : null;
      const memberInterrupted = Boolean(run && ["stopped", "failed", "needs_attention"].includes(run.status));
      const abandonPending = taskId !== null && !assignment.memberRunId;
      if (!memberInterrupted && !abandonPending) continue;
      state.squadAssignments[assignment.id] = {
        ...assignment,
        status,
        resultSummary: assignment.resultSummary ?? summary,
        completedAt: assignment.completedAt ?? now,
      };
    }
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

export function applyAgentRunBusyTiming(
  current: AgentRun,
  nextStatus: AgentRunStatus | undefined,
  now: string,
): Partial<Pick<AgentRun, "activeMs" | "busyStartedAt">> {
  const next = nextStatus ?? current.status;
  const wasBusy = isAgentRunBusy(current.status);
  const willBeBusy = isAgentRunBusy(next);
  // Legacy runs have no accumulator. Freeze the old startedAt→updatedAt width
  // (never now, never the completedAt about to be written). Busy settle still
  // uses elapsed(startedAt, now) below.
  const settledMs = current.activeMs ?? (wasBusy ? 0 : elapsedMs(current.startedAt, current.completedAt ?? current.updatedAt));
  if (wasBusy && !willBeBusy) {
    return {
      activeMs: settledMs + elapsedMs(current.busyStartedAt ?? current.startedAt, now),
      busyStartedAt: null,
    };
  }
  if (willBeBusy) {
    return {
      activeMs: settledMs,
      busyStartedAt: wasBusy ? (current.busyStartedAt ?? current.startedAt ?? now) : now,
    };
  }
  return { activeMs: settledMs, busyStartedAt: null };
}

function elapsedMs(from: string | null | undefined, to: string): number {
  if (!from) return 0;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

export function aggregateTaskStatus(
  task: TaskRecord,
  runs: AgentRun[],
): Pick<TaskRecord, "status" | "issue"> {
  if (task.status === "accepted" || task.status === "abandoned") return { status: task.status, issue: task.issue };
  // A member can return an artifact while the leader is parked. That member
  // transition must not turn the task into delivery_review; only a later
  // leader transition is allowed to make that claim. Keep this rule here, not
  // only in aggregateTaskRecord, because callers may pass the full run list.
  const observed = [...runs]
    .filter((run) => run.lane !== "side" && run.lane !== "direct" && run.lane !== "pair")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
  if (observed?.lane === "member" && !MEMBER_ACTIVE_RUN_STATUSES.includes(observed.status)) {
    return { status: task.status, issue: task.issue };
  }
  const memberActive = runs.some((run) => run.lane === "member" && MEMBER_ACTIVE_RUN_STATUSES.includes(run.status));
  const latest = [...runs]
    .filter((run) => {
      if (run.lane === "side" || run.lane === "direct" || run.lane === "pair") return false;
      if (run.lane === "member") return MEMBER_ACTIVE_RUN_STATUSES.includes(run.status);
      // A parked idle leader is still waiting on the member. That must not look
      // like delivery_review, or the UI will try to inspect delivery mid-squad.
      if (memberActive && (run.status === "idle" || run.status === "completed" || run.status === "stale")) return false;
      return true;
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
  if (latest?.status === "needs_permission") return { status: "needs_permission", issue: latest.issue };
  if (latest?.status === "needs_input") return { status: "needs_input", issue: latest.issue };
  if (latest && ["pending", "starting", "running"].includes(latest.status)) return { status: "running", issue: null };
  if (latest?.status === "checking") return { status: "checking", issue: null };
  if (latest?.status === "needs_attention" || latest?.status === "failed" || latest?.status === "stopped") {
    return { status: "needs_attention", issue: latest.issue ?? "Agent Run needs attention." };
  }
  if (latest?.status === "completed" || latest?.status === "idle" || latest?.status === "stale") {
    // Squad delivery: an idle/completed/stale leader cannot claim delivery
    // while any member run is still active; member work must end first.
    if (runs.some((run) => run.lane === "member" && MEMBER_ACTIVE_RUN_STATUSES.includes(run.status))) {
      return { status: "running", issue: null };
    }
    return { status: "delivery_review", issue: latest.issue };
  }
  return { status: task.status, issue: task.issue };
}

function aggregateTaskRecord(task: TaskRecord, runs: AgentRun[], now: string): TaskRecord {
  // Side chats are advisory child runs. Member runs can keep a task active,
  // but only the leader owns the task's delivery transition.
  return { ...task, ...aggregateTaskStatus(task, runs), updatedAt: now };
}

function shouldMarkRunStale(run: AgentRun): boolean {
  // Direct @ conversations are anchored to the parent message, not a worktree
  // snapshot: re-mentioning always resumes the same card.
  if (run.lane === "direct") return false;
  if (run.lane === "pair") {
    if (run.status === "stale") return false;
    return ["idle", "stopped", "failed", "needs_attention", "completed"].includes(run.status);
  }
  if (run.lane === "side") {
    // A forwarded side chat is a historical record. Keep "completed" so history
    // still says it was sent to main after the worktree (or delivery) changes.
    if (run.status === "completed" || run.status === "stale") return false;
    return ["idle", "stopped", "failed", "needs_attention"].includes(run.status);
  }
  return run.agent.workspaceMode === "read_only" && run.status === "completed";
}
