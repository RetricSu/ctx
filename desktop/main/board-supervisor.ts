import { randomUUID } from "node:crypto";
import type { AgentRun, SupervisorActionClass, TaskRecord, RuntimeTarget } from "../shared/ipc.js";
import { followupTaskBoundary, followupTaskRevision, parseFollowupTaskIds, parseFollowupUpdate, type CreateManagerFollowupInput, type FollowupPolicy, type ManagerFollowup, type UpdateManagerFollowupInput } from "../shared/manager-followups.js";
import type { DesktopStateStore } from "./desktop-state-store.js";
export const SUPERVISOR_ACTION_ALLOWED_TOOLS: Record<SupervisorActionClass, readonly string[]> = {
  delivery: ["inspect_task", "read_task_transcript", "message_task_owner"], // Delivery acceptance still belongs to the human; never allow accept_task.
  attention: ["inspect_task", "read_task_transcript", "message_task_owner"],
  start: ["inspect_task", "start_task"],
};
const CHECK_MS = 15 * 60000;
const MAX_WAIT_MS = 24 * 60 * 60000;
const MAX_ATTEMPTS = 2;
export interface BoardSupervisorRunner {
  isDeskBusy(repoId: string): boolean;
  checkGeminiUsage?(): Promise<{ summary: string; maybeAvailable: boolean }>;
  lastTaskActivity?(taskId: string): Promise<string | null>;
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
  async create(repoId: string, input: CreateManagerFollowupInput, source: ManagerFollowup["source"], target: RuntimeTarget, isCurrent: () => boolean = () => true): Promise<ManagerFollowup> {
    const ids = parseFollowupTaskIds(input.taskIds);
    for (const key of ["goal", "constraints", "stopCondition"] as const)
      if (typeof input[key] !== "string" || !input[key].trim() || input[key].length > 8000)
        throw new Error(`Invalid ${key}.`);
    if (typeof input.startTasks !== "boolean" || typeof input.repairTasks !== "boolean" || !source.text.trim() || !source.messageId || !source.runId)
      throw new Error("A current human instruction is required.");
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
      const r: ManagerFollowup = {
        id: `followup_${randomUUID()}`, repoId, goal: input.goal.trim(), constraints: input.constraints.trim(), stopCondition: input.stopCondition.trim(),
        startTasks: input.startTasks, repairTasks: input.repairTasks, state: "active", revision: 1, source: structuredClone(source), targetRunId: source.runId, target: structuredClone(target),
        tasks: ids.map((taskId) => ({ taskId, boundaryKey: followupTaskBoundary(state.tasks[taskId]!), state: "pending", incidentId: randomUUID(), attempts: 0, checks: 0, expiresAt: new Date(this.now() + MAX_WAIT_MS).toISOString(), nextCheckAt: null, lastRevision: null, lastAction: "托付已保存", nextStep: "检查当前任务事实", action: null })),
        createdAt: now, updatedAt: now, notice: "按当前授权跟进；Gemini 自动续跑尚未验证；交付由你验收。",
      };
      state.managerFollowups[r.id] = r;
      return structuredClone(r);
    });
    this.notifyRepoChanged(repoId);
    return record;
  }
  async update(input: UpdateManagerFollowupInput, repoId?: string, source?: ManagerFollowup["source"], target?: RuntimeTarget, isCurrent: () => boolean = () => true): Promise<ManagerFollowup> {
    const p = parseFollowupUpdate(input);
    const record = await this.store.update((state) => {
      if (!isCurrent())
        throw new Error("Human instruction changed before follow-up could be updated.");
      const r = state.managerFollowups[p.id];
      if (!r || (repoId && r.repoId !== repoId))
        throw new Error("Follow-up not found in this project.");
      if (["cancelled", "completed"].includes(r.state))
        throw new Error("This follow-up has ended.");
      if (p.startTasks === true && !r.startTasks || p.repairTasks === true && !r.repairTasks)
        throw new Error("Create a new explicitly authorized arrangement to expand actions.");
      if (p.taskIds !== undefined) {
        const ids = parseFollowupTaskIds(p.taskIds);
        if (ids.some((id) => !r.tasks.some((t) => t.taskId === id)))
          throw new Error("An update cannot expand the task scope.");
        r.tasks = ids.map((id) => r.tasks.find((t) => t.taskId === id)!);
      }
      r.revision++;
      r.updatedAt = new Date(this.now()).toISOString();
      for (const key of ["constraints", "goal", "stopCondition", "startTasks", "repairTasks"] as const)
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
      for (const r of Object.values(state.managerFollowups))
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
    });
    await this.wake();
  }
  async wake(): Promise<void> { for (const repoId of new Set((await this.list()).filter((r) => r.state === "active").map((r) => r.repoId)))
    await this.reconcile(repoId); }
  stop(): void { this.stopped = true; if (this.timer)
    clearTimeout(this.timer); this.unsubscribe(); }
  async assertAuthorized(policy: FollowupPolicy, taskId: string, tool: string, preparing = false): Promise<void> {
    if (this.stopped)
      throw new Error("Follow-up supervisor is stopped.");
    const s = await this.store.read();
    const r = s.managerFollowups[policy.followupId];
    const entry = r?.tasks.find((t) => t.taskId === policy.taskId);
    const task = s.tasks[taskId];
    const allowed = SUPERVISOR_ACTION_ALLOWED_TOOLS[policy.kind];
    const desk = r ? s.agentRuns[r.targetRunId] : undefined;
    if (desk && JSON.stringify(desk.runtimeTarget) !== JSON.stringify(r?.target))
      throw new Error("Manager runtime changed; explicitly rebind this follow-up.");
    const taskMatches = task && (preparing ? JSON.stringify(JSON.parse(followupTaskRevision(task)).slice(2)) === JSON.stringify(JSON.parse(policy.taskRevision).slice(2)) : followupTaskRevision(task) === policy.taskRevision);
    if (!r || r.state !== "active" || r.revision !== policy.revision || taskId !== policy.taskId || !task || task.repoId !== r.repoId
      || entry?.boundaryKey !== followupTaskBoundary(task) || !entry?.action || entry.action.actionId !== policy.actionId || !["prepared", "dispatched"].includes(entry.action.status)
      || !taskMatches || !allowed.includes(tool)
      || (policy.kind === "start" && (!r.startTasks || !(preparing ? ["ready_to_run", "running"] : ["ready_to_run"]).includes(task.status) || task.startMode === "scheduled"))
      || (policy.kind === "attention" && (!r.repairTasks || !(preparing ? ["needs_attention", "running"] : ["needs_attention"]).includes(task.status)))
      || (policy.kind === "delivery" && (!r.repairTasks || !(preparing ? ["delivery_review", "running"] : ["delivery_review"]).includes(task.status))))
      throw new Error("Follow-up action is no longer authorized for this task and revision.");
  }
  async result(policy: FollowupPolicy, result: string): Promise<void> {
    await this.store.update((s) => {
      const r = s.managerFollowups[policy.followupId];
      const t = r?.tasks.find((t) => t.taskId === policy.taskId);
      if (!t?.action || t.action.actionId !== policy.actionId)
        return;
      t.action.status = "succeeded";
      t.action.result = result;
      t.lastAction = result;
      const task = s.tasks[policy.taskId];
      const humanBoundary = task && (["needs_permission", "needs_input", "context_review"].includes(task.status)
        || (task.status === "delivery_review" && !r?.repairTasks));
      t.state = humanBoundary ? "needs_human" : "waiting";
      t.nextCheckAt = null;
      t.nextStep = humanBoundary ? (task.status === "delivery_review" ? "交付已就绪，请验收。" : `需要你的决定：${task.issue ?? task.status}`) : "等待任务状态变化";
    });
  }
  async finishTurn(policy: FollowupPolicy, error?: string): Promise<void> {
    await this.store.update((s) => {
      const t = s.managerFollowups[policy.followupId]?.tasks.find((t) => t.taskId === policy.taskId);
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
      task: TaskRecord;
    } | null = null;
    const busy = this.runner.isDeskBusy(repoId);
    const snapshot = await this.store.read();
    if (!Object.values(snapshot.managerFollowups).some((r) => r.repoId === repoId && r.state === "active"))
      return;
    const dueTasks = Object.values(snapshot.managerFollowups).filter((r) => r.repoId === repoId && r.state === "active")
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
    await this.store.update((s) => {
      const now = this.now();
      const activeCount = Object.values(s.tasks).filter((t) => t.repoId === repoId && ["running", "checking", "needs_permission", "needs_input"].includes(t.status)).length;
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
            t.nextStep = task?.status === "accepted" ? "已由人验收" : "任务已结束";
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
            || (task.status === "delivery_review" && !r.repairTasks)) {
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
          if (["running", "checking"].includes(task.status)) {
            const rev = followupTaskRevision(task);
            if (t.state === "needs_human" && t.lastRevision === rev)
              continue;
            if (activity.has(task.id)) {
              const last = activity.get(task.id);
              t.checks++;
              t.lastAction = last ? `检查运行记录，最近活动：${last}` : "运行活动记录暂时无法读取。";
              if (!last || this.now() - Date.parse(last) >= CHECK_MS || Date.parse(t.expiresAt) <= now) {
                t.state = "needs_human";
                t.lastRevision = rev;
                t.nextCheckAt = null;
                t.nextStep = "运行已有一段时间没有可确认的新活动，可能仍在思考。请打开任务检查，决定继续等待或停止；未自动重放。";
                continue;
              }
            }
            t.state = "waiting";
            t.nextCheckAt ??= new Date(now + CHECK_MS).toISOString();
            if (Date.parse(t.nextCheckAt) <= now)
              t.nextCheckAt = new Date(now + CHECK_MS).toISOString();
            t.nextStep = "任务运行中；状态变化或约定检查时间到达时检查，无需持续调用 Manager。";
            continue;
          }
          const rev = followupTaskRevision(task);
          const due = t.nextCheckAt !== null && Date.parse(t.nextCheckAt) <= now;
          if (t.state === "needs_human" && t.lastRevision === rev)
            continue;
          const latestMain = task.status === "needs_attention" ? Object.values(s.agentRuns)
            .filter((run) => run.taskId === task.id && run.lane === "main")
            .sort((a, b) => (a.startedAt ?? a.updatedAt).localeCompare(b.startedAt ?? b.updatedAt) || a.id.localeCompare(b.id)).at(-1) : undefined;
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
            t.nextCheckAt = new Date(Math.min(now + CHECK_MS, Date.parse(t.expiresAt))).toISOString();
            continue;
          }
          if (t.nextCheckAt && !due)
            continue;
          if (picked || busy || Object.values(s.managerFollowups).some((other) => other.repoId === repoId && other.state === "active" && other.tasks.some((x) => x.action && ["prepared", "dispatched"].includes(x.action.status))))
            continue;
          const kind = task.status === "ready_to_run" && task.startMode !== "scheduled" && r.startTasks && activeCount < (s.repos[repoId]?.managerSupervisorMaxConcurrent ?? 1)
            ? "start"
            : task.status === "needs_attention" && r.repairTasks
              ? "attention"
              : task.status === "delivery_review" && r.repairTasks
                ? "delivery"
                : null;
          if (!kind) {
            t.state = task.status === "needs_attention" ? "needs_human" : "waiting";
            t.lastRevision = rev;
            t.nextCheckAt = null;
            t.nextStep = task.status === "needs_attention" ? `需要明确修正授权：${task.issue ?? "请检查失败记录"}` : "等待执行槽、计划时间或明确行动授权。";
            continue;
          }
          if (t.attempts >= MAX_ATTEMPTS || Date.parse(t.expiresAt) <= now) {
            t.state = "needs_human";
            t.nextCheckAt = null;
            t.nextStep = "同一事故已达到自动跟进上限，请决定下一步。";
            continue;
          }
          const policy: FollowupPolicy = { followupId: r.id, taskId: t.taskId, revision: r.revision, actionId: randomUUID(), taskRevision: rev, kind };
          t.attempts++;
          t.state = "acting";
          t.lastRevision = rev;
          t.nextCheckAt = new Date(Math.min(now + CHECK_MS, Date.parse(t.expiresAt))).toISOString();
          t.nextStep = kind === "start"
            ? "检查并启动已授权任务"
            : kind === "delivery"
              ? "检查交付是否满足托付目标，未达标时通知负责人继续处理"
              : "检查失败证据，最多发送一次有界修正";
          t.action = { ...policy, status: "prepared", runId: null, result: "动作已持久预留，等待派发。" };
          picked = { r: structuredClone(r), policy, task: structuredClone(task) };
        }
        if (r.tasks.every((t) => t.state === "done")) {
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
      task: TaskRecord;
    };
    // The receipt can be delayed by the runtime. Keep reconciliation/timers
    // available; the persisted action already prevents duplicate dispatch.
    try {
      await this.assertAuthorized(policy, task.id, "inspect_task");
      void this.dispatch(repoId, r, policy, task).catch(() => undefined);
    } catch (e) {
      await this.finishTurn(policy, e instanceof Error ? e.message : String(e));
    }
  }
  private async dispatch(repoId: string, r: ManagerFollowup, policy: FollowupPolicy, task: TaskRecord): Promise<void> {
    try {
      const run = await this.runner.sendSupervisorDesk({ repoId, actionClass: policy.kind, targetRunId: r.targetRunId, policy,
        message: ["[Manager Follow-up]", `Goal: ${r.goal}`, `Constraints: ${r.constraints}`, `Stop: ${r.stopCondition}`, `Human instruction: ${r.source.text}`, ...(r.latestInstruction ? [`Latest human boundary: ${r.latestInstruction.text}`] : []), `Target: ${task.id} (${task.title}). Action: ${policy.kind}.`, "Recheck this task. Only take the named authorized action, then stop. Never accept delivery, verify Context, change permissions/models/accounts, create sessions, or inspect another task.", policy.kind === "start" ? "Use inspect_task then start_task if still authorized." : policy.kind === "delivery" ? "Read the task status and transcript against the Goal and Stop condition. If required work (such as opening a PR, fixing CI, or addressing review comments) is still incomplete and authorized, send one message_task_owner to the existing idle session to continue; otherwise explain why it is ready for human delivery acceptance or needs a human decision (never call accept_task)." : "Read the task evidence. If a clear correction is authorized, send one message_task_owner to the existing idle session; otherwise explain the decision needed."].join("\n") });
      await this.store.update((s) => {
        const t = s.managerFollowups[r.id]?.tasks.find((t) => t.taskId === task.id);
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
    const dates = (await this.list()).filter((r) => r.state === "active").flatMap((r) => r.tasks.filter((t) => ["waiting", "acting"].includes(t.state) && t.nextCheckAt).map((t) => Date.parse(t.nextCheckAt!)));
    if (revision !== this.scheduleRevision || this.stopped || !dates.length)
      return;
    this.timer = setTimeout(() => { this.timer = null; void this.wake().catch(() => undefined); }, Math.max(100, Math.min(Math.min(...dates) - this.now(), 2147483647)));
    this.timer.unref();
  }
}
function isGeminiLimit(task: TaskRecord, run?: AgentRun): boolean {
  const issue = task.issue ?? run?.issue ?? "";
  const model = run?.runtimeTarget.model ?? task.runtimeSelection.target?.model;
  return (/gemini/i.test(issue) || model?.providerId === "google" || /gemini/i.test(model?.modelId ?? "")) && /429|rate.?limit|quota|resource.?exhausted|限流|额度耗尽/i.test(issue);
}
