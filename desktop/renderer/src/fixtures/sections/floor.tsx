import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { AgentDefinition, AgentRun, AgentRunStatus, FollowupSource, LiveAgentSession, ManagerSupervisorMode, TaskRecord, TaskRunEvent } from "../../../../shared/ipc.js";
import { isAgentRunInProgress } from "../../../../shared/ipc.js";
import { TaskFloor } from "../../components/TaskFloor.js";
import type { FloorView } from "../../task-floor.js";
import { DeskComposer } from "../../components/DeskComposer.js";
import { DESK_LOCAL_SESSION_KEY, groupDeskSessions, latestDeskExchange } from "../../desk-sessions.js";
import type { TaskTimelineItem } from "../../task-timeline.js";
import type { FixtureSection } from "../types.js";
import { now, runtimeTarget, generalist, reviewer, makeFloorTask, makeRun, noop } from "../shared.js";

const manager: AgentDefinition = {
  ...generalist,
  id: "agent_manager",
  name: "Manager",
  description: "Board-watching teammate for splitting work, assigning it, and escalating blockers to the human.",
  instructions: "Watch the board. Split work, assign it, and throw stuck tasks to the user. Do not write code or accept delivery.",
  outputContract: "Return the board summary, what was assigned, and what needs the human.",
  icon: "sparkles",
  color: "#3d6b8a",
  workspaceMode: "read_only",
  accessCeiling: "auto",
};

function FloorPanel(props: {
  tasks: TaskRecord[];
  runs?: AgentRun[];
  live?: LiveAgentSession[];
  selectedTaskId?: string | null;
  nowMs?: number;
  initialView?: FloorView;
  supervisorMode?: ManagerSupervisorMode | undefined;
  onToggleSupervisor?: (() => void) | undefined;
  onFloorClick?: (() => void) | undefined;
  onNewTask?: (() => void) | undefined;
}): ReactElement {
  return (
    <TaskFloor
      tasks={props.tasks}
      runs={props.runs ?? []}
      agents={[generalist, reviewer]}
      liveSessions={props.live ?? []}
      selectedTaskId={props.selectedTaskId ?? null}
      nowMs={props.nowMs ?? Date.parse(now)}
      supervisorMode={props.supervisorMode}
      onToggleSupervisor={props.onToggleSupervisor}
      {...(props.initialView !== undefined ? { initialView: props.initialView } : {})}
      onSelectTask={() => undefined}
      onNewTask={props.onNewTask ?? (() => undefined)}
      onFloorClick={props.onFloorClick}
    />
  );
}

function BoardReviewFixture({ dark = false, simulateDrag = false }: { dark?: boolean; simulateDrag?: boolean }): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!dark) return;
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => {
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    };
  }, [dark]);
  useEffect(() => {
    if (!simulateDrag) return;
    const todoCard = containerRef.current?.querySelector<HTMLElement>(".floor-board-column.is-todo .floor-board-card");
    const runningColumn = containerRef.current?.querySelector<HTMLElement>(".floor-board-column.is-running");
    if (todoCard && runningColumn) {
      const dataTransfer = new DataTransfer();
      todoCard.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
      requestAnimationFrame(() => {
        runningColumn.dispatchEvent(new DragEvent("dragover", { bubbles: true, dataTransfer }));
      });
    }
  }, [simulateDrag]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>("board-live");
  const tasks = [
    makeFloorTask("board-todo", "ready_to_run", "允许用户和 Agent 在消息中 @ 某个协作成员"),
    makeFloorTask("board-long", "ready_to_run", "Review_the_very_long_unbroken_task_title_and_preserve_readability"),
    makeFloorTask("board-live", "running", "完善暗色主题并细化可扩展设计 tokens"),
    makeFloorTask("board-input", "needs_input", "确认任务接受后的只读会话行为"),
    makeFloorTask("board-permission", "needs_permission", "Git write in worktree"),
    makeFloorTask("board-error", "needs_attention", "Recover the interrupted session"),
    makeFloorTask("board-check", "checking", "Validate delivery snapshot"),
    makeFloorTask("board-delivery", "delivery_review", "评估基于用量动态切换 Runtime 模型的实现"),
    ...Array.from({ length: 12 }, (_, index) => makeFloorTask(`board-done-${index}`, "accepted", index % 2 ? "Settings 持久化主题切换" : "深色主题设置入口与 Agent dock")),
    makeFloorTask("board-abandoned", "abandoned", "Investigate dim agent integration feasibility"),
  ];
  return (
    <div ref={containerRef} style={{ display: "contents" }}>
      <TaskFloor
        tasks={tasks}
        runs={tasks.filter((task) => task.status !== "ready_to_run").map((task, index) => makeFloorRun(task.id, (index + 1) * 7 * 60_000))}
        agents={[{ ...generalist, name: "UI 磨光师与协作体验设计小队" }]}
        liveSessions={[{ taskId: "board-live", runId: "board-run", lane: "main" }]}
        selectedTaskId={selectedTaskId}
        nowMs={Date.parse(now)}
        initialView="board"
        onSelectTask={(task) => setSelectedTaskId(task.id)}
        onNewTask={() => undefined}
      />
    </div>
  );
}

function FloorDeskPanel(props: {
  tasks: TaskRecord[];
  runs?: AgentRun[];
  live?: LiveAgentSession[];
  supervisorMode?: ManagerSupervisorMode;
  supervisorTargetRunId?: string | null;
  onToggleSupervisor?: (() => void) | undefined;
  sessions: Array<{
    id: string;
    status?: AgentRunStatus;
    issue?: string | null;
    messages: Array<{ role: "user" | "assistant"; text: string; source?: FollowupSource }>
    /** Runtime-switch handoff status events to surface in the thread (e.g. "Summarizing…"). */
    statusNotices?: Array<{ message: string }>;
  }>;
  deskOpen?: boolean;
  /** Preset the selected conversation key; omitted defaults to the latest run. */
  selectedKey?: string;
  /** Preset the new-conversation state: no run selected, next send starts fresh. */
  newConversation?: boolean;
  /** Show the panel even when there is no history yet (loading/no-conversation states). */
  forcePanel?: boolean;
  /** Runs are still being fetched — show the loading line instead of empty copy. */
  loading?: boolean;
  runtimeHandoffNotice?: string | null;
}): ReactElement {
  const deskTask = "desk:repo-fixture";
  let minute = 0;
  const timeline: TaskTimelineItem[] = [];
  for (const session of props.sessions) {
    for (const message of session.messages) {
      minute += 1;
      const at = new Date(Date.parse("2026-09-02T08:00:00.000Z") + minute * 60_000).toISOString();
      timeline.push({
        id: `desk-${minute}`,
        kind: "run",
        taskId: deskTask,
        event: (message.role === "user"
          ? { taskId: deskTask, runId: session.id, kind: "followup", messageId: `desk-m-${minute}`, message: message.text, status: "sent", source: message.source ?? "followup" }
          : { taskId: deskTask, runId: session.id, kind: "text", sessionId: `session-${session.id}`, text: message.text }) as TaskRunEvent,
        sequence: minute,
        createdAt: at,
        updatedAt: at,
      });
    }
    // Runtime-switch handoff notices belong after the last user message of the
    // conversation that is being switched, still within that run's session.
    for (const notice of session.statusNotices ?? []) {
      minute += 1;
      const at = new Date(Date.parse("2026-09-02T08:00:00.000Z") + minute * 60_000).toISOString();
      timeline.push({
        id: `desk-switch-${minute}`,
        kind: "run",
        taskId: deskTask,
        event: { taskId: deskTask, runId: session.id, kind: "status", status: "running", message: notice.message } as TaskRunEvent,
        sequence: minute,
        createdAt: at,
        updatedAt: at,
      });
    }
  }
  const deskRuns = props.sessions.map((session, index) => {
    const status = session.status ?? "idle";
    const done = !isAgentRunInProgress(status);
    const sessionItems = timeline.filter((entry) => entry.kind === "run" && entry.event.runId === session.id);
    const start = Date.parse(sessionItems[0]?.createdAt ?? "2026-09-02T08:00:00.000Z");
    const end = Date.parse(sessionItems.at(-1)?.createdAt ?? "2026-09-02T08:00:00.000Z");
    return makeRun(index + 1, status, {
      id: session.id,
      taskId: deskTask,
      startedAt: new Date(start).toISOString(),
      completedAt: done ? new Date(end).toISOString() : null,
      issue: session.issue ?? null,
    });
  });
  const deskRunning = deskRuns.some((run) => isAgentRunInProgress(run.status));
  const hasContent = timeline.length > 0 || deskRunning;
  const exchange = latestDeskExchange(timeline, deskRuns);
  const deskSessions = groupDeskSessions(timeline, deskRuns);
  const [deskOpen, setDeskOpen] = useState(props.deskOpen ?? false);
  useEffect(() => {
    setDeskOpen(props.deskOpen ?? false);
  }, [props.deskOpen]);
  const [selectedKey, setSelectedKey] = useState<string>(() => props.selectedKey
    ?? (props.newConversation ? DESK_LOCAL_SESSION_KEY : (deskRuns.at(-1)?.id ?? DESK_LOCAL_SESSION_KEY)));
  return (
    <div className="floor-dispatch">
      <div className="floor-workspace">
        <FloorPanel
          tasks={props.tasks}
          {...(props.runs ? { runs: props.runs } : {})}
          {...(props.live ? { live: props.live } : {})}
          supervisorMode={props.supervisorMode}
          onToggleSupervisor={props.onToggleSupervisor}
          onFloorClick={() => setDeskOpen(false)}
        />
      </div>
      <DeskComposer
        hasContent={hasContent || props.forcePanel === true}
        open={deskOpen}
        onToggleOpen={setDeskOpen}
        loading={props.loading === true}
        sessions={deskSessions}
        selectedKey={selectedKey}
        onSelectSession={(key) => setSelectedKey(key)}
        onNewConversation={() => setSelectedKey(DESK_LOCAL_SESSION_KEY)}
        supervisorMode={props.supervisorMode}
        supervisorTargetRunId={props.supervisorTargetRunId}
        onToggleSupervisor={props.onToggleSupervisor}
        timeline={timeline}
        runs={deskRuns}
        agent={manager}
        agentName={manager.name}
        agentColor={manager.color || null}
        busyAction={null}
        repliedPermissionIds={new Set()}
        repliedQuestionIds={new Set()}
        onPermission={noop}
        onQuestion={noop}
        onQuoteMessage={noop}
        onOpenAgentDetails={noop}
        exchange={exchange}
        working={deskRunning}
        value=""
        placeholder={selectedKey === DESK_LOCAL_SESSION_KEY ? "Talk to the project Manager" : "Ask the Manager for a change or send a follow-up"}
        canStop={deskRunning}
        voiceStatus="idle"
        voiceElapsedSeconds={0}
        imageAttachments={[]}
        fileAttachments={[]}
        queuedFollowups={[]}
        onSteerQueuedFollowup={noop}
        onDiscardQueuedFollowup={noop}
        onEditQueuedFollowup={noop}
        onChange={noop}
        onAddFiles={noop}
        onRemoveImageAttachment={noop}
        onRemoveFileAttachment={noop}
        onSubmit={noop}
        onStop={noop}
        runtimeInventory={null}
        runtimeTarget={runtimeTarget}
        runtimeHandoffNotice={props.runtimeHandoffNotice ?? null}
        runtimeDisabled={deskRunning}
        modelCatalog={null}
        runtimeModelState="ready"
        onRuntimeTargetChange={noop}
        onUseInheritedRuntime={noop}
        onVoiceClick={noop}
      />
    </div>
  );
}

function makeFloorRun(taskId: string, durationMs: number, status: AgentRunStatus = "completed"): AgentRun {
  const inProgress = ["pending", "starting", "running", "needs_permission", "needs_input", "checking"].includes(status);
  return makeRun(1, status, {
    id: `run-${taskId}`,
    taskId,
    startedAt: new Date(Date.parse(now) - durationMs).toISOString(),
    completedAt: inProgress ? null : now,
    updatedAt: now,
  });
}

export const section: FixtureSection = {
  id: "floor",
  title: "Task floor",
  component: "TaskFloor",
  files: ["TaskFloor.tsx"],
  fixtures: [
    {
      id: "empty",
      title: "Empty",
      note: "no tasks in the project",
      width: 720,
      render: () => <FloorPanel tasks={[]} />,
    },
    {
      id: "healthy",
      title: "Healthy",
      note: "live work as quiet green bricks",
      width: 720,
      render: () => (
        <FloorPanel
          supervisorMode="off"
          onToggleSupervisor={() => undefined}
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("run-2", "running", "Fix worktree recovery"),
            makeFloorTask("run-3", "running", "Squad assignment cards"),
            makeFloorTask("run-4", "checking", "Delivery snapshot"),
            makeFloorTask("run-5", "running", "Speech playback gap"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[
            makeFloorRun("run-1", 48 * 60_000, "running"),
            makeFloorRun("run-2", 22 * 60_000, "running"),
            makeFloorRun("run-3", 9 * 60_000, "running"),
            makeFloorRun("run-4", 16 * 60_000, "checking"),
            makeFloorRun("run-5", 5 * 60_000, "running"),
          ]}
          live={[
            { taskId: "run-1", runId: "r1", lane: "main" },
            { taskId: "run-2", runId: "r2", lane: "main" },
            { taskId: "run-3", runId: "r3", lane: "member" },
            { taskId: "run-5", runId: "r5", lane: "main" },
          ]}
        />
      ),
    },
    {
      id: "bottleneck",
      title: "Bottleneck",
      note: "waiting work sits with the rest",
      width: 720,
      render: () => (
        <FloorPanel
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("d2", "delivery_review", "Ship the floor toggle", {
              statusChangedAt: "2026-09-02T09:30:00.000Z",
            }),
            makeFloorTask("u1", "needs_permission", "Git write in worktree"),
            makeFloorTask("u2", "needs_input", "Which runtime stays default?", {
              statusChangedAt: "2026-09-02T09:20:00.000Z",
            }),
            makeFloorTask("r1", "needs_attention", "Leader archived mid-run"),
            makeFloorTask("run-1", "running", "Still implementing"),
            makeFloorTask("q1", "ready_to_run", "Queued follow-up"),
          ]}
          runs={[
            makeFloorRun("d1", 74 * 60_000),
            makeFloorRun("d2", 31 * 60_000),
            makeFloorRun("u1", 18 * 60_000),
            makeFloorRun("u2", 41 * 60_000),
            makeFloorRun("r1", 12 * 60_000),
            makeFloorRun("run-1", 6 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          selectedTaskId="d2"
        />
      ),
    },
    {
      id: "board-review",
      title: "Board · Mixed states",
      note: "long titles and owners, selection, waiting, checking and task history",
      width: 1080,
      render: () => <BoardReviewFixture />,
    },
    {
      id: "board-drag",
      title: "Board · Drag to start",
      note: "drag a Todo card to the Running column with drop indicator",
      width: 1080,
      render: () => <BoardReviewFixture simulateDrag />,
    },
    {
      id: "board-drag-dark",
      title: "Board · Drag (Dark)",
      note: "drag a Todo card to the Running column with drop indicator (dark theme)",
      width: 1080,
      render: () => <BoardReviewFixture dark simulateDrag />,
    },
    {
      id: "board-narrow",
      title: "Board · Narrow",
      note: "readable columns scroll horizontally; Tab reaches offscreen tasks",
      width: 560,
      render: () => <BoardReviewFixture />,
    },
    {
      id: "board-dark",
      title: "Board · Dark",
      note: "existing theme tokens, mixed states and selected card",
      width: 1080,
      render: () => <BoardReviewFixture dark />,
    },
    {
      id: "board-empty",
      title: "Board · Empty",
      note: "no tasks in the project (board view)",
      width: 720,
      render: () => <FloorPanel tasks={[]} initialView="board" />,
    },
    {
      id: "board-healthy",
      title: "Board · Healthy",
      note: "5 columns with quiet cards",
      width: 900,
      render: () => (
        <FloorPanel
          initialView="board"
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("run-2", "running", "Fix worktree recovery"),
            makeFloorTask("run-3", "running", "Squad assignment cards"),
            makeFloorTask("run-4", "checking", "Delivery snapshot"),
            makeFloorTask("run-5", "running", "Speech playback gap"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[
            makeFloorRun("run-1", 48 * 60_000, "running"),
            makeFloorRun("run-2", 22 * 60_000, "running"),
            makeFloorRun("run-3", 9 * 60_000, "running"),
            makeFloorRun("run-4", 16 * 60_000, "checking"),
            makeFloorRun("run-5", 5 * 60_000, "running"),
          ]}
          live={[
            { taskId: "run-1", runId: "r1", lane: "main" },
            { taskId: "run-2", runId: "r2", lane: "main" },
            { taskId: "run-3", runId: "r3", lane: "member" },
            { taskId: "run-5", runId: "r5", lane: "main" },
          ]}
        />
      ),
    },
    {
      id: "board-bottleneck",
      title: "Board · Bottleneck",
      note: "waiting work sits with the rest across columns",
      width: 900,
      render: () => (
        <FloorPanel
          initialView="board"
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("d2", "delivery_review", "Ship the floor toggle", {
              statusChangedAt: "2026-09-02T09:30:00.000Z",
            }),
            makeFloorTask("u1", "needs_permission", "Git write in worktree"),
            makeFloorTask("u2", "needs_input", "Which runtime stays default?", {
              statusChangedAt: "2026-09-02T09:20:00.000Z",
            }),
            makeFloorTask("r1", "needs_attention", "Leader archived mid-run"),
            makeFloorTask("run-1", "running", "Still implementing"),
            makeFloorTask("q1", "ready_to_run", "Queued follow-up"),
          ]}
          runs={[
            makeFloorRun("d1", 74 * 60_000),
            makeFloorRun("d2", 31 * 60_000),
            makeFloorRun("u1", 18 * 60_000),
            makeFloorRun("u2", 41 * 60_000),
            makeFloorRun("r1", 12 * 60_000),
            makeFloorRun("run-1", 6 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          selectedTaskId="d2"
        />
      ),
    },
    {
      id: "durations",
      title: "含已完成 + 不同时长",
      note: "accepted and abandoned stay on the wall",
      width: 720,
      render: () => (
        <FloorPanel
          tasks={[
            makeFloorTask("done-long", "accepted", "Shipped the sidebar rename"),
            makeFloorTask("done-short", "accepted", "Docs pass"),
            makeFloorTask("gone", "abandoned", "Dropped the old runtime probe"),
            makeFloorTask("run-long", "running", "Still implementing delivery"),
            makeFloorTask("run-short", "checking", "Snapshot check"),
            makeFloorTask("wait", "needs_input", "Which default stays?"),
            makeFloorTask("queued", "ready_to_run", "Queued follow-up"),
            makeFloorTask("perm", "needs_permission", "Git write in worktree"),
          ]}
          runs={[
            makeFloorRun("done-long", 96 * 60_000),
            makeFloorRun("done-short", 7 * 60_000),
            makeFloorRun("gone", 28 * 60_000),
            makeFloorRun("run-long", 54 * 60_000, "running"),
            makeFloorRun("run-short", 14 * 60_000, "checking"),
            makeFloorRun("wait", 21 * 60_000),
            makeFloorRun("perm", 4 * 60_000),
          ]}
          live={[{ taskId: "run-long", runId: "r-long", lane: "main" }]}
        />
      ),
    },
    {
      id: "thick",
      title: "Thick running band",
      note: "row wraps into a mosaic",
      width: 420,
      render: () => (
        <FloorPanel
          tasks={Array.from({ length: 18 }, (_, index) => makeFloorTask(
            `run-${index}`,
            index === 3 ? "checking" : "running",
            `Parallel slice ${index + 1}`,
          ))}
          runs={Array.from({ length: 18 }, (_, index) => makeFloorRun(
            `run-${index}`,
            (index + 1) * 4 * 60_000,
            index === 3 ? "checking" : "running",
          ))}
          live={Array.from({ length: 14 }, (_, index) => ({ taskId: `run-${index}`, runId: `r${index}`, lane: "main" as const }))}
        />
      ),
    },
    {
      id: "dense",
      title: "Dense completed",
      note: "k-line pack of mixed hour-scale durations",
      width: 720,
      render: () => (
        <FloorPanel
          tasks={Array.from({ length: 80 }, (_, index) => makeFloorTask(
            `done-${index}`,
            index % 19 === 0 ? "abandoned" : "accepted",
            `Finished ${index + 1}`,
          ))}
          runs={Array.from({ length: 80 }, (_, index) => makeFloorRun(
            `done-${index}`,
            ([2, 5, 9, 14, 22, 31, 45, 60, 78, 95, 120, 150, 180, 240, 320, 400][index % 16] ?? 2) * 60_000,
          ))}
        />
      ),
    },
    {
      id: "dispatch",
      title: "Dispatch",
      note: "Manager desk composer at the bottom",
      width: 720,
      render: () => (
        <FloorDeskPanel
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("run-2", "running", "Fix worktree recovery"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[
            makeFloorRun("d1", 42 * 60_000),
            makeFloorRun("run-1", 19 * 60_000, "running"),
            makeFloorRun("run-2", 8 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          sessions={[]}
        />
      ),
    },
    {
      id: "desk-long",
      title: "Long desk history",
      note: "open panel: one-line history selector above the thread; selecting one shows only that conversation",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[
            makeFloorRun("d1", 42 * 60_000),
            makeFloorRun("run-1", 19 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          sessions={Array.from({ length: 4 }, (_, session) => ({
            id: `desk-run-${session + 1}`,
            ...(session === 1 ? { status: "failed" as AgentRunStatus } : {}),
            messages: [
              { role: "user" as const, text: `Round ${session + 1}: what about the queued docs pass and the two running slices that keep growing longer every time I ask about them?` },
              { role: "assistant" as const, text: `Round ${session + 1} answered: the docs pass is still queued; **Wire the composer queue** keeps running and the bricks stay on the floor above.` },
            ],
          }))}
        />
      ),
    },
    {
      id: "desk-supervisor",
      title: "Manager desk · supervisor",
      note: "automated supervisor prompt rendered distinctly with Supervisor origin, not as a human user message",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          supervisorMode="review_and_continue"
          supervisorTargetRunId="desk-run-1"
          onToggleSupervisor={() => undefined}
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("q1", "ready_to_run", "Docs pass"),
          ]}
          runs={[makeFloorRun("d1", 42 * 60_000)]}
          sessions={[
            {
              id: "desk-run-1",
              messages: [
                {
                  role: "user",
                  source: "manager-supervisor",
                  text: "[Manager Supervisor]\nProject supervision is enabled by the user.\nTask \"Accept the sidebar rename\" (d1) entered delivery_review at revision delivery:d1:r1:2026-09-02T08:42:00.000Z.\nInspect only this task. If its evidence is sufficient, call accept_task.\nIf acceptance fails or correction is needed, send one bounded message_task_owner intervention.\nNever verify or mutate Context. Do not inspect unrelated tasks. Stop after this action.",
                },
                {
                  role: "assistant",
                  text: "Accepted delivery of task \"Accept the sidebar rename\" (d1) with check passed (exit 0).",
                },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk",
      title: "Manager desk",
      note: "default: desk history collapses into a strip above the composer",
      width: 720,
      render: () => (
        <FloorDeskPanel
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[
            makeFloorRun("d1", 42 * 60_000),
            makeFloorRun("run-1", 19 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          sessions={[
            {
              id: "desk-run-1",
              messages: [
                { role: "user", text: "What's stuck on the floor?" },
                { role: "assistant", text: "Two open items: **Accept the sidebar rename** is waiting on delivery, and **Wire the composer queue** is still running. I can split the queued docs pass if you want." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-open",
      title: "Manager desk open",
      note: "panel and composer are one fused card: state up top, history selector, thread, then input",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[
            makeFloorRun("d1", 42 * 60_000),
            makeFloorRun("run-1", 19 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          sessions={[
            {
              id: "desk-run-1",
              messages: [
                { role: "user", text: "What's stuck on the floor?" },
                { role: "assistant", text: "Two open items: **Accept the sidebar rename** is waiting on delivery, and **Wire the composer queue** is still running. I can split the queued docs pass if you want." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-switch",
      title: "Manager desk · session switch",
      note: "an older conversation is selected: only that thread renders and it is the send target",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          selectedKey="desk-run-1"
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[
            makeFloorRun("d1", 42 * 60_000),
            makeFloorRun("run-1", 19 * 60_000, "running"),
          ]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          sessions={[
            {
              id: "desk-run-1",
              messages: [
                { role: "user", text: "What's stuck on the floor?" },
                { role: "assistant", text: "Two open items: **Accept the sidebar rename** is waiting on delivery, and **Wire the composer queue** is still running." },
              ],
            },
            {
              id: "desk-run-2",
              messages: [
                { role: "user", text: "Split the docs pass into two bricks?" },
                { role: "assistant", text: "Done — I queued **Docs pass** and left the floor untouched." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-runtime-handoff",
      title: "Manager desk · runtime handoff",
      note: "switching models surfaces the handoff in the thread — no blank wait: the summarizing notice spins until the switch completes",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "running")]}
          live={[]}
          sessions={[
            {
              id: "desk-run-1",
              status: "running",
              messages: [
                { role: "user", text: "Switch to Grok and write up the queue plan." },
              ],
              statusNotices: [
                { message: "Summarizing the previous conversation before switching runtimes." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-runtime-notice",
      title: "Manager desk · runtime notice",
      note: "switching the model before send shows the handoff notice fused above the composer without leaking shadows or gaps",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          runtimeHandoffNotice="Codex → Pi on next send"
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "idle")]}
          sessions={[
            {
              id: "desk-run-1",
              status: "idle",
              messages: [
                { role: "user", text: "What are the easiest tasks right now?" },
                { role: "assistant", text: "Dispatched and started:\n- task_c2d32315f: copy to default\n- task_b71d52049c: remove blue avatar border" },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-stopped",
      title: "Manager desk · stopped",
      note: "a stopped run stays selected: sending continues the same conversation",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "running")]}
          live={[]}
          sessions={[
            {
              id: "desk-run-1",
              status: "stopped",
              messages: [
                { role: "user", text: "Why is the queue still growing?" },
                { role: "assistant", text: "Because the two running slices keep re-queuing themselves; I stopped to let you decide." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-failed",
      title: "Manager desk · failed",
      note: "the run failed with an issue; a follow-up retries the same conversation",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "running")]}
          live={[]}
          sessions={[
            {
              id: "desk-run-1",
              status: "failed",
              issue: "Provider request failed: rate limited. Retry after a moment.",
              messages: [
                { role: "user", text: "Add a retry button to the delivery check." },
                { role: "assistant", text: "The delivery check already has a retry path — but the provider is rate limiting me, so this turn could not finish." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-empty",
      title: "Manager desk · empty",
      note: "no conversations yet: quiet empty state, the first message starts one",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          forcePanel
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "running")]}
          live={[]}
          sessions={[]}
        />
      ),
    },
    {
      id: "desk-loading",
      title: "Manager desk · loading",
      note: "runs are still being fetched: one loading line, never the empty copy",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          forcePanel
          loading
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "running")]}
          live={[]}
          sessions={[]}
        />
      ),
    },
    {
      id: "desk-new",
      title: "Manager desk · new conversation",
      note: "the live conversation is parked; the next message starts a fresh run",
      width: 720,
      render: () => (
        <FloorDeskPanel
          deskOpen
          newConversation
          tasks={[
            makeFloorTask("d1", "delivery_review", "Accept the sidebar rename"),
            makeFloorTask("run-1", "running", "Wire the composer queue"),
          ]}
          runs={[
            makeFloorRun("d1", 42 * 60_000),
            makeFloorRun("run-1", 19 * 60_000, "running"),
          ]}
          sessions={[
            {
              id: "desk-run-1",
              messages: [
                { role: "user", text: "What's stuck on the floor?" },
                { role: "assistant", text: "Two open items: **Accept the sidebar rename** is waiting on delivery, and **Wire the composer queue** is still running." },
              ],
            },
            {
              id: "desk-run-2",
              messages: [
                { role: "user", text: "Split the docs pass into two bricks?" },
                { role: "assistant", text: "Done — I queued **Docs pass** and left the floor untouched." },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-all-done",
      title: "All tasks completed",
      note: "no active work: completed wall, empty-lane chips, collapsed sessions",
      width: 720,
      render: () => (
        <FloorDeskPanel
          tasks={Array.from({ length: 6 }, (_, index) => makeFloorTask(`done-${index}`, "accepted", `Finished task ${index + 1}`))}
          runs={Array.from({ length: 6 }, (_, index) => makeFloorRun(`done-${index}`, (index + 2) * 7 * 60_000))}
          sessions={[
            {
              id: "desk-run-1",
              messages: [
                { role: "user", text: "看看现在还有什么没做完的？" },
                { role: "assistant", text: "六个任务全部验收完成，地板上没有活跃工作。" },
              ],
            },
            {
              id: "desk-run-2",
              messages: [
                { role: "user", text: "那接下来做什么最合适？" },
                { role: "assistant", text: "建议先处理 design tokens 的全项目对齐，我可以拆成两个小任务。" },
              ],
            },
          ]}
        />
      ),
    },
    {
      id: "desk-running",
      title: "Manager desk running",
      note: "follow-up while the desk turn is live",
      width: 720,
      render: () => (
        <FloorDeskPanel
          tasks={[
            makeFloorTask("run-1", "running", "Wire the composer queue"),
            makeFloorTask("queued-1", "ready_to_run", "Docs pass"),
          ]}
          runs={[makeFloorRun("run-1", 19 * 60_000, "running")]}
          live={[{ taskId: "run-1", runId: "r1", lane: "main" }]}
          sessions={[
            {
              id: "desk-run-1",
              status: "running",
              messages: [
                { role: "user", text: "Create a task for the docs pass." },
              ],
            },
          ]}
        />
      ),
    },
  ],
};
