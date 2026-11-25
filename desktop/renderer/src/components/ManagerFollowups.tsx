import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { TaskRecord } from "../../../shared/ipc.js";
import type { FollowupTask, ManagerFollowup, UpdateManagerFollowupInput } from "../../../shared/manager-followups.js";
import { buildManagerEntrustment } from "../manager-entrustment.js";
import { isFinishedTask } from "../task-list.js";
const states = { active: "跟进中", paused: "已暂停", cancelled: "已取消", completed: "已完成" };
export interface ManagerFollowupsProps {
  items: ManagerFollowup[];
  tasks: readonly TaskRecord[];
  onUpdate(input: UpdateManagerFollowupInput): Promise<unknown>;
  onSelectTask(task: TaskRecord): void;
  onEntrust(message: string): Promise<void>;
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

export function ManagerFollowups(props: ManagerFollowupsProps): ReactElement {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const availableTasks = props.tasks.filter((task) => !isFinishedTask(task));
  useEffect(() => {
    setTaskIds((ids) => {
      const remaining = ids.filter((id) => props.tasks.some((task) => task.id === id && !isFinishedTask(task)));
      return remaining.length === ids.length ? ids : remaining;
    });
  }, [props.tasks]);
  const entrust = async () => {
    if (sending || props.entrustDisabled) return;
    setError("");
    setSent(false);
    try {
      const message = buildManagerEntrustment(props.tasks, taskIds, instruction);
      setSending(true);
      await props.onEntrust(message);
      setInstruction("");
      setTaskIds([]);
      setComposing(false);
      setSent(true);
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
  return <section className={`manager-followups${composing ? " is-composing" : ""}`} aria-label="Manager 项目托管" aria-busy={props.loading || busy !== null || sending}>
  <header>
    <h2>{composing ? "新建托付" : "项目跟进"}</h2>
    {!composing && <button className="button-secondary" type="button" onClick={() => { setComposing(true); setSent(false); }}>
      {instruction || taskIds.length ? "继续填写托付" : "新建托付"}
    </button>}
  </header>
  {!composing && (summary.acting + summary.waiting + summary.attention > 0) && <p className="manager-followup-overview">正在推进 {summary.acting} · 等待 {summary.waiting} · 需要你 {summary.attention}</p>}
  {props.migrationNotice ? <p>{props.migrationNotice}</p> : null}
  {error ? <p className="manager-followup-error" role="alert">{error}</p> : null}
  {sent ? <p role="status">托付已发送，可在会话记录中查看回复。</p> : null}
  {composing ? <form className="manager-entrustment" onSubmit={(event) => { event.preventDefault(); void entrust(); }}>
    <label className="field">托付要求<textarea className="field-input" autoFocus value={instruction} onChange={(event) => setInstruction(event.target.value)} rows={3} required maxLength={8000} disabled={sending} placeholder="希望推进到什么结果？可以启动或修正哪些任务？遇到什么情况需要先问你？" /></label>
    <fieldset disabled={sending}><legend>任务优先级 · 按勾选顺序（{taskIds.length}/32）</legend>
      {availableTasks.length ? availableTasks.map((task) => <label key={task.id}>
        <input type="checkbox" checked={taskIds.includes(task.id)} disabled={taskIds.length >= 32 && !taskIds.includes(task.id)} onChange={(event) => setTaskIds((ids) => event.target.checked ? [...ids, task.id] : ids.filter((id) => id !== task.id))} />
        <span>{taskIds.includes(task.id) ? `${taskIds.indexOf(task.id) + 1}. ` : ""}{task.title}</span>
      </label>) : <p>当前没有可托付的任务，请先创建任务。</p>}
    </fieldset>
    <p>Manager 会在会话中确认授权范围和停止条件。交付由你验收。</p>
    {props.entrustDisabled ? <p role="status">Manager 暂时无法接收消息，请检查 Manager 运行时设置或等待发送完成。</p> : null}
    <div className="manager-followup-controls"><button className="button-primary" type="submit" disabled={sending || props.entrustDisabled || !instruction.trim() || !taskIds.length}>{sending ? "正在发送…" : "发送托付"}</button><button className="button-quiet" type="button" disabled={sending} onClick={() => setComposing(false)}>收起草稿</button></div>
  </form> : null}
  {composing ? null : props.loading ? <p>正在读取跟进安排…</p> : !props.items.length && !sent ? <p className="manager-followup-empty">还没有跟进安排。新建托付后，可以在这里查看任务进展和需要你处理的事项。</p> : props.items.map((r) => <div className="manager-followup" key={r.id}>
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
     <small>最近：{t.lastAction} · 自动动作 {t.attempts}/2{t.nextCheckAt && r.state === "active" ? <> · 下次检查 <time dateTime={t.nextCheckAt}>{new Date(t.nextCheckAt).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time></> : null}</small>
     {t.action?.result ? <details><summary>动作结果与证据</summary><p>{t.action.result}</p><small>{t.action.runId ? `运行 ${t.action.runId}` : "尚无运行回执"} · {t.action.status}</small></details> : null}
    </li>;
      })}</ul>
   <details className="manager-followup-scope"><summary>范围、授权与停止条件</summary><p>允许：{r.startTasks ? "启动已授权任务" : "观察任务"}{r.repairTasks ? "，原会话内有界修正" : ""}。不自动验收；不验证 Context；不切换模型或账户。</p><p>边界：{r.constraints}</p><p>停止条件：{r.stopCondition}</p><p>用户原始托付：{r.source.text}</p></details>
   {!["cancelled", "completed"].includes(r.state) ? <div className="manager-followup-controls">
    <button className="button-secondary" type="button" disabled={busy !== null} onClick={() => void apply({ id: r.id, operation: r.state === "active" ? "pause" : "resume" })}>{r.state === "active" ? "暂停跟进" : "恢复跟进"}</button>
    <button className="button-quiet" type="button" disabled={busy !== null} onClick={() => setEditing(editing === r.id ? null : r.id)}>修改范围与边界</button>
    <button className="button-quiet is-danger" type="button" disabled={busy !== null} onClick={() => void apply({ id: r.id, operation: "cancel" })}>取消托管</button>
   </div> : null}
   {editing === r.id ? <form className="manager-followup-edit" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void apply({ id: r.id, operation: "update", goal: String(form.get("goal")), constraints: String(form.get("constraints")), stopCondition: String(form.get("stop")), taskIds: r.tasks.filter((t) => form.has(t.taskId)).map((t) => t.taskId).join(","), startTasks: form.has("start"), repairTasks: form.has("repair") });
        }}>
    <label className="field">目标<input className="field-input" name="goal" defaultValue={r.goal} required maxLength={8000}/></label>
    <label className="field">最新边界<textarea className="field-input" name="constraints" defaultValue={r.constraints} required maxLength={8000}/></label>
    <label className="field">停止条件<input className="field-input" name="stop" defaultValue={r.stopCondition} required maxLength={8000}/></label>
    <fieldset><legend>跟进范围（保持当前优先级，可移除任务）</legend>{r.tasks.map((t) => <label key={t.taskId}><input type="checkbox" name={t.taskId} defaultChecked/>{props.tasks.find((task) => task.id === t.taskId)?.title ?? t.taskId}</label>)}</fieldset>
    <label><input name="start" type="checkbox" disabled={!r.startTasks} defaultChecked={r.startTasks}/>允许启动</label><label><input name="repair" type="checkbox" disabled={!r.repairTasks} defaultChecked={r.repairTasks}/>允许原会话修正</label>
    <p>保存后暂停，恢复前按新边界重新检查；既有失败预算保留。新增任务或扩大授权请重新交代托付。</p>
    <button className="button-primary" type="submit" disabled={busy !== null}>保存并暂停</button>
   </form> : null}
  </div>)}
 </section>;
}
