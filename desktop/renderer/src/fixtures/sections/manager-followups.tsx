import { useLayoutEffect, useRef, useState } from "react";
import { ManagerFollowups, type ManagerFollowupsProps } from "../../components/ManagerFollowups.js";
import { FloorDeskPanel } from "./floor.js";
import type { ManagerFollowup, FollowupState } from "../../../../shared/manager-followups.js";
import type { EntrustmentStatus } from "../../../../shared/ipc.js";
import type { FixtureSection } from "../types.js";
import { makeTask, noop } from "../shared.js";
const time = "2026-11-11T10:00:00Z";
const tasks = [
  { ...makeTask("needs_attention"), id: "a", title: "A · 整理 Gemini 接入的真实运行证据" },
  { ...makeTask("running"), id: "b", title: "B · 完成项目首页的跟进概览" },
  { ...makeTask("delivery_review"), id: "c", title: "C · 持久化与取消的行为覆盖" },
];
const record: ManagerFollowup = {
  id: "followup-demo", repoId: "repo", goal: "把已授权的 A、B、C 推进到交付，卡住先排查", constraints: "按 A/B/C 优先级；不切模型或账户；权限与产品决定交给我。", stopCondition: "交付待审、权限边界或连续失败达到上限。", startTasks: true, repairTasks: true, autoAccept: false, createTasks: false, budgetShare: null, stallLimit: 10, declinedTaskIds: [], needsTriage: false, triage: null, standing: false, state: "active", revision: 1,
  source: { runId: "manager-demo", messageId: "human-demo", text: "帮我盯住 A、B、C，Gemini 限流就安排检查，其他能做的先推进，需要我决定时再找我。" }, targetRunId: "manager-demo", target: { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null }, createdAt: time, updatedAt: time, notice: "已接住 3 个任务。交付由你验收；Gemini 自动续跑尚未验证。",
  tasks: [
    { taskId: "a", boundaryKey: "a-boundary", state: "waiting", incidentId: "a-incident", attempts: 0, stallCount: 0, stallEvaluatedActionId: null, checks: 2, expiresAt: "2026-11-12T10:00:00Z", nextCheckAt: "2026-11-11T10:15:00Z", lastRevision: "a-rev", lastAction: "已检查限流记录，原始额度证据尚未更新", nextStep: "正在观察 Gemini，按约定时间再检查；自动续跑尚未验证。", action: null },
    { taskId: "b", boundaryKey: "b-boundary", state: "acting", incidentId: "b-incident", attempts: 1, stallCount: 0, stallEvaluatedActionId: null, checks: 0, expiresAt: "2026-11-12T10:00:00Z", nextCheckAt: null, lastRevision: "b-rev", lastAction: "09:58 已启动已授权任务，未切换模型或权限", nextStep: "任务已开始，等待运行结果。", action: null },
    { taskId: "c", boundaryKey: "c-boundary", state: "needs_human", incidentId: "c-incident", attempts: 1, stallCount: 0, stallEvaluatedActionId: null, checks: 0, expiresAt: "2026-11-12T10:00:00Z", nextCheckAt: null, lastRevision: "c-rev", lastAction: "09:52 检查完成，交付已就绪", nextStep: "需要你验收。打开任务查看检查结果与交付 diff。", action: null },
  ],
};
function Fixture({ state = "active", empty = false, detail = false, composing = false, fail = false, noTasks = false, board = false, status = null }: {
  state?: FollowupState;
  empty?: boolean;
  detail?: boolean;
  composing?: boolean;
  fail?: boolean;
  noTasks?: boolean;
  board?: boolean;
  status?: EntrustmentStatus | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [received, setReceived] = useState("");
  useLayoutEffect(() => {
    if (composing) containerRef.current?.querySelector<HTMLButtonElement>(".manager-followups header button")?.click();
  }, [composing]);
  const [items, setItems] = useState<ManagerFollowup[]>(empty ? [] : [{ ...record, state, notice: state === "paused" ? "已暂停，不再派发新动作。已有执行结果保留。" : state === "cancelled" ? "已取消，待发动作已撤销。" : record.notice, ...(detail ? { tasks: [{ ...record.tasks[2]!, lastAction: "Manager 会话恢复失败", nextStep: "原会话无法恢复。查看原运行记录，重新绑定 Manager 后再决定继续或取消。", action: { followupId: record.id, taskId: "c", revision: 1, actionId: "action-demo", taskRevision: "c-rev", kind: "attention", status: "failed", runId: "run-demo", result: "原 session 不可用；未创建替代会话，未发送续跑 prompt。", progressKey: null } }] } : {}) }]);
  const followups: ManagerFollowupsProps = {
    items, tasks: noTasks ? [] : tasks, status, onSelectTask: noop,
    onEntrust: async (message, scope) => {
      if (fail) throw new Error("Manager 连接失败，请重试。");
      setReceived(message);
      if (board) setItems((current) => [...current, {
        ...record, id: "fixture-arrangement", goal: "按托付要求跟进所选任务", startTasks: scope.startTasks, repairTasks: scope.repairTasks,
        source: { ...record.source, runId: "fixture-manager", text: message },
        tasks: scope.taskIds.map((id) => record.tasks.find((task) => task.taskId === id)!),
      }]);
      return "fixture-manager";
    },
    onUpdate: async (input) => {
      setItems((current) => current.map((r) => r.id === input.id ? {
        ...r, revision: r.revision + 1,
        state: input.operation === "pause" || input.operation === "update" ? "paused" : input.operation === "cancel" ? "cancelled" : "active",
        notice: input.operation === "cancel" ? "已取消，不再派发新动作。" : "安排已更新。",
        constraints: input.constraints ?? r.constraints,
      } : r));
    },
  };
  return <div ref={containerRef}>{board
    ? <FloorDeskPanel tasks={tasks} sessions={[]} initialView="board" followups={followups} initialFollowupsOpen={composing} />
    : <ManagerFollowups {...followups} />}
    {received && !board ? <details><summary>已发送的消息（fixture）</summary><pre>{received}</pre></details> : null}
  </div>;
}
export const section: FixtureSection = {
  id: "manager-followups",
  title: "Manager follow-ups",
  component: "ManagerFollowups",
  files: ["ManagerFollowups.tsx", "app.css"], fixtures: [
    { id: "empty", title: "一次托付入口", width: 760, render: () => <Fixture empty/> },
    { id: "entrust", title: "填写托付要求与任务范围", width: 760, render: () => <Fixture empty composing/> },
    { id: "entrust-dark", title: "填写托付 · dark", width: 760, theme: "dark", render: () => <Fixture empty composing/> },
    { id: "entrust-narrow", title: "窄屏填写托付", width: 420, render: () => <Fixture empty composing/> },
    { id: "entrust-retry", title: "发送失败保留托付草稿", width: 760, render: () => <Fixture empty composing fail/> },
    { id: "entrust-no-tasks", title: "没有可托付任务", width: 760, render: () => <Fixture empty composing noTasks/> },
    { id: "board-overview", title: "看板与 Manager 工作区", width: 1100, render: () => <Fixture board/> },
    { id: "board-entrust", title: "看板中填写托付", width: 1100, render: () => <Fixture empty composing board/> },
    { id: "board-entrust-narrow", title: "窄屏看板中填写托付", width: 420, render: () => <Fixture empty composing board/> },
    { id: "board-entrust-dark", title: "看板中填写托付 · dark", width: 1100, theme: "dark", render: () => <Fixture empty composing board/> },
    { id: "mixed", title: "推进、等待与需要你", width: 760, render: () => <Fixture /> },
    { id: "mixed-dark", title: "推进、等待与需要你 · dark", width: 760, theme: "dark", render: () => <Fixture /> },
    { id: "narrow", title: "窄屏托管概览", width: 420, render: () => <Fixture /> },
    { id: "paused", title: "暂停不再派发", width: 760, render: () => <Fixture state="paused"/> },
    { id: "cancelled", title: "取消保留记录", width: 760, render: () => <Fixture state="cancelled"/> },
    { id: "needs-human", title: "原会话不可用", width: 760, render: () => <Fixture detail/> },
    { id: "needs-human-dark", title: "原会话不可用 · dark", width: 760, theme: "dark", render: () => <Fixture detail/> },
    { id: "throttled", title: "节流中心跳与 digest", width: 760, render: () => <Fixture status={{ providers: [{ providerId: "codex", tier: "throttled", reason: "消耗超出配速（窗口 41%，配速线 38%）；已放慢检查并暂停启动新任务。", dayActions: 7, avgActionCostPercent: 1.4, updatedAt: time }], nextCheckAt: "2026-11-11T11:00:00Z", needsTriage: false }}/> },
    { id: "throttled-dark", title: "节流中心跳 · dark", width: 760, theme: "dark", render: () => <Fixture status={{ providers: [{ providerId: "codex", tier: "throttled", reason: "消耗超出配速（窗口 41%，配速线 38%）；已放慢检查并暂停启动新任务。", dayActions: 7, avgActionCostPercent: 1.4, updatedAt: time }], nextCheckAt: "2026-11-11T11:00:00Z", needsTriage: false }}/> },
    { id: "quota-paused", title: "额度保护中", width: 760, render: () => <Fixture status={{ providers: [{ providerId: "codex", tier: "paused", reason: "托管已用满内侧预算（窗口 52% ≥ 上限 50%）；窗口重置后恢复。", dayActions: 12, avgActionCostPercent: 1.1, updatedAt: time }], nextCheckAt: "2026-11-11T18:00:00Z", needsTriage: false }}/> },
    { id: "triage-pending", title: "新任务待分诊", width: 760, render: () => <Fixture status={{ providers: [], nextCheckAt: null, needsTriage: true }}/> },
  ]
};
