import { randomUUID } from "node:crypto";
import type { AgentRun, SupervisorActionClass, TaskRecord, RuntimeTarget, UsageProviderId } from "../shared/ipc.js";
import { followupProgressKey, followupTaskBoundary, followupTaskRevision, parseCreateFollowup, parseFollowupTaskIds, parseFollowupTaskIdsAllowEmpty, parseFollowupUpdate, DEFAULT_STALL_LIMIT, type CreateManagerFollowupInput, type FollowupPolicy, type ManagerFollowup, type UpdateManagerFollowupInput } from "../shared/manager-followups.js";
import { evaluateGovernor, governorDayKey, recordGovernorAction, GOVERNOR_CHECK_MS, THROTTLED_CHECK_MS, DEFAULT_BUDGET_SHARE, type GovernorDecision, type GovernorWindow } from "./entrustment-governor.js";
import { usageProviderIdForTarget } from "./model-routing-factors.js";
import type { DesktopStateStore } from "./desktop-state-store.js";

/**
 * Tools an automatic turn may call, given the entrustment's human-set switches.
 * Switches only widen within their own action class; nothing here can change
 * permissions, Context, models/accounts, or expand the entrustment itself.
 */
export function supervisorAllowedTools(kind: SupervisorActionClass, followup: Pick<ManagerFollowup, "autoAccept" | "createTasks" | "repairTasks"> | null): readonly string[] {
  switch (kind) {
    case "start":
      return ["inspect_task", "start_task"];
    case "attention":
      return ["inspect_task", "read_task_transcript", "message_task_owner"];
    case "delivery": {
      // Each switch widens only its own capability: accept_task requires
      // autoAccept, messaging the owner requires repairTasks. The project
      // check and blocking Context still gate acceptance deterministically.
      const tools = ["inspect_task", "read_task_transcript"];
      if (followup?.repairTasks) tools.push("message_task_owner");
      if (followup?.autoAccept) tools.push("accept_task");
      return tools;
    }
    case "triage":
      return followup?.createTasks
        ? ["list_tasks", "inspect_task", "read_task_transcript", "list_manager_followups", "update_manager_followup", "create_task"]
        : ["list_tasks", "inspect_task", "read_task_transcript", "list_manager_followups", "update_manager_followup"];
  }
}

const CHECK_MS = GOVERNOR_CHECK_MS;
const MAX_WAIT_MS = 24 * 60 * 60000;
const MAX_TRIAGE_BATCH = 12;

export interface BoardSupervisorRunner {
  isDeskBusy(repoId: string): boolean;
  checkGeminiUsage?(): Promise<{ summary: string; maybeAvailable: boolean }>;
  lastTaskActivity?(taskId: string): Promise<string | null>;
  /** Cached provider usage window for governor pacing; null when unknown. */
  usageWindow?(providerId: UsageProviderId): GovernorWindow | null;
  sendSupervisorDesk(input: {
    repoId: string;
    message: string;
    actionClass: SupervisorActionClass;
    targetRunId: string;
    policy: FollowupPolicy;
  }): Promise<AgentRun>;
}

export class BoardSupervisor {
  private readonly store: DesktopStateStore;
  private readonly runner: BoardSupervisorRunner;
  private readonly now: () => number;
  private readonly working = new Map<string, Promise<void>>();
  private readonly requested = new Set<string>();
  private readonly listeners = new Set<(items: ManagerFollowup[]) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private scheduleRevision = 0;
  private readonly unsubscribe: () => void;
  constructor(options: {
    store: DesktopStateStore;
    runner: BoardSupervisorRunner;
    nowMs?: () => number;
  }) {
    this.store = options.store;
    this.runner = options.runner;
    this.now = options.nowMs ?? Date.now;
    this.unsubscribe = this.store.subscribeChanges((repos, changed) => {
      for (const repoId of repos)
        this.notifyRepoChanged(repoId);
      if (changed)
        void this.publish().catch(() => undefined);
    });
  }
  subscribe(listener: (items: ManagerFollowup[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async list(repoId?: string): Promise<ManagerFollowup[]> {
    return Object.values(await this.store.readSection("managerFollowups")).filter((r) => !repoId || r.repoId === repoId);
  }
  /** Governor states for one project, keyed by usage provider id. */
  async governorStates(repoId: string): Promise<Record<string, import("./entrustment-governor.js").GovernorState>> {
    const all = await this.store.readSection("entrustmentGovernor");
    return Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(`${repoId}:`)).map(([key, value]) => [key.slice(repoId.length + 1), value]));
  }
  async create(repoId: string, input: CreateManagerFollowupInput, source: ManagerFollowup["source"], target: RuntimeTarget, isCurrent: () => boolean = () => true): Promise<ManagerFollowup> {
    const parsed = parseCreateFollowup(input);
    const ids = parseFollowupTaskIdsAllowEmpty(parsed.taskIds);
    const now = new Date(this.now()).toISOString();
    const record = await this.store.update((state) => {
      if (!isCurrent())
        throw new Error("Human instruction changed before follow-up could be saved.");
      if (!state.repos[repoId])
        throw new Error("Project not found.");
      for (const id of ids) {
        const task = state.tasks[id];
        if (!task || task.repoId !== repoId || ["accepted", "abandoned"].includes(task.status))
          throw new Error(`Task ${id} is not an open task in this project.`);
        if (Object.values(state.managerFollowups).some((r) => !["cancelled", "completed"].includes(r.state) && r.tasks.some((t) => t.taskId === id)))
          throw new Error(`Task ${id} already has a follow-up; update that arrangement instead.`);
      }
      const standing = ids.length === 0;
      const r: ManagerFollowup = {
        id: `followup_${randomUUID()}`, repoId, goal: parsed.goal.trim(), constraints: parsed.constraints.trim(), stopCondition: parsed.stopCondition.trim(),
        startTasks: parsed.startTasks, repairTasks: parsed.repairTasks,
        autoAccept: parsed.autoAccept === true, createTasks: parsed.createTasks === true,
        budgetShare: parsed.budgetShare ?? null, stallLimit: parsed.stallLimit ?? DEFAULT_STALL_LIMIT,
        declinedTaskIds: [], needsTriage: standing, triage: null, standing,
        state: "active", revision: 1, source: structuredClone(source), targetRunId: source.runId, target: structuredClone(target),
        tasks: ids.map((taskId) => newFollowupTask(taskId, state.tasks[taskId]!, this.now())),
        createdAt: now, updatedAt: now,
        notice: parsed.autoAccept ? "按当前授权跟进；交付在项目检查通过时自动验收。" : "按当前授权跟进；Gemini 自动续跑尚未验证；交付由你验收。",
      };
      state.managerFollowups[r.id] = r;
      return structuredClone(r);
    });
    this.notifyRepoChanged(repoId);
    return record;
  }
  async update(input: UpdateManagerFollowupInput, repoId?: string, source?: ManagerFollowup["source"], target?: RuntimeTarget, isCurrent: () => boolean = () => true): Promise<ManagerFollowup> {
    const p = parseFollowupUpdate(input);
    const expandsAuthority = p.startTasks === true || p.repairTasks === true || p.autoAccept === true || p.createTasks === true;
    const record = await this.store.update((state) => {
      if (!isCurrent())
        throw new Error("Human instruction changed before follow-up could be updated.");
      const r = state.managerFollowups[p.id];
      if (!r || (repoId && r.repoId !== repoId))
        throw new Error("Follow-up not found in this project.");
      if (["cancelled", "completed"].includes(r.state))
        throw new Error("This follow-up has ended.");
      // Widening authority switches requires a current human instruction (tool path)
      // or the human IPC surface; background turns never reach this method.
      if (expandsAuthority && !source && repoId)
        throw new Error("Expanding authorized actions requires a current human instruction.");
      if (p.taskIds !== undefined) {
        const ids = parseFollowupTaskIdsAllowEmpty(p.taskIds);
        if (ids.some((id) => !r.tasks.some((t) => t.taskId === id)))
          throw new Error("taskIds only reorders or narrows; use addTaskIds to expand.");
        const removed = r.tasks.filter((t) => !ids.includes(t.taskId));
        for (const t of removed)
          if (!r.declinedTaskIds.includes(t.taskId))
            r.declinedTaskIds.push(t.taskId);
        r.tasks = ids.map((id) => r.tasks.find((t) => t.taskId === id)!);
      }
      if (p.addTaskIds !== undefined)
        appendFollowupTasks(state, r, parseFollowupTaskIds(p.addTaskIds), this.now());
      if (p.declineTaskIds !== undefined)
        declineFollowupTasks(r, parseFollowupTaskIds(p.declineTaskIds));
      r.revision++;
      r.updatedAt = new Date(this.now()).toISOString();
      for (const key of ["constraints", "goal", "stopCondition", "startTasks", "repairTasks", "autoAccept", "createTasks", "budgetShare", "stallLimit"] as const)
        if (p[key] !== undefined)
          Object.assign(r, { [key]: p[key] });
      if (source) {
        r.latestInstruction = structuredClone(source);
        r.targetRunId = source.runId;
      }
      if (target)
        r.target = structuredClone(target);
      r.state = p.operation === "pause" ? "paused" : p.operation === "cancel" ? "cancelled" : p.operation === "resume" ? "active" : "paused";
      r.notice = p.operation === "update" ? "边界已修改，恢复后按新边界跟进。" : r.state === "active" ? "已恢复，先对账再继续。" : r.state === "paused" ? "已暂停，不再派发新动作。" : "已取消，不再派发新动作。";
      for (const t of r.tasks) {
        if (state.tasks[t.taskId])
          t.boundaryKey = followupTaskBoundary(state.tasks[t.taskId]!);
        if (t.action && ["prepared", "dispatched"].includes(t.action.status)) {
          t.action.status = "uncertain";
          t.action.result = "授权边界已改变，旧动作不会重发。";
          t.state = "needs_human";
          t.nextStep = "核对旧动作结果，再决定下一步。";
        }
        else if (p.operation === "resume" && t.action?.status !== "uncertain") {
          t.state = "pending";
          t.lastRevision = null;
          t.nextCheckAt = null;
        }
      }
      return structuredClone(r);
    });
    this.notifyRepoChanged(record.repoId);
    return record;
  }
  /**
   * List maintenance from an authorized triage turn: add/decline/reorder only.
   * Never changes switches, budget, goal, or revision; never pauses the record.
   */
  async triageUpdate(policy: FollowupPolicy, input: UpdateManagerFollowupInput): Promise<ManagerFollowup> {
    const p = parseFollowupUpdate(input);
    if (p.id !== policy.followupId || p.operation !== "update")
      throw new Error("A triage turn can only update its own entrustment list.");
    if (p.goal !== undefined || p.constraints !== undefined || p.stopCondition !== undefined
      || p.startTasks !== undefined || p.repairTasks !== undefined || p.autoAccept !== undefined
      || p.createTasks !== undefined || p.budgetShare !== undefined || p.stallLimit !== undefined)
      throw new Error("A triage turn cannot change goals, boundaries, switches, or budget.");
    if (p.taskIds === undefined && p.addTaskIds === undefined && p.declineTaskIds === undefined)
      throw new Error("A triage update must add, decline, or reorder tasks.");
    const record = await this.store.update((state) => {
      const r = state.managerFollowups[p.id];
      if (!r || r.state !== "active" || r.revision !== policy.revision || !r.triage
        || r.triage.actionId !== policy.actionId || !["prepared", "dispatched", "succeeded"].includes(r.triage.status))
        throw new Error("This triage turn is no longer authorized.");
      if (p.taskIds !== undefined) {
        const ids = parseFollowupTaskIds(p.taskIds);
        if (ids.length !== r.tasks.length || ids.some((id) => !r.tasks.some((t) => t.taskId === id)))
          throw new Error("A triage turn can only reorder the current list; use addTaskIds or declineTaskIds to change it.");
        r.tasks = ids.map((id) => r.tasks.find((t) => t.taskId === id)!);
      }
      if (p.addTaskIds !== undefined)
        appendFollowupTasks(state, r, parseFollowupTaskIds(p.addTaskIds), this.now());
      if (p.declineTaskIds !== undefined)
        declineFollowupTasks(r, parseFollowupTaskIds(p.declineTaskIds));
      r.updatedAt = new Date(this.now()).toISOString();
      r.triage.status = "succeeded";
      r.triage.result = "Manager 已更新托管清单。";
      // Backoff even on success: tasks the Manager left unclassified must not
      // re-trigger back-to-back LLM turns. Genuinely new tasks still bypass
      // this via the fresh-task check in the dispatcher.
      r.triage.retryAt = new Date(this.now() + THROTTLED_CHECK_MS).toISOString();
      return structuredClone(r);
    });
    this.notifyRepoChanged(record.repoId);
    return record;
  }
  async suspend(repoId: string, taskId?: string): Promise<void> {
    const items = await this.list(repoId);
    for (const r of items)
      if (r.state === "active" && (!taskId || r.tasks.some((t) => t.taskId === taskId)))
        await this.update({ id: r.id, operation: "pause" }, repoId);
  }
  notifyRepoChanged(repoId: string): void { if (!this.stopped)
    void this.reconcile(repoId).catch(() => undefined); }
  async reconcile(repoId: string): Promise<void> {
    if (this.stopped)
      return;
    if (this.working.has(repoId)) {
      this.requested.add(repoId);
      return this.working.get(repoId);
    }
    const work = (async () => {
      do {
        this.requested.delete(repoId);
        await this.step(repoId);
      } while (this.requested.has(repoId) && !this.stopped);
    })();
    this.working.set(repoId, work);
    try {
      await work;
    }
    finally {
      this.working.delete(repoId);
      await this.schedule();
    }
  }
  async recover(): Promise<void> {
    // Ambiguous actions are not replayed. Task facts below can still prove a start succeeded.
    await this.store.update((state) => {
      for (const r of Object.values(state.managerFollowups)) {
        for (const t of r.tasks) {
          if (t.action && ["prepared", "dispatched"].includes(t.action.status)) {
            const task = state.tasks[t.taskId];
            if (t.action.kind === "start" && task && !["ready_to_run", "needs_attention"].includes(task.status)) {
              t.action.status = "succeeded";
              t.action.result = "重启对账：任务已启动，不重复派发。";
            }
            else {
              t.action.status = "uncertain";
              t.action.result = "应用重启，旧动作执行结果无法确认。";
              t.state = "needs_human";
              t.nextStep = "核对执行记录，避免重复操作。";
            }
          }
        }
        if (r.triage && ["prepared", "dispatched"].includes(r.triage.status)) {
          r.triage.status = "uncertain";
          r.triage.result = "应用重启，分诊回合结果无法确认；稍后再试。";
          r.triage.retryAt = new Date(this.now() + THROTTLED_CHECK_MS).toISOString();
        }
      }
    });
    await this.wake();
  }
  async wake(): Promise<void> { for (const repoId of new Set((await this.list()).filter((r) => r.state === "active").map((r) => r.repoId)))
    await this.reconcile(repoId); }
  stop(): void { this.stopped = true; if (this.timer)
    clearTimeout(this.timer); this.unsubscribe(); }
  async allowedToolsFor(policy: FollowupPolicy): Promise<readonly string[]> {
    const r = (await this.list()).find((item) => item.id === policy.followupId);
    return supervisorAllowedTools(policy.kind, r ?? null);
  }
  async assertAuthorized(policy: FollowupPolicy, taskId: string, tool: string, preparing = false): Promise<void> {
    if (this.stopped)
      throw new Error("Follow-up supervisor is stopped.");
    const s = await this.store.read();
    const r = s.managerFollowups[policy.followupId];
    if (!r || r.state !== "active" || r.revision !== policy.revision)
      throw new Error("Follow-up action is no longer authorized for this task and revision.");
    const desk = s.agentRuns[r.targetRunId];
    if (desk && JSON.stringify(desk.runtimeTarget) !== JSON.stringify(r.target))
      throw new Error("Manager runtime changed; explicitly rebind this follow-up.");
    if (!supervisorAllowedTools(policy.kind, r).includes(tool))
      throw new Error("Follow-up action is no longer authorized for this task and revision.");
    if (policy.kind === "triage") {
      const task = taskId ? s.tasks[taskId] : undefined;
      if (!r.triage || r.triage.actionId !== policy.actionId || !["prepared", "dispatched"].includes(r.triage.status)
        || (taskId && (!task || task.repoId !== r.repoId)))
        throw new Error("This triage turn is no longer authorized.");
      return;
    }
    const entry = r.tasks.find((t) => t.taskId === policy.taskId);
    const task = s.tasks[taskId];
    const taskMatches = task && (preparing ? JSON.stringify(JSON.parse(followupTaskRevision(task)).slice(2)) === JSON.stringify(JSON.parse(policy.taskRevision).slice(2)) : followupTaskRevision(task) === policy.taskRevision);
    if (taskId !== policy.taskId || !task || task.repoId !== r.repoId
      || entry?.boundaryKey !== followupTaskBoundary(task) || !entry?.action || entry.action.actionId !== policy.actionId || !["prepared", "dispatched"].includes(entry.action.status)
      || !taskMatches
      || (policy.kind === "start" && (!r.startTasks || !(preparing ? ["ready_to_run", "running"] : ["ready_to_run"]).includes(task.status) || task.startMode === "scheduled"))
      || (policy.kind === "attention" && (!r.repairTasks || !(preparing ? ["needs_attention", "running"] : ["needs_attention"]).includes(task.status)))
      || (policy.kind === "delivery" && (!(r.repairTasks || r.autoAccept) || !(preparing ? ["delivery_review", "running"] : ["delivery_review"]).includes(task.status))))
      throw new Error("Follow-up action is no longer authorized for this task and revision.");
  }
  async result(policy: FollowupPolicy, result: string): Promise<void> {
    await this.store.update((s) => {
      const r = s.managerFollowups[policy.followupId];
      if (!r)
        return;
      if (policy.kind === "triage") {
        if (r.triage?.actionId !== policy.actionId)
          return;
        r.triage.status = "succeeded";
        r.triage.result = result;
        r.triage.checkAt = null;
        r.triage.retryAt = new Date(this.now() + THROTTLED_CHECK_MS).toISOString();
        return;
      }
      const t = r.tasks.find((t) => t.taskId === policy.taskId);
      // An uncertain action was invalidated by a pause/boundary change while
      // the tool was in flight; its late receipt must not resurrect it.
      if (!t?.action || t.action.actionId !== policy.actionId || t.action.status === "uncertain")
        return;
      t.action.status = "succeeded";
      t.action.result = result;
      t.lastAction = result;      const task = s.tasks[policy.taskId];
      const humanBoundary = task && (["needs_permission", "needs_input", "context_review"].includes(task.status)
        || (task.status === "delivery_review" && !r.repairTasks && !r.autoAccept));
      t.state = humanBoundary ? "needs_human" : "waiting";
      t.nextCheckAt = null;
      t.nextStep = humanBoundary ? (task.status === "delivery_review" ? "交付已就绪，请验收。" : `需要你的决定：${task.issue ?? task.status}`) : "等待任务状态变化";
    });
  }
  async finishTurn(policy: FollowupPolicy, error?: string): Promise<void> {
    await this.store.update((s) => {
      const r = s.managerFollowups[policy.followupId];
      if (!r)
        return;
      if (policy.kind === "triage") {
        if (!r.triage || r.triage.actionId !== policy.actionId || r.triage.status === "succeeded" || r.triage.status === "uncertain")
          return;
        r.triage.status = "failed";
        r.triage.result = error ?? "Manager 未更新托管清单。";
        r.triage.checkAt = null;
        r.triage.retryAt = new Date(this.now() + THROTTLED_CHECK_MS).toISOString();
        return;
      }
      const t = r.tasks.find((t) => t.taskId === policy.taskId);
      if (!t?.action || t.action.actionId !== policy.actionId || t.action.status === "succeeded" || t.action.status === "uncertain")
        return;
      t.action.status = "failed";
      t.action.result = error ?? "Manager 未执行可核验动作。";
      t.state = "needs_human";
      t.lastAction = t.action.result;
      t.nextStep = policy.kind === "delivery" ? "交付已核对，请验收或决定下一步。" : "查看 Manager 记录，决定修正或取消。";
      t.nextCheckAt = null;
    });
  }
  private async step(repoId: string): Promise<void> {
    let picked: {
      r: ManagerFollowup;
      policy: FollowupPolicy;
      task: TaskRecord | null;
      triageTaskIds?: string[];
    } | null = null;
    const busy = this.runner.isDeskBusy(repoId);
    const snapshot = await this.store.read();
    const activeFollowups = Object.values(snapshot.managerFollowups).filter((r) => r.repoId === repoId && r.state === "active");
    if (!activeFollowups.length)
      return;
    const dueTasks = activeFollowups
      .flatMap((r) => r.tasks.filter((t) => t.state === "waiting" && t.nextCheckAt && Date.parse(t.nextCheckAt) <= this.now()));
    const dueGemini = dueTasks.some((t) => snapshot.tasks[t.taskId]?.status === "needs_attention");
    const activity = new Map<string, string | null>();
    for (const t of dueTasks)
      if (["running", "checking"].includes(snapshot.tasks[t.taskId]?.status ?? "")) {
        try {
          activity.set(t.taskId, await this.runner.lastTaskActivity?.(t.taskId) ?? snapshot.tasks[t.taskId]!.updatedAt);
        }
        catch {
          activity.set(t.taskId, null);
        }
      }
    let usageResult = "";
    let maybeAvailable = false;
    if (dueGemini && this.runner.checkGeminiUsage) {
      try {
        const observation = await this.runner.checkGeminiUsage();
        usageResult = observation.summary;
        maybeAvailable = observation.maybeAvailable;
      }
      catch {
        usageResult = "额度证据暂时不可读取；未尝试续跑。";
      }
    }
    // Governor: one evaluation per provider per step. budgetShare is per
    // entrustment; the shared provider window uses the most permissive active
    // share (the common case is one standing entrustment per project).
    // Tasks whose runtime maps to no known provider are metered under the
    // "unknown" key with the conservative count fallback — unmappable never
    // means unmetered.
    const now0 = this.now();
    const day = governorDayKey(now0);
    const decisions = new Map<string, GovernorDecision>();
    const providerShare = new Map<string, number>();
    const providerKeyFor = (target: RuntimeTarget | null | undefined): string => usageProviderIdForTarget(target ?? null) ?? "unknown";
    const noteProvider = (target: RuntimeTarget | null | undefined, share: number) => {
      const key = providerKeyFor(target);
      providerShare.set(key, Math.max(providerShare.get(key) ?? 0, share));
    };
    for (const r of activeFollowups) {
      const share = r.budgetShare ?? DEFAULT_BUDGET_SHARE;
      noteProvider(r.target, share);
      for (const t of r.tasks)
        noteProvider(snapshot.tasks[t.taskId]?.runtimeSelection.target ?? r.target, share);
    }
    for (const [providerId, share] of providerShare) {
      let window: GovernorWindow | null = null;
      try {
        window = providerId === "unknown" ? null : this.runner.usageWindow?.(providerId as UsageProviderId) ?? null;
      }
      catch {
        window = null;
      }
      decisions.set(providerId, evaluateGovernor({ state: snapshot.entrustmentGovernor[`${repoId}:${providerId}`] ?? null, window, budgetSharePercent: share, now: now0, day }));
    }
    const decisionFor = (target: RuntimeTarget | null | undefined): GovernorDecision | null => decisions.get(providerKeyFor(target)) ?? null;
    const repoHasInFlight = (s: typeof snapshot) => Object.values(s.managerFollowups).some((other) => other.repoId === repoId && other.state === "active"
      && (other.tasks.some((x) => x.action && ["prepared", "dispatched"].includes(x.action.status))
        || (other.triage && ["prepared", "dispatched"].includes(other.triage.status))));
    await this.store.update((s) => {
      const now = this.now();
      for (const [providerId, decision] of decisions)
        s.entrustmentGovernor[`${repoId}:${providerId}`] = decision.state;
      const activeCount = Object.values(s.tasks).filter((t) => t.repoId === repoId && ["running", "checking", "needs_permission", "needs_input"].includes(t.status)).length;
      const coveredTaskIds = new Set(Object.values(s.managerFollowups)
        .filter((r) => r.repoId === repoId && ["active", "paused"].includes(r.state))
        .flatMap((r) => r.tasks.map((t) => t.taskId)));
      for (const r of Object.values(s.managerFollowups).filter((r) => r.repoId === repoId && r.state === "active").sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        for (const t of r.tasks) {
          const task = s.tasks[t.taskId];
          const awaitingAction = t.action && ["prepared", "dispatched"].includes(t.action.status) ? t.action : null;
          if (!task || ["accepted", "abandoned"].includes(task.status)) {
            if (awaitingAction) {
              awaitingAction.status = "uncertain";
              awaitingAction.result = "任务已结束，旧自动动作失效；未重发。";
            }
            t.state = "done";
            t.nextCheckAt = null;
            t.nextStep = task?.status === "accepted" ? (r.autoAccept && t.action?.kind === "delivery" ? "已自动验收（项目检查通过）" : "已由人验收") : "任务已结束";
            continue;
          }
          if (t.boundaryKey !== followupTaskBoundary(task)) {
            if (awaitingAction) {
              awaitingAction.status = "uncertain";
              awaitingAction.result = "任务边界已变化，旧自动动作失效；未重发。";
            }
            t.state = "needs_human";
            t.nextCheckAt = null;
            t.nextStep = "任务需求、权限或运行配置已变化。请核对新边界后恢复跟进。";
            continue;
          }
          if (["needs_permission", "needs_input", "context_review"].includes(task.status)
            || (task.status === "delivery_review" && !r.repairTasks && !r.autoAccept)) {
            if (awaitingAction) {
              awaitingAction.status = "uncertain";
              awaitingAction.result = "任务已到人工边界，旧自动动作失效；等待核对回执。";
            }
            t.state = "needs_human";
            t.nextCheckAt = null;
            t.nextStep = task.status === "delivery_review" ? "交付已就绪，请验收。" : `需要你的决定：${task.issue ?? task.status}`;
            continue;
          }
          if (t.action && ["prepared", "dispatched"].includes(t.action.status)) {
            if (t.nextCheckAt && Date.parse(t.nextCheckAt) <= now) {
              t.action.status = "uncertain";
              t.action.result = "约定检查时间已到，仍无可核验动作回执；未重发。";
              t.state = "needs_human";
              t.lastAction = t.action.result;
              t.nextCheckAt = null;
              t.nextStep = "Manager 可能仍在思考或等待通道。请检查原运行，决定等待或停止；旧自动工具已失效。";
            }
            continue;
          }
          if (t.action?.status === "uncertain")
            continue;
          // Stall bookkeeping: evaluate each finished action once. Observable
          // progress (status, failure reason, latest main output) resets the counter.
          if (t.action && ["succeeded", "failed"].includes(t.action.status) && t.stallEvaluatedActionId !== t.action.actionId) {
            const key = progressKeyOf(task, s.agentRuns);
            t.stallCount = t.action.progressKey !== null && t.action.progressKey === key ? t.stallCount + 1 : 0;
            t.stallEvaluatedActionId = t.action.actionId;
          }
          const interval = decisionFor(task.runtimeSelection.target ?? r.target)?.intervalMs ?? CHECK_MS;
          if (["running", "checking"].includes(task.status)) {
            const rev = followupTaskRevision(task);
            if (t.state === "needs_human" && t.lastRevision === rev)
              continue;
            if (activity.has(task.id)) {
              const last = activity.get(task.id);
              t.checks++;
              t.lastAction = last ? `检查运行记录，最近活动：${last}` : "运行活动记录暂时无法读取。";
              if (!last || this.now() - Date.parse(last) >= interval || Date.parse(t.expiresAt) <= now) {
                t.state = "needs_human";
                t.lastRevision = rev;
                t.nextCheckAt = null;
                t.nextStep = "运行已有一段时间没有可确认的新活动，可能仍在思考。请打开任务检查，决定继续等待或停止；未自动重放。";
                continue;
              }
            }
            t.state = "waiting";
            t.nextCheckAt ??= new Date(now + interval).toISOString();
            if (Date.parse(t.nextCheckAt) <= now)
              t.nextCheckAt = new Date(now + interval).toISOString();
            t.nextStep = "任务运行中；状态变化或约定检查时间到达时检查，无需持续调用 Manager。";
            continue;
          }
          const rev = followupTaskRevision(task);
          const due = t.nextCheckAt !== null && Date.parse(t.nextCheckAt) <= now;
          if (t.state === "needs_human" && t.lastRevision === rev)
            continue;
          const latestMain = task.status === "needs_attention" ? latestMainRun(task.id, s.agentRuns) : undefined;
          if (task.status === "needs_attention" && isGeminiLimit(task, latestMain)) {
            if (t.nextCheckAt && !due && t.lastRevision === rev)
              continue;
            t.lastRevision = rev;
            if (Date.parse(t.expiresAt) <= now || t.checks >= 96) {
              t.state = "needs_human";
              t.nextCheckAt = null;
              t.nextStep = "Gemini 观察已到上限。请检查原会话后手动继续或取消托管；恢复跟进不会重置观察预算。";
              continue;
            }
            t.checks++;
            t.state = "waiting";
            t.lastAction = `已检查限流线索（${t.checks} 次）：${(task.issue ?? "请查看原运行错误").slice(0, 400)}。未执行续跑。${usageResult}`;
            if (maybeAvailable) {
              t.state = "needs_human";
              t.nextCheckAt = null;
              t.nextStep = "额度读数可能已恢复，但尚未核实原运行的账户、窗口及会话恢复安全。请检查原会话，决定手动继续或取消；未自动续跑。";
              continue;
            }
            t.nextStep = "正在观察疑似 Gemini 限流；自动续跑尚未验证。可检查原会话后手动继续或取消。";
            t.nextCheckAt = new Date(Math.min(now + interval, Date.parse(t.expiresAt))).toISOString();
            continue;
          }
          if (t.nextCheckAt && !due)
            continue;
          if (picked || busy || repoHasInFlight(s))
            continue;
          if (t.stallCount >= r.stallLimit) {
            t.state = "needs_human";
            t.nextCheckAt = null;
            t.nextStep = `连续 ${t.stallCount} 次自动动作没有可观察进展（上限 ${r.stallLimit}）。请检查记录，决定下一步；恢复跟进不会重置停滞计数。`;
            continue;
          }
          const kind = task.status === "ready_to_run" && task.startMode !== "scheduled" && r.startTasks && activeCount < (s.repos[repoId]?.managerSupervisorMaxConcurrent ?? 1)
            ? "start"
            : task.status === "needs_attention" && r.repairTasks
              ? "attention"
              : task.status === "delivery_review" && (r.repairTasks || r.autoAccept)
                ? "delivery"
                : null;
          if (!kind) {
            t.state = task.status === "needs_attention" ? "needs_human" : "waiting";
            t.lastRevision = rev;
            t.nextCheckAt = null;
            t.nextStep = task.status === "needs_attention" ? `需要明确修正授权：${task.issue ?? "请检查失败记录"}` : "等待执行槽、计划时间或明确行动授权。";
            continue;
          }
          const decision = decisionFor(task.runtimeSelection.target ?? r.target);
          if (decision && !decision.allowAnyAction) {
            t.state = "waiting";
            t.nextCheckAt = new Date(now + decision.intervalMs).toISOString();
            t.nextStep = decision.reason;
            continue;
          }
          if ((kind === "start" || kind === "attention") && decision && !decision.allowExpensiveAction) {
            t.state = "waiting";
            t.nextCheckAt = new Date(now + decision.intervalMs).toISOString();
            t.nextStep = `${decision.reason}（节流期间暂停启动新任务与修正）`;
            continue;
          }
          if (Date.parse(t.expiresAt) <= now) {
            t.state = "needs_human";
            t.nextCheckAt = null;
            t.nextStep = "同一事故已跟进超过约定期限，请决定下一步。";
            continue;
          }
          const policy: FollowupPolicy = { followupId: r.id, taskId: t.taskId, revision: r.revision, actionId: randomUUID(), taskRevision: rev, kind };
          t.attempts++;
          t.state = "acting";
          t.lastRevision = rev;
          t.nextCheckAt = new Date(Math.min(now + interval, Date.parse(t.expiresAt))).toISOString();
          t.nextStep = kind === "start"
            ? "检查并启动已授权任务"
            : kind === "delivery"
              ? (r.autoAccept ? "检查交付；项目检查通过时自动验收" : "检查交付是否满足托付目标，未达标时通知负责人继续处理")
              : "检查失败证据，最多发送一次有界修正";
          t.action = { ...policy, status: "prepared", runId: null, result: "动作已持久预留，等待派发。", progressKey: progressKeyOf(task, s.agentRuns) };
          const meterKey = providerKeyFor(task.runtimeSelection.target ?? r.target);
          if (decisions.has(meterKey))
            s.entrustmentGovernor[`${repoId}:${meterKey}`] = recordGovernorAction(s.entrustmentGovernor[`${repoId}:${meterKey}`]!, now, day);
          picked = { r: structuredClone(r), policy, task: structuredClone(task) };
        }
        // Triage: standing (project-wide) entrustments classify untriaged open
        // tasks in a bounded Manager turn. Explicit-list entrustments never
        // auto-triage; their list only changes through human instructions.
        const untriaged = r.standing ? Object.values(s.tasks)
          .filter((task) => task.repoId === repoId && !["accepted", "abandoned"].includes(task.status)
            && !coveredTaskIds.has(task.id) && !r.declinedTaskIds.includes(task.id))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map((task) => task.id) : [];
        if (!untriaged.length) {
          r.needsTriage = false;
        }
        else {
          r.needsTriage = true;
          const triageInFlight = r.triage && ["prepared", "dispatched"].includes(r.triage.status);
          if (triageInFlight && r.triage!.checkAt && Date.parse(r.triage!.checkAt) <= now) {
            r.triage!.status = "uncertain";
            r.triage!.result = "约定检查时间已到，分诊回合仍无回执；未重发。";
            r.triage!.checkAt = null;
            r.triage!.retryAt = new Date(now + THROTTLED_CHECK_MS).toISOString();
          }
          else if (!triageInFlight && !picked && !busy && !repoHasInFlight(s)) {
            const fresh = untriaged.some((id) => !(r.triage?.taskIds ?? []).includes(id));
            const retryDue = !r.triage?.retryAt || Date.parse(r.triage.retryAt) <= now;
            const decision = decisionFor(r.target);
            if ((fresh || retryDue) && (!decision || decision.allowAnyAction)) {
              const batch = untriaged.slice(0, MAX_TRIAGE_BATCH);
              const policy: FollowupPolicy = { followupId: r.id, taskId: "", revision: r.revision, actionId: randomUUID(), taskRevision: "", kind: "triage" };
              r.triage = { actionId: policy.actionId, revision: r.revision, status: "prepared", runId: null, result: "待分诊", taskIds: batch, checkAt: new Date(now + CHECK_MS).toISOString(), retryAt: null };
              const meterKey = providerKeyFor(r.target);
              if (decisions.has(meterKey))
                s.entrustmentGovernor[`${repoId}:${meterKey}`] = recordGovernorAction(s.entrustmentGovernor[`${repoId}:${meterKey}`]!, now, day);
              picked = { r: structuredClone(r), policy, task: null, triageTaskIds: batch };
            }
          }
        }
        if (!r.standing && r.tasks.length && r.tasks.every((t) => t.state === "done") && !r.needsTriage) {
          r.state = "completed";
          r.notice = "托付范围内的任务均已结束。";
        }
      }
    });
    if (!picked)
      return;
    const { r, policy, task } = picked as {
      r: ManagerFollowup;
      policy: FollowupPolicy;
      task: TaskRecord | null;
      triageTaskIds?: string[];
    };
    // The receipt can be delayed by the runtime. Keep reconciliation/timers
    // available; the persisted action already prevents duplicate dispatch.
    try {
      await this.assertAuthorized(policy, task?.id ?? "", "inspect_task");
      void this.dispatch(repoId, r, policy, task, (picked as { triageTaskIds?: string[] }).triageTaskIds ?? []).catch(() => undefined);
    } catch (e) {
      await this.finishTurn(policy, e instanceof Error ? e.message : String(e));
    }
  }
  private async dispatch(repoId: string, r: ManagerFollowup, policy: FollowupPolicy, task: TaskRecord | null, triageTaskIds: string[]): Promise<void> {
    try {
      const message = policy.kind === "triage"
        ? ["[Manager Triage]", `Goal: ${r.goal}`, `Constraints: ${r.constraints}`, `Stop: ${r.stopCondition}`, `Human instruction: ${r.source.text}`, ...(r.latestInstruction ? [`Latest human boundary: ${r.latestInstruction.text}`] : []),
          `New tasks awaiting classification: ${triageTaskIds.join(", ")}.`,
          "Decide which of these tasks belong to this entrustment's goal. For each, either add it via update_manager_followup addTaskIds (in priority order) or exclude it via declineTaskIds. Use list_tasks or inspect_task to judge. Do not start tasks, accept deliveries, or change switches in this turn.",
          r.createTasks ? "If the goal requires work no existing task captures, you may create_task for it and add it to the list." : "Do not create new tasks; this entrustment has not authorized it.",
          "Stop after updating the list."].join("\n")
        : ["[Manager Follow-up]", `Goal: ${r.goal}`, `Constraints: ${r.constraints}`, `Stop: ${r.stopCondition}`, `Human instruction: ${r.source.text}`, ...(r.latestInstruction ? [`Latest human boundary: ${r.latestInstruction.text}`] : []), `Target: ${task!.id} (${task!.title}). Action: ${policy.kind}.`, "Recheck this task. Only take the named authorized action, then stop. Never verify Context, change permissions/models/accounts, create sessions, or inspect another task.",
          policy.kind === "start"
            ? "Use inspect_task then start_task if still authorized."
            : policy.kind === "delivery"
              ? r.autoAccept
                ? `Read the task status and transcript against the Goal and Stop condition. If the delivery satisfies them, call accept_task (the project check and Context gates still apply; a failed or unavailable check will refuse).${r.repairTasks ? " If required work is still incomplete and authorized, send one message_task_owner to the existing idle session instead;" : ""} Otherwise explain the human decision needed.`
                : "Read the task status and transcript against the Goal and Stop condition. If required work (such as opening a PR, fixing CI, or addressing review comments) is still incomplete and authorized, send one message_task_owner to the existing idle session to continue; otherwise explain why it is ready for human delivery acceptance or needs a human decision (never call accept_task)."
              : "Read the task evidence. If a clear correction is authorized, send one message_task_owner to the existing idle session; otherwise explain the decision needed."].join("\n");
      const run = await this.runner.sendSupervisorDesk({ repoId, actionClass: policy.kind, targetRunId: r.targetRunId, policy, message });
      await this.store.update((s) => {
        const record = s.managerFollowups[r.id];
        if (policy.kind === "triage") {
          if (record?.triage?.actionId === policy.actionId && record.triage.status === "prepared") {
            record.triage.runId = run.id;
            record.triage.status = "dispatched";
          }
          return;
        }
        const t = record?.tasks.find((t) => t.taskId === task!.id);
        if (t?.action?.actionId === policy.actionId) {
          t.action.runId = run.id;
          if (t.action.status === "prepared")
            t.action.status = "dispatched";
        }
      });
    }
    catch (e) {
      await this.finishTurn(policy, e instanceof Error ? e.message : String(e));
    }
  }
  private async publish(): Promise<void> { const items = await this.list(); for (const listener of this.listeners)
    listener(items); await this.schedule(); }
  private async schedule(): Promise<void> {
    const revision = ++this.scheduleRevision;
    if (this.timer)
      clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped)
      return;
    const dates = (await this.list()).filter((r) => r.state === "active").flatMap((r) => [
      ...r.tasks.filter((t) => ["waiting", "acting"].includes(t.state) && t.nextCheckAt).map((t) => Date.parse(t.nextCheckAt!)),
      ...(r.triage?.checkAt ? [Date.parse(r.triage.checkAt)] : []),
      ...(r.needsTriage && r.triage?.retryAt ? [Date.parse(r.triage.retryAt)] : []),
    ]);
    if (revision !== this.scheduleRevision || this.stopped || !dates.length)
      return;
    this.timer = setTimeout(() => { this.timer = null; void this.wake().catch(() => undefined); }, Math.max(100, Math.min(Math.min(...dates) - this.now(), 2147483647)));
    this.timer.unref();
  }
}
function newFollowupTask(taskId: string, task: TaskRecord, now: number) {
  return { taskId, boundaryKey: followupTaskBoundary(task), state: "pending" as const, incidentId: randomUUID(), attempts: 0, stallCount: 0, stallEvaluatedActionId: null, checks: 0, expiresAt: new Date(now + MAX_WAIT_MS).toISOString(), nextCheckAt: null, lastRevision: null, lastAction: "托付已保存", nextStep: "检查当前任务事实", action: null };
}
function appendFollowupTasks(state: { tasks: Record<string, TaskRecord>; managerFollowups: Record<string, ManagerFollowup> }, r: ManagerFollowup, ids: string[], now: number): void {
  for (const id of ids) {
    if (r.tasks.some((t) => t.taskId === id))
      continue;
    const task = state.tasks[id];
    if (!task || task.repoId !== r.repoId || ["accepted", "abandoned"].includes(task.status))
      throw new Error(`Task ${id} is not an open task in this project.`);
    if (Object.values(state.managerFollowups).some((other) => other.id !== r.id && !["cancelled", "completed"].includes(other.state) && other.tasks.some((t) => t.taskId === id)))
      throw new Error(`Task ${id} already has a follow-up; update that arrangement instead.`);
    r.tasks.push(newFollowupTask(id, task, now));
    r.declinedTaskIds = r.declinedTaskIds.filter((declined) => declined !== id);
  }
  if (r.tasks.length > 32)
    throw new Error("A follow-up tracks at most 32 tasks.");
}
function declineFollowupTasks(r: ManagerFollowup, ids: string[]): void {
  for (const id of ids) {
    const index = r.tasks.findIndex((t) => t.taskId === id);
    if (index >= 0) {
      const t = r.tasks[index]!;
      if (t.action && ["prepared", "dispatched"].includes(t.action.status)) {
        t.action.status = "uncertain";
        t.action.result = "任务已被移出托管范围，旧动作不会重发。";
      }
      r.tasks.splice(index, 1);
    }
    if (!r.declinedTaskIds.includes(id))
      r.declinedTaskIds.push(id);
  }
}
function latestMainRun(taskId: string, runs: Record<string, AgentRun>): AgentRun | undefined {
  return Object.values(runs)
    .filter((run) => run.taskId === taskId && run.lane === "main")
    .sort((a, b) => (a.startedAt ?? a.updatedAt).localeCompare(b.startedAt ?? b.updatedAt) || a.id.localeCompare(b.id)).at(-1);
}
function progressKeyOf(task: TaskRecord, runs: Record<string, AgentRun>): string {
  return followupProgressKey(task, latestMainRun(task.id, runs)?.outputFingerprint ?? null);
}
function isGeminiLimit(task: TaskRecord, run?: AgentRun): boolean {
  const issue = task.issue ?? run?.issue ?? "";
  const model = run?.runtimeTarget.model ?? task.runtimeSelection.target?.model;
  return (/gemini/i.test(issue) || model?.providerId === "google" || /gemini/i.test(model?.modelId ?? "")) && /429|rate.?limit|quota|resource.?exhausted|限流|额度耗尽/i.test(issue);
}
