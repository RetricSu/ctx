import { useState } from "react";
import type { ReactElement } from "react";
import type { TaskRecord } from "../../../shared/ipc.js";
import type { ManagerFollowup, UpdateManagerFollowupInput } from "../../../shared/manager-followups.js";
const states = { active: "跟进中", paused: "已暂停", cancelled: "已取消", completed: "已完成" };
export function ManagerFollowups(props: {
  items: ManagerFollowup[];
  tasks: readonly TaskRecord[];
  onUpdate(input: UpdateManagerFollowupInput): Promise<unknown>;
  onSelectTask(task: TaskRecord): void;
  onOpenManager(): void;
  loading?: boolean;
  migrationNotice?: string | undefined;
}): ReactElement {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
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
  const activeTasks = props.items.filter((r) => r.state === "active").flatMap((r) => r.tasks);
  return <section className="manager-followups" aria-label="Manager 项目托管" aria-busy={props.loading || busy !== null}>
  <header><div><h2>Manager 正在替你跟进</h2><p>推进什么、在等什么、什么时候需要你。</p></div><button className="button-secondary" type="button" onClick={props.onOpenManager}>交代托付</button></header>
  {activeTasks.length ? <p className="manager-followup-overview">正在推进 {activeTasks.filter((t) => t.state === "acting").length} · 等待 {activeTasks.filter((t) => t.state === "waiting" || t.state === "pending").length} · 需要你 {activeTasks.filter((t) => t.state === "needs_human").length}</p> : null}
  {props.migrationNotice ? <p>{props.migrationNotice}</p> : null}
  {error ? <p className="manager-followup-error" role="alert">{error}</p> : null}
  {props.loading ? <p>正在读取跟进安排…</p> : !props.items.length ? <p className="manager-followup-empty">向 Manager 交代：“盯住这些任务，按优先级推进，卡住先排查，需要我决定时再找我。”</p> : props.items.map((r) => <div className="manager-followup" key={r.id}>
   <div className="manager-followup-heading"><strong>{r.goal}</strong><span><i className={`status-dot is-${r.state === "active" ? "live" : "idle"}`}/>{states[r.state]}</span></div>
   <p className="manager-followup-notice">{r.notice}</p>
   <ul>{r.tasks.map((t) => {
        const task = props.tasks.find((x) => x.id === t.taskId);
        const needsYou = t.state === "needs_human" || ["needs_permission", "needs_input", "context_review", "delivery_review"].includes(task?.status ?? "");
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
