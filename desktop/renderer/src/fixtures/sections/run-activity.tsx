import { TaskThread } from "../../components/TaskThread.js";
import { ComposerPanel } from "./composer.js";
import { generalist, makeTask, noop } from "../shared.js";
import { RunActivity } from "../../components/RunActivity.js";
import { ThreadMessage } from "../../components/Conversation.js";
import type { FixtureSection } from "../types.js";
import { makeRun } from "../shared.js";
import type { TaskTimelineItem } from "../../task-timeline.js";

function ActivitySample({ dark = false }: { dark?: boolean }) {
  const start = new Date(Date.now() - 14_000).toISOString();
  const run = makeRun(1, "running", { promptStartedAt: start, startedAt: start, updatedAt: start });
  const tools: Extract<TaskTimelineItem, { kind: "run" }>[] = [{ id: "tool", taskId: run.taskId, kind: "run", createdAt: start, updatedAt: start,
    event: { kind: "tool", taskId: run.taskId, runId: run.id, sessionId: "s", tool: "exec_command", status: "running", title: "pnpm run test:desktop", callId: "a", detail: null } }];
  return <div data-theme={dark ? "dark" : undefined} style={{ background: "var(--surface-main)", color: "var(--text-primary)", padding: "var(--space-6)" }}>
    <ThreadMessage role="user"><p>检查消息发送后的等待过程</p></ThreadMessage>
    <RunActivity runs={[]} timeline={[]} sending />
    <RunActivity runs={[{ ...run, status: "starting" }]} timeline={[]} />
    <RunActivity runs={[run]} timeline={[]} />
    <RunActivity runs={[run]} timeline={[{ ...tools[0]!, event: { ...tools[0]!.event, kind: "tool", sessionId: "s", tool: "exec_command", status: "pending", title: "exec_command", callId: "a", detail: null } }]} />
    <RunActivity runs={[run]} timeline={tools} />
    <RunActivity runs={[run]} timeline={[{ ...tools[0]!, event: { kind: "text", taskId: run.taskId, runId: run.id, sessionId: "s", text: "正在检查…" } }]} />
  </div>;
}

type MainPhase = "preparing" | "starting" | "waiting" | "tool-pending" | "tool-running" | "receiving" | "checking";

function MainTaskPhase({ phase, replied = false }: { phase: MainPhase; replied?: boolean }) {
  const start = new Date(Date.now() - 14_000).toISOString();
  const task = { ...makeTask(phase === "checking" ? "checking" : "running"), title: "给消息等待过程增加阶段提示", initialMessage: "检查消息发送后的等待过程，增加轻量的阶段提示，让我能知道当前在等什么。" };
  const run = makeRun(1, phase === "starting" ? "starting" : phase === "checking" ? "checking" : "running", { startedAt: start, updatedAt: start, promptStartedAt: start });
  const timeline: TaskTimelineItem[] = [];
  if (replied) {
    timeline.push({ id: "reply", taskId: task.id, kind: "run", createdAt: start, updatedAt: start,
      event: { kind: "text", taskId: task.id, runId: run.id, sessionId: "s", text: "我会检查消息发送后的事件链路，并验证阶段提示的位置。" } });
  }
  if (phase === "tool-pending" || phase === "tool-running") {
    timeline.push({ id: "tool", taskId: task.id, kind: "run", createdAt: start, updatedAt: start,
      event: { kind: "tool", taskId: task.id, runId: run.id, sessionId: "s", tool: "exec_command", status: phase === "tool-pending" ? "pending" : "running", title: "pnpm run test:desktop", callId: "a", detail: "pnpm run test:desktop" } });
  }
  if (phase === "receiving" || phase === "checking") {
    timeline.push({ id: "text", taskId: task.id, kind: "run", createdAt: start, updatedAt: start,
      event: { kind: "text", taskId: task.id, runId: run.id, sessionId: "s", text: "我会先检查消息发送后的事件链路，再根据真实事件显示阶段提示。" } });
  }
  return <div style={{ background: "var(--surface-main)", color: "var(--text-primary)", padding: "var(--space-6)" }}>
    <TaskThread
      task={task} projectKickoff={false} timeline={timeline}
      sideChatTransfer={null} handoffTransfer={null} handoff={null} sourceInventory={null}
      memoryInterview={null} memoryStage="idle" kickoffVoiceEnabled={false} speechPlaybackStatus="idle"
      candidates={[]} repliedPermissionIds={new Set()} repliedQuestionIds={new Set()}
      busyAction={phase === "preparing" ? "run-task" : null} canStartTask={false}
      agentName={generalist.name} agent={generalist} agents={[generalist]} agentRuns={phase === "preparing" ? [] : [run]}
      onStartInterview={noop} onSkipQuestion={noop} onFinishInterview={noop} onToggleKickoffVoice={noop}
      onCandidateDecision={noop} onStartTask={noop} onPermission={noop} onQuestion={noop}
      onQuoteMessage={noop} onOpenAgentDetails={noop} sideChatForwards={[]} onOpenSideChatRun={noop}
    />
    <ComposerPanel canStop placeholder="Ask for a change or send a follow-up" />
  </div>;
}

export const section: FixtureSection = {
  id: "run-activity",
  title: "Run phases",
  component: "RunActivity",
  files: ["RunActivity.tsx", "run-activity.ts"],
  fixtures: [
    { id: "main-replied-tools", title: "回复后 · 工具执行中", width: 840, render: () => <MainTaskPhase phase="tool-running" replied /> },
    { id: "main-replied-waiting", title: "回复后 · 等待继续", width: 840, render: () => <MainTaskPhase phase="waiting" replied /> },
    { id: "main-replied-tools-dark", title: "回复后 · 工具执行中 · 暗色", width: 840, theme: "dark", render: () => <MainTaskPhase phase="tool-running" replied /> },
    { id: "main-preparing", title: "主任务 · ctx 准备消息", width: 840, render: () => <MainTaskPhase phase="preparing" /> },
    { id: "main-starting", title: "主任务 · 启动运行时", width: 840, render: () => <MainTaskPhase phase="starting" /> },
    { id: "main-waiting", title: "主任务 · 等待模型 / 运行时", width: 840, render: () => <MainTaskPhase phase="waiting" /> },
    { id: "main-tool-pending", title: "主任务 · 准备工具", width: 840, render: () => <MainTaskPhase phase="tool-pending" /> },
    { id: "main-tool-running", title: "主任务 · 执行工具", width: 840, render: () => <MainTaskPhase phase="tool-running" /> },
    { id: "main-receiving", title: "主任务 · 接收回复", width: 840, render: () => <MainTaskPhase phase="receiving" /> },
    { id: "main-checking", title: "主任务 · 检查结果", width: 840, render: () => <MainTaskPhase phase="checking" /> },
    { id: "main-waiting-dark", title: "主任务 · 等待回复 · 暗色", width: 840, theme: "dark", render: () => <MainTaskPhase phase="waiting" /> },
    { id: "light", title: "Quiet phase hints", render: () => <ActivitySample /> },
    { id: "dark", title: "Quiet phase hints · dark", render: () => <ActivitySample dark /> },
  ],
};
