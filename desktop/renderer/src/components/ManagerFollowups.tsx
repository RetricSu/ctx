import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { EntrustmentStatus, TaskRecord } from "../../../shared/ipc.js";
import type { FollowupTask, ManagerEntrustmentScope, ManagerFollowup, UpdateManagerFollowupInput } from "../../../shared/manager-followups.js";
import { buildManagerEntrustment } from "../manager-entrustment.js";
import { useVoiceInput } from "../hooks/useVoiceInput.js";
import { isFinishedTask } from "../task-list.js";
const states = { active: "跟进中", paused: "已暂停", cancelled: "已取消", completed: "已完成" };
export interface ManagerFollowupsProps {
  items: ManagerFollowup[];
  tasks: readonly TaskRecord[];
  status?: EntrustmentStatus | null | undefined;
  onUpdate(input: UpdateManagerFollowupInput): Promise<unknown>;
  onSelectTask(task: TaskRecord): void;
  onEntrust(message: string, scope: ManagerEntrustmentScope): Promise<string>;
  managerWorking?: boolean;
  entrustDisabled?: boolean;
  loading?: boolean;
  migrationNotice?: string | undefined;
}

function needsHuman(item: FollowupTask, task?: TaskRecord): boolean {
  return item.state === "needs_human" || ["needs_permission", "needs_input", "context_review", "delivery_review"].includes(task?.status ?? "");
}

function summarizeFollowups(items: ManagerFollowup[], tasks: readonly TaskRecord[]) {
  const summary = { acting: 0, waiting: 0, attention: 0 };
  if (!items.length) return summary;
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  for (const record of items) {
    if (record.state !== "active") continue;
    for (const item of record.tasks) {
      if (needsHuman(item, tasksById.get(item.taskId))) summary.attention++;
      else if (item.state === "acting") summary.acting++;
      else if (item.state !== "done") summary.waiting++;
    }
  }
  return summary;
}

export function useFollowupSummary(props?: ManagerFollowupsProps) {
  const items = props?.items;
  const tasks = props?.tasks;
  return useMemo(() => summarizeFollowups(items ?? [], tasks ?? []), [items, tasks]);
}

const tierLabels = { normal: "值守中", throttled: "节流中", paused: "额度保护中" } as const;

function heartbeatLine(props: ManagerFollowupsProps): string | null {
  const active = props.items.filter((r) => r.state === "active");
  if (!active.length) return null;
  const providers = props.status?.providers ?? [];
  const worst = providers.some((p) => p.tier === "paused") ? "paused" : providers.some((p) => p.tier === "throttled") ? "throttled" : "normal";
  const parts: string[] = [tierLabels[worst]];
  const nextCheckAt = props.status?.nextCheckAt ?? null;
  if (nextCheckAt) parts.push(`下次检查 ${new Date(nextCheckAt).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit" })}`);
  const dayActions = providers.reduce((sum, p) => sum + p.dayActions, 0);
  if (dayActions > 0) parts.push(`今日托管动作 ${dayActions} 次`);
  const reason = providers.find((p) => p.tier === worst && p.tier !== "normal")?.reason;
  if (reason) parts.push(reason);
  if (props.status?.needsTriage) parts.push("有新任务待分诊");
  return parts.join(" · ");
}

export function ManagerFollowups(props: ManagerFollowupsProps & { visible?: boolean | undefined; onOpenConversation?: () => void }): ReactElement {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<{ runId: string; message: string; priorIds: string[] } | null>(null);
  const [startTasks, setStartTasks] = useState(true);
  const [repairTasks, setRepairTasks] = useState(true);
  const [autoAccept, setAutoAccept] = useState(true);
  const [createTasks, setCreateTasks] = useState(true);
  const voice = useVoiceInput({
    onTranscript: (text) => setInstruction((current) => [current, text.trim()].filter(Boolean).join("\n")),
    onError: setError,
  });
  useEffect(() => {
    if (props.visible === false || !composing) voice.cancel();
  }, [props.visible, composing, voice.cancel]);
  const recording = voice.status !== "idle";
  const availableTasks = useMemo(() => {
    const assigned = new Set(props.items.filter((r) => r.state === "active" || r.state === "paused").flatMap((r) => r.tasks.map((t) => t.taskId)));
    return props.tasks.filter((t) => !isFinishedTask(t) && !assigned.has(t.id));
  }, [props.items, props.tasks]);
  const unavailableIds = taskIds.filter((id) => !availableTasks.some((task) => task.id === id));
  const saved = receipt && props.items.find((r) => r.source.runId === receipt.runId && r.source.text === receipt.message && !receipt.priorIds.includes(r.id));
  useEffect(() => {
    if (!saved) return;
    setInstruction("");
    setTaskIds([]);
    setStartTasks(true);
    setRepairTasks(true);
    setAutoAccept(true);
    setCreateTasks(true);
  }, [saved?.id]);
  const entrust = async () => {
    if (sending || recording || unavailableIds.length || props.entrustDisabled) return;
    setError("");
    setReceipt(null);
    try {
      const scope = { taskIds, startTasks, repairTasks, autoAccept, createTasks };
      const message = buildManagerEntrustment(availableTasks, taskIds, instruction, scope);
      setSending(true);
      const runId = await props.onEntrust(message, scope);
      setReceipt({ runId, message, priorIds: props.items.map((r) => r.id) });
      setComposing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };
  const apply = async (input: UpdateManagerFollowupInput) => {
    setBusy(input.id);
    setError("");
    try {
      await props.onUpdate(input);
      setEditing(null);
    }
    catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    finally {
      setBusy(null);
    }
  };
  const summary = useFollowupSummary(props);
  const heartbeat = heartbeatLine(props);
  const digest = useMemo(() => {
    const rows: { record: ManagerFollowup; item: FollowupTask; task?: TaskRecord }[] = [];
    const tasksById = new Map(props.tasks.map((task) => [task.id, task]));
    for (const record of props.items) {
      if (record.state !== "active") continue;
      for (const item of record.tasks) {
        const task = tasksById.get(item.taskId);
        if (needsHuman(item, task)) rows.push({ record, item, ...(task ? { task } : {}) });
      }
    }
    return rows;
  }, [props.items, props.tasks]);
  return <section className={`manager-followups${composing ? " is-composing" : ""}`} aria-label="Manager 项目托管" aria-busy={props.loading || busy !== null || sending}>
  <header>
    <h2>{composing ? "新建托付" : "项目跟进"}</h2>
    {!composing && <button className="button-secondary" type="button" onClick={() => { setComposing(true); setReceipt(null); }}>
      {instruction || taskIds.length ? "继续填写托付" : "新建托付"}
    </button>}
  </header>
  {!composing && heartbeat && <p className="manager-followup-overview" role="status">{heartbeat}</p>}
  {!composing && (summary.acting + summary.waiting + summary.attention > 0) && <p className="manager-followup-overview">正在推进 {summary.acting} · 等待 {summary.waiting} · 需要你 {summary.attention}</p>}
  {!composing && digest.length > 0 && <div className="manager-followup-digest" aria-label="等你处理">
    <strong>等你处理（{digest.length}）</strong>
    <ul>{digest.map(({ item, task }) => <li key={item.taskId}>
      <button type="button" className="button-quiet" disabled={!task} onClick={() => task && props.onSelectTask(task)}>{task?.title ?? item.taskId}</button>
      <span>{item.nextStep}</span>
    </li>)}</ul>
  </div>}
  {props.migrationNotice ? <p>{props.migrationNotice}</p> : null}
  {error ? <p className="manager-followup-error" role="alert">{error}</p> : null}
  {receipt && <p role="status">{saved ? `已保存跟进安排：${saved.goal}` : props.managerWorking ? "托付已发送，正在等待 Manager 保存安排。" : "这次托付还没有保存为安排。可查看会话回复，或继续编辑草稿。"}
    {props.onOpenConversation && <button className="button-quiet" type="button" onClick={props.onOpenConversation}>查看会话</button>}
  </p>}
  {composing ? <form className="manager-entrustment" onSubmit={(event) => { event.preventDefault(); void entrust(); }}>
    <div className="manager-entrustment-instruction"><label className="field">托付要求<textarea className="field-input" autoFocus value={instruction} onChange={(event) => setInstruction(event.target.value)} rows={3} required maxLength={8000} disabled={sending} placeholder="希望推进到什么结果？遇到什么情况需要停下来问你？" /></label>
      <button className="button-quiet" type="button" disabled={sending || voice.status === "checking" || voice.status === "transcribing"} onClick={() => void voice.toggle()}>
        {voice.status === "recording" ? `结束口述 · ${voice.elapsedSeconds}s` : voice.status === "transcribing" ? "正在转写…" : voice.status === "checking" ? "准备麦克风…" : "口述托付要求"}
      </button>
      {voice.partialText && <p role="status">{voice.partialText}</p>}
    </div>
    <fieldset disabled={sending}><legend>任务优先级 · 按勾选顺序（{taskIds.length}/32）；不勾选即托管整个项目</legend>
      {availableTasks.length ? availableTasks.map((task) => <label key={task.id}>
        <input type="checkbox" checked={taskIds.includes(task.id)} disabled={taskIds.length >= 32 && !taskIds.includes(task.id)} onChange={(event) => setTaskIds((ids) => event.target.checked ? [...ids, task.id] : ids.filter((id) => id !== task.id))} />
        <span>{taskIds.includes(task.id) ? `${taskIds.indexOf(task.id) + 1}. ` : ""}{task.title}</span>
      </label>) : <p>暂无可选任务。不勾选任务即可建立项目级长期托管，新任务由 Manager 分诊纳入。</p>}
      {unavailableIds.map((id) => <label key={id}><input type="checkbox" checked onChange={() => setTaskIds((ids) => ids.filter((item) => item !== id))} />{props.tasks.find((task) => task.id === id)?.title ?? id}（已结束或已托付，请取消勾选）</label>)}
    </fieldset>
    <fieldset className="manager-entrustment-actions" disabled={sending}>
      <legend>允许的动作（默认全部允许，取消勾选可收窄）</legend>
      <label><input type="checkbox" checked={startTasks} onChange={(event) => setStartTasks(event.target.checked)} />启动任务</label>
      <label><input type="checkbox" checked={repairTasks} onChange={(event) => setRepairTasks(event.target.checked)} />在原任务会话内修正</label>
      <label><input type="checkbox" checked={autoAccept} onChange={(event) => setAutoAccept(event.target.checked)} />自动验收（项目检查通过时）</label>
      <label><input type="checkbox" checked={createTasks} onChange={(event) => setCreateTasks(event.target.checked)} />拆解创建新任务</label>
    </fieldset>
    {instruction.length > 8000 && <p role="alert">托付要求超过 8000 字，请缩短后再发送。</p>}
    {props.entrustDisabled ? <p role="status">Manager 暂时无法接收消息，请检查 Manager 运行时设置或等待发送完成。</p> : null}
    <div className="manager-followup-controls"><button className="button-primary" type="submit" disabled={sending || recording || unavailableIds.length > 0 || instruction.length > 8000 || props.entrustDisabled || !instruction.trim()}>{sending ? "正在发送…" : "发送托付"}</button><button className="button-quiet" type="button" disabled={sending} onClick={() => setComposing(false)}>收起草稿</button><span className="manager-entrustment-hint">{autoAccept ? "检查通过的交付将自动验收" : "交付由你验收"}</span></div>
  </form> : null}
  {composing ? null : props.loading ? <p>正在读取跟进安排…</p> : !props.items.length && !receipt ? <p className="manager-followup-empty">还没有跟进安排。新建托付后，可以在这里查看任务进展和需要你处理的事项。</p> : props.items.map((r) => <div className="manager-followup" key={r.id}>
   <div className="manager-followup-heading"><strong>{r.goal}</strong><span><i className={`status-dot is-${r.state === "active" ? "live" : "idle"}`}/>{states[r.state]}</span></div>
   <p className="manager-followup-notice">{r.notice}</p>
   <ul>{r.tasks.map((t) => {
        const task = props.tasks.find((x) => x.id === t.taskId);
        const needsYou = needsHuman(t, task);
        return <li key={t.taskId}>
     <div className="manager-followup-task"><i className={`status-dot is-${needsYou ? "attention" : t.state === "acting" ? "live" : "idle"}`}/>
      <button type="button" className="button-quiet" disabled={!task} onClick={() => task && props.onSelectTask(task)}>{task?.title ?? t.taskId}</button>
      <span>{needsYou ? "需要你" : t.state === "done" ? "已结束" : r.state !== "active" ? (task?.status === "running" ? "任务仍在运行" : states[r.state]) : t.state === "acting" ? "正在推进" : "等待"}</span>
     </div>
     <p>{r.state !== "active" && !needsYou ? `原安排（${states[r.state]}）：` : ""}{t.nextStep}</p>
     <small>最近：{t.lastAction} · 自动动作 {t.attempts} 次 · 停滞 {t.stallCount}/{r.stallLimit}{t.nextCheckAt && r.state === "active" ? <> · 下次检查 <time dateTime={t.nextCheckAt}>{new Date(t.nextCheckAt).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time></> : null}</small>
     {t.action?.result ? <details><summary>动作结果与证据</summary><p>{t.action.result}</p><small>{t.action.runId ? `运行 ${t.action.runId}` : "尚无运行回执"} · {t.action.status}</small></details> : null}
    </li>;
      })}</ul>
   {r.needsTriage && r.state === "active" ? <p className="manager-followup-notice">有新任务待 Manager 分诊。</p> : null}
   <details className="manager-followup-scope"><summary>范围、授权与停止条件</summary><p>允许：{r.startTasks ? "启动任务" : "不启动"}{r.repairTasks ? "，原会话内有界修正" : ""}{r.autoAccept ? "，项目检查通过时自动验收" : ""}{r.createTasks ? "，拆解创建新任务" : ""}。不验证 Context；不切换模型或账户。</p><p>预算：托管最多使用额度窗口的 {r.budgetShare ?? 50}%；停滞上限 {r.stallLimit} 次。</p>{r.standing ? <p>项目级长期托管：新任务由 Manager 分诊纳入，可一键排除。</p> : null}{r.declinedTaskIds.length ? <p>已排除 {r.declinedTaskIds.length} 个任务。</p> : null}<p>边界：{r.constraints}</p><p>停止条件：{r.stopCondition}</p><p>用户原始托付：{r.source.text}</p></details>
   {!["cancelled", "completed"].includes(r.state) ? <div className="manager-followup-controls">
    <button className="button-secondary" type="button" disabled={busy !== null} onClick={() => void apply({ id: r.id, operation: r.state === "active" ? "pause" : "resume" })}>{r.state === "active" ? "暂停跟进" : "恢复跟进"}</button>
    <button className="button-quiet" type="button" disabled={busy !== null} onClick={() => setEditing(editing === r.id ? null : r.id)}>修改范围与边界</button>
    <button className="button-quiet is-danger" type="button" disabled={busy !== null} onClick={() => void apply({ id: r.id, operation: "cancel" })}>取消托管</button>
   </div> : null}
   {editing === r.id ? <form className="manager-followup-edit" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const budget = String(form.get("budget") ?? "").trim();
          const stall = String(form.get("stall") ?? "").trim();
          void apply({ id: r.id, operation: "update", goal: String(form.get("goal")), constraints: String(form.get("constraints")), stopCondition: String(form.get("stop")), taskIds: r.tasks.filter((t) => form.has(t.taskId)).map((t) => t.taskId).join(","), startTasks: form.has("start"), repairTasks: form.has("repair"), autoAccept: form.has("autoAccept"), createTasks: form.has("createTasks"), ...(budget ? { budgetShare: Number(budget) } : {}), ...(stall ? { stallLimit: Number(stall) } : {}) });
        }}>
    <label className="field">目标<input className="field-input" name="goal" defaultValue={r.goal} required maxLength={8000}/></label>
    <label className="field">最新边界<textarea className="field-input" name="constraints" defaultValue={r.constraints} required maxLength={8000}/></label>
    <label className="field">停止条件<input className="field-input" name="stop" defaultValue={r.stopCondition} required maxLength={8000}/></label>
    <fieldset><legend>跟进范围（保持当前优先级，可移除任务）</legend>{r.tasks.map((t) => <label key={t.taskId}><input type="checkbox" name={t.taskId} defaultChecked/>{props.tasks.find((task) => task.id === t.taskId)?.title ?? t.taskId}</label>)}</fieldset>
    <label><input name="start" type="checkbox" defaultChecked={r.startTasks}/>允许启动</label><label><input name="repair" type="checkbox" defaultChecked={r.repairTasks}/>允许原会话修正</label>
    <label><input name="autoAccept" type="checkbox" defaultChecked={r.autoAccept}/>自动验收（项目检查通过时）</label><label><input name="createTasks" type="checkbox" defaultChecked={r.createTasks}/>允许拆解创建新任务</label>
    <label className="field">预算份额（窗口百分比，1–100）<input className="field-input" name="budget" type="number" min={1} max={100} defaultValue={r.budgetShare ?? 50}/></label>
    <label className="field">停滞上限（1–50）<input className="field-input" name="stall" type="number" min={1} max={50} defaultValue={r.stallLimit}/></label>
    <p>保存后暂停，恢复前按新边界重新检查；既有停滞计数保留。移除的任务不再自动纳入。</p>
    <button className="button-primary" type="submit" disabled={busy !== null}>保存并暂停</button>
   </form> : null}
  </div>)}
 </section>;
}
