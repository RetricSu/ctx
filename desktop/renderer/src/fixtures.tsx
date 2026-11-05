import { pageTrayMessages } from "../../shared/tray-history.js";
import type { TrayHistoryWindow } from "../../shared/ipc.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Folder, LayoutGrid, LoaderCircle, MessagesSquare, PanelBottom, PanelRight } from "lucide-react";
import "./app.css";
import "./fixtures.css";
import type {
  AgentDefinition,
  AgentMention,
  AgentSquad,
  AgentRun,
  AgentRunConversationInsight,
  AgentRunStatus,
  AgentSnapshot,
  AppSettings,
  PhoneBridgeStatus,
  CheckResult,
  ContextGraphNode,
  DeliveryImpactCard,
  DeliveryReview,
  DesktopApi,
  FollowupSource,
  ProjectTerminalEvent,
  HandoffProgressPhase,
  LiveAgentSession,
  ManagerSupervisorMode,
  RosterOwner,
  RuntimeInventory,
  RuntimeModelCatalog,
  RuntimeTarget,
  UsageProviderSnapshot,
  UsageSnapshot,
  UsageWindow,
  ProjectFilePreview,
  ProjectFileTree,
  ProjectContextSnapshot,
  ProjectWorktreeSnapshot,
  SavedProject,
  TaskRecord,
  TaskRunEvent,
  TaskStartMode,
  TaskStatus,
  TrayPreview,
  TrayPreviewAgent,
  WorktreeDiffSummary,
} from "../../shared/ipc.js";
import { DEFAULT_APP_SETTINGS, isAgentRunInProgress } from "../../shared/ipc.js";
import { NotificationToast } from "./components/Notification.js";
import { deliveryCheckFeedback } from "./delivery-check.js";
import { AgentManager } from "./components/AgentManager.js";
import { Composer } from "./components/Composer.js";
import { ContextWorkspace } from "./components/ContextWorkspace.js";
import type { ComposerImageAttachment, QueuedFollowupPreview } from "./components/Composer.js";
import type { ComposerAvailability, ComposerModelState } from "./composer-availability.js";
import { AgentSharedText, FollowupDelivered, HandoffProgress, ManagerInterventionNotice, MarkdownMessage, ReconnectNotice, SquadAssignmentResult, TaskStartNotice, ThreadMessage, ToolEvent } from "./components/Conversation.js";
import type { HandoffProgressState } from "./components/Conversation.js";
import { SquadMemberCard } from "./components/SquadMemberCard.js";
import { directForwardMessage } from "./direct-forward.js";
import { FilePreview } from "./components/FilePreview.js";
import { FileTree } from "./components/FileTree.js";
import { ProjectTerminal } from "./components/ProjectTerminal.js";
import { EmptyProject, ProjectHome } from "./components/ProjectHome.js";
import { CreateProjectDialog } from "./components/CreateProjectDialog.js";
import { GitInitConfirmDialog } from "./components/GitInitConfirmDialog.js";
import { Sidebar } from "./components/Sidebar.js";
import { AcceptanceCheckDialog } from "./components/AcceptanceCheckDialog.js";
import { WorktreeManager } from "./components/WorktreeManager.js";
import { TaskSearchDialog } from "./components/TaskSearchDialog.js";
import { TaskTitleMenu } from "./components/TaskTitleMenu.js";
import { AgentControlPanel, type AgentControlTab } from "./components/WorkflowRail.js";
import { QuestionPrompt } from "./components/Conversation.js";
import { SideChatDrawer, SideChatLaunchingDrawer } from "./components/SideChatDrawer.js";
import { TaskFloor } from "./components/TaskFloor.js";
import type { FloorView } from "./task-floor.js";
import { TrayPreviewCard } from "./components/TrayPreviewCard.js";
import { DeskComposer } from "./components/DeskComposer.js";
import { DESK_LOCAL_SESSION_KEY, groupDeskSessions, latestDeskExchange } from "./desk-sessions.js";
import type { TaskTimelineItem, PairNail } from "./task-timeline.js";
import { PHONE_PWA_HTML } from "../../main/phone-pwa.js";

// ---------------------------------------------------------------------------
// Fixture data. Hand-built states rendered with the real components and the
// real app.css, so any UI state can be viewed without driving the desktop app.
// ---------------------------------------------------------------------------

const now = "2026-09-02T10:00:00.000Z";

const runtimeTarget: RuntimeTarget = {
  runtimeId: "opencode",
  profileId: null,
  model: { providerId: "github", modelId: "gpt-5.2" },
  reasoningEffort: "high",
};

const generalist: AgentDefinition = {
  id: "agent-generalist",
  name: "Generalist",
  description: "Pragmatic generalist Agent.",
  instructions: "Work as a pragmatic generalist. Inspect current evidence, keep changes scoped, and surface uncertainty clearly.",
  outputContract: "Return a concise summary of the work, changed files, checks run, and any unresolved risks.",
  icon: "bot",
  color: "#5b6ee1",
  status: "active",
  workspaceMode: "read_write",
  accessCeiling: "full",
  runtimeDefaults: null,
  createdAt: now,
  updatedAt: now,
};

const reviewer: AgentDefinition = {
  ...generalist,
  id: "agent-reviewer",
  name: "Reviewer",
  color: "#26835d",
};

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

const agentSnapshot: AgentSnapshot = {
  agentId: generalist.id,
  name: generalist.name,
  instructions: "",
  outputContract: "",
  workspaceMode: "read_write",
  accessCeiling: "full",
  continuity: [],
  capturedAt: now,
};

function makeTask(status: TaskStatus): TaskRecord {
  return {
    id: "task-fixture",
    repoId: "repo-fixture",
    title: "Review the delivery check UI",
    checkCommand: "pnpm test",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: generalist.id,
    agentSnapshot: null,
    status,
    ctxInit: "initialized",
    branchName: "ctx/task-fixture",
    baseHead: "6259768",
    worktreePath: "/tmp/ctx-fixture-worktree",
    createdAt: now,
    updatedAt: now,
    issue: null,
  };
}

const trayAgent: TrayPreviewAgent = {
  name: generalist.name,
  icon: generalist.icon,
  color: generalist.color,
  avatar: null,
};

const emptyTrayPreview: TrayPreview = { tasks: [], task: null, tier: null, messages: [], notifications: [], live: false, agent: null };

const chattingTrayPreview: TrayPreview = {
  tasks: [
    { id: "task-fixture", title: "Tray preview card", status: "needs_input", updatedAt: now, projectName: "Product Lines" },
    { id: "task-second", title: "Polish the delivery check", status: "running", updatedAt: now, projectName: "Product Lines" },
  ],
  task: { id: "task-fixture", title: "Tray preview card", status: "needs_input", updatedAt: now, projectName: "Product Lines" },
  tier: "running",
  messages: [
    { id: "u1", role: "user", text: "Clicking the tray should show a small chat card." },
    { id: "a1", role: "assistant", text: "Left click toggles a preview of the latest task. Right click still shows Show Ctx and Quit." },
    { id: "u2", role: "user", text: "Can I read the earlier turns here?" },
    { id: "a2", role: "assistant", text: "Yes. Load earlier messages above the conversation, or open the task in Ctx." },
  ],
  notifications: [
    { id: "task:task-fixture", title: "Tray preview card", detail: "Waiting for an answer · Product Lines", tone: "info", taskId: "task-fixture" },
  ],
  live: false,
  agent: trayAgent,
};

const liveTrayPreview: TrayPreview = {
  tasks: [{ id: "task-fixture", title: "Tray preview card", status: "running", updatedAt: now, projectName: "Product Lines" }],
  task: { id: "task-fixture", title: "Tray preview card", status: "running", updatedAt: now, projectName: "Product Lines" },
  tier: "running",
  messages: [
    { id: "u1", role: "user", text: "Clicking the tray should show a small chat card." },
    { id: "a1", role: "assistant", text: "Building the tray window and wiring inspectTrayPreview." },
  ],
  notifications: [],
  live: true,
  agent: trayAgent,
};

function TrayHistoryFixture(): ReactElement {
  const [tick, setTick] = useState(0);
  const [history, setHistory] = useState<TrayHistoryWindow>({});
  const [selected, setSelected] = useState("task-fixture");
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  const messages: TrayPreview["messages"] = [
    ...Array.from({ length: 65 }, (_, index) => ({ id: `history-${index}`, role: "assistant" as const, text: `History ${index + 1}: preserved conversation, available by loading earlier messages.` })),
    { id: "long", role: "assistant", text: "## Complete response\n\n" + "This paragraph remains available in full, including its spacing and the final verification result. ".repeat(12) + "\n\nEND OF LONG RESPONSE" },
    { id: "tool-done", role: "assistant", text: "", tool: { name: "bash", status: "completed", title: "pnpm run typecheck:desktop", detail: "Input:\npnpm run typecheck:desktop\n\nOutput:\nTypeScript checks passed.\nExit code: 0" } },
    { id: "tool-error", role: "assistant", text: "", tool: { name: "read_file", status: "error", title: "missing-config.json", detail: "Error:\nFile not found. Select an existing configuration file." } },
    { id: "tool-live", role: "assistant", text: "", tool: { name: "bash", status: "running", title: "pnpm run test:desktop", detail: `Output:\n${tick} test batches completed.` } },
  ];
  const tasks = chattingTrayPreview.tasks;
  const page = pageTrayMessages(selected === "task-fixture" ? messages : [{ id: "other", role: "assistant", text: "A separate task conversation." }], history);
  return <TrayPreviewCard preview={{ ...chattingTrayPreview, tasks, task: tasks.find((task) => task.id === selected) ?? tasks[0]!, ...page, live: true }}
    onLoadEarlier={() => setHistory(page.messages[0] ? { beforeId: page.messages[0].id } : {})}
    onFollowChange={(following) => setHistory(!following && page.messages[0] ? { fromId: page.messages[0].id } : {})}
    onSelect={(id) => { setSelected(id); setHistory({}); }} onOpen={() => undefined} onOpenTask={() => undefined} />;
}

const queuedTrayPreview: TrayPreview = {
  tasks: [
    { id: "task-a", title: "Ship the tray popover", status: "ready_to_run", updatedAt: now, projectName: "Product Lines" },
    { id: "task-b", title: "Fix a typo in the readme", status: "ready_to_run", updatedAt: now, projectName: "Product Lines" },
  ],
  task: { id: "task-a", title: "Ship the tray popover", status: "ready_to_run", updatedAt: now, projectName: "Product Lines" },
  tier: "todo",
  messages: [],
  notifications: [],
  live: false,
  agent: trayAgent,
};

const doneTrayPreview: TrayPreview = {
  tasks: [{ id: "task-done", title: "Land the sidebar refresh", status: "accepted", updatedAt: now, projectName: "Product Lines" }],
  task: { id: "task-done", title: "Land the sidebar refresh", status: "accepted", updatedAt: now, projectName: "Product Lines" },
  tier: "done",
  messages: [
    { id: "u1", role: "user", text: "The sidebar now refreshes after a new task is created." },
    { id: "a1", role: "assistant", text: "Landed and verified against the follow-up fixtures." },
  ],
  notifications: [],
  live: false,
  agent: trayAgent,
};

const notificationTrayPreview: TrayPreview = {
  ...chattingTrayPreview,
  notifications: [
    ...chattingTrayPreview.notifications,
    { id: "task:task-second", title: "Polish the delivery check", detail: "Ready for delivery review · Product Lines", tone: "warning", taskId: "task-second" },
  ],
};

function makeFloorTask(id: string, status: TaskStatus, title: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...makeTask(status),
    id,
    title,
    statusChangedAt: now,
    ...extra,
  };
}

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

function makeRun(attempt: number, status: AgentRunStatus, overrides: Partial<AgentRun> = {}): AgentRun {
  const done = ["completed", "failed", "stopped", "stale", "needs_attention"].includes(status);
  return {
    id: `run-${attempt}`,
    taskId: "task-fixture",
    attempt,
    lane: "main",
    agent: agentSnapshot,
    runtimeTarget,
    effectiveAccessMode: "full",
    status,
    sessionId: null,
    baseHead: "6259768",
    inputFingerprint: "in",
    outputFingerprint: done ? "out" : null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: `2026-09-02T09:0${attempt}:00.000Z`,
    updatedAt: now,
    completedAt: done ? `2026-09-02T09:1${attempt}:30.000Z` : null,
    issue: null,
    ...overrides,
  };
}

const defaultRun = makeRun(1, "completed");

const longSquadGoal = "Fix vowel-nucleus reuse badge stuck on Pending (\u201c\u7b49\u5f85\u540e\u7aef\u9884\u5224\u201d) after a successful GUI run. Verified root cause: three merged PRs already work (backend preflight, shared workdir, ASR marker). Prepare/ASR/analyze artifacts and the vowel donor bank exist for test-1min.mp3. The badge stays Pending because vowel_nucleus_reuse_preview in src/recipe_api.rs returns Pending when edl_interval_seed is missing and timeline.Fillers is non-empty. GUI plan compile never has a seed. User recipe has process_unit_seconds=300 + 5 fillers, so it always hits this branch. The regression tests/reuse_preflight_after_run_test.rs omitted process_unit_seconds, short-circuiting to rebuild before the seed check. For this recipe (vowel-nucleus only, cut_prob=1.0) the EditPlan is seed-invariant; lookup with seed 0 would hit. Pending blocks a real cache hit. Edit_plan dump has Seed: 3721027631039576588. Change vowel_nucleus_reuse_preview: never Pending for missing seed.";

function SquadMemberCardPanel(props: {
  status: AgentRunStatus;
  live?: boolean;
  goal?: string;
}): ReactElement {
  const run = makeRun(2, props.status, {
    id: "run-member-forge",
    lane: "member",
    agent: { ...agentSnapshot, agentId: "agent-forge", name: "Forge" },
  });
  const timeline: TaskTimelineItem[] = [
    {
      id: "member-text",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "text",
        sessionId: "session-member",
        text: "\u5148\u8bfb\u4efb\u52a1\u76f8\u5173\u4ee3\u7801\u548c\u6d4b\u8bd5\uff0c\u5b9a\u4f4d vowel_nucleus_reuse_preview \u4e3a\u4f55\u5728\u7f3a seed \u65f6\u4e00\u76f4 Pending\u3002",
      },
    },
    {
      id: "member-tool",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "tool",
        sessionId: "session-member",
        tool: "bash",
        status: "completed",
        title: "ls src && rg -n \"vowel_nucleus_reuse_preview\" --type rust",
        detail: "command\nls src && rg -n \"vowel_nucleus_reuse_preview\" --type rust\n\noutput\nsrc/recipe_api.rs:184: fn vowel_nucleus_reuse_preview",
      },
    },
  ];
  return (
    <SquadMemberCard
      run={run}
      goal={props.goal ?? longSquadGoal}
      memberMark={forge}
      liveSessions={props.live ? [{ taskId: run.taskId, runId: run.id, lane: "member" }] : []}
      timeline={timeline}
      busyAction={null}
      repliedPermissionIds={new Set()}
      repliedQuestionIds={new Set()}
      onPermission={noop}
      onQuestion={noop}
      onStop={noop}
    />
  );
}

/** Direct @ conversation card: one per mentioned Agent, with a flat follow-up row. */
function DirectMentionCardPanel(props: {
  status: AgentRunStatus;
  live?: boolean;
  invitedBy?: string;
  defaultOpen?: boolean;
  sent?: boolean;
  ownerName?: string;
}): ReactElement {
  const run = makeRun(3, props.status, {
    id: "run-direct-designer",
    lane: "direct",
    agent: { ...agentSnapshot, agentId: "agent-designer", name: "Designer" },
    ...(props.invitedBy ? { invitedBy: props.invitedBy } : {}),
  });
  const timeline: TaskTimelineItem[] = [
    {
      id: "direct-question",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "followup",
        messageId: "followup-direct-1",
        message: "@Designer 标题栏现在太吵了，你建议怎么收敛？",
        status: "sent",
        source: "direct-mention",
      },
    },
    {
      id: "direct-text",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "text",
        sessionId: "session-direct",
        text: "建议只保留任务名和状态点，把 runtime 信息收进 tooltip。我可以先给一版对比稿。",
      },
    },
  ];
  return (
    <SquadMemberCard
      run={run}
      goal={null}
      memberMark={reviewer}
      {...(props.invitedBy ? { inviter: props.invitedBy } : {})}
      ownerName={props.ownerName ?? "Generalist"}
      onFollowup={async () => undefined}
      onSendToOwner={async () => undefined}
      sentToOwner={Boolean(props.sent)}
      defaultOpen={props.defaultOpen ?? props.status === "idle"}
      liveSessions={props.live ? [{ taskId: run.taskId, runId: run.id, lane: "direct" }] : []}
      timeline={timeline}
      busyAction={null}
      repliedPermissionIds={new Set()}
      repliedQuestionIds={new Set()}
      onPermission={noop}
      onQuestion={noop}
      onStop={noop}
    />
  );
}

function PairCardPanel(props: {
  status: AgentRunStatus;
  live?: boolean;
  isMainAnswering?: boolean;
  isMainNeedsPermission?: boolean;
  nails?: PairNail[];
  notes?: string;
}): ReactElement {
  const run = makeRun(4, props.status, {
    id: "run-pair-reviewer",
    lane: "pair",
    agent: { ...agentSnapshot, agentId: "agent-reviewer", name: "Reviewer" },
  });
  const timeline: TaskTimelineItem[] = props.notes
    ? [{
        id: "pair-note-1",
        kind: "run",
        taskId: run.taskId,
        createdAt: now,
        updatedAt: now,
        event: {
          taskId: run.taskId,
          runId: run.id,
          kind: "text",
          sessionId: "session-pair",
          text: props.notes,
        },
      }]
    : [];
  const defaultNails: PairNail[] = props.nails ?? [
    {
      id: "nail-1",
      question: "Are we preserving backward compatibility for existing lane values in desktop-state-store?",
      answer: "Yes, desktop-state-store allows both existing lanes and the new pair lane.",
      state: "Answered",
    },
    {
      id: "nail-2",
      question: "Should we also verify the loop latch prevents infinite pair<->main loops?",
      answer: null,
      state: "Asked",
    },
  ];
  return (
    <SquadMemberCard
      run={run}
      goal={null}
      memberMark={reviewer}
      ownerName="Generalist"
      {...(props.isMainAnswering ? { isMainAnswering: true } : {})}
      {...(props.isMainNeedsPermission ? { isMainNeedsPermission: true } : {})}
      pairNails={defaultNails}
      liveSessions={props.live ? [{ taskId: run.taskId, runId: run.id, lane: "pair" }] : []}
      timeline={timeline}
      busyAction={null}
      repliedPermissionIds={new Set()}
      repliedQuestionIds={new Set()}
      onPermission={noop}
      onQuestion={noop}
      onStop={noop}
    />
  );
}

const markdownTableCopy = [
  "### 3. Created",
  "",
  "| title | owner | access | placement |",
  "|---|---|---|---|",
  "| inspect_usage 只读工具 | squad / `squad_fda5b4d120` | auto | isolated |",
  "| show_text 对话内预览文本 | squad / `squad_fda5b4d120` | auto | isolated |",
].join("\n");

const markdownCodeCopy = [
  "供用户阅读的 Release Changelog",
  "",
  "你可以直接复制以下内容作为 **v0.2.0-rc.10** 的 Release Notes:",
  "",
  "```markdown",
  "# Audio Obfuscator v0.2.0-rc.10 Release Notes",
  "",
  "感谢使用 Audio Obfuscator! `v0.2.0-rc.10` 带来了大量的桌面端体验升级、音频编排算子能力扩充、性能提升以及跨平台运行环境的稳定性改进。",
  "",
  "---",
  "",
  "### 🚀 核心新特性与改进",
  "",
  "#### 1. 桌面端交互全面顺畅，告别阻断弹窗",
  "- **配方编辑支持自动保存**: 在图形界面修改配方后，系统会在编辑停顿后自动静默保存。在配方之间切换、新建、复制或重命名时无需再处理繁琐的确认弹窗。",
  "- **任务运行状态与配方完全隔离**: 切换配方时，执行日志、进度状态和音频对比面板会自动刷新为当前配方的专属状态，各配方运行互不干扰；任务完成后的输入记忆严格对应启动该任务时的配方。",
  "```",
  "",
  "或者执行以下发版命令：",
  "",
  "```bash",
  "git tag -a v0.2.0-rc.10 -m \"release: v0.2.0-rc.10\"",
  "git push origin v0.2.0-rc.10",
  "```",
  "",
  "```",
  "PLAIN_TEXT_WITHOUT_LANG=1",
  "```",
  "",
  "需要我为你触发自动打 tag 发版吗？",
].join("\n");

const squadAssignmentResultMessage = [
  "Squad assignment result from Forge:",
  "Goal: Fix Sentinel's three nits on the vowel-nucleus reuse badge work. No new product behavior beyond these.",
  [
    "Summary:",
    "Conclusions:",
    "Delete the unused `reuseStatus` export and fix rebuild copy so it does not claim the input changed.",
    "",
    "Evidence:",
    "`gui/src/operator-presentation.ts` `reuseStatus` is unused (`operator.tsx` already does `reuse.find`). In OperatorFields, `reuse === \"rebuild\"` currently shows `t(\"inputChangedRebuild\")`.",
    "",
    "Risks:",
    "Do not add a second lookup helper unless operator.tsx also switches to it. If `inputChangedRebuild` has no callers, delete the key from both locales.",
    "",
    "Next step:",
    "Apply the two nits, then continue as squad leader.",
  ].join("\n"),
  "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.",
].join("\n\n");

function SquadThreadFixture(): ReactElement {
  return (
    <section
      className="thread has-leader-accent"
      style={{ "--thread-leader-accent": "#5b6ee1" } as CSSProperties}
      aria-label="Squad thread"
    >
      <ThreadMessage role="assistant" model="gpt-5.2" copyText="I'll send Forge after the three nits.">
        <MarkdownMessage text="I'll send Forge after the three nits." />
      </ThreadMessage>
      <SquadMemberCardPanel
        status="completed"
        goal="Fix Sentinel's three nits on the vowel-nucleus reuse badge work. No new product behavior beyond these."
      />
      <SquadAssignmentResult message={squadAssignmentResultMessage} member={forge} model="gpt-5.2" />
    </section>
  );
}

const noCheck: CheckResult = {
  command: "",
  exitCode: 0,
  stdout: "",
  stderr: "",
  durationMs: 0,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const passedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 0,
  stdout: "ℹ tests 330\nℹ pass 330\nℹ fail 0",
  stderr: "",
  durationMs: 63_654,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const failedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 1,
  stdout: "ℹ tests 330\nℹ pass 327\nℹ fail 3",
  stderr: "✖ core › validates context (12.4ms)\n  AssertionError: expected 0, got 1\n    at src/core.test.ts:42:9",
  durationMs: 31_240,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const pendingCheck: CheckResult = { ...passedCheck, ran: false };
const pendingCheckWithMerge: CheckResult = { ...passedCheck, command: 'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --merge', ran: false };
const mergeOnlyCheck: CheckResult = { ...passedCheck, command: '"${CTX_MERGE_AND_ACCEPT}" --merge', ran: false };
const skippedCheck: CheckResult = { ...passedCheck, skipped: true, durationMs: 0 };

const changedFiles = [
  "desktop/renderer/src/components/WorkflowRail.tsx",
  "desktop/renderer/src/app.css",
  "desktop/renderer/src/fixtures.tsx",
  "desktop/renderer/src/fixtures.css",
  "package.json",
].map((path) => ({ path, status: "modified", tracked: true, binary: false, bytes: 1_024, large: false }));

function makeReview(check: CheckResult, overrides: Partial<DeliveryReview> = {}): DeliveryReview {
  return {
    id: "review-fixture",
    taskId: "task-fixture",
    baseHead: "6259768",
    worktreePath: "/tmp/ctx-fixture-worktree",
    check,
    changedFiles,
    diffStat: "",
    diffText: "",
    impacts: [],
    ctxDiagnostics: [],
    worktreeFingerprint: "fp",
    snapshotStable: true,
    resolutions: [],
    provisionalDecision: null,
    canAccept: true,
    acceptBlockers: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const failedReview = makeReview(failedCheck, {
  changedFiles: changedFiles.slice(0, 3),
  // A failed check blocks the review headline, but the delivery action stays
  // available so the human can accept known-good work when appropriate.
  canAccept: true,
  acceptBlockers: [],
});

const impactReview = makeReview(noCheck, {
  changedFiles: changedFiles.slice(0, 2),
  canAccept: false,
  acceptBlockers: ["A blocking Context claim needs your verification."],
  impacts: [
    {
      claimId: "claim-deterministic-core",
      policy: "blocking",
      claim: "The ctx core must not call an LLM.",
      why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
      causes: [
        { reason: "Evidence file changed in this delivery", anchor: "src/core.ts", via: null },
        { reason: "Evidence file changed in this delivery", anchor: "package.json", via: null },
      ],
    },
  ],
});

const combinedReview = makeReview(pendingCheck, {
  changedFiles: changedFiles.slice(0, 2),
  canAccept: false,
  acceptBlockers: ["A blocking Context claim needs your verification."],
  impacts: [
    {
      claimId: "claim-deterministic-core",
      policy: "blocking",
      claim: "The ctx core must not call an LLM.",
      why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
      causes: [
        { reason: "Evidence file changed in this delivery", anchor: "src/core.ts", via: null },
        { reason: "Evidence file changed in this delivery", anchor: "package.json", via: null },
      ],
    },
  ],
});

const noop = () => undefined;
const noopAsync = async () => true;
const noopAsyncVoid = async () => undefined;

function makeInsight(runId: string, usedTokens: number, windowTokens: number | null, modelFile: string): AgentRunConversationInsight {
  return {
    runId,
    usedTokens,
    windowTokens,
    conversationPath: `/Users/ctx-user/.pi/agent/sessions/${modelFile}.jsonl`,
    eventsPath: `/tmp/ctx-desktop/runs/${runId}/events.jsonl`,
  };
}

const fixtureSideChatModelCatalog: RuntimeModelCatalog = {
  runtimeId: "opencode",
  profileId: null,
  models: [
    {
      runtimeId: "opencode",
      profileId: null,
      providerId: "anthropic",
      providerName: "Anthropic",
      modelId: "claude-3-5-sonnet",
      modelName: "Claude 3.5 Sonnet",
      status: "active",
      variants: [],
      reasoningEfforts: [],
      defaultReasoningEffort: null,
      isDefault: false,
    },
    {
      runtimeId: "opencode",
      profileId: null,
      providerId: "xai",
      providerName: "xAI",
      modelId: "grok-4.6",
      modelName: "Grok 4.6",
      status: "active",
      variants: [],
      reasoningEfforts: ["low", "medium", "high", "xhigh"],
      defaultReasoningEffort: "xhigh",
      isDefault: true,
    },
  ],
};

function DeliveryPanel(props: {
  status: TaskStatus;
  initialTab?: AgentControlTab | undefined;
  initialActionForm?: "side" | "handoff" | "pair" | undefined;
  runs?: AgentRun[];
  focusedRunId?: string | null;
  review?: DeliveryReview | null;
  live?: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  liveSessions?: { taskId: string; runId: string; lane: "main" | "side" }[];
  runInsights?: Record<string, AgentRunConversationInsight>;
  sideChatSnippets?: Record<string, string | null>;
  onSendSideChatToMain?: (runId: string) => void;
  onRequestClaimUpdate?: (impact: DeliveryImpactCard) => void;
  accepting?: boolean;
  skipping?: boolean;
  deleteConfirming?: boolean;
  onDelete?: () => void;
  runtimeInventory?: RuntimeInventory | null;
  mockModels?: boolean;
  openSideChat?: boolean;
  openRuntimeMenu?: boolean;
  customizeRuntime?: boolean;
  openEscapeMenu?: boolean | undefined;
  escapeConfirming?: ("skip_check_merge" | "accept_without_merge" | "skip_check_accept") | undefined;
  onAcceptWithoutMerge?: (() => void) | undefined;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [apiReady, setApiReady] = useState(!props.mockModels);

  useLayoutEffect(() => {
    if (!props.mockModels) return;
    const previous = window.ctxDesktop;
    const api: Pick<DesktopApi, "listRuntimeModels"> = {
      listRuntimeModels: async () => fixtureSideChatModelCatalog,
    };
    window.ctxDesktop = { ...previous, ...api } as DesktopApi;
    setApiReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, [props.mockModels]);

  useEffect(() => {
    if (!apiReady) return;
    if (props.openSideChat) {
      const button = hostRef.current?.querySelector<HTMLButtonElement>('button[aria-controls="agent-action-side-form"]');
      button?.click();
      if (props.customizeRuntime) {
        requestAnimationFrame(() => {
          hostRef.current?.querySelector<HTMLButtonElement>(".runtime-inherit-button")?.click();
          if (props.openRuntimeMenu) {
            requestAnimationFrame(() => {
              hostRef.current?.querySelector<HTMLDetailsElement>(".agent-control-runtime-picker details.runtime-picker")?.setAttribute("open", "");
            });
          }
        });
      } else if (props.openRuntimeMenu) {
        requestAnimationFrame(() => {
          hostRef.current?.querySelector<HTMLDetailsElement>(".agent-control-runtime-picker details.runtime-picker")?.setAttribute("open", "");
        });
      }
    }
  }, [apiReady, props.openSideChat, props.openRuntimeMenu, props.customizeRuntime]);

  if (!apiReady) return <div ref={hostRef} />;

  return (
    <div ref={hostRef}>
      <AgentControlPanel
        {...(props.initialTab ? { initialTab: props.initialTab } : {})}
        {...(props.initialActionForm ? { initialActionForm: props.initialActionForm } : {})}
        task={makeTask(props.status)}
        agent={generalist}
        agents={[generalist, reviewer]}
        runs={props.runs ?? [defaultRun]}
        liveSessions={props.liveSessions ?? []}
        deliveryReview={props.review ?? null}
        liveDeliveryCheck={props.live ?? null}
        deliveryCheckTimeoutMs={120_000}
        busy={props.accepting === true}
        deliveryAccepting={props.accepting === true}
        deliverySkippingCheck={props.skipping === true}
        {...(props.openEscapeMenu !== undefined ? { openEscapeMenu: props.openEscapeMenu } : {})}
        {...(props.escapeConfirming !== undefined ? { escapeConfirming: props.escapeConfirming } : {})}
        handoffProgress={null}
        canResolveDelivery={true}
        runtimeInventory={props.runtimeInventory !== undefined ? props.runtimeInventory : null}
        open={true}
        focusedRunId={props.focusedRunId ?? null}
      {...(props.runInsights ? { runInsights: props.runInsights } : {})}
      {...(props.sideChatSnippets ? { sideChatSnippets: props.sideChatSnippets } : {})}
      {...(props.onSendSideChatToMain ? { onSendSideChatToMain: props.onSendSideChatToMain } : {})}
      onOpenChange={noop}
      onStartSideChat={noop}
      onCreateHandoffTask={noop}
      onOpenSideChat={noop}
      onOpenRun={noop}
      onSelectLinkedTask={noop}
      onRetry={noop}
      onStop={noop}
      onDelete={props.onDelete ?? noop}
      deleteConfirming={props.deleteConfirming}
      onAbandon={noop}
      onVerifyImpact={noop}
      onRequestClaimUpdate={props.onRequestClaimUpdate ?? noop}
      onFinish={noop}
      onSkipCheck={noop}
      onAcceptWithoutMerge={props.onAcceptWithoutMerge ?? noop}
      onSendDeliveryFeedback={noop}
      onStopDeliveryCheck={noop}
    />
    </div>
  );
}

function HandoffProgressPanel(props: { phase: HandoffProgressPhase; message: string }): ReactElement {
  const progress: HandoffProgressState = {
    taskId: "task-fixture",
    phase: props.phase,
    message: props.message,
    startedAt: Date.now() - 18_000,
    ...(props.phase === "failed" ? { previousPhase: "copying" as const } : {}),
  };
  return <HandoffProgress progress={progress} onOpenControls={noop} />;
}

const reviewerSnapshot: AgentSnapshot = {
  ...agentSnapshot,
  agentId: reviewer.id,
  name: reviewer.name,
};

/** Run history with a completed main run plus side chats in several states. */
function SideChatHistoryFixture(): ReactElement {
  return (
    <DeliveryPanel
      status="needs_attention"
      runs={[
        makeRun(1, "completed"),
        makeRun(2, "idle", { id: "run-side-1", lane: "side", agent: reviewerSnapshot, startedAt: "2026-09-02T09:20:00.000Z" }),
        makeRun(3, "completed", { id: "run-side-2", lane: "side", agent: reviewerSnapshot, startedAt: "2026-09-02T09:05:00.000Z" }),
        makeRun(4, "stale", { id: "run-side-3", lane: "side", agent: agentSnapshot, startedAt: "2026-09-02T08:40:00.000Z" }),
      ]}
      liveSessions={[{ taskId: "task-fixture", runId: "run-side-1", lane: "side" }]}
      sideChatSnippets={{
        "run-side-1": "长视频 process 崩了之后的行为现在到底符不符合 PRODUCT.md？",
        "run-side-2": "那把续跑和目录收敛一起修掉，别留尾巴。",
        "run-side-3": "workdir 现在为什么还会长出新的中间文件夹？",
      }}
      onSendSideChatToMain={noop}
    />
  );
}

/** Forwarded side-chat summary in the main thread, with the source chip under the bubble. */
function ToolRunningForceEndFixture(): ReactElement {
  const [tool1Status, setTool1Status] = useState<"running" | "error">("running");
  const [tool1Detail, setTool1Detail] = useState("bash -c 'sleep 300'");
  const [tool2Status, setTool2Status] = useState<"running" | "error">("running");
  const [tool2Detail, setTool2Detail] = useState("");

  return (
    <section className="thread" aria-label="Running tool force end">
      <div className="tool-event-stack">
        <ToolEvent
          tool="bash"
          title="sleep 300"
          detail={tool1Detail}
          status={tool1Status}
          abortScope="turn"
          defaultOpen
          onAbort={() => {
            setTool1Status("error");
            setTool1Detail((prev) => `${prev}\n\nForce-ended`);
          }}
        />
        <ToolEvent
          tool="list_context"
          title="Project context"
          detail={tool2Detail}
          status={tool2Status}
          abortScope="tool"
          defaultOpen
          onAbort={() => {
            setTool2Status("error");
            setTool2Detail("Force-ended");
          }}
        />
      </div>
    </section>
  );
}

function ToolStackCompactFixture(props: { dark?: boolean } = {}): ReactElement {
  useLayoutEffect(() => {
    if (!props.dark) return;
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => {
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    };
  }, [props.dark]);
  return (
    <section className="thread" aria-label="Tool stack compact">
      <div className="tool-event-stack">
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="bash" title='rg "project-row" desktop/renderer/src/' detail='rg "project-row" desktop/renderer/src/' status="completed" />
        <ToolEvent tool="bash" title='rg -n -C 20 "project-row" desktop/renderer/src/app.css' detail='rg -n -C 20 "project-row" desktop/renderer/src/app.css' status="completed" />
        <ToolEvent tool="bash" title='rg "stroke" desktop/renderer/' detail='rg "stroke" desktop/renderer/' status="completed" />
        <ToolEvent tool="bash" title='rg -n -C 5 "stroke-width" desktop/renderer/src/app.css' detail='rg -n -C 5 "stroke-width" desktop/renderer/src/app.css' status="completed" />
        <ToolEvent tool="read" title="docs/desktop-design-language.md" detail="path: docs/desktop-design-language.md" status="completed" />
      </div>
    </section>
  );
}

function ToolCommandCompactFixture(): ReactElement {
  const longOutput = [
    "==> Checking formatting",
    "==> Running Clippy",
    "   Checking paper-shell v0.1.2 (/Users/ctx-user/Library/Application Support/ctx/ctx-desktop-v0/worktrees/task_b43a3d7da9/paper-shell)",
    "   Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.13s",
    "==> Running tests",
    "   Compiling bitflags v2.10.0",
    "   Compiling objc2-encode v4.1.0",
    "   Compiling cfg-if v1.0.4",
    "   Compiling stable_deref_trait v1.2.1",
    "   Compiling libc v0.2.177",
    "   Compiling once_cell v1.21.3",
    "   Compiling smallvec v1.15.1",
    "   Compiling zerofrom v0.1.6",
    "   Compiling unicode-bidi v0.3.18",
    "   Compiling log v0.4.22",
    "   Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.13s",
  ].join("\n");
  return (
    <section className="thread" aria-label="Command output compact">
      <div className="tool-event-stack">
        <ToolEvent
          tool="bash"
          title="bash scripts/acceptance-check.sh"
          detail={`command\nbash scripts/acceptance-check.sh\n\noutput\n${longOutput}`}
          status="completed"
          timing={{ startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:04.000Z", state: "completed" }}
          defaultOpen
        />
      </div>
    </section>
  );
}

function SideChatSourceFixture(): ReactElement {
  return (
    <div className="user-message-group">
      <ThreadMessage role="user">
        <p>
          {[
            "Side chat from Reviewer:",
            "",
            "Treat this as advisory context and incorporate it where appropriate.",
          ].join("\n")}
        </p>
      </ThreadMessage>
      <FollowupDelivered />
      <button type="button" className="chip is-live side-chat-source" title="Open the side chat with Reviewer">
        <MessagesSquare size={11} />
        From Reviewer
      </button>
    </div>
  );
}

function DirectForwardSourceFixture(): ReactElement {
  const reply = "建议只保留任务名和状态点，把 runtime 信息收进 tooltip。我可以先给一版对比稿。";
  const message = directForwardMessage("Designer", reply);
  return (
    <div className="user-message-group">
      <ThreadMessage role="user">
        <MarkdownMessage text={message} />
      </ThreadMessage>
      <FollowupDelivered />
      <button
        type="button"
        className="chip is-live side-chat-source direct-forward-source"
        title="Scroll to conversation with Designer"
      >
        <MessagesSquare size={11} />
        From Designer
      </button>
    </div>
  );
}

let sideSequence = 0;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type SideEventInput = DistributiveOmit<TaskRunEvent, "taskId" | "runId" | "lane" | "occurredAt">;
function sideItem(event: SideEventInput): TaskTimelineItem {
  sideSequence += 1;
  return {
    id: `side-${sideSequence}`,
    kind: "run",
    taskId: "task-fixture",
    event: { taskId: "task-fixture", runId: "run-side-1", lane: "side", occurredAt: now, ...event } as TaskRunEvent,
    sequence: sideSequence,
    createdAt: now,
    updatedAt: now,
  };
}

const sideReplyOne = [
  "「随机成片」是对的，但长视频在 process 阶段崩了，默认会重跑处理（分析缓存帮不上）。PRODUCT.md 仍强调 cancel/resume 可恢复。要么失败后自动建议打开续跑，要么中断后默认续跑、全新渲染才需要显式关掉。",
  "",
  "---",
  "",
  "**P2 — 问题 2 的「新中间文件夹」还在**",
  "",
  "workdir 仍是 `hash(recipe.text, input)`。改参数照样出现新的 `<stem>.obf-work/<hash>/`。分析文件搬走了，用户截图里的现象还在；旧 hash 目录不会清。不解释、不收敛的话，用户会认为没修。",
  "",
  "---",
  "",
  "**P2 — 测试没覆盖用户场景**",
  "",
  "`input_analysis_cache_reuses_prepare_and_analyze_across_workdirs` 只改了 `name =`，输入是 mp3（无 mezzanine），ASR 走 `artifacts_dir`。",
].join("\n");

const sideReplyTwo = [
  "收敛成两条改动：",
  "",
  "1. process 失败时默认从最近的 success marker 续跑，只有输入指纹变化才全量重跑；",
  "2. workdir 在成功后只保留 manifest，中间产物统一进输入分析缓存。",
  "",
  "这样 PRODUCT.md 的 cancel/resume 承诺和缓存复用的是同一套 marker 校验，不用额外解释目录残留。",
].join("\n");

const sideTimelineBase: TaskTimelineItem[] = [
  sideItem({ kind: "followup", messageId: "m1", message: "长视频 process 崩了之后的行为现在到底符不符合 PRODUCT.md？", status: "sent", source: "followup" }),
  sideItem({ kind: "text", sessionId: "s-side", text: sideReplyOne }),
  sideItem({ kind: "followup", messageId: "m2", message: "那把续跑和目录收敛一起修掉，别留尾巴。", status: "sent", source: "followup" }),
  sideItem({ kind: "text", sessionId: "s-side", text: sideReplyTwo }),
];

function SideChatPanel(props: { status: AgentRunStatus; live?: boolean }): ReactElement {
  return (
    <SideChatDrawer
      run={makeRun(1, props.status, { id: "run-side-1", lane: "side", agent: reviewerSnapshot })}
      live={props.live ?? true}
      agent={reviewer}
      timeline={sideTimelineBase}
      busy={false}
      repliedPermissionIds={new Set<string>()}
      repliedQuestionIds={new Set<string>()}
      onClose={noop}
      onFollowup={noopAsync}
      onSendToMain={noop}
      onStop={noop}
      onPermission={noop}
      onQuestion={noop}
    />
  );
}

const diffSummaryClean: WorktreeDiffSummary = {
  repoId: "repo_fixture",
  cwd: "/tmp/ctx-fixture-worktree",
  changed: 0,
  untracked: 0,
  additions: 0,
  deletions: 0,
  dirty: false,
};

const diffSummaryDirty: WorktreeDiffSummary = {
  ...diffSummaryClean,
  changed: 3,
  additions: 42,
  deletions: 8,
  dirty: true,
};

const diffSummaryCommitted: WorktreeDiffSummary = {
  ...diffSummaryClean,
  changed: 3,
  additions: 42,
  deletions: 8,
  dirty: false,
};

const diffSummaryUntracked: WorktreeDiffSummary = {
  ...diffSummaryClean,
  untracked: 2,
  dirty: true,
};

const diffSummaryMixed: WorktreeDiffSummary = {
  ...diffSummaryClean,
  changed: 4,
  untracked: 2,
  additions: 24,
  deletions: 6,
  dirty: true,
};

const diffSummaryFrozen: WorktreeDiffSummary = {
  ...diffSummaryDirty,
  frozen: true,
  capturedAt: "2026-08-23T12:00:00.000Z",
  baseHead: "6259768",
  tipHead: "a1b2c3d",
  dirty: false,
};

const queuedFollowupLong: QueuedFollowupPreview = {
  messageId: "queued-1",
  message: "然后我觉得这个 pnpm run test:desktop 是否也可以考虑分层拆分，因为很多agent日常开发工作还是会习惯去跑这个大的测试。可能没必要每次都跑全量。",
  attachments: [],
};

function ComposerPanel(props: {
  projectName?: string;
  branch?: string;
  queuedFollowups?: QueuedFollowupPreview[];
  fileAttachments?: Array<{ id: string; name: string; text: string }>;
  imageAttachments?: ComposerImageAttachment[];
  value?: string;
  placeholder?: string;
  canStop?: boolean;
  agents?: AgentDefinition[];
  agentDisabled?: boolean;
  accessMode?: "ask" | "auto" | "full";
  accessDisabled?: boolean;
  startNow?: boolean;
  todoStartMode?: TaskStartMode;
  scheduledAt?: string;
  squads?: AgentSquad[];
  owner?: RosterOwner | null;
  agentMenuOpen?: boolean;
  accessMenuOpen?: boolean;
  startMenuOpen?: boolean;
  mentionModelOpen?: boolean;
  mentionModelCustom?: boolean;
  diffSummary?: WorktreeDiffSummary | null;
  beforeComposer?: ReactNode;
  showContext?: boolean;
  mentionCandidates?: AgentDefinition[];
  mentions?: AgentMention[];
  onNewConversation?(): void;
  disabled?: boolean;
  runtimeDisabled?: boolean;
  runtimeModelState?: ComposerModelState;
  runtimeInherited?: boolean;
  runtimeMenuOpen?: boolean;
  runtimeDefault?: boolean;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [accessMode, setAccessMode] = useState(props.accessMode ?? "full");
  const [startNow, setStartNow] = useState(props.startNow);
  const [todoStartMode, setTodoStartMode] = useState(props.todoStartMode ?? "manual");
  const [scheduledAt, setScheduledAt] = useState(props.scheduledAt ?? "");
  const [owner, setOwner] = useState(props.owner ?? null);
  const [target, setTarget] = useState(props.runtimeDefault ? { ...runtimeTarget, model: null, reasoningEffort: null } : runtimeTarget);
  const [inherited, setInherited] = useState(props.runtimeInherited);
  useEffect(() => {
    if (props.mentionModelOpen) {
      hostRef.current?.querySelector<HTMLButtonElement>(".composer-mention-item")?.click();
      if (props.mentionModelCustom) requestAnimationFrame(() => {
        const mode = hostRef.current?.querySelector<HTMLSelectElement>(".composer-mention-model select");
        if (mode) { mode.value = "custom"; mode.dispatchEvent(new Event("change", { bubbles: true })); }
      });
    }
    if (props.agentMenuOpen) {
      hostRef.current?.querySelector("details.agent-picker")?.setAttribute("open", "");
    }
    if (props.runtimeMenuOpen) {
      hostRef.current?.querySelector("details.runtime-picker")?.setAttribute("open", "");
    }
    if (props.accessMenuOpen) hostRef.current?.querySelector("details.access-picker")?.setAttribute("open", "");
    if (props.startMenuOpen) hostRef.current?.querySelector("details.start-now-picker")?.setAttribute("open", "");
  }, [props.agentMenuOpen, props.runtimeMenuOpen, props.mentionModelOpen, props.mentionModelCustom, props.accessMenuOpen, props.startMenuOpen]);
  const availability: ComposerAvailability = {
    composerLocked: props.disabled === true,
    accessLocked: props.accessDisabled === true,
    ownerLocked: props.agentDisabled === true,
    runtimeLocked: props.runtimeDisabled === true,
    modelLoading: props.runtimeModelState === "loading",
    modelError: props.runtimeModelState === "error",
    startNowLocked: props.disabled === true,
  };
  return (
    <div className="composer-dock" ref={hostRef}>
      {props.beforeComposer}
      <Composer
        projectName={props.projectName ?? "ctx"}
        branch={props.branch ?? "ctx/task-fixture"}
        {...(props.diffSummary !== undefined
          ? { diffSummary: props.diffSummary, onOpenFileTree: noop }
          : {})}
        value={props.value ?? ""}
        placeholder={props.placeholder ?? "Ask for a change or send a follow-up"}
        {...(props.showContext !== undefined ? { showContext: props.showContext } : {})}
        {...(props.onNewConversation ? { onNewConversation: props.onNewConversation } : {})}
        busy={false}
        canStop={props.canStop ?? true}
        accessMode={accessMode}
        availability={availability}
        agents={props.agents ?? [generalist]}
        agentId={owner?.type === "agent" ? owner.id : generalist.id}
        squads={props.squads ?? []}
        owner={owner}
        runtimeInventory={props.mentionModelOpen || props.runtimeMenuOpen ? makeRuntimeInventory(true) : null}
        runtimeTarget={target}
        {...(inherited !== undefined ? { runtimeInherited: inherited } : {})}
        modelCatalog={props.mentionModelOpen || props.runtimeMenuOpen ? {
          runtimeId: "opencode", profileId: null,
          models: ["gpt-5.2", "custom-model"].map((modelId) => ({
            runtimeId: "opencode", profileId: null, providerId: "github", providerName: "GitHub",
            modelId, modelName: modelId, status: "active", variants: [],
            reasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "high", isDefault: modelId === "gpt-5.2",
          })),
        } : null}
        runtimeModelState={props.runtimeModelState ?? "ready"}
        voiceStatus="idle"
        voiceElapsedSeconds={0}
        imageAttachments={props.imageAttachments ?? []}
        fileAttachments={props.fileAttachments ?? []}
        queuedFollowups={props.queuedFollowups ?? []}
        {...(props.mentionCandidates !== undefined ? {
          mentionCandidates: props.mentionCandidates,
          mentions: props.mentions ?? [],
          onMentionsChange: noop,
        } : {})}
        onSteerQueuedFollowup={noop}
        onDiscardQueuedFollowup={noop}
        onEditQueuedFollowup={noop}
        onChange={noop}
        onAddFiles={noop}
        onRemoveImageAttachment={noop}
        onRemoveFileAttachment={noop}
        onSubmit={noop}
        onStop={noop}
        {...(startNow !== undefined ? { startNow, onStartNowChange: setStartNow } : {})}
        {...(props.startNow !== undefined ? {
          todoStartMode,
          scheduledAt,
          onTodoStartModeChange: setTodoStartMode,
          onScheduledAtChange: setScheduledAt,
        } : {})}
        onAccessModeChange={setAccessMode}
        onOwnerChange={setOwner}
        onAgentChange={noop}
        onRuntimeTargetChange={(next) => { setTarget(next); setInherited(false); }}
        onUseInheritedRuntime={() => setInherited(true)}
        onVoiceClick={noop}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sidebar / agent dock. Renders the real Sidebar in a fixed-height frame and
// forces the dock <details> open so the popover panel is visible.
// ---------------------------------------------------------------------------

const builder: AgentDefinition = {
  ...generalist,
  id: "agent-builder",
  name: "Builder",
  color: "#b4690e",
  icon: "hammer",
};

const qa: AgentDefinition = {
  ...generalist,
  id: "agent-qa",
  name: "QA",
  color: "#7a5af8",
  icon: "check",
};

const teamAgents = [builder, generalist, qa, reviewer];
const ignoreAgentWrite = async (): Promise<void> => undefined;

/** Fixture-only: a preview URL lets the shared mark show a custom avatar without the avatar IPC. */
type FixtureAgent = AgentDefinition & { previewUrl?: string | null };

const avatarDataUrl = (initial: string, fill: string): string =>
  `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><rect width='64' height='64' rx='14' fill='${fill}'/><text x='32' y='43' text-anchor='middle' font-size='28' font-family='sans-serif' fill='%23fff'>${initial}</text></svg>`;

const forge: FixtureAgent = {
  ...builder,
  id: "agent-forge",
  name: "Forge",
  description: "Turns the leader's split work into code.",
  avatar: { storageId: "a".repeat(64), mimeType: "image/png" },
  previewUrl: avatarDataUrl("F", "%23b4690e"),
};

const maestro: FixtureAgent = {
  ...generalist,
  id: "agent-maestro",
  name: "Maestro",
  description: "Squad leader: planner for the product and the code.",
  icon: "sparkles",
  avatar: { storageId: "b".repeat(64), mimeType: "image/webp" },
  previewUrl: avatarDataUrl("M", "%237a5af8"),
};

const clearedAvatarAgent: FixtureAgent = {
  ...builder,
  id: "agent-avatar-cleared",
  name: "Cleared",
  description: "Had a custom avatar, cleared back to the glyph mark.",
  avatar: null,
};

const deliverySquad: AgentSquad = {
  id: "squad-delivery",
  name: "Delivery",
  description: "Leader plus reviewer",
  icon: "sparkles",
  color: "#27856f",
  status: "active",
  leaderAgentId: generalist.id,
  memberAgentIds: [generalist.id, reviewer.id],
  protocol: "leader_dispatch",
  createdAt: now,
  updatedAt: now,
};

const composerRosterAgents: FixtureAgent[] = [
  generalist,
  qa,
  reviewer,
  { ...builder, id: "agent-jackwork", name: "Jackwork", description: "Hands-on implementation teammate. Ships both the happy path and the edges." },
  { ...generalist, id: "agent-wolong", name: "Wolong", description: "Squad leader: product and technical command.", icon: "sparkles", color: "#7aa87a" },
  { ...builder, id: "agent-zilong", name: "Zilong", description: "Executor with a high ceiling for follow-through.", color: "#8bb8e8" },
  { ...reviewer, id: "agent-simayi", name: "Sima Yi", description: "Independent reviewer of the terminal plan.", icon: "search", color: "#e8a0a0" },
  maestro,
  forge,
  { ...reviewer, id: "agent-sentinel", name: "Sentinel", description: "Reviews correctness, quality, and maintainability." },
];

const archivedReviewer: AgentDefinition = {
  ...reviewer,
  id: "agent-reviewer-old",
  name: "Old Reviewer",
  status: "archived",
};

const archivedSquad: AgentSquad = {
  ...deliverySquad,
  id: "squad-old",
  name: "Old Delivery",
  status: "archived",
};

function AgentManagerPanel(props: {
  runtimeDefaults?: RuntimeTarget | null;
  squads?: AgentSquad[];
  agents?: AgentDefinition[];
  startOn?: { kind: "agent" | "squad"; id: string | null };
}): ReactElement {
  const agents = (props.agents ?? teamAgents).map((agent, index) => (
    index === 0 && props.runtimeDefaults !== undefined
      ? { ...agent, runtimeDefaults: props.runtimeDefaults }
      : agent
  ));
  return (
    <AgentManager
      open
      agents={agents}
      defaultAgentId={generalist.id}
      squads={props.squads ?? []}
      defaultOwner={{ type: "agent", id: generalist.id }}
      repoId="repo-fixture"
      runtimeInventory={makeRuntimeInventory(true)}
      onClose={noop}
      onCreate={ignoreAgentWrite}
      onUpdate={ignoreAgentWrite}
      onArchive={ignoreAgentWrite}
      onSetDefault={ignoreAgentWrite}
      onCreateSquad={ignoreAgentWrite}
      onUpdateSquad={ignoreAgentWrite}
      onArchiveSquad={ignoreAgentWrite}
      onSetDefaultOwner={ignoreAgentWrite}
      {...(props.startOn ? { startOn: props.startOn } : {})}
    />
  );
}

function makeSearchProject(repoId: string, name: string): SavedProject {
  return {
    repoId,
    repoRoot: `/tmp/${name}`,
    name,
    kind: "repo",
    branch: "main",
    head: "6259768",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "clean",
    ctxSummary: "",
    canCreateTask: true,
    issue: null,
    checkedAt: now,
    updatedAt: now,
    acceptCheck: "",
    acceptCheckTimeoutMs: 120_000,
  };
}

function TaskSearchFixture(props: {
  initialQuery?: string;
  tasks?: TaskRecord[];
  projects?: SavedProject[];
}): ReactElement {
  const projects = props.projects ?? [
    makeSearchProject("repo-ctx", "ctx"),
    makeSearchProject("repo-desktop", "ctx-desktop"),
    makeSearchProject("repo-docs", "ctx-docs"),
  ];
  const tasks = props.tasks ?? [
    makeFloorTask("task-1", "running", "Task search via sidebar button and Cmd+K", { repoId: "repo-ctx" }),
    makeFloorTask("task-2", "needs_attention", "Fix terminal PTY window resize on macOS", { repoId: "repo-desktop" }),
    makeFloorTask("task-3", "ready_to_run", "Refactor agent manager and continuity", { repoId: "repo-desktop" }),
    makeFloorTask("task-4", "delivery_review", "Add architecture documentation for context graph", { repoId: "repo-docs" }),
    makeFloorTask("task-5", "needs_input", "Clarify kickoff memory questions", { repoId: "repo-ctx" }),
    makeFloorTask("task-6", "accepted", "Ship task search across finished history", { repoId: "repo-ctx" }),
    makeFloorTask("task-7", "abandoned", "Abandoned search prototype", { repoId: "repo-docs" }),
  ];

  return (
    <div className="task-search-fixture-wrapper" style={{ width: "100%", maxWidth: 540, margin: "0 auto" }}>
      <TaskSearchDialog
        open
        inline
        projects={projects}
        tasks={tasks}
        initialQuery={props.initialQuery}
        onSelectTask={noop}
        onClose={noop}
      />
    </div>
  );
}

const sidebarProject: SavedProject = {
  repoId: "repo-fixture",
  repoRoot: "/tmp/ctx-fixture",
  name: "ctx",
  kind: "repo",
  branch: "main",
  head: "6259768",
  hasCommit: true,
  dirty: false,
  dirtySummary: [],
  ctxStatus: "clean",
  ctxSummary: "",
  canCreateTask: true,
  issue: null,
  checkedAt: now,
  updatedAt: now,
  acceptCheck: "",
  acceptCheckTimeoutMs: 120_000,
};

const sidebarProjects: SavedProject[] = [sidebarProject];

const multiSidebarProjects: SavedProject[] = [
  { ...sidebarProject, repoId: "repo-inbox", name: "Inbox", kind: "inbox" },
  { ...sidebarProject, repoId: "repo-icam", name: "icam" },
  sidebarProject,
  { ...sidebarProject, repoId: "repo-obfuscate", name: "obfuscate-player" },
  { ...sidebarProject, repoId: "repo-ckb", name: "ckb-on-ramp" },
  { ...sidebarProject, repoId: "repo-builder", name: "builderPulse" },
];

const sidebarTasks: TaskRecord[] = [
  makeTask("running"),
  { ...makeTask("delivery_review"), id: "task-fixture-2", title: "Polish the agent dock panel" },
];

const sidebarStatusTasks: TaskRecord[] = [
  makeFloorTask("sidebar-todo", "ready_to_run", "Write the release notes"),
  makeFloorTask("sidebar-running", "running", "Refine the task floor"),
  makeFloorTask("sidebar-review", "delivery_review", "Review the delivery check"),
  makeFloorTask("sidebar-completed", "accepted", "Ship the accepted change"),
  makeFloorTask("sidebar-abandoned", "abandoned", "Drop the old approach"),
];

function makeRuntimeInventory(compatible: boolean): RuntimeInventory {
  const descriptor = (id: "opencode" | "codex" | "pi" | "omp" | "dsh", label: string) => ({
    id,
    label,
    profiles: [],
    installed: true,
    compatible,
    expectedVersion: "1.0.0",
    binaryPath: `/usr/local/bin/${id}`,
    version: "1.0.0",
    issue: compatible ? null : `${label} needs an update.`,
  });
  return {
    runtimes: [descriptor("opencode", "opencode"), descriptor("codex", "codex"), descriptor("pi", "pi"), descriptor("omp", "Oh My Pi"), descriptor("dsh", "dsh")],
  };
}

const worktreeFixtureSnapshot: ProjectWorktreeSnapshot = {
  repoId: "repo-fixture",
  repoRoot: "/tmp/ctx-fixture",
  loadedAt: now,
  removableCount: 1,
  removableSizeBytes: 620_000,
  worktrees: [
    {
      path: "/tmp/ctx-fixture",
      head: "6259768",
      branch: "main",
      kind: "primary",
      reason: "Primary project checkout.",
      locked: false,
      dirty: false,
      taskId: null,
      taskTitle: null,
      taskStatus: null,
      behindCount: 0,
      aheadCount: 0,
      sizeBytes: 1_869_400_000,
      canRemove: false,
    },
    {
      path: "/tmp/ctx-fixture/task-active",
      head: "f4a91d2",
      branch: "ctx/task-active",
      kind: "active",
      reason: "In use by “Improve the settings flow”.",
      locked: true,
      dirty: false,
      taskId: "task-active",
      taskTitle: "Improve the settings flow",
      taskStatus: "running",
      behindCount: 0,
      aheadCount: 3,
      sizeBytes: 7_800_000,
      canRemove: false,
    },
    {
      path: "/tmp/ctx-fixture/task-stale",
      head: "deadbee",
      branch: "ctx/task-stale",
      kind: "stale",
      reason: "No task uses this worktree.",
      locked: false,
      dirty: true,
      taskId: null,
      taskTitle: null,
      taskStatus: null,
      behindCount: 0,
      aheadCount: 0,
      sizeBytes: 620_000,
      canRemove: true,
    },
  ],
};

function WorktreeManagerFixture(props?: {
  deleteWorktreeOnAccept?: boolean;
  emptyProjects?: boolean;
}): ReactElement {
  const [ready, setReady] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>({
    deleteWorktreeOnAccept: props?.deleteWorktreeOnAccept === true,
  });

  const fixtureProjects: SavedProject[] = props?.emptyProjects
    ? []
    : [
        {
          repoId: "repo-fixture",
          repoRoot: "/tmp/ctx-fixture",
          name: "ctx",
          branch: "main",
          head: "1234567",
          hasCommit: true,
          dirty: false,
          dirtySummary: [],
          ctxStatus: "ok",
          updatedAt: now,
          kind: "repo",
          acceptCheck: "",
          acceptCheckTimeoutMs: 120_000,
        },
        {
          repoId: "repo-fixture-2",
          repoRoot: "/tmp/other-fixture",
          name: "backend-service",
          branch: "master",
          head: "abcdef0",
          hasCommit: true,
          dirty: false,
          dirtySummary: [],
          ctxStatus: "ok",
          updatedAt: now,
          kind: "repo",
          acceptCheck: "",
          acceptCheckTimeoutMs: 120_000,
        },
      ] as unknown as SavedProject[];

  useEffect(() => {
    const previous = window.ctxDesktop;
    let current = worktreeFixtureSnapshot;
    const api: Pick<DesktopApi, "listProjectWorktrees" | "removeProjectWorktree" | "removeStaleProjectWorktrees"> = {
      listProjectWorktrees: async (repoId) => {
        if (repoId === "repo-fixture-2") {
          return {
            repoId: "repo-fixture-2",
            repoRoot: "/tmp/other-fixture",
            loadedAt: now,
            primaryBranch: "master",
            primaryHead: "abcdef0",
            primaryDirty: false,
            removableCount: 0,
            removableSizeBytes: 0,
            worktrees: [
              {
                path: "/tmp/other-fixture",
                head: "abcdef0",
                branch: "master",
                kind: "primary",
                reason: "Primary checkout.",
                locked: false,
                dirty: false,
                taskId: null,
                taskTitle: null,
                taskStatus: null,
                behindCount: 0,
                aheadCount: 0,
                sizeBytes: 850_000,
                canRemove: false,
              },
            ],
          };
        }
        return current;
      },
      removeProjectWorktree: async ({ worktreePath }) => {
        const removed = current.worktrees.find((worktree) => worktree.path === worktreePath);
        current = {
          ...current,
          worktrees: current.worktrees.filter((worktree) => worktree.path !== worktreePath),
          removableCount: Math.max(0, current.removableCount - (removed?.canRemove ? 1 : 0)),
          removableSizeBytes: Math.max(0, current.removableSizeBytes - (removed?.sizeBytes ?? 0)),
        };
        return current;
      },
      removeStaleProjectWorktrees: async () => {
        current = {
          ...current,
          worktrees: current.worktrees.filter((worktree) => !worktree.canRemove),
          removableCount: 0,
          removableSizeBytes: 0,
        };
        return current;
      },
    };
    window.ctxDesktop = { ...previous, ...api } as DesktopApi;
    setReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, []);
  return ready ? (
    <WorktreeManager open
      onOpenChange={noop}
      projects={fixtureProjects}
      activeRepoId="repo-fixture"
      appSettings={appSettings}
      onUpdateAppSettings={setAppSettings}
    />
  ) : <div aria-hidden="true" />;
}

function AgentDockFixture(props: {
  agents?: AgentDefinition[];
  defaultAgentId?: string | null;
  blocked?: boolean;
  checking?: boolean;
  usage?: UsageSnapshot | null;
  openUsage?: boolean;
  usageLoading?: boolean;
  openSettings?: boolean;
  deleteWorktreeOnAccept?: boolean;
  appSettings?: AppSettings;
  phoneBridge?: PhoneBridgeStatus;
  tasks?: TaskRecord[];
  projects?: SavedProject[];
  openDock?: boolean;
  openProjectMenu?: boolean;
  openAddProjectMenu?: boolean;
  narrowSidebar?: boolean;
  selectedTaskId?: string | null;
  /** Dispatch synthetic drag events so the project drop indicator is visible. */
  simulateProjectDrag?: { dragIndex: number; targetIndex: number };
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(props.appSettings ?? DEFAULT_APP_SETTINGS);
  const [phoneBridge, setPhoneBridge] = useState<PhoneBridgeStatus | null>(props.phoneBridge ?? null);
  const [projectOrder, setProjectOrder] = useState<string[] | null>(null);
  const fixtureProjects = projectOrder
    ? [...(props.projects ?? sidebarProjects)].sort((left, right) => {
        const leftInbox = left.kind === "inbox";
        const rightInbox = right.kind === "inbox";
        if (leftInbox !== rightInbox) return leftInbox ? -1 : 1;
        return (projectOrder.indexOf(left.repoId) + 1 || Number.MAX_SAFE_INTEGER)
          - (projectOrder.indexOf(right.repoId) + 1 || Number.MAX_SAFE_INTEGER);
      })
    : props.projects ?? sidebarProjects;
  useEffect(() => {
    if (props.openDock !== false) {
      hostRef.current?.querySelector("details.agent-dock")?.setAttribute("open", "");
    }
    if (props.openUsage) {
      hostRef.current?.querySelector<HTMLButtonElement>('button[aria-label="View agent usage"]')?.click();
    }
    if (props.openSettings) {
      hostRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Open settings"]')?.click();
    }
    if (props.openAddProjectMenu) {
      hostRef.current?.querySelector("details.project-add-menu")?.setAttribute("open", "");
    }
    if (props.simulateProjectDrag) {
      const rows = [...(hostRef.current?.querySelectorAll(".project-row") ?? [])];
      const dragRow = rows[props.simulateProjectDrag.dragIndex];
      const targetRow = rows[props.simulateProjectDrag.targetIndex];
      if (dragRow && targetRow) {
        const dataTransfer = new DataTransfer();
        dragRow.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
        // Wait a frame so React applies the drag state before the dragover lands.
        requestAnimationFrame(() => {
          const rect = targetRow.getBoundingClientRect();
          targetRow.dispatchEvent(new DragEvent("dragover", { bubbles: true, dataTransfer, clientY: rect.top + rect.height / 4 }));
        });
      }
    }
  }, []);
  useEffect(() => {
    const theme = appSettings.theme;
    if (!theme) return;
    const root = document.documentElement;
    const previousTheme = root.dataset.theme ?? null;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    return () => {
      if (previousTheme) {
        root.dataset.theme = previousTheme;
      } else {
        root.removeAttribute("data-theme");
      }
      root.style.colorScheme = "";
    };
  }, [appSettings.theme]);
  return (
    <div
      ref={hostRef}
      className="fixture-sidebar-host"
      style={props.narrowSidebar ? { "--sidebar-width": "230px" } as CSSProperties : undefined}
    >
      <Sidebar
        projects={fixtureProjects}
        tasks={props.tasks ?? sidebarTasks}
        initialOpenProjectMenu={props.openProjectMenu ? "repo-fixture" : null}
        activeRepoId="repo-fixture"
        selectedTaskId={props.selectedTaskId !== undefined ? props.selectedTaskId : null}
        runtime={props.checking
          ? { status: "checking", inspection: null }
          : props.blocked
          ? { status: "blocked", inspection: makeRuntimeInventory(false) }
          : { status: "ready", inspection: makeRuntimeInventory(true) }}
        appVersion="0.1.0"
        appCommit="709a074"
        appSettings={appSettings}
        onUpdateAppSettings={setAppSettings}
        phoneBridge={phoneBridge}
        onUpdatePhoneBridge={(input) => setPhoneBridge((current) => current ? {
          ...current,
          ...(input.enabled !== undefined ? { enabled: input.enabled, listening: input.enabled } : {}),
          ...(input.port !== undefined ? { port: input.port, localUrl: `http://127.0.0.1:${input.port}` } : {}),
          ...(input.resetPin ? { pin: "731905" } : {}),
        } : current)}
        onStartPhoneTunnel={() => setPhoneBridge((current) => current ? { ...current, tunnel: { ...current.tunnel, state: "running", publicUrl: "https://amber-orbit-ctx.trycloudflare.com", detail: "Temporary HTTPS address is live." } } : current)}
        onStopPhoneTunnel={() => setPhoneBridge((current) => current ? { ...current, tunnel: { ...current.tunnel, state: "stopped", publicUrl: null, detail: "Remote phone address is off." } } : current)}
        agents={props.agents ?? teamAgents}
        defaultAgentId={props.defaultAgentId === undefined ? generalist.id : props.defaultAgentId}
        collapsed={false}
        onNewProject={noop}
        onOpenProject={noop}
        onSelectProject={noop}
        onRevealProject={noop}
        onRemoveProject={noop}
        onReorderProjects={setProjectOrder}
        onUpdateAcceptCheck={noop}
        onNewPrimaryTask={noop}
        onSelectTask={noop}
        onOpenTaskSearch={noop}
        onOpenCommands={noop}
        onOpenContext={noop}
        onInspectRuntime={noop}
        onSetDefaultAgent={noop}
        onManageAgents={noop}
        onManageWorktrees={noop}
        usage={props.usage === undefined ? null : props.usage}
        usageLoading={props.usageLoading ?? false}
        onOpenUsage={noop}
        onRefreshUsage={noop}
        onConnectUsage={noop}
      />
    </div>
  );
}

function ProjectContextFixture(props: { initialView?: "list" | "graph" } = {}): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <div className="context-fixture-stage">
      <div className="context-fixture-titlebar">Project context card opened from the project menu</div>
      <ContextWorkspace
        showTrigger={false}
        {...(props.initialView ? { initialView: props.initialView } : {})}
        open={open}
        onOpenChange={(next) => setOpen(next)}
        snapshot={contextFixtureSnapshot}
        loading={false}
        busy={false}
        readOnly={false}
        projectName="ctx"
        needsAttention={false}
        onReload={noop}
        onSave={noopAsyncVoid}
        onDelete={noopAsyncVoid}
        onVerify={noopAsyncVoid}
      />
    </div>
  );
}

function ProjectHomeFixture(props: { dark?: boolean } = {}): ReactElement {
  useLayoutEffect(() => {
    if (!props.dark) return;
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => {
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    };
  }, [props.dark]);
  return (
    <div className="workspace-main" style={{ height: 520 }}>
      <div className="main-scroll">
        <ProjectHome
          project={{ ...sidebarProject, name: "context control workspace" }}
          tasks={[makeTask("accepted")]}
          runtime={{ status: "ready", message: "" }}
          context={contextFixtureSnapshot}
          kickoffDisabled={false}
          onStartKickoff={noop}
          onUsePrompt={noop}
          onSelectTask={noop}
          onOpenContext={noop}
        />
      </div>
    </div>
  );
}

function ProjectHomeNoCommitsFixture(): ReactElement {
  return (
    <div className="workspace-main" style={{ height: 520 }}>
      <div className="main-scroll">
        <ProjectHome
          project={{
            ...sidebarProject,
            name: "brand-new-project",
            hasCommit: false,
            canCreateTask: false,
            canStartKickoff: false,
            issue: "Repository must have at least one commit before creating a task.",
          }}
          tasks={[]}
          runtime={{ status: "ready", message: "" }}
          context={null}
          kickoffDisabled={false}
          onStartKickoff={noop}
          onUsePrompt={noop}
          onSelectTask={noop}
          onOpenContext={noop}
          onCreateInitialCommit={noop}
        />
      </div>
    </div>
  );
}

function EmptyProjectFixture(): ReactElement {
  return (
    <div className="workspace-main" style={{ height: 520 }}>
      <EmptyProject busy={false} onNew={noop} onOpen={noop} />
    </div>
  );
}

function CreateProjectDialogFixture(props: { dark?: boolean }): ReactElement {
  return (
    <CreateProjectDialog
      open
      defaultParentPath="/Users/ctx-user/Projects"
      onClose={noop}
      onCreate={noopAsyncVoid}
      onChooseDirectory={async () => null}
    />
  );
}

function GitInitConfirmDialogFixture(props: { dark?: boolean }): ReactElement {
  return (
    <GitInitConfirmDialog
      open
      directoryPath="/Users/ctx-user/Projects/untracked-app"
      onClose={noop}
      onConfirm={noopAsyncVoid}
    />
  );
}

const reminderTasks: TaskRecord[] = [
  {
    ...makeTask("needs_input"),
    id: "task-remind-question",
    title: "Database schema migration",
    issue: "Should we create a dedicated reminders module?",
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
  },
  {
    ...makeTask("delivery_review"),
    id: "task-remind-check-fail",
    title: "Acceptance check runner",
    issue: "Check command exited 1.",
    updatedAt: new Date(Date.now() - 120_000).toISOString(),
  },
  {
    ...makeTask("needs_permission"),
    id: "task-remind-permission",
    title: "Update project settings",
    updatedAt: new Date(Date.now() - 180_000).toISOString(),
  },
];

const reminderProjects: SavedProject[] = [
  ...sidebarProjects,
  {
    repoId: "repo-needs-review",
    repoRoot: "/repos/payments-sdk",
    name: "Payments SDK",
    kind: "repo",
    branch: "main",
    head: "1234567",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "needs_attention",
    ctxSummary: "2 claims impacted by recent commits",
    canCreateTask: true,
    issue: null,
    checkedAt: now,
    updatedAt: now,
    acceptCheck: "pnpm test",
    acceptCheckTimeoutMs: 30_000,
  },
];

const contextFixtureNodes: ContextGraphNode[] = [
  {
    id: "product.claims-not-notes",
    type: "decision",
    lifecycle: "active",
    policy: "blocking",
    claim: "Ctx stores atomic claims rather than free-form project notes.",
    why: "Claims can be validated, linked, invalidated, reviewed, and retrieved with lower noise than broad summaries.",
    owner: "product",
    anchors: [{ path: "docs/adr/0002-claims-not-notes.md", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [],
    tags: ["product"],
    health: "clean",
    causes: [],
    filePath: "docs/adr/0002-claims-not-notes.md",
    fileHash: "fixture-claims-hash",
  },
  {
    id: "product.deterministic-core",
    type: "decision",
    lifecycle: "active",
    policy: "blocking",
    claim: "The ctx core must not call an LLM.",
    why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
    owner: "product",
    anchors: [{ path: "src/core.ts", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [{ type: "constrains", target: "product.claims-not-notes", note: null }],
    tags: ["architecture"],
    health: "clean",
    causes: [],
    filePath: "src/core.ts",
    fileHash: "fixture-core-hash",
  },
];

const contextFixtureSnapshot: ProjectContextSnapshot = {
  repoId: "repo-fixture",
  repoRoot: "/repos/ctx",
  status: "clean",
  summary: "2 active claims · verified against current evidence.",
  nodes: contextFixtureNodes,
  edges: [{ source: "product.deterministic-core", type: "constrains", target: "product.claims-not-notes", note: null }],
  diagnostics: [],
  counts: { total: 2, active: 2, impacted: 0, blockingImpacted: 0 },
  loadedAt: now,
};

function RemindersFixture(props: {
  empty?: boolean;
  blocked?: boolean;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    hostRef.current?.querySelector("details.reminders-control")?.setAttribute("open", "");
  }, []);
  return (
    <div ref={hostRef} className="fixture-sidebar-host">
      <Sidebar
        projects={props.empty ? sidebarProjects : reminderProjects}
        tasks={props.empty ? [] : reminderTasks}
        activeRepoId="repo-fixture"
        selectedTaskId={null}
        runtime={props.blocked
          ? { status: "blocked", inspection: makeRuntimeInventory(false) }
          : { status: "ready", inspection: makeRuntimeInventory(true) }}
        appVersion="0.1.0"
        appCommit="709a074"
        agents={teamAgents}
        defaultAgentId={generalist.id}
        collapsed={false}
        onOpenProject={noop}
        onSelectProject={noop}
        onRevealProject={noop}
        onRemoveProject={noop}
        onUpdateAcceptCheck={noop}
        onNewPrimaryTask={noop}
        onSelectTask={noop}
        onOpenCommands={noop}
        onOpenContext={noop}
        onInspectRuntime={noop}
        onSetDefaultAgent={noop}
        onManageAgents={noop}
        onManageWorktrees={noop}
        usage={null}
        usageLoading={false}
        onOpenUsage={noop}
        onRefreshUsage={noop}
        onConnectUsage={noop}
      />
    </div>
  );
}

function makeUsageWindow(id: string, label: string, usedPercent: number, extra: Partial<UsageWindow> = {}): UsageWindow {
  return { id, label, usedPercent, resetsAt: null, windowDurationMinutes: null, ...extra };
}

function makeUsageProvider(overrides: Partial<UsageProviderSnapshot> & Pick<UsageProviderSnapshot, "id" | "label">): UsageProviderSnapshot {
  return {
    mark: overrides.label.slice(0, 1),
    status: "ready",
    plan: null,
    windows: [],
    consumption: null,
    balance: null,
    source: "official-api",
    confidence: "reported",
    fetchedAt: "2026-09-02T09:30:00.000Z",
    message: "",
    experimental: false,
    stale: false,
    ...overrides,
  };
}

// Enough providers and windows to overflow the dock panel so the custom
// scrollbar styling is visible in the fixture.
const usageSnapshot: UsageSnapshot = {
  fetchedAt: "2026-09-02T09:30:00.000Z",
  providers: [
    makeUsageProvider({
      id: "grok",
      label: "Grok",
      windows: [makeUsageWindow("grok-week", "Weekly window", 82, { resetsAt: Date.parse("2026-09-03T02:30:00.000Z") / 1_000 })],
    }),
    makeUsageProvider({
      id: "kimi",
      label: "Kimi",
      plan: "Intermediate",
      windows: [
        makeUsageWindow("kimi-5h", "5-hour window", 0, { resetsAt: Date.parse("2026-09-02T11:30:00.000Z") / 1_000 }),
        makeUsageWindow("kimi-week", "Weekly window", 91, { resetsAt: Date.parse("2026-09-03T01:30:00.000Z") / 1_000 }),
      ],
    }),
    makeUsageProvider({
      id: "deepseek",
      label: "DeepSeek",
      balance: { amount: 28.57, currency: "CNY" },
    }),
    makeUsageProvider({
      id: "opencode",
      label: "OpenCode",
      plan: "Go",
      windows: [
        makeUsageWindow("oc-5h", "5-hour window", 0, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
        makeUsageWindow("oc-week", "Weekly window", 6, { resetsAt: Date.parse("2026-09-07T09:30:00.000Z") / 1_000 }),
        makeUsageWindow("oc-month", "Monthly window", 44, { resetsAt: Date.parse("2026-09-20T09:30:00.000Z") / 1_000 }),
      ],
    }),
    makeUsageProvider({
      id: "codex",
      label: "Codex",
      plan: "plus",
      windows: [
        makeUsageWindow("codex-5h", "5-hour window", 24, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
        makeUsageWindow("codex-week", "Weekly window", 41, { resetsAt: Date.parse("2026-09-05T09:30:00.000Z") / 1_000 }),
      ],
      profiles: [
        {
          id: "",
          label: "Default",
          scope: "chatgpt",
          status: "ready",
          message: "ChatGPT account limits are shown above.",
          providerName: null,
        },
        {
          id: "work",
          label: "work",
          scope: "chatgpt",
          status: "ready",
          message: "Shares the default ChatGPT account limits.",
          providerName: null,
        },
        {
          id: "relay",
          label: "relay",
          scope: "api",
          status: "unsupported",
          message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
          providerName: "Token API",
        },
      ],
    }),
    makeUsageProvider({
      id: "claude",
      label: "Claude",
      windows: [
        makeUsageWindow("claude-5h", "5-hour window", 12, { resetsAt: Date.parse("2026-09-02T13:30:00.000Z") / 1_000 }),
        makeUsageWindow("claude-week", "Weekly window", 34, { resetsAt: Date.parse("2026-09-05T09:30:00.000Z") / 1_000 }),
      ],
    }),
    makeUsageProvider({
      id: "gemini",
      label: "Gemini",
      plan: "Google AI Pro",
      windows: [
        makeUsageWindow("gemini-pro", "Gemini Pro", 25, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
        makeUsageWindow("gemini-flash", "Gemini Flash", 5, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
      ],
    }),
  ],
};

const usageSnapshotApiDefault: UsageSnapshot = {
  fetchedAt: "2026-09-02T09:30:00.000Z",
  providers: [
    makeUsageProvider({
      id: "codex",
      label: "Codex",
      status: "unsupported",
      message: "Default Codex profile uses an API provider; no remaining-quota API is available.",
      source: null,
      confidence: "unavailable",
      fetchedAt: null,
      profiles: [
        {
          id: "",
          label: "Default",
          scope: "api",
          status: "unsupported",
          message: "Default Codex profile uses an API provider; no remaining-quota API is available.",
          providerName: "OpenAI",
        },
        {
          id: "relay",
          label: "relay",
          scope: "api",
          status: "unsupported",
          message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
          providerName: "Token API",
        },
      ],
    }),
  ],
};

const usageSnapshotCodexFailed: UsageSnapshot = {
  fetchedAt: "2026-09-02T09:30:00.000Z",
  providers: [
    makeUsageProvider({
      id: "codex",
      label: "Codex",
      status: "network-error",
      message: "Could not refresh this provider.",
      source: null,
      confidence: "unavailable",
      fetchedAt: null,
      profiles: [
        {
          id: "",
          label: "Default",
          scope: "chatgpt",
          status: "network-error",
          message: "ChatGPT account limits are currently unavailable.",
          providerName: null,
        },
        {
          id: "work",
          label: "work",
          scope: "chatgpt",
          status: "network-error",
          message: "ChatGPT account limits are currently unavailable.",
          providerName: null,
        },
        {
          id: "relay",
          label: "relay",
          scope: "api",
          status: "unsupported",
          message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
          providerName: "Token API",
        },
      ],
    }),
  ],
};

function makeFilePreview(overrides: Partial<ProjectFilePreview> = {}): ProjectFilePreview {
  return {
    repoId: "repo-fixture",
    path: "src/app.ts",
    name: "app.ts",
    status: "clean",
    kind: "text",
    bytes: 84,
    truncated: false,
    content: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
    original: null,
    additions: null,
    deletions: null,
    mimeType: null,
    image: null,
    ...overrides,
  };
}

function makeFileTreeFixture(overrides: Partial<ProjectFileTree> = {}): ProjectFileTree {
  return {
    repoId: "repo_test",
    cwd: "/workspace/ctx",
    rootName: "ctx",
    truncated: false,
    entries: [],
    stats: { files: 0, changed: 0, additions: 0, deletions: 0 },
    view: "changes",
    dirty: false,
    frozen: false,
    note: null,
    ...overrides,
  };
}

function FilePreviewFixture(props: {
  preview?: ProjectFilePreview | null;
  path?: string;
  name?: string;
  loading?: boolean;
  error?: string | null;
}): ReactElement {
  const preview = props.preview === undefined ? makeFilePreview() : props.preview;
  return (
    <FilePreview
      path={props.path ?? preview?.path ?? "src/app.ts"}
      name={props.name ?? preview?.name ?? "app.ts"}
      preview={preview}
      loading={props.loading === true}
      error={props.error ?? null}
      onClose={noop}
    />
  );
}

function FileTreePreviewFixture(props: { initialView?: "changes" | "all" } = {}): ReactElement {
  const [view, setView] = useState<"changes" | "all">(props.initialView ?? "changes");
  const changesTree = useMemo(() => makeFileTreeFixture({
    view: "changes",
    dirty: true,
    frozen: false,
    entries: [
      {
        name: "src",
        path: "src",
        kind: "directory",
        status: "modified",
        additions: 14,
        deletions: 3,
        children: [
          {
            name: "app.ts",
            path: "src/app.ts",
            kind: "file",
            status: "modified",
            additions: 14,
            deletions: 3,
          },
          {
            name: "new.ts",
            path: "src/new.ts",
            kind: "file",
            status: "untracked",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "README.md",
        path: "README.md",
        kind: "file",
        status: "modified",
        additions: 2,
        deletions: 0,
      },
    ],
    stats: { files: 3, changed: 3, additions: 16, deletions: 3 },
  }), []);

  const allTree = useMemo(() => makeFileTreeFixture({
    view: "all",
    dirty: true,
    frozen: false,
    entries: [
      {
        name: "docs",
        path: "docs",
        kind: "directory",
        status: "clean",
        additions: null,
        deletions: null,
        children: [
          {
            name: "spec.md",
            path: "docs/spec.md",
            kind: "file",
            status: "clean",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "src",
        path: "src",
        kind: "directory",
        status: "modified",
        additions: 14,
        deletions: 3,
        children: [
          {
            name: "app.ts",
            path: "src/app.ts",
            kind: "file",
            status: "modified",
            additions: 14,
            deletions: 3,
          },
          {
            name: "new.ts",
            path: "src/new.ts",
            kind: "file",
            status: "untracked",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "package.json",
        path: "package.json",
        kind: "file",
        status: "clean",
        additions: null,
        deletions: null,
      },
      {
        name: "README.md",
        path: "README.md",
        kind: "file",
        status: "modified",
        additions: 2,
        deletions: 0,
      },
    ],
    stats: { files: 5, changed: 3, additions: 16, deletions: 3 },
  }), []);

  return (
    <div className="workspace-body" style={{ height: 640, width: "100%", display: "flex", position: "relative" }}>
      <div className="workspace-main" style={{ flex: 1, minWidth: 0, position: "relative", display: "flex", flexDirection: "column" }}>
        <div className="main-scroll" style={{ flex: 1, background: "var(--surface-subtle)" }} />
      </div>
      <FileTree
        repoId="repo_test"
        taskId="task_1"
        projectName="ctx"
        initialPreview={{
          path: "src/app.ts",
          name: "app.ts",
          preview: makeFilePreview({
            path: "src/app.ts",
            name: "app.ts",
            status: "modified",
            additions: 14,
            deletions: 3,
            original: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
            content: "export function greet(name: string): string {\n  const greeting = `Hello, ${name}`;\n  return greeting;\n}\n",
          }),
        }}
        tree={view === "all" ? allTree : changesTree}
        onViewChange={setView}
      />
    </div>
  );
}

function TerminalPanelFixture(props: { open: boolean }): ReactElement {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!props.open) { setReady(true); return; }
    const previous = window.ctxDesktop;
    const listeners = new Set<(event: ProjectTerminalEvent) => void>();
    let input = "l";
    const emit = (data: string) => listeners.forEach((listener) => listener({
      kind: "data", sessionId: "terminal-fixture", data,
    }));
    const prompt = () => {
      const hint = "ls".startsWith(input) ? "ls".slice(input.length) : "";
      emit(`\r\x1b[2K$ \x1b[1m${input}\x1b[0m\x1b[90m${hint}\x1b[0m${hint ? `\x1b[${hint.length}D` : ""}`);
    };
    const api: Pick<DesktopApi, "startProjectTerminal" | "onTerminalEvent" | "writeProjectTerminal" | "resizeProjectTerminal" | "stopProjectTerminal" | "pasteProjectTerminal"> = {
      startProjectTerminal: async () => {
        setTimeout(() => {
          emit("Shell hint samples (typed prefix: l)\r\n\r\nANSI 90    $ l\x1b[90ms\x1b[0m\r\nANSI 244   $ l\x1b[38;5;244ms\x1b[0m\r\nDim        $ l\x1b[2ms\x1b[0m\r\nBold typed $ \x1b[1ml\x1b[0m\x1b[90ms\x1b[0m (bold input stays dark)\r\nPrompt     ~/ctx \ue0b0 master \ue0a0 (Nerd/Powerline glyphs)\r\n\r\nType, Backspace, or Right Arrow to accept:\r\n");
          prompt();
        }, 0);
        return { sessionId: "terminal-fixture", cwd: "/Users/demo/ctx", shell: "/bin/zsh" };
      },
      onTerminalEvent: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      writeProjectTerminal: async ({ data }) => {
        if (data === "\x1b[C" && "ls".startsWith(input)) input = "ls";
        else if (data === "\x7f") input = input.slice(0, -1);
        else if (data === "\r") { emit("\r\n"); input = ""; }
        else if (!/[\x00-\x1f\x7f]/.test(data)) input += data;
        prompt();
      },
      resizeProjectTerminal: async () => undefined,
      stopProjectTerminal: async () => undefined,
      pasteProjectTerminal: async () => undefined,
    };
    window.ctxDesktop = { ...previous, ...api } as DesktopApi;
    setReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, [props.open]);
  return (
    <div className="workspace-main" style={{ height: 420, width: "100%" }}>
      <div className="main-scroll" style={{ flex: 1, minHeight: 0, background: "var(--surface-subtle)" }} />
      {ready && <ProjectTerminal
        open={props.open}
        repoId="repo-fixture"
        taskId="task-fixture"
        onClose={() => undefined}
      />}
    </div>
  );
}

function TokenSwatch(props: { token: string; note: string }): ReactElement {
  return (
    <div className="token-swatch">
      <i style={{ background: `var(${props.token})` }} />
      <strong>{props.token}</strong>
      <span>{props.note}</span>
    </div>
  );
}

function TitlebarFixture(props: { title?: string }): ReactElement {
  return (
    <div className="desktop-shell fixture-titlebar-host">
      <main className="main-surface">
        <header className="main-titlebar">
          {props.title ? (
            <TaskTitleMenu title={props.title} icon={<Folder size={16} />} locked={false} onCommit={noop} />
          ) : (
            <div className="main-titlebar-task is-placeholder">
              <span className="main-titlebar-task-icon" aria-hidden="true"><Folder size={16} /></span>
              <span className="main-titlebar-title is-placeholder">New task</span>
            </div>
          )}
          <div className="main-titlebar-actions">
            <button className="workspace-tool" type="button" aria-label="Floor"><LayoutGrid size={16} /></button>
            <button className="workspace-tool" type="button" aria-label="Terminal"><PanelBottom size={16} /></button>
            <button className="workspace-tool" type="button" aria-label="File tree"><PanelRight size={16} /></button>
          </div>
        </header>
      </main>
    </div>
  );
}

function DesignLanguageTokens(): ReactElement {
  return (
    <div className="design-language">
      <header>
        <strong>Quiet workbench</strong>
        <p>Paper surfaces, ink actions, dots for status. Accent is live/working — never a primary fill.</p>
      </header>
      <h3>Surfaces</h3>
      <div className="token-grid">
        <TokenSwatch token="--surface-main" note="canvas" />
        <TokenSwatch token="--surface-sidebar" note="index" />
        <TokenSwatch token="--surface-subtle" note="wells" />
        <TokenSwatch token="--surface-hover" note="hover" />
        <TokenSwatch token="--surface-selected" note="selected" />
        <TokenSwatch token="--surface-inverse" note="primary fill" />
      </div>
      <h3>Text</h3>
      <div className="token-grid">
        <TokenSwatch token="--text-primary" note="body" />
        <TokenSwatch token="--text-secondary" note="labels" />
        <TokenSwatch token="--text-muted" note="meta" />
        <TokenSwatch token="--text-faint" note="placeholder" />
        <TokenSwatch token="--text-icon" note="icons" />
        <TokenSwatch token="--text-icon-muted" note="idle icons" />
      </div>
      <h3>Semantic</h3>
      <div className="token-grid">
        <TokenSwatch token="--accent" note="live / side" />
        <TokenSwatch token="--todo" note="queued task" />
        <TokenSwatch token="--success" note="ready" />
        <TokenSwatch token="--warning" note="needs you" />
        <TokenSwatch token="--danger" note="stop / error" />
        <TokenSwatch token="--access-full" note="full access" />
        <TokenSwatch token="--focus" note="focus ring" />
      </div>
      <h3>Type</h3>
      <div className="type-ladder">
        <span style={{ fontSize: "var(--text-display)", fontWeight: "var(--weight-semibold)" }}>Display 21 / 620</span>
        <span style={{ fontSize: "var(--text-lg)" }}>Composer 15</span>
        <span style={{ fontSize: "var(--text-base)" }}>Body 14 / 1.45</span>
        <span style={{ fontSize: "var(--text-md)", color: "var(--text-secondary)" }}>Chrome 13</span>
        <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Meta 11</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>Mono 12</span>
      </div>
    </div>
  );
}

function DesignLanguageParts(props: { focusField?: boolean } = {}): ReactElement {
  return (
    <div className="design-language">
      <header>
        <strong>Primitives</strong>
        <p>Reuse these before writing one-off chrome. Buttons live in app.css; the rest in primitives.css.</p>
      </header>
      <h3>Buttons</h3>
      <div className="parts-row">
        <button type="button" className="button-primary">Continue</button>
        <button type="button" className="button-secondary">Cancel</button>
        <button type="button" className="button-quiet">Skip</button>
        <button type="button" className="button-quiet is-danger">Abandon</button>
        <button type="button" className="button-primary" disabled>Disabled</button>
        <button type="button" className="icon-button" aria-label="Icon">
          <MessagesSquare size={16} />
        </button>
      </div>
      <h3>Field</h3>
      <label className="field">
        Check command
        <textarea className="field-input" defaultValue={"pnpm run test:desktop"} autoFocus={props.focusField} />
      </label>
      <h3>Menu</h3>
      <div className="menu-panel" style={{ position: "relative" }}>
        <button type="button" className="menu-item">Open in Finder</button>
        <button type="button" className="menu-item">New task from default branch</button>
        <div className="menu-separator" />
        <button type="button" className="menu-item is-destructive">Remove from sidebar</button>
      </div>
      <h3>Segmented</h3>
      <div className="parts-row">
        <div className="segmented" role="group" aria-label="Segmented sample">
          <button type="button">Floor</button>
          <button type="button" className="is-active">Board</button>
        </div>
        <div className="segmented compact" role="group" aria-label="Compact segmented sample">
          <button type="button" className="is-active">List</button>
          <button type="button">Graph</button>
        </div>
      </div>
      <h3>Status and chips</h3>
      <div className="parts-row">
        <span className="status-dot is-ready" />
        <span className="status-dot is-live" />
        <span className="status-dot is-todo" />
        <span className="status-dot is-attention" />
        <span className="status-dot is-danger" />
        <span className="status-dot is-idle" />
        <span className="chip">Ask</span>
        <span className="chip is-live">Side chat</span>
      </div>
    </div>
  );
}

type PhonePwaFixtureState = "ready" | "auth" | "listening" | "recognizing" | "thinking" | "tool" | "speaking" | "error";

function PhonePwaFixture(props: { state?: PhonePwaFixtureState } = {}): ReactElement {
  const state = props.state ?? "speaking";
  const isAuth = state === "auth";
  const isReady = state === "ready";
  const isInCall = !isAuth && !isReady;
  const config = {
    ready: { label: "准备呼叫", detail: "选择项目后，轻点呼叫", path: 0, canTalk: false, talkLabel: "轻点说话", replay: false, connection: "已就绪", error: "", captions: "" },
    auth: { label: "身份验证", detail: "输入六位 PIN 码", path: 0, canTalk: false, talkLabel: "轻点说话", replay: false, connection: "未连接", error: "", captions: "" },
    listening: { label: "正在听你说", detail: "轻点麦克风开始一轮提问", path: 0, canTalk: true, talkLabel: "轻点说话", replay: true, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>今天还有哪些任务在阻塞？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>The repair lane is clear. Only one task needs user confirmation on the new phone client layout.</p></article><article class="caption" data-speaker="user"><span>你</span><p>目前项目进展怎么样？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>All core tests pass and the worktree is clean. I am reviewing the delivery checklist next.</p></article><article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>I found the issue in the delivery flow. Ask another question whenever you are ready.</p></article>' },
    recognizing: { label: "正在识别", detail: "正在把你的话整理成文字", path: 1, canTalk: false, talkLabel: "请稍候", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article>' },
    thinking: { label: "Manager 正在思考", detail: "正在理解问题并准备回答", path: 2, canTalk: false, talkLabel: "请稍候", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article>' },
    tool: { label: "Manager 正在查资料", detail: "正在运行 inspect_task，完成后会继续回答", path: 2, canTalk: false, talkLabel: "请稍候", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="notice"><span>进度</span><p>Manager 正在检查最近一次交付记录。</p></article>' },
    speaking: { label: "Manager 正在说话", detail: "轻点麦克风即可打断并插话", path: 3, canTalk: true, talkLabel: "轻点打断", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>I found the issue in the delivery flow. The context check passes, but the final acceptance step is still waiting for the desktop build to finish before I can give you a reliable result.</p></article>' },
    error: { label: "通话遇到问题", detail: "可重新连接，或挂断后选择其他项目。", path: 0, canTalk: false, talkLabel: "暂不可用", replay: false, connection: "需要处理", error: "Manager 暂时无法连接到桌面端。", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="notice"><span>提示</span><p>Manager 暂时无法连接到桌面端。</p></article>' },
  }[state];
  const srcDoc = useMemo(() => PHONE_PWA_HTML
    .replace('<main data-state="idle">', `<main data-state="${isReady ? 'idle' : state}" class="${isInCall ? 'in-call' : ''}">`)
    .replace('<section id="auth" class="stage auth-stage">', `<section id="auth" class="stage auth-stage ${isAuth ? '' : 'hidden'}">`)
    .replace('<section id="callStage" class="stage call-stage hidden">', `<section id="callStage" class="stage call-stage ${isAuth ? 'hidden' : ''}">`)
    .replace('<div id="readyControls" class="controls hidden">', `<div id="readyControls" class="controls ${isReady ? '' : 'hidden'}">`)
    .replace('<div id="liveControls" class="controls hidden">', `<div id="liveControls" class="controls ${isInCall ? '' : 'hidden'}">`)
    .replace('<span id="connectionState" class="connection-state">未连接</span>', `<span id="connectionState" class="connection-state">${config.connection}</span>`)
    .replace('<span id="callTimer" class="call-timer hidden"', `<span id="callTimer" class="call-timer ${isInCall ? '' : 'hidden'}"`)
    .replace('>00:00</span>', '>02:18</span>')
    .replace('<strong id="status" class="whisper-title">准备呼叫</strong>', `<strong id="status" class="whisper-title">${config.label}</strong>`)
    .replace('<div id="statusDetail" class="whisper-detail">选择项目后，轻点呼叫</div>', `<div id="statusDetail" class="whisper-detail">${config.detail}</div>`)
    .replace(/<p id="captionEmpty"[\s\S]*?<\/p>/u, config.captions || '<p id="captionEmpty" class="caption-empty">呼叫后，双方的完整字幕会显示在这里</p>')
    .replace('<span id="headerProject" class="header-project-name">Manager 专线</span>', '<span id="headerProject" class="header-project-name">ctx Desktop · feat/phone-ui</span>')
    .replace(
      /<script>[\s\S]*<\/script>/u,
      `<script>
        const show = id => document.getElementById(id).classList.remove("hidden");
        const hide = id => document.getElementById(id).classList.add("hidden");
        if (${JSON.stringify(isAuth)}) {
          show("auth"); hide("callStage"); hide("readyControls"); hide("liveControls"); hide("blank");
        } else if (${JSON.stringify(isReady)}) {
          hide("auth"); show("callStage"); show("readyControls"); hide("liveControls"); hide("blank");
          const callBtn = document.getElementById("call");
          callBtn.disabled = false;
        } else {
          hide("auth"); show("callStage"); hide("readyControls"); show("liveControls"); show("blank");
        }
        const project = document.getElementById("project");
        project.replaceChildren(new Option("ctx Desktop · feat/phone-ui", "ctx"));
        project.disabled = ${JSON.stringify(isInCall)};
        const main = document.querySelector("main");
        const config = ${JSON.stringify(config)};
        if (${JSON.stringify(isInCall)}) main.classList.add("in-call");
        main.dataset.state = ${JSON.stringify(isReady ? 'idle' : state)};
        document.getElementById("connectionState").textContent = config.connection;
        if (${JSON.stringify(isInCall)}) {
          document.getElementById("callTimer").textContent = "02:18";
          show("callTimer");
        }
        document.getElementById("status").textContent = config.label;
        document.getElementById("statusDetail").textContent = config.detail;
        document.getElementById("stateError").textContent = config.error;
        if (config.error) show("stateError"); else hide("stateError");
        if (${JSON.stringify(state)} === "error") show("retry"); else hide("retry");
        document.querySelectorAll(".path-step").forEach((step, index) => { step.classList.toggle("is-complete", index < config.path); step.classList.toggle("is-current", index === config.path); });
        if (config.captions) {
          const captionsEl = document.getElementById("captions");
          captionsEl.innerHTML = config.captions;
          requestAnimationFrame(() => {
            captionsEl.scrollTop = captionsEl.scrollHeight;
          });
        }
        const talkEl = document.getElementById("talk");
        talkEl.disabled = !config.canTalk;
        talkEl.classList.toggle("is-interrupt", ${JSON.stringify(state === "speaking")});
        talkEl.setAttribute("aria-label", ${JSON.stringify(state === "speaking" ? "轻点打断 Manager 讲话" : state === "error" ? "通话遇到问题，请点击重新连接" : state === "listening" ? "开始说话" : "请稍候")});
        document.getElementById("talkLabel").textContent = config.talkLabel;
        document.getElementById("newChat").disabled = false;
        document.getElementById("replay").disabled = !config.replay;
        if (${JSON.stringify(isAuth)}) {
          headerProject.textContent = "Manager 专线";
        } else {
          headerProject.textContent = "ctx Desktop · feat/phone-ui";
        }
      <\/script>`,
    ), [config, isAuth, isInCall, isReady, state]);
  return <iframe className="phone-pwa-fixture" title="Manager phone call" srcDoc={srcDoc} />;
}

// ---------------------------------------------------------------------------
// Catalog. One section per component, one fixture per state.
// Deep link: #section/id   Chrome-less capture: ?shot=section/id
// ---------------------------------------------------------------------------

interface FixtureEntry {
  id: string;
  title: string;
  note?: string;
  width?: number;
  theme?: "light" | "dark";
  frame?: "side-chat" | "composer" | "sidebar" | "agent-manager" | "toast" | "file-preview" | "file-tree-preview" | "terminal" | "worktree" | "tray" | "context" | "create-project" | "phone";
  render(): ReactElement;
}

interface FixtureSection {
  id: string;
  title: string;
  component: string;
  files: string[];
  fixtures: FixtureEntry[];
}

const catalog: FixtureSection[] = [
  {
    id: "phone-pwa",
    title: "Manager phone PWA",
    component: "PHONE_PWA_HTML",
    files: ["phone-pwa.ts"],
    fixtures: [
      {
        id: "ready",
        title: "Ready to call",
        note: "standby phone surface with project card and call trigger",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="ready" />,
      },
      {
        id: "auth",
        title: "PIN authentication",
        note: "initial security entry screen before phone access",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="auth" />,
      },
      {
        id: "speaking",
        title: "Manager speaking",
        note: "full mobile call surface while the reply is still playing",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture />,
      },
      {
        id: "listening",
        title: "Ready for the caller",
        note: "reply finished, microphone and replay are available",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="listening" />,
      },
      {
        id: "recognizing",
        title: "Recognizing the caller",
        note: "the submitted turn is being converted into text",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="recognizing" />,
      },
      {
        id: "thinking",
        title: "Manager thinking",
        note: "the transcript is ready and the answer is being prepared",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="thinking" />,
      },
      {
        id: "tool",
        title: "Manager using a tool",
        note: "a named tool call is visible while the answer is in progress",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="tool" />,
      },
      {
        id: "error",
        title: "Call error with recovery",
        note: "the failure is explicit and offers a one-tap reconnect",
        width: 390,
        frame: "phone",
        render: () => <PhonePwaFixture state="error" />,
      },
    ],
  },
  {
    id: "design-language",
    title: "Design language",
    component: "tokens / primitives",
    files: ["tokens.css", "primitives.css"],
    fixtures: [
      {
        id: "tokens",
        title: "Tokens",
        note: "quiet-neutral ladder",
        width: 760,
        render: () => <DesignLanguageTokens />,
      },
      {
        id: "parts",
        title: "Primitives",
        note: "buttons, field, menu, status",
        width: 760,
        render: () => <DesignLanguageParts />,
      },
      {
        id: "parts-dark",
        title: "Primitives · dark",
        note: "same semantic roles under the dark theme",
        width: 760,
        theme: "dark",
        render: () => <DesignLanguageParts focusField />,
      },
    ],
  },
  {
    id: "titlebar",
    title: "Titlebar",
    component: "TaskTitleMenu / workspace tools",
    files: ["TaskTitleMenu.tsx", "App.tsx", "app.css"],
    fixtures: [
      { id: "new-task", title: "New task", width: 900, render: () => <TitlebarFixture /> },
      { id: "new-task-dark", title: "New task · dark", width: 900, theme: "dark", render: () => <TitlebarFixture /> },
      { id: "long-title-narrow", title: "Long title · narrow", width: 360, render: () => <TitlebarFixture title="统一桌面各处的间距并复用 design token · A long task title" /> },
      { id: "long-title-narrow-dark", title: "Long title · narrow · dark", width: 360, theme: "dark", render: () => <TitlebarFixture title="统一桌面各处的间距并复用 design token · A long task title" /> },
    ],
  },
  {
    id: "acceptance-check",
    title: "Acceptance check",
    component: "AcceptanceCheckDialog",
    files: ["AcceptanceCheckDialog.tsx", "app.css"],
    fixtures: [
      {
        id: "merge",
        title: "Merge commit preset",
        note: "project checks plus the built-in merge action",
        width: 720,
        render: () => (
          <AcceptanceCheckDialog
            project={{ ...sidebarProject, acceptCheck: 'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --merge' }}
            onClose={() => undefined}
            onSave={() => undefined}
          />
        ),
      },
      {
        id: "squash-dark",
        title: "Squash merge · dark",
        note: "the same preset and focus treatment under dark theme",
        width: 720,
        theme: "dark",
        render: () => (
          <AcceptanceCheckDialog
            project={{ ...sidebarProject, acceptCheck: 'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --squash' }}
            onClose={() => undefined}
            onSave={() => undefined}
          />
        ),
      },
    ],
  },
  {
    id: "agent-dock",
    title: "Agent dock",
    component: "Sidebar",
    files: ["Sidebar.tsx"],
    fixtures: [
      { id: "open", title: "Open", note: "4 agents ready", frame: "sidebar", render: () => <AgentDockFixture /> },
      { id: "projects", title: "Sidebar projects", note: "compact project rows with selection", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} narrowSidebar projects={multiSidebarProjects} selectedTaskId={null} /> },
      {
        id: "projects-dark",
        title: "Sidebar projects · dark theme",
        note: "compact project rows with selection in dark theme",
        width: 230,
        frame: "sidebar",
        render: () => (
          <AgentDockFixture
            openDock={false}
            narrowSidebar
            projects={multiSidebarProjects}
            selectedTaskId={null}
            appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }}
          />
        ),
      },
      { id: "project-menu", title: "Project menu", note: "menu stays inside a narrow sidebar", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} openProjectMenu narrowSidebar projects={multiSidebarProjects} /> },
      { id: "project-drag", title: "Project drag reorder", note: "drop indicator while dragging a project row", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} narrowSidebar projects={multiSidebarProjects} selectedTaskId={null} simulateProjectDrag={{ dragIndex: 4, targetIndex: 1 }} /> },
      { id: "project-add-menu", title: "Project add menu", note: "menu on plus icon with new and open options", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} openAddProjectMenu narrowSidebar /> },
      { id: "project-menu-active-check", title: "Project menu · active check", note: "menu shows green status dot for active acceptance check", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} openProjectMenu narrowSidebar projects={[{ ...sidebarProject, acceptCheck: "pnpm test" }]} /> },
      { id: "avatar", title: "Default avatar", note: "custom avatar mark in the dock", frame: "sidebar", render: () => <AgentDockFixture agents={[maestro, generalist, forge, qa, reviewer]} defaultAgentId={maestro.id} /> },
      { id: "checking", title: "Runtime checking", frame: "sidebar", render: () => <AgentDockFixture checking /> },
      { id: "long-name", title: "Long agent name", frame: "sidebar", render: () => <AgentDockFixture agents={[{ ...generalist, name: "Generalist with a very long agent name" }]} /> },
      { id: "blocked", title: "Runtime blocked", note: "dock flags attention", frame: "sidebar", render: () => <AgentDockFixture blocked /> },
      { id: "no-agents", title: "No agents", note: "empty roster", frame: "sidebar", render: () => <AgentDockFixture agents={[]} defaultAgentId={null} /> },
      { id: "settings", title: "Settings · About", note: "dark theme switch, version + commit, manage worktrees button", frame: "sidebar", render: () => <AgentDockFixture openSettings /> },
      { id: "settings-dark", title: "Settings · dark theme", note: "dark theme applied from the settings switch", frame: "sidebar", render: () => <AgentDockFixture openSettings appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }} /> },
      { id: "settings-phone", title: "Settings · phone line", note: "public address, install QR, PIN and tunnel control", frame: "sidebar", render: () => <AgentDockFixture openSettings phoneBridge={{ enabled: true, listening: true, port: 4100, localUrl: "http://127.0.0.1:4100", pin: "528104", activeCall: false, error: null, tunnel: { state: "running", publicUrl: "https://amber-orbit-ctx.trycloudflare.com", detail: "Temporary HTTPS address is live.", installCommand: "brew install cloudflared" } }} /> },
      { id: "settings-phone-install", title: "Settings · install cloudflared", note: "copyable installation guidance when the helper is missing", frame: "sidebar", render: () => <AgentDockFixture openSettings phoneBridge={{ enabled: true, listening: true, port: 4100, localUrl: "http://127.0.0.1:4100", pin: "528104", activeCall: false, error: null, tunnel: { state: "unavailable", publicUrl: null, detail: "Install cloudflared to create the secure phone address.", installCommand: "brew install cloudflared" } }} /> },
      { id: "usage-connect", title: "Usage · sign in", frame: "sidebar", render: () => <AgentDockFixture openUsage usage={{ fetchedAt: usageSnapshot.fetchedAt, providers: [makeUsageProvider({ id: "grok", label: "Grok", status: "auth-expired", message: "Sign in again." }), makeUsageProvider({ id: "gemini", label: "Gemini", status: "no-credentials", message: "No Antigravity Tools account found." }), makeUsageProvider({ id: "kimi", label: "Kimi", status: "no-credentials" })] }} /> },
      { id: "usage-empty", title: "Usage · empty", frame: "sidebar", render: () => <AgentDockFixture openUsage /> },
      { id: "usage-loading", title: "Usage · loading", frame: "sidebar", render: () => <AgentDockFixture openUsage usageLoading /> },
      { id: "usage-refreshing", title: "Usage · refreshing", frame: "sidebar", render: () => <AgentDockFixture openUsage usage={usageSnapshot} usageLoading /> },
      { id: "usage-stale", title: "Usage · stale", note: "stale numbers preserved with muted tone", frame: "sidebar", render: () => <AgentDockFixture openUsage usage={{ fetchedAt: usageSnapshot.fetchedAt, providers: [makeUsageProvider({ id: "grok", label: "Grok", stale: true, windows: [makeUsageWindow("grok-week", "Weekly window", 82, { resetsAt: Date.parse("2026-09-03T02:30:00.000Z") / 1_000 })] })] }} /> },
      { id: "usage", title: "Usage pane", note: "scrollable provider list", frame: "sidebar", render: () => <AgentDockFixture usage={usageSnapshot} openUsage /> },
      {
        id: "usage-api-default",
        title: "Usage · API default",
        note: "Codex default is API; no ChatGPT windows",
        frame: "sidebar",
        render: () => <AgentDockFixture usage={usageSnapshotApiDefault} openUsage />,
      },
      {
        id: "usage-parent-failed",
        title: "Usage · parent failed",
        note: "Codex card offline; ChatGPT profiles downgraded",
        frame: "sidebar",
        render: () => <AgentDockFixture usage={usageSnapshotCodexFailed} openUsage />,
      },
      {
        id: "handoff-badges",
        title: "Handoff badges",
        note: "in/out widths align",
        width: 360,
        render: () => (
          <AgentDockFixture
            openDock={false}
            tasks={[
              { ...makeFloorTask("in-1", "running", "Review the terminal migration plan and the handoff notes"), handedOffFromTaskId: "task-other" },
              { ...makeFloorTask("out-1", "running", "Two tasks need triage before continuing the delivery review"), handedOffToTaskId: "task-other" },
            ]}
          />
        ),
      },
      {
        id: "status-colors",
        title: "Task status colors",
        note: "Todo, waiting, completed, and abandoned dots",
        frame: "sidebar",
        render: () => <AgentDockFixture openDock={false} tasks={sidebarStatusTasks} />,
      },
      {
        id: "task-labels",
        title: "Task labels",
        note: "Structured label chips with short titles, mixed with unlabeled rows",
        frame: "sidebar",
        render: () => (
          <AgentDockFixture
            openDock={false}
            projects={multiSidebarProjects}
            selectedTaskId="label-3"
            tasks={[
              { ...makeFloorTask("label-1", "running", "Add GitHub-style labels to tasks"), label: "feat" },
              { ...makeFloorTask("label-2", "ready_to_run", "Fix sidebar label wrap on narrow windows"), label: "bug" },
              { ...makeFloorTask("label-3", "delivery_review", "Explore structured metadata for task floor"), label: "idea" },
              { ...makeFloorTask("label-4", "accepted", "Document task categorization guidelines"), label: "docs" },
              { ...makeFloorTask("label-5", "ready_to_run", "Refactor task title parser and adapters"), label: "chore" },
              { ...makeFloorTask("label-6", "running", "Legacy unlabeled task without category chip") },
            ]}
          />
        ),
      },
      {
        id: "task-labels-dark",
        title: "Task labels · dark",
        note: "Structured label chips with short titles, dark theme",
        frame: "sidebar",
        render: () => (
          <AgentDockFixture
            openDock={false}
            projects={multiSidebarProjects}
            selectedTaskId="label-3"
            appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }}
            tasks={[
              { ...makeFloorTask("label-1", "running", "Add GitHub-style labels to tasks"), label: "feat" },
              { ...makeFloorTask("label-2", "ready_to_run", "Fix sidebar label wrap on narrow windows"), label: "bug" },
              { ...makeFloorTask("label-3", "delivery_review", "Explore structured metadata for task floor"), label: "idea" },
              { ...makeFloorTask("label-4", "accepted", "Document task categorization guidelines"), label: "docs" },
              { ...makeFloorTask("label-5", "ready_to_run", "Refactor task title parser and adapters"), label: "chore" },
              { ...makeFloorTask("label-6", "running", "Legacy unlabeled task without category chip") },
            ]}
          />
        ),
      },
    ],
  },
  {
    id: "project-home",
    title: "Project home",
    component: "ProjectHome",
    files: ["ProjectHome.tsx", "app.css"],
    fixtures: [
      { id: "default", title: "Project home", note: "project kickoff entry point", width: 720, render: () => <ProjectHomeFixture /> },
      { id: "default-dark", title: "Project home · dark", note: "same hierarchy with dark theme roles", width: 720, theme: "dark", render: () => <ProjectHomeFixture dark /> },
      { id: "no-commits", title: "Project with 0 commits", note: "actionable button to create initial commit", width: 720, render: () => <ProjectHomeNoCommitsFixture /> },
      { id: "empty", title: "No project open", note: "shared display heading and primary open action", width: 720, render: () => <EmptyProjectFixture /> },
      { id: "create-dialog", title: "New project dialog", note: "modal to create a new project and initialize git", width: 560, frame: "create-project", render: () => <CreateProjectDialogFixture /> },
      { id: "create-dialog-dark", title: "New project dialog · dark", note: "modal in dark theme", width: 560, frame: "create-project", theme: "dark", render: () => <CreateProjectDialogFixture dark /> },
      { id: "git-init-confirm", title: "Initialize Git dialog", note: "modal prompt when opening non-git directory", width: 560, frame: "create-project", render: () => <GitInitConfirmDialogFixture /> },
    ],
  },
  {
    id: "project-context",
    title: "Project context",
    component: "ContextWorkspace",
    files: ["ContextWorkspace.tsx", "app.css"],
    fixtures: [
      {
        id: "menu-open",
        title: "Opened from project menu",
        note: "context card keeps its existing presentation",
        width: 520,
        frame: "context",
        render: () => <ProjectContextFixture />,
      },
      {
        id: "menu-open-dark",
        title: "Opened from project menu · dark",
        note: "graph, diagnostics, and inspector use theme roles",
        width: 520,
        frame: "context",
        theme: "dark",
        render: () => <ProjectContextFixture />,
      },
      {
        id: "graph",
        title: "Graph view",
        note: "relationship labels and node copy at the actual viewBox scale",
        width: 520,
        frame: "context",
        render: () => <ProjectContextFixture initialView="graph" />,
      },
      {
        id: "graph-dark",
        title: "Graph view · dark",
        note: "relationship labels and node copy at the actual viewBox scale",
        width: 520,
        frame: "context",
        theme: "dark",
        render: () => <ProjectContextFixture initialView="graph" />,
      },
    ],
  },
  {
    id: "worktree-manager",
    title: "Worktree manager",
    component: "WorktreeManager",
    files: ["WorktreeManager.tsx", "app.css"],
    fixtures: [
      { id: "open", title: "Open", note: "manage worktrees and global retention policy", frame: "worktree", render: () => <WorktreeManagerFixture /> },
      { id: "settings-worktree-on", title: "Settings · delete on accept", note: "worktree policy toggle on", frame: "worktree", render: () => <WorktreeManagerFixture deleteWorktreeOnAccept /> },
      { id: "no-projects", title: "No projects", note: "empty project list", frame: "worktree", render: () => <WorktreeManagerFixture emptyProjects /> },
    ],
  },
  {
    id: "reminders",
    title: "Reminders",
    component: "Sidebar",
    files: ["Sidebar.tsx", "reminders.ts"],
    fixtures: [
      {
        id: "waiting",
        title: "Waiting items",
        note: "agent question preview, check failure why, runtime, context",
        frame: "sidebar",
        render: () => <RemindersFixture blocked />,
      },
      {
        id: "empty",
        title: "Empty",
        note: "all caught up",
        frame: "sidebar",
        render: () => <RemindersFixture empty />,
      },
    ],
  },
  {
    id: "task-search",
    title: "Task search",
    component: "TaskSearchDialog",
    files: ["TaskSearchDialog.tsx"],
    fixtures: [
      {
        id: "results",
        title: "Query results",
        note: "matches open and finished tasks across sidebar projects",
        width: 560,
        render: () => <TaskSearchFixture initialQuery="search" />,
      },
      {
        id: "all-open",
        title: "All open tasks",
        note: "initial state before typing, newest first",
        width: 560,
        render: () => <TaskSearchFixture />,
      },
      {
        id: "no-match",
        title: "No match",
        note: "empty search result message",
        width: 560,
        render: () => <TaskSearchFixture initialQuery="nonexistent" />,
      },
      {
        id: "empty",
        title: "No open tasks",
        note: "when zero open tasks exist across projects",
        width: 560,
        render: () => <TaskSearchFixture tasks={[]} />,
      },
    ],
  },
  {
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
  },
  {
    id: "delivery",
    title: "Delivery panel",
    component: "AgentControlPanel",
    files: ["WorkflowRail.tsx"],
    fixtures: [
      { id: "no-check", title: "No check", note: "empty state", render: () => <DeliveryPanel status="delivery_review" review={makeReview(noCheck)} /> },
      { id: "check-passed", title: "Check passed", render: () => <DeliveryPanel status="delivery_review" review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })} /> },
      { id: "check-failed", title: "Check failed", render: () => <DeliveryPanel status="delivery_review" review={failedReview} /> },
      { id: "runs-on-accept", title: "Runs on accept", note: "check not run yet", render: () => <DeliveryPanel status="delivery_review" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "runs-tab", title: "Runs tab", note: "runs tab during review", render: () => <DeliveryPanel status="delivery_review" initialTab="runs" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "actions-tab", title: "Actions tab", note: "side chat, handoff, and leave task", render: () => <DeliveryPanel status="delivery_review" initialTab="actions" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "actions-pair-form", title: "Actions Pair form", note: "composer-adjacent Actions Pair form with target picker and opening input", render: () => <DeliveryPanel status="delivery_review" initialTab="actions" initialActionForm="pair" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      {
        id: "actions-side-chat",
        title: "Side chat default model",
        note: "agent default model with inherit header",
        render: () => (
          <div style={{ paddingBottom: 220 }}>
            <DeliveryPanel
              status="delivery_review"
              initialTab="actions"
              runtimeInventory={makeRuntimeInventory(true)}
              mockModels
              openSideChat
              openRuntimeMenu
              review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
            />
          </div>
        ),
      },
      {
        id: "actions-side-chat-custom",
        title: "Side chat custom model",
        note: "customized model with Use Agent default option",
        render: () => (
          <div style={{ paddingBottom: 220 }}>
            <DeliveryPanel
              status="delivery_review"
              initialTab="actions"
              runtimeInventory={makeRuntimeInventory(true)}
              mockModels
              openSideChat
              customizeRuntime
              openRuntimeMenu
              review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
            />
          </div>
        ),
      },
      { id: "actions-disabled", title: "Actions disabled", note: "all tabs stay visible while task actions are unavailable", render: () => <DeliveryPanel status="running" initialTab="actions" runs={[]} /> },
      { id: "skip-check", title: "Skip check & accept", note: "check only escape hatch", render: () => <DeliveryPanel status="delivery_review" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "skip-menu-merge", title: "Skip check & merge options", note: "both check and merge configured", render: () => <DeliveryPanel status="delivery_review" review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "skip-menu-open", title: "Skip escape menu open", note: "menu open with both options", render: () => <DeliveryPanel status="delivery_review" openEscapeMenu review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "confirm-skip-merge", title: "Confirm skip check & merge", note: "confirmation step for escape hatch A", render: () => <DeliveryPanel status="delivery_review" escapeConfirming="skip_check_merge" review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "confirm-accept-no-merge", title: "Confirm accept without merging", note: "confirmation step for escape hatch B", render: () => <DeliveryPanel status="delivery_review" escapeConfirming="accept_without_merge" review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "merge-only-escape", title: "Accept without merging", note: "merge only, no check to skip", render: () => <DeliveryPanel status="delivery_review" review={makeReview(mergeOnlyCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "skip-progress", title: "Skip accepting", note: "no stop", render: () => <DeliveryPanel status="delivery_review" accepting skipping review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
      { id: "accepted-skipped", title: "Accepted · skipped", note: "record not a 0s pass", render: () => <DeliveryPanel status="accepted" review={makeReview(skippedCheck, { changedFiles: changedFiles.slice(0, 3) })} /> },
      {
        id: "check-running",
        title: "Check running",
        note: "live output + stop",
        render: () => (
          <DeliveryPanel
            status="delivery_review"
            accepting
            review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
            live={{ command: "pnpm test", timeoutMs: 120_000, startedAt: Date.now() - 74_000, output: "> ctx@0.1.0 test\n> node --test\n\n▶ core\n  ✔ validates context (4.2ms)\n  ✔ pins claims (1.1ms)\n…" }}
          />
        ),
      },
      { id: "context-impacts", title: "Context impacts", note: "blocking claim", render: () => <DeliveryPanel status="delivery_review" review={impactReview} /> },
      { id: "context-and-check", title: "Context + check", note: "blocking Context + configured check", render: () => <DeliveryPanel status="delivery_review" review={combinedReview} /> },
      { id: "accepted", title: "Accepted", note: "task complete", render: () => <DeliveryPanel status="accepted" review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })} runInsights={{ "run-1": makeInsight("run-1", 52_000, 258_000, "accepted") }} /> },
      {
        id: "failed-attempts",
        title: "Failed runs",
        note: "retry / abandon",
        render: () => (
          <DeliveryPanel
            status="delivery_review"
            review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })}
            focusedRunId="run-2"
            runs={[
              makeRun(1, "failed", {
                issue: "Provider request failed: rate limited.",
                runtimeTarget: { ...runtimeTarget, model: { providerId: "xai", modelId: "grok-4.6" }, reasoningEffort: "xhigh" },
                effectiveAccessMode: "ask",
              }),
              makeRun(2, "failed", {
                issue: "The Agent stopped responding for 5 minutes.",
                runtimeTarget: { ...runtimeTarget, runtimeId: "pi", model: { providerId: "kimi-coding", modelId: "k3-256k" }, reasoningEffort: "medium" },
                effectiveAccessMode: "auto",
              }),
              makeRun(3, "completed"),
            ]}
            runInsights={{
              "run-1": makeInsight("run-1", 48_200, 256_000, "grok"),
              "run-2": makeInsight("run-2", 91_400, 256_000, "k3"),
              "run-3": makeInsight("run-3", 112_800, 200_000, "gpt"),
            }}
          />
        ),
      },
      { id: "check-failed-narrow", title: "Check failed · narrow", note: "340px", width: 340, render: () => <DeliveryPanel status="delivery_review" review={failedReview} /> },
    ],
  },
  {
    id: "acceptance-toast",
    title: "Notifications",
    component: "NotificationToast",
    files: ["Notification.tsx"],
    fixtures: [
      {
        id: "check-failed",
        title: "Check failed",
        note: "other task",
        frame: "toast",
        render: () => (
          <div className="notification-center">
            <NotificationToast
              tone="danger"
              label="Acceptance check failed"
              title="Improve acceptance-fail notifications with task + actions"
              message="Check command exited 1."
              onDismiss={noop}
              actions={<>
                <button className="button-secondary" type="button" onClick={noop}>Open task</button>
                <button className="button-primary" type="button" onClick={noop}><MessagesSquare size={13} />Send to Agent</button>
              </>}
            />
          </div>
        ),
      },
      {
        id: "blocker",
        title: "Delivery blocked",
        note: "fingerprint",
        frame: "toast",
        render: () => (
          <div className="notification-center">
            <NotificationToast
              tone="danger"
              label="Delivery wasn't accepted"
              title="Ship context review"
              message="Worktree changed after the last delivery review. Run delivery review again."
              onDismiss={noop}
              actions={<>
                <button className="button-secondary" type="button" onClick={noop}>Open task</button>
                <button className="button-primary" type="button" onClick={noop}><MessagesSquare size={13} />Send to Agent</button>
              </>}
            />
          </div>
        ),
      },
      {
        id: "sending",
        title: "Sending",
        note: "Send to Agent in flight",
        frame: "toast",
        render: () => (
          <div className="notification-center">
            <NotificationToast
              tone="danger"
              label="Acceptance check failed"
              title="Improve acceptance-fail notifications with task + actions"
              message="Check command exited 1."
              onDismiss={noop}
              actions={<>
                <button className="button-secondary" type="button" onClick={noop}>Open task</button>
                <button className="button-primary" type="button" disabled onClick={noop}><MessagesSquare size={13} />Send to Agent</button>
              </>}
            />
          </div>
        ),
      },
      {
        id: "agent-question",
        title: "Agent question",
        note: "preview with Open task action",
        frame: "toast",
        render: () => (
          <div className="notification-center">
            <NotificationToast
              tone="info"
              icon="question"
              label="Agent question"
              title="Database schema migration"
              message="Should we create a dedicated reminders module?"
              onDismiss={noop}
              actions={<button className="button-primary" type="button" onClick={noop}>Open task</button>}
            />
          </div>
        ),
      },
      {
        id: "notice-toast",
        title: "Notice toast",
        note: "auto-dismissing message",
        frame: "toast",
        render: () => (
          <div className="notification-center">
            <NotificationToast
              message="Saved product.deterministic-core."
              onDismiss={noop}
            />
          </div>
        ),
      },
    ],
  },
  {
    id: "run-history",
    title: "Run history",
    component: "AgentControlPanel",
    files: ["WorkflowRail.tsx"],
    fixtures: [
      {
        id: "live-context",
        title: "Live context",
        note: "current occupancy",
        render: () => (
          <DeliveryPanel
            status="running"
            runs={[makeRun(1, "running", {
              runtimeTarget: { runtimeId: "pi", profileId: null, model: { providerId: "xai", modelId: "grok-4.6" }, reasoningEffort: "xhigh" },
              effectiveAccessMode: "full",
              startedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
              completedAt: null,
            })]}
            liveSessions={[{ taskId: "task-fixture", runId: "run-1", lane: "main" }]}
            runInsights={{ "run-1": makeInsight("run-1", 107_088, 256_000, "grok-live") }}
          />
        ),
      },
      {
        id: "previous-models",
        title: "Previous models",
        note: "model / access / context",
        render: () => (
          <DeliveryPanel
            status="needs_attention"
            focusedRunId="run-3"
            runs={[
              makeRun(1, "completed", {
                runtimeTarget: { runtimeId: "pi", profileId: null, model: { providerId: "kimi-coding", modelId: "k3-256k" }, reasoningEffort: "medium" },
                effectiveAccessMode: "ask",
              }),
              makeRun(2, "stopped", {
                runtimeTarget: { runtimeId: "codex", profileId: null, model: { providerId: "tokenapi", modelId: "gpt-5.5" }, reasoningEffort: "high" },
                effectiveAccessMode: "auto",
              }),
              makeRun(3, "running", {
                runtimeTarget: { runtimeId: "pi", profileId: null, model: { providerId: "xai", modelId: "grok-4.6" }, reasoningEffort: "xhigh" },
                effectiveAccessMode: "full",
                startedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
                completedAt: null,
              }),
            ]}
            liveSessions={[{ taskId: "task-fixture", runId: "run-3", lane: "main" }]}
            runInsights={{
              "run-1": makeInsight("run-1", 41_200, 256_000, "k3"),
              "run-2": makeInsight("run-2", 118_239, 258_400, "gpt"),
              "run-3": makeInsight("run-3", 186_400, 256_000, "grok"),
            }}
          />
        ),
      },
      {
        id: "side-chats",
        title: "Side chats",
        note: "rows under run history",
        render: () => <SideChatHistoryFixture />,
      },
      {
        id: "todo-delete-task",
        title: "Delete todo task",
        note: "unstarted task shows Delete this task in Agent actions",
        render: () => <DeliveryPanel status="ready_to_run" runs={[]} />,
      },
      {
        id: "todo-delete-confirm",
        title: "Delete todo confirm",
        note: "two-step confirmation before deleting the task and worktree",
        render: () => <DeliveryPanel status="ready_to_run" runs={[]} deleteConfirming />,
      },
    ],
  },
  {
    id: "handoff",
    title: "Handoff transfer",
    component: "HandoffProgress",
    files: ["Conversation.tsx", "App.tsx", "run-service.ts"],
    fixtures: [
      { id: "capturing", title: "Capturing", note: "stage and elapsed time", render: () => <HandoffProgressPanel phase="capturing" message="Checking the current worktree snapshot…" /> },
      { id: "failed", title: "Failed", note: "safe recovery message", render: () => <HandoffProgressPanel phase="failed" message="Handoff stopped: the worktree changed during capture." /> },
      { id: "completed", title: "Completed", note: "ready for successor task", render: () => <HandoffProgressPanel phase="completed" message="Handoff ready. Opening the new task…" /> },
    ],
  },
  {
    id: "side-chat",
    title: "Side chat",
    component: "SideChatDrawer",
    files: ["SideChatDrawer.tsx"],
    fixtures: [
      { id: "ready", title: "Ready", note: "long thread sticks to bottom", frame: "side-chat", render: () => <SideChatPanel status="idle" /> },
      { id: "responding", title: "Responding", note: "composer stays open to queue a follow-up", frame: "side-chat", render: () => <SideChatPanel status="running" /> },
      { id: "resume", title: "Resume", note: "session ended, next message continues", frame: "side-chat", render: () => <SideChatPanel status="stopped" live={false} /> },
      { id: "stale", title: "Stale", note: "worktree changed", frame: "side-chat", render: () => <SideChatPanel status="stale" live={false} /> },
      {
        id: "launching",
        title: "Starting",
        note: "opening a new chat",
        frame: "side-chat",
        render: () => <SideChatLaunchingDrawer agentName="Reviewer" agent={reviewer} message="长视频 process 崩了之后的行为现在到底符不符合 PRODUCT.md？" onClose={noop} />,
      },
    ],
  },
  {
    id: "thread",
    title: "Conversation thread",
    component: "TaskThread",
    files: ["App.tsx", "Conversation.tsx"],
    fixtures: [
      {
        id: "idle-start",
        title: "Idle task start notice",
        note: "never-started task: user bubble followed by a todo status dot + Not started yet + compact Start button",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Idle task start notice">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
            </div>
            <TaskStartNotice startMode="manual" runtimeName="Claude" onStartTask={noop} onDeleteTask={noop} onUpdateSchedule={noopAsyncVoid} />
          </section>
        ),
      },
      {
        id: "history-loading",
        title: "Conversation history loading",
        note: "the initial task stays visible while persisted replies are restored",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Conversation history loading">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
            </div>
            <p className="thread-history-loading" role="status">
              <LoaderCircle className="spin" size={14} aria-hidden="true" />
              Loading conversation history…
            </p>
          </section>
        ),
      },
      {
        id: "history-loading-dark",
        title: "Conversation history loading · dark",
        note: "history feedback uses the same quiet semantic colors in dark theme",
        width: 720,
        theme: "dark",
        render: () => (
          <section className="thread" aria-label="Conversation history loading in dark theme">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
            </div>
            <p className="thread-history-loading" role="status">
              <LoaderCircle className="spin" size={14} aria-hidden="true" />
              Loading conversation history…
            </p>
          </section>
        ),
      },
      {
        id: "manager-intervention",
        title: "Manager intervention",
        note: "not a user bubble; labeled Manager",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Manager intervention">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Ship the sidebar refresh.</p></ThreadMessage>
            </div>
            <ThreadMessage role="assistant"><p>Working through the layout now.</p></ThreadMessage>
            <ManagerInterventionNotice
              message="Stop the visual restyle. Keep the current tokens and finish the data path only."
              reason="Owner drifted into unrelated UI polish."
            />
          </section>
        ),
      },
      {
        id: "idle-start-scheduled",
        title: "Idle scheduled task start notice",
        note: "never-started scheduled task: user bubble followed by an idle status dot + Scheduled for time + compact Start now button",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Idle scheduled task start notice">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Run the nightly test suite and send the summary.</p></ThreadMessage>
            </div>
            <TaskStartNotice
              startMode="scheduled"
              scheduledAt={new Date(Date.now() + 90 * 60_000).toISOString()}
              runtimeName="Claude"
              onStartTask={noop}
              onDeleteTask={noop}
              onUpdateSchedule={noopAsyncVoid}
            />
          </section>
        ),
      },
      {
        id: "idle-start-schedule-edit",
        title: "Edit scheduled task time",
        note: "inline schedule editor with a path back to a manual Todo",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Edit scheduled task time">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Run the nightly test suite and send the summary.</p></ThreadMessage>
            </div>
            <TaskStartNotice
              startMode="scheduled"
              scheduledAt={new Date(Date.now() + 90 * 60_000).toISOString()}
              runtimeName="Claude"
              editing
              onStartTask={noop}
              onDeleteTask={noop}
              onUpdateSchedule={noopAsyncVoid}
            />
          </section>
        ),
      },
      {
        id: "idle-start-schedule-edit-dark",
        title: "Edit scheduled task time · dark",
        note: "schedule editor uses the same semantic surfaces in dark theme",
        width: 720,
        theme: "dark",
        render: () => (
          <section className="thread" aria-label="Edit scheduled task time in dark theme">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Run the nightly test suite and send the summary.</p></ThreadMessage>
            </div>
            <TaskStartNotice
              startMode="scheduled"
              scheduledAt={new Date(Date.now() + 90 * 60_000).toISOString()}
              runtimeName="Claude"
              editing
              onStartTask={noop}
              onDeleteTask={noop}
              onUpdateSchedule={noopAsyncVoid}
            />
          </section>
        ),
      },
      {
        id: "idle-start-confirm",
        title: "Idle task delete confirm",
        note: "two-step inline confirmation for deleting an unstarted task",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Idle task delete confirm">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
            </div>
            <TaskStartNotice runtimeName="Claude" onStartTask={noop} onDeleteTask={noop} confirming />
          </section>
        ),
      },
      {
        id: "delivered-check",
        title: "Delivered check",
        note: "small tick under the user bubble",
        width: 420,
        render: () => (
          <section className="thread" aria-label="Delivered check">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>好，开始实现</p></ThreadMessage>
              <FollowupDelivered />
            </div>
          </section>
        ),
      },
      {
        id: "user-markdown-check-feedback",
        title: "User markdown: check feedback",
        note: "auto-sent acceptance-check failure message renders as markdown in the user bubble",
        width: 720,
        render: () => (
          <section className="thread" aria-label="User markdown check feedback">
            <div className="user-message-group">
              <ThreadMessage role="user">
                <MarkdownMessage text={deliveryCheckFeedback({
                  command: "pnpm install && ./scripts/accept-check-fast.sh",
                  exitCode: 1,
                  stdout: "✔ task timeline does not duplicate the same record from live and hydration\n✔ task timeline grows streamed text when the same record is rewritten",
                  stderr: "ELIFECYCLE Command failed with exit code 1.",
                  durationMs: 412_000,
                  startedAt: "2026-09-04T09:00:00.000Z",
                  completedAt: "2026-09-04T09:06:52.000Z",
                  timedOut: false,
                  ran: true,
                })} />
              </ThreadMessage>
              <FollowupDelivered />
            </div>
          </section>
        ),
      },
      {
        id: "user-markdown-truncated-log",
        title: "User markdown: truncated log pointer",
        note: "long check output points at read_check_log",
        width: 720,
        render: () => (
          <section className="thread" aria-label="User markdown truncated log">
            <div className="user-message-group">
              <ThreadMessage role="user">
                <MarkdownMessage text={deliveryCheckFeedback({
                  command: "pnpm run test:desktop",
                  exitCode: 1,
                  stdout: `${"passing test output line\n".repeat(60)}FAIL at desktop/renderer/src/App.static.test.ts:527`,
                  stderr: "",
                  durationMs: 96_000,
                  startedAt: "2026-09-04T09:10:00.000Z",
                  completedAt: "2026-09-04T09:11:36.000Z",
                  timedOut: false,
                  ran: true,
                  logBytes: 80_000,
                  logLines: 1_961,
                })} />
              </ThreadMessage>
              <FollowupDelivered />
            </div>
          </section>
        ),
      },
      {
        id: "markdown-table",
        title: "Markdown table",
        note: "GFM pipe tables render as a real table, not raw pipes; hover the assistant avatar for its model",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Markdown table">
            <div className="user-message-group">
              <ThreadMessage role="user">
                <MarkdownMessage text={"Need a compact grid.\n\n| check | result |\n|:--- | ---:|\n| typecheck | pass |\n| fixtures | **yes** |"} />
              </ThreadMessage>
            </div>
            <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownTableCopy}>
              <MarkdownMessage text={markdownTableCopy} />
            </ThreadMessage>
          </section>
        ),
      },
      {
        id: "markdown-code-block",
        title: "Markdown code block",
        note: "fenced code blocks render with a top header, language tag, and copy button",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Markdown code block">
            <div className="user-message-group">
              <ThreadMessage role="user">
                <MarkdownMessage text={"帮我整理一份 release notes 发版公告，这是之前的草稿：\n\n```\nv0.2.0-rc.9: fix some bugs\n```"} />
              </ThreadMessage>
            </div>
            <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownCodeCopy}>
              <MarkdownMessage text={markdownCodeCopy} />
            </ThreadMessage>
          </section>
        ),
      },
      {
        id: "markdown-code-block-dark",
        title: "Markdown code block · dark",
        note: "user bubble, inline code, fenced code, and syntax roles",
        width: 720,
        theme: "dark",
        render: () => (
          <section className="thread" aria-label="Markdown code block in dark theme">
            <div className="user-message-group">
              <ThreadMessage role="user">
                <MarkdownMessage text={"帮我整理一份 release notes 发版公告，这是之前的草稿：\n\n```\nv0.2.0-rc.9: fix some bugs\n```"} />
              </ThreadMessage>
            </div>
            <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownCodeCopy}>
              <MarkdownMessage text={markdownCodeCopy} />
            </ThreadMessage>
          </section>
        ),
      },
      {
        id: "side-source",
        title: "Forwarded side chat",
        note: "compact source chip under the user bubble",
        width: 720,
        render: () => <SideChatSourceFixture />,
      },
      {
        id: "direct-source",
        title: "Forwarded direct reply",
        note: "compact source chip under the user bubble",
        width: 720,
        render: () => <DirectForwardSourceFixture />,
      },
      {
        id: "provider-reconnect",
        title: "Provider reconnect",
        note: "countdown chip",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Provider reconnect">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Fix the flaky test.</p></ThreadMessage>
            </div>
            <ReconnectNotice
              message="Provider connection lost. Reconnecting in 5s (attempt 1/3)… (unexpected status 503 Service Unavailable: 无可用渠道 (distributor))"
              occurredAt={new Date().toISOString()}
              runId="run-1"
              runtimeTarget={runtimeTarget}
            />
          </section>
        ),
      },
      {
        id: "provider-reconnect-runtime",
        title: "Provider reconnect, runtime retry",
        note: "no countdown",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Provider reconnect runtime">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Fix the flaky test.</p></ThreadMessage>
            </div>
            <ReconnectNotice
              message="Provider connection lost. Reconnecting the provider channel — Reconnecting... 1/5 stream disconnected before completion: stream closed before response.completed…"
              occurredAt={now}
              runId="run-1"
              runtimeTarget={{ ...runtimeTarget, runtimeId: "pi", model: { providerId: "xai", modelId: "grok-4.6" } }}
            />
          </section>
        ),
      },
      {
        id: "provider-reconnect-error",
        title: "Provider reconnect, error superseded",
        note: "error warning replaces reconnect notice",
        width: 720,
        render: () => (
          <section className="thread" aria-label="Provider reconnect error">
            <div className="user-message-group">
              <ThreadMessage role="user"><p>Fix the flaky test.</p></ThreadMessage>
            </div>
            <ThreadMessage role="system" icon="warning">
              <p>Connection error.</p>
            </ThreadMessage>
          </section>
        ),
      },
      {
        id: "agent-text",
        title: "Agent text preview",
        note: "filename, copy action, caption, monospace body",
        width: 420,
        render: () => (
          <section className="thread" aria-label="Agent text preview">
            <ThreadMessage role="assistant">
              <AgentSharedText
                name="notes.md"
                content={"# Hello\n\nUse show_text for worktree files the human should see."}
                caption="README excerpt"
                truncated={false}
              />
            </ThreadMessage>
          </section>
        ),
      },
      {
        id: "agent-text-truncated",
        title: "Agent text preview, truncated",
        note: "long file marks truncated, copy action",
        width: 420,
        render: () => (
          <section className="thread" aria-label="Agent text preview truncated">
            <ThreadMessage role="assistant">
              <AgentSharedText
                name="accept-check.log"
                content={`${"passing test output line\n".repeat(24)}FAIL desktop/renderer/src/App.static.test.ts`}
                caption={null}
                truncated
              />
            </ThreadMessage>
          </section>
        ),
      },
      {
        id: "tool-running-force-end",
        title: "Running tool: cancellation scope",
        note: "runtime tools disclose turn interruption; ctx-hosted tools disclose precise cancellation",
        width: 720,
        render: () => <ToolRunningForceEndFixture />,
      },
      {
        id: "tools-compact",
        title: "Compact tool stack",
        note: "completed tool call logs in a tight compact stack",
        width: 720,
        render: () => <ToolStackCompactFixture />,
      },
      {
        id: "tools-compact-dark",
        title: "Compact tool stack · dark",
        note: "completed tool call logs in a tight compact stack, dark theme",
        width: 720,
        render: () => <ToolStackCompactFixture dark />,
      },
      {
        id: "command-compact",
        title: "Command output · compact",
        note: "long command output folds to the last meaningful line with a line count and duration",
        width: 720,
        render: () => <ToolCommandCompactFixture />,
      },
    ],
  },
  {
    id: "squad-member",
    title: "Squad member card",
    component: "SquadMemberCard",
    files: ["SquadMemberCard.tsx", "Conversation.tsx"],
    fixtures: [
      {
        id: "working-long-goal",
        title: "Working, long goal",
        note: "header clamps; full brief in the body",
        width: 720,
        render: () => <SquadMemberCardPanel status="running" live />,
      },
      {
        id: "collapsed-long-goal",
        title: "Collapsed, long goal",
        note: "one-line ellipsis, no title-case wall",
        width: 720,
        render: () => <SquadMemberCardPanel status="completed" />,
      },
      {
        id: "assign-tool",
        title: "Assign tool",
        note: "subject is a short goal slice",
        width: 720,
        render: () => (
          <ToolEvent
            tool="assign_agent_work"
            title={null}
            status="completed"
            detail={`Input\n${JSON.stringify({ agentId: "agent-forge", goal: longSquadGoal, successCriteria: "Reuse status is Reuse or Rebuild, never Pending." }, null, 2)}\n\nOutput\nQueued Forge (builder). Writable members start after this turn and run one at a time. You will receive their inspectable result; it is not accepted Context. Goal truncated from 2841 to 2000 characters; rewrite if the cut lost the slice.`}
          />
        ),
      },
      {
        id: "direct-working",
        title: "Direct @ card, working",
        note: "user's @ message in the body; flat follow-up row at the bottom",
        width: 720,
        render: () => <DirectMentionCardPanel status="running" live />,
      },
      {
        id: "direct-invited-by-owner",
        title: "Direct @ card, invited by owner",
        note: "header meta names the inviter before the first reply",
        width: 720,
        render: () => <DirectMentionCardPanel status="pending" invitedBy="Generalist" />,
      },
      {
        id: "direct-returned",
        title: "Direct @ card, returned",
        note: "success tone with the follow-up row ready",
        width: 720,
        render: () => <DirectMentionCardPanel status="idle" defaultOpen />,
      },
      {
        id: "direct-sent",
        title: "Direct @ card, sent to owner",
        note: "quiet button transitions to Sent to {owner} once forwarded",
        width: 720,
        render: () => <DirectMentionCardPanel status="idle" defaultOpen sent />,
      },
      {
        id: "pair-card-watching",
        title: "Pair card, watching",
        note: "read-only observer, Watching state with boundary copy",
        width: 720,
        render: () => <PairCardPanel status="idle" live nails={[]} />,
      },
      {
        id: "pair-card-notes",
        title: "Pair card, watching with notes",
        note: "shows the watcher's own narration when it has not raised a question",
        width: 720,
        render: () => <PairCardPanel status="idle" live nails={[]} notes="Read the diff and the updated tests. Nothing worth interrupting the main Agent for yet." />,
      },
      {
        id: "pair-card-nails",
        title: "Pair card with Asked/Answered nails",
        note: "renders Asked and Answered question nails with muted answer excerpts",
        width: 720,
        render: () => <PairCardPanel status="idle" live notes="Lane allow-list and loop-latch test both read clean; one compat question below." />,
      },
      {
        id: "pair-card-discussing",
        title: "Pair card, discussing with owner",
        note: "main agent is answering pair question; header shows Discussing with owner",
        width: 720,
        render: () => <PairCardPanel status="idle" live isMainAnswering />,
      },
      {
        id: "assignment-result",
        title: "Assignment result",
        note: "markdown delivery card with the member's own mark",
        width: 720,
        render: () => <SquadAssignmentResult message={squadAssignmentResultMessage} member={forge} model="gpt-5.2" />,
      },
      {
        id: "assignment-result-open",
        title: "Assignment result, open",
        note: "expanded delivery card with full goal brief and summary",
        width: 720,
        render: () => <SquadAssignmentResult message={squadAssignmentResultMessage} member={forge} model="gpt-5.2" defaultOpen />,
      },
      {
        id: "leader-and-result",
        title: "Leader and result",
        note: "colored leader bot vs the member's own mark",
        width: 720,
        render: () => <SquadThreadFixture />,
      },
    ],
  },
  {
    id: "question",
    title: "Question prompt",
    component: "QuestionPrompt",
    files: ["Conversation.tsx"],
    fixtures: [
      {
        id: "options",
        title: "Single choice",
        note: "pick one option",
        width: 520,
        render: () => (
          <QuestionPrompt
            request={{
              requestId: "q-fixture-1",
              sessionId: "s-fixture",
              questions: [
                {
                  id: "scope",
                  header: "Scope",
                  question: "Which part of the onboarding flow should I change?",
                  options: [
                    { label: "Welcome screen", description: "Copy and layout of the first-run dialog" },
                    { label: "Project picker", description: "Recent projects list and pinning" },
                    { label: "Both", description: "Keep the two screens consistent" },
                  ],
                },
              ],
            }}
            busy={false}
            onSubmit={noop}
          />
        ),
      },
      {
        id: "multi-custom",
        title: "Multi choice + other",
        note: "checkboxes with a custom answer",
        width: 520,
        render: () => (
          <QuestionPrompt
            request={{
              requestId: "q-fixture-2",
              sessionId: "s-fixture",
              questions: [
                {
                  id: "channels",
                  header: "Channels",
                  question: "Where should the release notes go?",
                  multiple: true,
                  custom: true,
                  options: [
                    { label: "CHANGELOG.md", description: "Append under Unreleased" },
                    { label: "GitHub Release", description: "Draft notes on the tag" },
                  ],
                },
              ],
            }}
            busy={false}
            onSubmit={noop}
          />
        ),
      },
      {
        id: "freeform",
        title: "Free-form answer",
        note: "text input, no options",
        width: 520,
        render: () => (
          <QuestionPrompt
            request={{
              requestId: "q-fixture-3",
              sessionId: "s-fixture",
              questions: [
                { id: "name", header: "Naming", question: "What should the new command be called?", options: [] },
              ],
            }}
            busy={false}
            onSubmit={noop}
          />
        ),
      },
    ],
  },
  {
    id: "composer",
    title: "Composer",
    component: "Composer",
    files: ["Composer.tsx"],
    fixtures: [
      {
        id: "new-task", title: "New task · all controls", width: 900, frame: "composer",
        render: () => <ComposerPanel startNow accessMode="auto" canStop={false} placeholder="Do anything" />,
      },
      {
        id: "new-task-dark", title: "New task · dark", width: 900, frame: "composer", theme: "dark",
        render: () => <ComposerPanel startNow accessMode="auto" canStop={false} placeholder="Do anything" />,
      },
      {
        id: "new-task-narrow", title: "New task · narrow and long owner", width: 360, frame: "composer",
        render: () => <ComposerPanel startNow accessMode="auto" canStop={false} agents={[{ ...generalist, name: "UI 主理人 · Product design engineer with a long name" }]} />,
      },
      {
        id: "new-task-medium", title: "New task · compact toolbar boundary", width: 500, frame: "composer",
        render: () => <ComposerPanel startNow accessMode="auto" canStop={false} />,
      },
      {
        id: "new-task-locked-dark", title: "New task · locked controls", width: 500, frame: "composer", theme: "dark",
        render: () => <ComposerPanel startNow accessMode="auto" canStop={false} disabled accessDisabled agentDisabled runtimeDisabled />,
      },
      {
        id: "access-menu", title: "Approval menu", width: 900, frame: "composer",
        render: () => <div style={{ paddingTop: 280 }}><ComposerPanel startNow accessMode="auto" accessMenuOpen canStop={false} /></div>,
      },
      {
        id: "access-menu-dark", title: "Approval menu · dark", width: 900, frame: "composer", theme: "dark",
        render: () => <div style={{ paddingTop: 280 }}><ComposerPanel startNow accessMode="auto" accessMenuOpen canStop={false} /></div>,
      },
      {
        id: "access-menu-narrow", title: "Approval menu · narrow", width: 360, frame: "composer",
        render: () => <div style={{ paddingTop: 340 }}><ComposerPanel startNow accessMode="auto" accessMenuOpen canStop={false} /></div>,
      },
      {
        id: "start-menu", title: "Start menu", width: 900, frame: "composer",
        render: () => <div style={{ paddingTop: 200 }}><ComposerPanel startNow startMenuOpen canStop={false} /></div>,
      },
      {
        id: "schedule-menu-narrow", title: "Scheduled start · narrow", width: 360, frame: "composer",
        render: () => <div style={{ paddingTop: 360 }}><ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2027-01-12T18:00" startMenuOpen canStop={false} /></div>,
      },
      {
        id: "schedule-menu-dark", title: "Scheduled start · dark", width: 560, frame: "composer", theme: "dark",
        render: () => <div style={{ paddingTop: 360 }}><ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2027-01-12T18:00" startMenuOpen canStop={false} /></div>,
      },
      {
        id: "owner-menu-narrow-dark", title: "Owner menu · narrow and long names", width: 360, frame: "composer", theme: "dark",
        render: () => <div className="composer-owner-menu-fixture"><ComposerPanel startNow agentMenuOpen agents={[{ ...forge, name: "设计师 · Designer with a very long display name" }, generalist, reviewer]} owner={{ type: "agent", id: forge.id }} squads={[deliverySquad]} /></div>,
      },
      {
        id: "runtime-menu-narrow-dark", title: "Runtime menu · narrow and loading", width: 360, frame: "composer", theme: "dark",
        render: () => <div style={{ paddingTop: 300 }}><ComposerPanel startNow runtimeInherited runtimeMenuOpen runtimeDefault runtimeModelState="loading" /></div>,
      },
      {
        id: "runtime-menu-error", title: "Runtime menu · catalog error", width: 560, frame: "composer",
        render: () => <div style={{ paddingTop: 320 }}><ComposerPanel runtimeMenuOpen runtimeModelState="error" /></div>,
      },
      {
        id: "idle",
        title: "Idle",
        note: "plus attaches files",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel />,
      },
      {
        id: "idle-dark",
        title: "Idle · dark",
        note: "raised composer, controls, placeholder, and focus surfaces",
        width: 520,
        frame: "composer",
        theme: "dark",
        render: () => <ComposerPanel />,
      },
      {
        id: "context-long", title: "Long project and branch", width: 900, frame: "composer",
        render: () => <ComposerPanel projectName="ctx-desktop-with-a-long-project-name" branch="ctx/spacing-token-consistency-with-a-long-branch-name" diffSummary={diffSummaryDirty} />,
      },
      {
        id: "context-long-narrow", title: "Long context · narrow", width: 360, frame: "composer",
        render: () => <ComposerPanel projectName="ctx-desktop-with-a-long-project-name" branch="ctx/spacing-token-consistency-with-a-long-branch-name" diffSummary={diffSummaryDirty} />,
      },
      {
        id: "context-long-narrow-dark", title: "Long context · narrow · dark", width: 360, frame: "composer", theme: "dark",
        render: () => <ComposerPanel projectName="ctx-desktop-with-a-long-project-name" branch="ctx/spacing-token-consistency-with-a-long-branch-name" diffSummary={diffSummaryDirty} />,
      },
      {
        id: "multiline",
        title: "Multiline draft",
        note: "textarea grows so every line stays visible",
        width: 720,
        frame: "composer",
        render: () => (
          <ComposerPanel
            value={"composer组件打字多行的话好像有点难受\n你看看\n是不是这么个事"}
          />
        ),
      },
      {
        id: "todo",
        title: "Queued as Todo",
        note: "Start now / Todo picker keeps the task on the board",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel startNow={false} />,
      },
      {
        id: "todo-scheduled",
        title: "Scheduled Todo",
        note: "Todo can run once at a chosen local time",
        width: 560,
        frame: "composer",
        render: () => <ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2026-09-12T18:00" />,
      },
      {
        id: "todo-scheduled-narrow",
        title: "Scheduled Todo · narrow",
        note: "owner and runtime remain readable below the 460px container breakpoint",
        width: 440,
        frame: "composer",
        render: () => <ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2026-09-12T18:00" />,
      },
      {
        id: "multiline-image",
        title: "Multiline with image",
        note: "attachment plus a three-line draft",
        width: 720,
        frame: "composer",
        render: () => (
          <ComposerPanel
            value={"我觉得这个轮询代价好像挺大的。不需要这么实时吧？\n再说一行\n和第三行"}
            imageAttachments={[{
              id: "img-1",
              name: "shot.png",
              previewUrl: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'><rect width='80' height='80' fill='%23f3f3f4'/><text x='12' y='46' font-size='14' fill='%23888'>shot</text></svg>",
            }]}
          />
        ),
      },
      {
        id: "diff-committed",
        title: "Committed worktree",
        note: "green node, all changes committed",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel diffSummary={diffSummaryCommitted} />,
      },
      {
        id: "diff-dirty",
        title: "Dirty worktree",
        note: "+ / − counts",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel diffSummary={diffSummaryDirty} />,
      },
      {
        id: "diff-untracked",
        title: "Untracked files",
        note: "yellow count, hover explains",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel diffSummary={diffSummaryUntracked} />,
      },
      {
        id: "diff-mixed",
        title: "Diff and untracked",
        note: "the glanceable leftover state",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel diffSummary={diffSummaryMixed} />,
      },
      {
        id: "diff-frozen",
        title: "Recorded task changes",
        note: "after accept / worktree gone",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel diffSummary={diffSummaryFrozen} />,
      },
      {
        id: "files",
        title: "File attachments",
        note: "markdown and a script",
        width: 520,
        frame: "composer",
        render: () => (
          <ComposerPanel
            fileAttachments={[
              { id: "f1", name: "notes.md", text: "# Notes" },
              { id: "f2", name: "setup.sh", text: "echo hi" },
            ]}
          />
        ),
      },
      {
        id: "queued-followup",
        title: "Queued follow-up",
        note: "long message keeps Steer in view",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel queuedFollowups={[queuedFollowupLong]} />,
      },
      {
        id: "two-queued",
        title: "Two queued follow-ups",
        note: "narrow 360px",
        width: 360,
        frame: "composer",
        render: () => (
          <ComposerPanel
            queuedFollowups={[
              queuedFollowupLong,
              { messageId: "queued-2", message: "第二条排队消息也要能看到 Steer，不能把按钮顶出画面。", attachments: [] },
            ]}
          />
        ),
      },
      {
        id: "squad-selected",
        title: "Squad selected",
        note: "runtime picker is hidden",
        width: 560,
        frame: "composer",
        render: () => (
          <ComposerPanel
            agents={composerRosterAgents}
            owner={{ type: "squad", id: deliverySquad.id }}
            squads={[deliverySquad]}
          />
        ),
      },
      {
        id: "mention-menu",
        title: "@ mention menu",
        note: "typing @qa filters the roster; every option is a read-only direct reply",
        width: 560,
        frame: "composer",
        render: () => (
          <ComposerPanel
            value={"标题栏这一版先别动，我想先问下 @q"}
            agents={composerRosterAgents}
            owner={{ type: "agent", id: generalist.id }}
            mentionCandidates={composerRosterAgents.filter((agent) => agent.id !== generalist.id)}
          />
        ),
      },
      {
        id: "mention-menu-avatars",
        title: "@ menu · avatars and long names",
        note: "custom image, default glyph, constrained width and scrollable roster",
        width: 560,
        theme: "light",
        frame: "composer",
        render: () => (
          <ComposerPanel
            value="@"
            agents={composerRosterAgents}
            owner={{ type: "agent", id: generalist.id }}
            mentionCandidates={[
              { ...forge, name: "设计师 · Designer with a very long display name", previewUrl: forge.previewUrl!.replace("<svg ", "<svg viewBox='0 0 64 64' ").replace("width='64' height='64'", "width='1024' height='1024'") } as FixtureAgent,
              ...composerRosterAgents.filter((agent) => agent.id !== generalist.id && agent.id !== forge.id),
            ]}
          />
        ),
      },
      {
        id: "mention-menu-avatars-dark",
        title: "@ menu · avatars and long names",
        note: "custom image, default glyph, constrained width and scrollable roster",
        width: 360,
        theme: "dark",
        frame: "composer",
        render: () => (
          <ComposerPanel
            value="@"
            agents={composerRosterAgents}
            owner={{ type: "agent", id: generalist.id }}
            mentionCandidates={[
              { ...forge, name: "设计师 · Designer with a very long display name", previewUrl: forge.previewUrl!.replace("<svg ", "<svg viewBox='0 0 64 64' ").replace("width='64' height='64'", "width='1024' height='1024'") } as FixtureAgent,
              ...composerRosterAgents.filter((agent) => agent.id !== generalist.id && agent.id !== forge.id),
            ]}
          />
        ),
      },
      {
        id: "mention-model",
        title: "@ model confirmation",
        width: 560,
        frame: "composer",
        render: () => <div style={{ paddingTop: 180 }}><ComposerPanel value="@" mentionModelOpen mentionCandidates={[forge]} /></div>,
      },
      {
        id: "mention-model-dark",
        title: "@ model confirmation dark",
        width: 360,
        theme: "dark",
        frame: "composer",
        render: () => <div style={{ paddingTop: 180 }}><ComposerPanel value="@" mentionModelOpen mentionCandidates={[forge]} /></div>,
      },
      {
        id: "mention-model-custom",
        title: "@ custom model",
        width: 560,
        frame: "composer",
        render: () => <div style={{ paddingTop: 340 }}><ComposerPanel value="@" mentionModelOpen mentionModelCustom mentionCandidates={[forge]} /></div>,
      },
      {
        id: "mention-model-custom-dark",
        title: "@ custom model dark",
        width: 360,
        theme: "dark",
        frame: "composer",
        render: () => <div style={{ paddingTop: 340 }}><ComposerPanel value="@" mentionModelOpen mentionModelCustom mentionCandidates={[forge]} /></div>,
      },
      {
        id: "mention-chips",
        title: "@ mention To-chips",
        note: "chips carry structured ids and optional runtime overrides; send goes to the mentions, not the owner",
        width: 560,
        frame: "composer",
        render: () => (
          <ComposerPanel
            value={"帮我把这个方案的边界条件过一遍"}
            agents={composerRosterAgents}
            owner={{ type: "agent", id: generalist.id }}
            mentionCandidates={composerRosterAgents.filter((agent) => agent.id !== generalist.id)}
            mentions={[
              { agentId: "agent-qa", name: "QA" },
              {
                agentId: "agent-sentinel",
                name: "Sentinel",
                runtimeOverride: {
                  runtimeId: "pi",
                  profileId: null,
                  model: { providerId: "xai", modelId: "grok-4.6" },
                  reasoningEffort: "high",
                },
              },
            ]}
          />
        ),
      },
      {
        id: "owner-menu",
        title: "Owner menu",
        note: "filter a long roster inside the picker",
        width: 560,
        frame: "composer",
        render: () => (
          <div className="composer-owner-menu-fixture">
            <ComposerPanel
              agentMenuOpen
              agents={composerRosterAgents}
              owner={{ type: "squad", id: deliverySquad.id }}
              squads={[deliverySquad]}
            />
          </div>
        ),
      },
      {
        id: "owner-menu-avatars",
        title: "Owner avatars",
        note: "custom images and glyph marks share one roster",
        width: 560,
        frame: "composer",
        render: () => (
          <div className="composer-owner-menu-fixture">
            <ComposerPanel
              agentMenuOpen
              agents={composerRosterAgents}
              owner={{ type: "agent", id: forge.id }}
              squads={[deliverySquad]}
            />
          </div>
        ),
      },
      {
        id: "runtime-inherited",
        title: "Default runtime",
        note: "blue dot marks inherited default mode",
        width: 520,
        frame: "composer",
        render: () => <ComposerPanel runtimeInherited />,
      },
      {
        id: "runtime-menu-inherited",
        title: "Default runtime menu",
        note: "inherited note offers Customize for this task",
        width: 520,
        frame: "composer",
        render: () => (
          <div style={{ paddingTop: 180, paddingBottom: 60 }}>
            <ComposerPanel runtimeInherited runtimeMenuOpen runtimeDefault />
          </div>
        ),
      },
    ],
  },
  {
    id: "file-preview",
    title: "File preview",
    component: "FilePreview",
    files: ["FilePreview.tsx", "FileTree.tsx"],
    fixtures: [
      {
        id: "clean",
        title: "Clean file",
        note: "line numbers, no diff",
        frame: "file-preview",
        render: () => <FilePreviewFixture />,
      },
      {
        id: "long-line",
        title: "Long highlighted line",
        note: "horizontal scrolling stays inside the preview",
        frame: "file-preview",
        render: () => (
          <FilePreviewFixture
            preview={makeFilePreview({
              content: `export const longValue: string = "${"syntax-highlighted-content-".repeat(12)}";\n`,
            })}
          />
        ),
      },
      {
        id: "changes",
        title: "With changes",
        note: "unified diff; scroll or expand for more context",
        frame: "file-preview",
        render: () => (
          <FilePreviewFixture
            preview={makeFilePreview({
              status: "modified",
              additions: 2,
              deletions: 1,
              original: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
              content: "export function greet(name: string): string {\n  const greeting = `Hello, ${name}`;\n  return greeting;\n}\n",
            })}
          />
        ),
      },
      {
        id: "oversized-change",
        title: "Change too large to diff",
        note: "every line changed; falls back to the file plus a notice instead of blocking on the diff",
        frame: "file-preview",
        render: () => {
          const lines = Array.from({ length: 12_800 }, (_, index) => `export const value${index} = compute(${index});`);
          return (
            <FilePreviewFixture
              preview={makeFilePreview({
                status: "modified",
                additions: 12_800,
                deletions: 12_800,
                original: `${lines.join("\n")}\n`,
                content: `${lines.map((line) => `// rewritten ${line}`).join("\n")}\n`,
              })}
            />
          );
        },
      },
      {
        id: "changes-context",
        title: "With changes · more context",
        note: "collapsed context around the edit; expand or scroll to load the rest",
        frame: "file-preview",
        render: () => {
          const lines = Array.from({ length: 36 }, (_, index) => `export const n${index + 1} = ${index + 1};`);
          const original = `${lines.join("\n")}\n`;
          const content = original.replace("export const n18 = 18;", "export const n18 = 180;");
          return (
            <FilePreviewFixture
              preview={makeFilePreview({
                status: "modified",
                additions: 1,
                deletions: 1,
                original,
                content,
              })}
            />
          );
        },
      },
      {
        id: "changes-dark",
        title: "With changes · dark",
        note: "diff hunk, add/delete rows, highlights, and syntax roles",
        frame: "file-preview",
        theme: "dark",
        render: () => (
          <FilePreviewFixture
            preview={makeFilePreview({
              status: "modified",
              additions: 2,
              deletions: 1,
              original: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
              content: "export function greet(name: string): string {\n  const greeting = `Hello, ${name}`;\n  return greeting;\n}\n",
            })}
          />
        ),
      },
      {
        id: "binary",
        title: "Binary file",
        note: "can't preview",
        frame: "file-preview",
        render: () => (
          <FilePreviewFixture
            preview={makeFilePreview({
              path: "assets/icon.bin",
              name: "icon.bin",
              kind: "binary",
              content: null,
              bytes: 12_288,
            })}
          />
        ),
      },
      {
        id: "loading",
        title: "Loading",
        frame: "file-preview",
        render: () => <FilePreviewFixture preview={null} loading />,
      },
      {
        id: "long-path",
        title: "Long file path",
        note: "deep path and long filename truncate safely without pushing the close button",
        frame: "file-preview",
        render: () => (
          <FilePreviewFixture
            name="deeply-nested-service-implementation-provider.configuration.ts"
            path="desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts"
            preview={makeFilePreview({
              name: "deeply-nested-service-implementation-provider.configuration.ts",
              path: "desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts",
              status: "modified",
              additions: 12,
              deletions: 4,
            })}
          />
        ),
      },
      {
        id: "narrow",
        title: "Narrow modal",
        note: "narrow modal viewport keeps close button visible and truncates path",
        width: 480,
        frame: "file-preview",
        render: () => (
          <FilePreviewFixture
            name="deeply-nested-service-implementation-provider.configuration.ts"
            path="desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts"
            preview={makeFilePreview({
              name: "deeply-nested-service-implementation-provider.configuration.ts",
              path: "desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts",
              status: "modified",
              additions: 12,
              deletions: 4,
            })}
          />
        ),
      },
    ],
  },
  {
    id: "file-tree",
    title: "File tree",
    component: "FileTree",
    files: ["FileTree.tsx"],
    fixtures: [
      {
        id: "changes-dirty",
        title: "Changes · dirty",
        note: "uncommitted changes against baseHead",
        width: 268,
        render: () => (
          <div style={{ height: 420, display: "flex", width: 268 }}>
            <FileTree
              repoId="repo_test"
              taskId="task_1"
              projectName="ctx"
              tree={makeFileTreeFixture({
                view: "changes",
                dirty: true,
                frozen: false,
                entries: [
                  {
                    name: "src",
                    path: "src",
                    kind: "directory",
                    status: "modified",
                    additions: 14,
                    deletions: 3,
                    children: [
                      {
                        name: "app.ts",
                        path: "src/app.ts",
                        kind: "file",
                        status: "modified",
                        additions: 14,
                        deletions: 3,
                      },
                      {
                        name: "new.ts",
                        path: "src/new.ts",
                        kind: "file",
                        status: "untracked",
                        additions: null,
                        deletions: null,
                      },
                    ],
                  },
                  {
                    name: "README.md",
                    path: "README.md",
                    kind: "file",
                    status: "modified",
                    additions: 2,
                    deletions: 0,
                  },
                ],
                stats: { files: 3, changed: 3, additions: 16, deletions: 3 },
              })}
            />
          </div>
        ),
      },
      {
        id: "committed",
        title: "Changes · committed",
        note: "committed changes against baseHead",
        width: 268,
        render: () => (
          <div style={{ height: 420, display: "flex", width: 268 }}>
            <FileTree
              repoId="repo_test"
              taskId="task_1"
              projectName="ctx"
              tree={makeFileTreeFixture({
                view: "changes",
                dirty: false,
                frozen: false,
                entries: [
                  {
                    name: "src",
                    path: "src",
                    kind: "directory",
                    status: "modified",
                    additions: 8,
                    deletions: 1,
                    children: [
                      {
                        name: "core.ts",
                        path: "src/core.ts",
                        kind: "file",
                        status: "modified",
                        additions: 8,
                        deletions: 1,
                      },
                    ],
                  },
                ],
                stats: { files: 1, changed: 1, additions: 8, deletions: 1 },
              })}
            />
          </div>
        ),
      },
      {
        id: "empty",
        title: "Changes · empty",
        note: "no changes since task started",
        width: 268,
        render: () => (
          <div style={{ height: 420, display: "flex", width: 268 }}>
            <FileTree
              repoId="repo_test"
              taskId="task_1"
              projectName="ctx"
              tree={makeFileTreeFixture({
                view: "changes",
                dirty: false,
                frozen: false,
                entries: [],
                stats: { files: 0, changed: 0, additions: 0, deletions: 0 },
              })}
            />
          </div>
        ),
      },
      {
        id: "frozen",
        title: "Changes · frozen",
        note: "recorded snapshot from ledger after worktree removed",
        width: 268,
        render: () => (
          <div style={{ height: 420, display: "flex", width: 268 }}>
            <FileTree
              repoId="repo_test"
              taskId="task_1"
              projectName="ctx"
              tree={makeFileTreeFixture({
                view: "changes",
                dirty: false,
                frozen: true,
                entries: [
                  {
                    name: "src",
                    path: "src",
                    kind: "directory",
                    status: "modified",
                    additions: 5,
                    deletions: 2,
                    children: [
                      {
                        name: "api.ts",
                        path: "src/api.ts",
                        kind: "file",
                        status: "modified",
                        additions: 5,
                        deletions: 2,
                      },
                    ],
                  },
                ],
                stats: { files: 1, changed: 1, additions: 5, deletions: 2 },
              })}
            />
          </div>
        ),
      },
      {
        id: "all",
        title: "All files",
        note: "full tree showing changed and clean files",
        width: 268,
        render: () => (
          <div style={{ height: 420, display: "flex", width: 268 }}>
            <FileTree
              repoId="repo_test"
              taskId="task_1"
              projectName="ctx"
              tree={makeFileTreeFixture({
                view: "all",
                dirty: true,
                frozen: false,
                entries: [
                  {
                    name: "docs",
                    path: "docs",
                    kind: "directory",
                    status: "clean",
                    additions: null,
                    deletions: null,
                    children: [
                      {
                        name: "spec.md",
                        path: "docs/spec.md",
                        kind: "file",
                        status: "clean",
                        additions: null,
                        deletions: null,
                      },
                    ],
                  },
                  {
                    name: "src",
                    path: "src",
                    kind: "directory",
                    status: "modified",
                    additions: 14,
                    deletions: 3,
                    children: [
                      {
                        name: "app.ts",
                        path: "src/app.ts",
                        kind: "file",
                        status: "modified",
                        additions: 14,
                        deletions: 3,
                      },
                    ],
                  },
                  {
                    name: "package.json",
                    path: "package.json",
                    kind: "file",
                    status: "clean",
                    additions: null,
                    deletions: null,
                  },
                ],
                stats: { files: 3, changed: 1, additions: 14, deletions: 3 },
              })}
            />
          </div>
        ),
      },
      {
        id: "preview-open",
        title: "Preview open",
        note: "preview opens as a wide modal with the file tree embedded on its left",
        frame: "file-tree-preview",
        render: () => <FileTreePreviewFixture />,
      },
      {
        id: "preview-open-all",
        title: "Preview open · all files",
        note: "preview modal with file tree switched to all files mode",
        frame: "file-tree-preview",
        render: () => <FileTreePreviewFixture initialView="all" />,
      },
      {
        id: "preview-open-dark",
        title: "Preview open · dark",
        note: "preview opens as a wide modal in dark theme",
        frame: "file-tree-preview",
        theme: "dark",
        render: () => <FileTreePreviewFixture />,
      },
      {
        id: "preview-open-narrow",
        title: "Preview open · narrow",
        note: "wide modal on a narrow viewport shrinks gracefully",
        width: 720,
        frame: "file-tree-preview",
        render: () => <FileTreePreviewFixture />,
      },
    ],
  },
  {
    id: "terminal",
    title: "Terminal",
    component: "ProjectTerminal",
    files: ["ProjectTerminal.tsx"],
    fixtures: [
      {
        id: "open",
        title: "Open",
        note: "paper-white PTY; l + ghost s in ANSI 90, ANSI 244, dim, and bold typed; type or accept with Right Arrow",
        width: 720,
        frame: "terminal",
        render: () => <TerminalPanelFixture open />,
      },
      {
        id: "open-dark",
        title: "Open · dark",
        note: "terminal surface and ANSI palette follow theme tokens",
        width: 720,
        frame: "terminal",
        theme: "dark",
        render: () => <TerminalPanelFixture open />,
      },
      {
        id: "closed",
        title: "Closed",
        note: "collapsed; same-task session kept",
        width: 720,
        frame: "terminal",
        render: () => <TerminalPanelFixture open={false} />,
      },
    ],
  },
  {
    id: "agent-manager",
    title: "Agent manager",
    component: "AgentManager",
    files: ["AgentManager.tsx"],
    fixtures: [
      {
        id: "no-preference",
        title: "No runtime preference",
        note: "falls back to Composer, then app default",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel />,
      },
      {
        id: "runtime-default",
        title: "Runtime default set",
        note: "full runtime + model",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel runtimeDefaults={runtimeTarget} />,
      },
      {
        id: "with-squad",
        title: "Squad in the roster",
        note: "Agents then Squads, quiet section create",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel squads={[deliverySquad]} />,
      },
      {
        id: "with-squad-dark",
        title: "Squad in the roster · dark",
        note: "modal, roster, editor, and semantic borders",
        width: 900,
        frame: "agent-manager",
        theme: "dark",
        render: () => <AgentManagerPanel squads={[deliverySquad]} />,
      },
      {
        id: "squad-editor",
        title: "Squad members",
        note: "added members plus remaining Agents in Add",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel squads={[deliverySquad]} startOn={{ kind: "squad", id: deliverySquad.id }} />,
      },
      {
        id: "archived",
        title: "Archived last",
        note: "archived Agents and Squads sit at the end of their group",
        width: 900,
        frame: "agent-manager",
        render: () => (
          <AgentManagerPanel
            agents={[...teamAgents, archivedReviewer]}
            squads={[deliverySquad, archivedSquad]}
          />
        ),
      },
      {
        id: "empty",
        title: "Empty roster",
        note: "empty line, selected create control, no avatar chrome",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel agents={[]} />,
      },
      {
        id: "long-roster",
        title: "Long roster",
        note: "quiet type-to-filter over a longer team",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel agents={composerRosterAgents} squads={[deliverySquad]} />,
      },
      {
        id: "avatar-default",
        title: "Avatar: default",
        note: "no custom image, glyph tile and Set",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel agents={[generalist, forge, qa]} squads={[deliverySquad]} />,
      },
      {
        id: "avatar-custom",
        title: "Avatar: custom",
        note: "custom image with Change and Clear",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel agents={[forge, generalist, qa]} squads={[deliverySquad]} />,
      },
      {
        id: "avatar-clear",
        title: "Avatar: cleared",
        note: "after Clear the glyph mark returns",
        width: 900,
        frame: "agent-manager",
        render: () => <AgentManagerPanel agents={[clearedAvatarAgent, forge, generalist]} squads={[deliverySquad]} />,
      },
    ],
  },
  {
    id: "tray-preview",
    title: "Tray preview",
    component: "TrayPreviewCard",
    files: ["TrayPreviewCard.tsx"],
    fixtures: [
      { id: "history-tools", title: "History and live tools", note: "65 earlier messages, complete long text, live/completed/error tools", frame: "tray", render: () => <TrayHistoryFixture /> },
      {
        id: "empty",
        title: "Empty",
        note: "no project tasks",
        frame: "tray",
        render: () => <TrayPreviewCard preview={emptyTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
      },
      {
        id: "chatting",
        title: "Chatting",
        note: "running selector, last turns",
        frame: "tray",
        render: () => <TrayPreviewCard preview={chattingTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
      },
      {
        id: "live",
        title: "Live",
        note: "agent still running",
        frame: "tray",
        render: () => <TrayPreviewCard preview={liveTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
      },
      {
        id: "queued",
        title: "Queued",
        note: "no running, todo fallback",
        frame: "tray",
        render: () => <TrayPreviewCard preview={queuedTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
      },
      {
        id: "done",
        title: "Done",
        note: "only finished history",
        frame: "tray",
        render: () => <TrayPreviewCard preview={doneTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
      },
      {
        id: "notifications",
        title: "Reminders",
        note: "separate view with unseen badge",
        frame: "tray",
        render: () => <TrayPreviewCard preview={notificationTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} initialView="notifications" />,
      },
    ],
  },
];

interface FixtureIndexEntry {
  component: string;
  files: string[];
  section: string;
  id: string;
  title: string;
  path: string;
  hash: string;
  shot: string;
}

const fixtureIndex: FixtureIndexEntry[] = catalog.flatMap((section) =>
  section.fixtures.map((fixture) => ({
    component: section.component,
    files: section.files,
    section: section.id,
    id: fixture.id,
    title: fixture.title,
    path: `${section.id}/${fixture.id}`,
    hash: `#${section.id}/${fixture.id}`,
    shot: `?shot=${section.id}/${fixture.id}`,
  })),
);

Object.assign(window, { __FIXTURES__: fixtureIndex });

interface FixtureRoute {
  shot: boolean;
  sectionId: string | null;
  fixtureId: string | null;
}

function parsePath(path: string, shot: boolean): FixtureRoute {
  const clean = path.replace(/^[/#]+/, "").trim();
  if (!clean) return { shot, sectionId: null, fixtureId: null };
  const [sectionId, fixtureId] = clean.split("/");
  return { shot, sectionId: sectionId || null, fixtureId: fixtureId || null };
}

function readRoute(): FixtureRoute {
  const shot = new URLSearchParams(window.location.search).get("shot");
  if (shot) return parsePath(shot, true);
  return parsePath(window.location.hash, false);
}

function haystack(section: FixtureSection, fixture?: FixtureEntry): string {
  return [section.id, section.title, section.component, ...section.files, fixture?.id, fixture?.title, fixture?.note]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function sectionQueryMatch(section: FixtureSection, query: string): boolean {
  return haystack(section).includes(query);
}

function fixtureQueryMatch(section: FixtureSection, fixture: FixtureEntry, query: string): boolean {
  return sectionQueryMatch(section, query) || haystack(section, fixture).includes(query);
}

function FixtureView(props: {
  section: FixtureSection;
  fixture: FixtureEntry;
}): ReactElement {
  const path = `${props.section.id}/${props.fixture.id}`;
  return (
    <figure className="fixture" data-fixture={path} id={`fixture-${props.section.id}-${props.fixture.id}`}>
      <figcaption>
        {props.fixture.title}
        {props.fixture.note ? <span>{props.fixture.note}</span> : null}
      </figcaption>
      <div
        className={`fixture-frame${props.fixture.frame ? ` fixture-frame-${props.fixture.frame}` : ""}`}
        data-theme={props.fixture.theme}
        style={props.fixture.width ? { width: props.fixture.width } : undefined}
      >
        {props.fixture.render()}
      </div>
    </figure>
  );
}

function FixtureGroup(props: { section: FixtureSection; fixtures: FixtureEntry[] }): ReactElement {
  return (
    <div className="fixture-stack">
      {props.fixtures.map((fixture) => (
        <FixtureView key={`${props.section.id}/${fixture.id}`} section={props.section} fixture={fixture} />
      ))}
    </div>
  );
}

function FixturesApp(): ReactElement {
  const filterRef = useRef<HTMLInputElement>(null);
  const [route, setRoute] = useState<FixtureRoute>(readRoute);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();

  useEffect(() => {
    const sync = () => setRoute(readRoute());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("is-shot", route.shot);
    return () => document.documentElement.classList.remove("is-shot");
  }, [route.shot]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        filterRef.current?.focus();
        filterRef.current?.select();
      }
      if (event.key === "Escape" && document.activeElement === filterRef.current) {
        setQuery("");
        filterRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const visibleSections = useMemo(() => {
    return catalog
      .map((section) => ({
        ...section,
        fixtures: normalizedQuery
          ? section.fixtures.filter((fixture) => fixtureQueryMatch(section, fixture, normalizedQuery))
          : section.fixtures,
      }))
      .filter((section) => section.fixtures.length > 0);
  }, [normalizedQuery]);

  const selectedSection = catalog.find((section) => section.id === route.sectionId) ?? null;
  const selectedFixture = selectedSection?.fixtures.find((fixture) => fixture.id === route.fixtureId) ?? null;
  const selectedSectionVisible = visibleSections.find((section) => section.id === route.sectionId) ?? null;
  const selectedFixtureVisible = selectedSectionVisible?.fixtures.find((fixture) => fixture.id === route.fixtureId) ?? null;

  useEffect(() => {
    if (selectedFixture && selectedSection) {
      document.title = `${selectedFixture.title} · ${selectedSection.title}`;
    } else if (selectedSection) {
      document.title = `${selectedSection.title} · fixtures`;
    } else {
      document.title = "ctx Desktop · UI fixtures";
    }
  }, [selectedFixture, selectedSection]);

  function go(sectionId: string | null, fixtureId: string | null = null) {
    const url = new URL(window.location.href);
    url.searchParams.delete("shot");
    url.hash = sectionId ? (fixtureId ? `${sectionId}/${fixtureId}` : sectionId) : "";
    history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
    setRoute(readRoute());
  }

  let canvas: ReactNode;
  let canvasTitle = "UI fixtures";
  let canvasNote: ReactNode = (
    <>
      Pick a component, or filter. Deep link <code>#component/state</code>
      {" · "}
      chrome-less capture <code>?shot=component/state</code>.
    </>
  );
  let isolated = false;

  if (route.shot && selectedSection && selectedFixture) {
    isolated = true;
    canvasTitle = selectedFixture.title;
    canvas = <FixtureView section={selectedSection} fixture={selectedFixture} />;
  } else if (selectedFixtureVisible && selectedSectionVisible) {
    isolated = true;
    canvasTitle = `${selectedSectionVisible.title} / ${selectedFixtureVisible.title}`;
    canvasNote = (
      <>
        {selectedSectionVisible.component} · {selectedSectionVisible.files.join(", ")}
        {selectedFixtureVisible.note ? ` · ${selectedFixtureVisible.note}` : ""}
        {" · "}
        <code>{`#${selectedSectionVisible.id}/${selectedFixtureVisible.id}`}</code>
      </>
    );
    canvas = <FixtureView section={selectedSectionVisible} fixture={selectedFixtureVisible} />;
  } else if (selectedSectionVisible) {
    canvasTitle = selectedSectionVisible.title;
    canvasNote = (
      <>
        {selectedSectionVisible.component} · {selectedSectionVisible.files.join(", ")} · {selectedSectionVisible.fixtures.length} states · <code>{`#${selectedSectionVisible.id}`}</code>
      </>
    );
    canvas = <FixtureGroup section={selectedSectionVisible} fixtures={selectedSectionVisible.fixtures} />;
  } else if (normalizedQuery && visibleSections.length > 0) {
    const count = visibleSections.reduce((sum, section) => sum + section.fixtures.length, 0);
    canvasTitle = "Matching states";
    canvasNote = `${count} match${count === 1 ? "" : "es"} for “${query.trim()}”`;
    canvas = (
      <div className="fixture-stack">
        {visibleSections.map((section) => (
          <FixtureGroup key={section.id} section={section} fixtures={section.fixtures} />
        ))}
      </div>
    );
  } else if (normalizedQuery) {
    canvasTitle = "No matches";
    canvasNote = `Nothing matches “${query.trim()}”. Try a component name or state.`;
    canvas = <p className="fixtures-empty">Filter the sidebar, or open a component from the index.</p>;
  } else if (route.sectionId) {
    canvasTitle = "Unknown fixture";
    canvasNote = (
      <>
        No catalog entry for <code>{`#${route.sectionId}${route.fixtureId ? `/${route.fixtureId}` : ""}`}</code>.
      </>
    );
    canvas = (
      <p className="fixtures-empty">
        Open <code>window.__FIXTURES__</code> in the console for the path list.
      </p>
    );
  } else {
    canvas = (
      <div className="fixtures-index">
        {catalog.map((section) => (
          <button className="fixtures-index-card" key={section.id} type="button" onClick={() => go(section.id)}>
            <strong>{section.title}</strong>
            <span>
              {section.component} · {section.files.join(", ")} · {section.fixtures.length} states · #{section.id}
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className={`fixtures-shell${route.shot ? " is-shot" : ""}`}>
      <nav className="fixtures-nav" aria-label="Fixture catalog">
        <div className="fixtures-nav-header">
          <h1>UI fixtures</h1>
          <p>One component at a time. Press / to filter.</p>
          <input
            ref={filterRef}
            className="fixtures-filter"
            type="search"
            value={query}
            placeholder="Filter components…"
            aria-label="Filter components and states"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="fixtures-nav-list">
          {visibleSections.length === 0 ? (
            <p className="fixtures-nav-empty">No matching components.</p>
          ) : (
            visibleSections.map((section) => {
              const sectionActive = route.sectionId === section.id && !route.fixtureId;
              return (
                <div className="fixtures-nav-section" key={section.id}>
                  <button
                    className={`fixtures-nav-component${sectionActive ? " is-active" : ""}`}
                    type="button"
                    aria-current={sectionActive ? "page" : undefined}
                    onClick={() => go(section.id)}
                  >
                    <span>{section.title}</span>
                    <small>{section.fixtures.length}</small>
                  </button>
                  {section.fixtures.map((fixture) => {
                    const active = route.sectionId === section.id && route.fixtureId === fixture.id;
                    return (
                      <button
                        className={`fixtures-nav-fixture${active ? " is-active" : ""}`}
                        key={fixture.id}
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => go(section.id, fixture.id)}
                      >
                        {fixture.title}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </nav>
      <main className={`fixtures-canvas${isolated ? " is-isolated" : ""}`}>
        <header className="fixtures-canvas-header">
          <h2>{canvasTitle}</h2>
          <p>{canvasNote}</p>
        </header>
        {canvas}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<FixturesApp />);
