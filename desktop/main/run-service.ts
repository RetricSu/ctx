import { managerFollowupTools } from "./manager-followup-tools.js";
import { parseFollowupTaskIds, parseFollowupTaskIdsAllowEmpty, type ManagerEntrustmentScope } from "../shared/manager-followups.js";
import type { FollowupPolicy, ManagerFollowup, CreateManagerFollowupInput, UpdateManagerFollowupInput } from "../shared/manager-followups.js";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mergeToolDetail } from "../shared/tool-detail.js";
import { isTransportFailure, reconnectResumedMessage, reconnectRuntimeMessage, reconnectStatusDetail } from "../shared/transport.js";
import {
  runtimeTargetKey,
  canReuseConversationTarget,
  runtimeErrorFromUnknown,
  type AgentRuntimeEvent,
  type AgentRuntimeFactory,
  type AgentRuntimePermissionReply,
  type AgentRuntimeService,
} from "./agent-runtime.js";
import { ProjectService, type CapturedDeliverySnapshot } from "./project-service.js";
import { AgentService, intersectAccessModes, resolveInventoryRuntimeTarget, type PreparedAgentRun, type PreparedDeskRun } from "./agent-service.js";
import { AgentPromptBuilder, extractContinuityCandidates } from "./agent-prompt-builder.js";
import { RunEventStore } from "./run-event-store.js";
import { RuntimeEventQueue } from "./runtime-event-queue.js";
import { WorkflowService } from "./workflow-service.js";
import {
  BoardSupervisor,
} from "./board-supervisor.js";
import type { UsageService } from "./usage-service.js";
import { openAgentToolSession, selectTools, type AgentToolSession, type ToolApprovalRequest, type ToolContext } from "./agent-tools.js";
import {
  electronScreenshotBackend,
  type CapturedScreenshot,
  type ScreenshotBackend,
  type ScreenshotInput,
} from "./screenshot.js";
import {
  applyAgentUpdate,
  askMainAgentTool,
  ASK_MAIN_AGENT_NAME,
  type AskMainAgentInput,
  messageTaskOwnerTool,
  type MessageTaskOwnerInput,
  mentionTaskAgentTool,
  type MentionTaskAgentInput,
  assignAgentWorkTool,
  createAgentTool,
  createProjectTool,
  createSquadTool,
  createTaskTool,
  deleteClaimTool,
  formatAgentList,
  formatCandidateList,
  formatContextList,
  formatInspectAgent,
  formatInspectFloor,
  formatInspectTask,
  formatAgentUsage,
  formatModelRoutingFactors,
  formatSquadList,
  formatTaskList,
  formatUsageSnapshot,
  ignoreCandidateTool,
  inspectAgentTool,
  inspectFloorTool,
  inspectTaskTool,
  inspectUsageTool,
  inspectAgentUsageTool,
  listModelRoutingFactorsTool,
  listAgentsTool,
  listCandidatesTool,
  listContextTool,
  listSquadsTool,
  listTasksTool,
  parseAnchorList,
  parseAnchorString,
  parseEdgeList,
  parseEdgeString,
  protectCandidateTool,
  readCheckLogTool,
  readMemberTranscriptTool,
  readParentTranscriptTool,
  readTaskTranscriptTool,
  renameTaskTool,
  type RenameTaskToolInput,
  saveClaimTool,
  showImageTool,
  showTextTool,
  screenshotTool,
  startTaskTool,
  deleteTaskTool,
  acceptTaskTool,
  abortToolCallTool,
  resumeAssignmentTool,
  setSupervisorModeTool,
  steerAssignmentTool,
  updateAgentTool,
  updateTaskOwnerTool,
  updateTaskTool,
  useCandidateForTaskTool,
  verifyClaimTool,
  type AssignSquadMemberInput,
  type CreateProjectToolInput,
  type CreateTaskToolInput,
  type DeleteClaimInput,
  type DeleteTaskToolInput,
  type AcceptTaskToolInput,
  type IgnoreCandidateInput,
  type InspectAgentToolInput,
  type InspectTaskToolInput,
  type InspectUsageToolInput,
  type InspectAgentUsageToolInput,
  type ListModelRoutingFactorsToolInput,
  type ListCandidatesInput,
  type ListContextInput,
  type ListFilterInput,
  type ProtectCandidateInput,
  type ReadCheckLogInput,
  type ReadMemberTranscriptInput,
  type ReadParentTranscriptInput,
  type ReadTaskTranscriptInput,
  type SaveClaimInput,
  type ShowImageInput,
  type ShowTextInput,
  type SetSupervisorModeToolInput,
  type StartTaskToolInput,
  type AbortToolCallToolInput,
  type ResumeSquadMemberInput,
  type SteerSquadMemberInput,
  type UpdateAgentToolInput,
  type UpdateTaskOwnerToolInput,
  type UpdateTaskToolInput,
  type UseCandidateForTaskInput,
  type VerifyClaimInput,
} from "./agent-tool-commands.js";
import { usageProviderIdForTarget } from "./model-routing-factors.js";
import {
  LEADER_WRITE_LOCK_NOTICE,
  RUNTIME_SWITCH_INSTRUCTIONS,
  assertRunnableTask,
  boundedAppend,
  briefingHashOf,
  continuityReasonMessage,
  deliveryReviewStatusMessage,
  errorMessage,
  eventPayload,
  extractToolResources,
  fallbackMemberAssignmentSummary,
  findingsFromOutput,
  handoffBriefPrompt,
  hashText,
  imageMimeTypeForPath,
  isMissingDirectoryError,
  isMutatingPermissionAction,
  isRecord,
  memberAssignmentCardFromStructured,
  memberResumePrompt,
  ownerFollowupPromptText,
  persistedKind,
  runtimeIdLabel,
  runtimeLabel,
  formatAssignmentRuntime,
} from "./run-helpers.js";
import { readWorktreeTextPreview } from "./worktree-text-preview.js";
import {
  canChangeTaskAccessMode,
  canChangeTaskOwner,
  canChangeTaskRuntime,
  canDeleteTask,
  hasLiveMainSession,
  isDeskTaskId,
  MANAGER_AGENT_ID,
  MAX_IMAGE_ATTACHMENT_BYTES,
  SIDE_CHAT_DEFAULT_FOLLOWUP,
  SIDE_CHAT_DEFAULT_OPENING,
  deskTaskId,
  repoIdFromDeskTaskId,
  taskQuestionText,
  taskRosterOwner,
  type AbortToolCallInput,
  type UpdateTaskScheduleInput,
} from "../shared/ipc.js";
import { parseMentions, MENTION_LIMIT } from "../shared/mentions.js";
import {
  conversationRevealPath,
  inspectRunConversation,
  nodeRunConversationFs,
} from "./run-conversation.js";
import type {
  AgentEditableFields,
  AgentMention,
  AgentRun,
  AgentRunConversationInsight,
  FloorRun,
  FollowupSource,
  CreateHandoffTaskInput,
  ContextAnchorDraft,
  ContextClaimDraft,
  ContextEdgeDraft,
  DeliveryReceipt,
  DeliveryReview,
  DeliveryCheckEvent,
  HandoffArtifact,
  ImageAttachmentInput,
  ImageAttachmentMetadata,
  ManagerDeskSendInput,
  LiveAgentSession,
  LiveSessionSnapshot,
  ProvisionalDecision,
  RunEventRecord,
  RuntimeModelCatalog,
  RuntimeModelRef,
  RuntimeTarget,
  ResumeSideChatInput,
  SetTaskPendingInitialAttachmentsInput,
  SquadEditableFields,
  StartPairWatchInput,
  StartSideChatInput,
  TaskConversationOutboxMessage,
  TaskScheduledFollowup,
  TaskConversationState,
  TaskFollowupInput,
  TaskPermissionRequest,
  TaskPermissionResponseInput,
  TaskQuestionResponseInput,
  TaskAccessMode,
  TaskRecord,
  EntrustmentStatus,
  TaskStatus,
  TaskRunEvent,
  TaskRunResult,
  SupervisorActionClass,
  UpdateTaskRuntimeSelectionInput,
  UpdateTaskRuntimeTargetInput,
  WorkflowEvent,
} from "../shared/ipc.js";

const MAX_SCHEDULE_DELAY_MS = 2_147_483_647;
/** Direct @ conversations seed with this many recent main-lane messages… */
const DIRECT_PARENT_MESSAGE_COUNT = 8;
/** …hard-capped at this many characters. */
const DIRECT_PARENT_CONTEXT_MAX = 8_000;
/** read_parent_transcript truncates each message and the whole page. */
const DIRECT_TRANSCRIPT_MESSAGE_MAX = 1_500;
const DIRECT_TRANSCRIPT_TOTAL_MAX = 12_000;
/** read_member_transcript truncates each entry and the whole page. */
const MEMBER_TRANSCRIPT_ENTRY_MAX = 1_500;
const MEMBER_TRANSCRIPT_TOTAL_MAX = 12_000;

interface ActiveRun {
  taskId: string;
  runId: string;
  agentId: string;
  lane: AgentRun["lane"];
  sessionId: string | null;
  service: AgentRuntimeService;
  unsubscribe: () => void;
  checkAbort: AbortController | null;
  sessionIdle: boolean;
  stopping: boolean;
  target: RuntimeTarget;
  accessMode: TaskAccessMode;
  outputText: string;
  currentTurnText?: string;
  currentTurnTools?: string[];
  pendingFollowups: QueuedFollowup[];
  idleHandling: boolean;
  sendingFollowup: boolean;
  toolAbortContinuation: boolean;
  handoffSummary: HandoffSummaryRequest | null;
  suppressTextCapture: boolean;
  toolSession: AgentToolSession | null;
  workspaceMode: AgentRun["agent"]["workspaceMode"];
  pendingSquadAssignmentIds: string[];
  pendingSquadResumes?: Array<{ assignmentId: string; message: string }>;
  stashedSquadFailureNotes?: string[];
  /** Bounded auto-reconnect after a provider/server transport failure. */
  reconnect: ReconnectState | null;
  /** De-dupe key of the last reconnect status line emitted for this session. */
  lastReconnectKey: string | null;
  pendingToolApprovals?: Map<string, {
    resolve: (allowed: boolean) => void;
    request: TaskPermissionRequest;
    previousTaskStatus?: TaskStatus;
  }>;
  currentHumanMessage?: { id: string; text: string; entrustment?: ManagerEntrustmentScope | undefined } | undefined;
  currentFollowupPolicy?: FollowupPolicy | undefined;
  currentTurnSource?: FollowupSource | undefined;
  currentTurnActionClass?: SupervisorActionClass | undefined;
  /** Main lane only: offset into outputText already scanned for @mentions. */
  mentionScanBaseline?: number;
}

interface HandoffSummaryRequest {
  baseline: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (text: string | null) => void;
  timedOut: boolean;
}

interface QueuedFollowup {
  entrustment?: ManagerEntrustmentScope | undefined;
  followupPolicy?: FollowupPolicy | undefined;
  id: string;
  message: string;
  attachments: ImageAttachmentInput[];
  source?: FollowupSource | undefined;
  actionClass?: SupervisorActionClass | undefined;
  reason?: string;
  pairAgentName?: string;
}

/** Last prompt ctx dispatched on an active session, so a provider outage can re-issue it. */
interface ActiveTurnPrompt {
  sessionId: string;
  text: string;
  system: string | null;
  model: RuntimeModelRef | null;
}

interface ReconnectState {
  attemptsLeft: number;
  turnPrompt: ActiveTurnPrompt | null;
  timer: ReturnType<typeof setTimeout> | null;
  totalAttempts: number;
  /** Set once the Agent starts producing text/tools; reconnect is then unsafe (side effects may have run). */
  streamed: boolean;
}
export interface TaskRunServiceOptions {
  handoffSummaryTimeoutMs?: number;
  /** Bounded auto-reconnect for retryable provider/server failures. */
  reconnectAttempts?: number;
  reconnectDelayMs?: number;
  /** Clock used by the queued-task scheduler; production defaults to Date.now. */
  nowMs?: () => number;
  /** Shared UsageService singleton from desktop startup. Do not construct another. */
  usageService?: Pick<UsageService, "snapshot" | "refresh" | "refreshProvider">;
  /** Screenshot capture backend for the `screenshot` tool; tests inject a fake. */
  screenshotBackend?: ScreenshotBackend;
}

export class TaskRunService {
  /** Process-local sessions. Persisted AgentRun.status can remain `idle` after this map is empty. */
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly deliveryCheckAbort = new Map<string, AbortController>();
  private readonly listeners = new Set<(event: TaskRunEvent) => void>();
  private readonly liveListeners = new Set<(snapshot: LiveSessionSnapshot) => void>();
  private liveRevision = 0;
  private readonly modelCatalogRequests = new Map<string, Promise<RuntimeModelCatalog>>();
  private readonly agentService: AgentService;
  private readonly promptBuilder = new AgentPromptBuilder();
  private readonly workflowService: WorkflowService;
  private readonly eventStore: RunEventStore;
  private readonly screenshotBackend: ScreenshotBackend;
  private readonly handoffSummaryTimeoutMs: number;
  private readonly reconnectAttempts: number;
  private readonly reconnectDelayMs: number;
  private readonly usageService: Pick<UsageService, "snapshot" | "refresh" | "refreshProvider"> | null;
  private readonly nowMs: () => number;
  private readonly scheduledTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** One timer per parked delayed-delivery follow-up, keyed by follow-up id. */
  private readonly scheduledFollowupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly startingTaskPromises = new Map<string, Promise<TaskRunResult>>();
  private readonly pairUndeliveredQuestions = new Map<string, Array<{ id: string; question: string; runId: string; askedAt: string }>>();
  private readonly pairDeliveredThisTurn = new Set<string>();
  private readonly lastMainTurnKind = new Map<string, "work" | "pair-answer">();
  private readonly pairLoopLatch = new Set<string>();
  private readonly supervisor: BoardSupervisor;

  constructor(
    private readonly projectService: ProjectService,
    private readonly runtimeFactory: AgentRuntimeFactory,
    agentService?: AgentService,
    workflowService?: WorkflowService,
    eventStore?: RunEventStore,
    options: TaskRunServiceOptions = {},
  ) {
    const store = projectService.getStateStore();
    this.agentService = agentService ?? new AgentService(store);
    this.workflowService = workflowService ?? new WorkflowService(store);
    this.eventStore = eventStore ?? new RunEventStore({ stateRoot: store.stateRoot });
    this.handoffSummaryTimeoutMs = options.handoffSummaryTimeoutMs ?? HANDOFF_SUMMARY_TIMEOUT_MS;
    this.reconnectAttempts = options.reconnectAttempts ?? DEFAULT_RECONNECT_ATTEMPTS;
    this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
    this.usageService = options.usageService ?? null;
    this.screenshotBackend = options.screenshotBackend ?? electronScreenshotBackend;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.supervisor = new BoardSupervisor({
      store,
      nowMs: this.nowMs,
      runner: {
        usageWindow: (providerId) => {
          if (!this.usageService) return null;
          const provider = this.usageService.snapshot({ includeExperimental: true }).providers.find((p) => p.id === providerId);
          if (!provider) return null;
          const limiting = provider.windows.filter((w) => w.usedPercent !== null).reduce<(typeof provider.windows)[number] | null>((current, candidate) =>
            !current || (candidate.usedPercent ?? -1) > (current.usedPercent ?? -1) ? candidate : current, null);
          if (!limiting) return { usedPercent: null, resetsAt: null, windowDurationMinutes: null, confidence: provider.stale ? "unavailable" : provider.confidence };
          // A stale snapshot must not pace entrustments as if it were fresh
          // quota evidence; degrade it to the conservative count fallback.
          return { usedPercent: limiting.usedPercent, resetsAt: limiting.resetsAt, windowDurationMinutes: limiting.windowDurationMinutes, confidence: provider.stale ? "unavailable" : provider.confidence };
        },
        lastTaskActivity: async (taskId) => {
          const main = (await this.workflowService.listTaskAgentRuns(taskId)).filter((r) => r.lane === "main").at(-1);
          if (!main) return null;
          const records = await this.eventStore.list(main.id);
          return records.filter((r) => r.kind === "text" || r.kind === "tool").at(-1)?.createdAt ?? main.startedAt;
        },
        checkGeminiUsage: async () => {
          if (!this.usageService) return { summary: "未配置额度读取，继续观察任务终态。", maybeAvailable: false };
          const usage = await this.usageService.refreshProvider("gemini");
          return {
            summary: `Gemini 额度来源：${usage.source ?? "不可用"}，状态：${usage.status}。${usage.source === "local" ? "本地重读不能证明恢复。" : "额度读数不能证明原运行会话可安全续跑。"}`,
            maybeAvailable: usage.status === "ready" && !usage.stale && usage.source !== null && usage.source !== "local"
              && usage.windows.length > 0 && usage.windows.every((window) => window.usedPercent !== null && window.usedPercent < 100),
          };
        },
        isDeskBusy: (repoId) => this.isDeskBusy(repoId),
        sendSupervisorDesk: (input) => this.sendManagerDesk({
          repoId: input.repoId,
          message: input.message,
          source: "manager-supervisor",
          actionClass: input.actionClass,
          followupPolicy: input.policy,
          ...(input.targetRunId ? { runId: input.targetRunId } : {}),
        }),
      },
    });
    this.workflowService.subscribe((event) => {
      if (event.kind === "agent-run") {
        this.handleSupervisorWorkflowEvent(event);
      }
    });
  }

  subscribe(listener: (event: TaskRunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeWorkflow(listener: (event: WorkflowEvent) => void): () => void {
    return this.workflowService.subscribe(listener);
  }

  subscribeLiveSessions(listener: (snapshot: LiveSessionSnapshot) => void): () => void {
    this.liveListeners.add(listener);
    return () => this.liveListeners.delete(listener);
  }

  notifyRepoChanged(repoId: string): void {
    this.supervisor.notifyRepoChanged(repoId);
  }

  listManagerFollowups(repoId?: string) { return this.supervisor.list(repoId); }
  subscribeManagerFollowups(listener: (items: ManagerFollowup[]) => void) { return this.supervisor.subscribe(listener); }
  async entrustmentStatus(repoId: string): Promise<EntrustmentStatus> {
    const [items, governors] = await Promise.all([this.supervisor.list(repoId), this.supervisor.governorStates(repoId)]);
    const active = items.filter((r) => r.state === "active");
    const dates = active.flatMap((r) => [
      ...r.tasks.filter((t) => ["waiting", "acting"].includes(t.state) && t.nextCheckAt).map((t) => t.nextCheckAt!),
      ...(r.triage?.checkAt ? [r.triage.checkAt] : []),
    ]).sort();
    return {
      providers: Object.entries(governors).map(([providerId, state]) => ({
        providerId,
        tier: state.tier,
        reason: state.reason,
        dayActions: state.dayActions,
        avgActionCostPercent: state.avgActionCostPercent,
        updatedAt: state.updatedAt,
      })),
      nextCheckAt: dates[0] ?? null,
      needsTriage: active.some((r) => r.needsTriage),
    };
  }
  async updateManagerFollowup(input: UpdateManagerFollowupInput) {
    const record = (await this.supervisor.list()).find((r) => r.id === input.id);
    if (record) this.invalidateManagerInstruction(record.repoId);
    return this.supervisor.update(input);
  }
  private invalidateManagerInstruction(repoId: string): void {
    const live = this.liveMain(deskTaskId(repoId));
    if (live) live.currentHumanMessage = undefined;
  }
  async pauseTaskFollowups(taskId: string): Promise<void> {
    const task = await this.projectService.getTask(taskId);
    const managed = (await this.supervisor.list(task.repoId)).some((r) => ["active", "paused"].includes(r.state) && r.tasks.some((t) => t.taskId === taskId));
    if (!managed) return;
    this.invalidateManagerInstruction(task.repoId);
    await this.supervisor.suspend(task.repoId, task.id);
  }
  wakeManagerFollowups() { return this.supervisor.wake(); }
  private humanFollowupSource(active: ActiveRun): ManagerFollowup["source"] {
    if (!isDeskTaskId(active.taskId) || !active.currentHumanMessage || active.currentTurnSource === "manager-supervisor") throw new Error("A current human Manager message is required; background turns cannot grant authority.");
    return { runId: active.runId, messageId: active.currentHumanMessage.id, text: active.currentHumanMessage.text };
  }
  private async createManagerFollowup(context: ToolContext, input: CreateManagerFollowupInput): Promise<string> {
    const active = this.activeForTool(context);
    const source = this.humanFollowupSource(active);
    const scope = active.currentHumanMessage?.entrustment;
    if (scope) {
      const ids = parseFollowupTaskIdsAllowEmpty(input.taskIds);
      if (scope.taskIds.length !== ids.length || ids.some((id, index) => id !== scope.taskIds[index]))
        throw new Error("Save exactly the tasks selected by the human, in their original priority order.");
      if ((input.startTasks && !scope.startTasks) || (input.repairTasks && !scope.repairTasks)
        || (input.autoAccept && !scope.autoAccept) || (input.createTasks && !scope.createTasks))
        throw new Error("Requested actions exceed the human-selected entrustment scope.");
    }
    return JSON.stringify(await this.supervisor.create(await this.repoIdForRun(active.taskId), input, source, active.target, () => active.currentHumanMessage?.id === source.messageId));
  }
  private async updateManagerFollowupFromTool(context: ToolContext, input: UpdateManagerFollowupInput): Promise<string> {
    const active = this.activeForTool(context);
    // An authorized triage turn maintains its own entrustment's task list only;
    // switches, budget, goal and boundaries stay human-only.
    if (active.currentFollowupPolicy?.kind === "triage")
      return JSON.stringify(await this.supervisor.triageUpdate(active.currentFollowupPolicy, input));
    const source = this.humanFollowupSource(active);
    return JSON.stringify(await this.supervisor.update(input, await this.repoIdForRun(active.taskId), source, active.target, () => active.currentHumanMessage?.id === source.messageId));
  }

  async reconcileSupervisor(repoId: string): Promise<void> {
    return this.supervisor.reconcile(repoId);
  }

  isDeskBusy(repoId: string): boolean {
    const deskId = deskTaskId(repoId);
    const live = this.liveMain(deskId);
    if (!live) return false;
    return !live.sessionIdle || live.sendingFollowup || live.idleHandling || live.pendingFollowups.length > 0;
  }

  private handleSupervisorWorkflowEvent(event: { kind: "agent-run"; taskId: string; agentRun: AgentRun }): void {
    if (isDeskTaskId(event.taskId)) {
      const repoId = repoIdFromDeskTaskId(event.taskId);
      if (!repoId) return;
      if (["idle", "failed", "stopped", "needs_attention"].includes(event.agentRun.status)) {
        void this.supervisor.reconcile(repoId);
      }
      return;
    }
    void (async () => {
      try {
        const task = await this.projectService.getTask(event.taskId);
        if (task?.repoId) {
          void this.supervisor.reconcile(task.repoId);
        }
      } catch {
        // Ignore missing task
      }
    })();
  }

  listLiveSessions(): LiveSessionSnapshot {
    return this.snapshotLiveSessions();
  }

  inspectRuntimes() {
    return this.runtimeFactory.inspectAll();
  }

  async listModels(repoId: string, target: RuntimeTarget): Promise<RuntimeModelCatalog> {
    const key = `${repoId}:${runtimeTargetKey(target)}`;
    const current = this.modelCatalogRequests.get(key);
    if (current) return current;
    const request = this.loadModels(repoId, target).finally(() => {
      if (this.modelCatalogRequests.get(key) === request) this.modelCatalogRequests.delete(key);
    });
    this.modelCatalogRequests.set(key, request);
    return request;
  }

  /** Read persisted history without checking the worktree on passive tray refreshes. */
  listPersistedTaskAgentRuns(taskId: string): Promise<AgentRun[]> {
    return this.workflowService.listTaskAgentRuns(taskId);
  }

  async listTaskAgentRuns(taskId: string): Promise<AgentRun[]> {
    const runs = await this.workflowService.listTaskAgentRuns(taskId);
    if (isDeskTaskId(taskId)) return runs;
    try {
      const livePair = this.livePair(taskId);
      const skipRunIds = livePair ? new Set([livePair.runId]) : undefined;
      // Most task selections have no stale-able run. Avoid Git fingerprinting
      // and a state write until an eligible read-only run/assignment exists.
      if (!this.workflowService.hasStalenessCandidates(taskId, skipRunIds)) return runs;
      const fingerprint = await this.projectService.getWorktreeFingerprint(taskId);
      // A live Pair watches the main Agent change the worktree by design: its
      // start snapshot must not be swept stale mid-watch, or a passive read
      // would dock the watch before it can ever deliver a question. Parked pair
      // runs (no live session) still go stale, so re-inviting starts a new watch.
      const staleRuns = await this.workflowService.refreshStaleness(
        taskId,
        fingerprint,
        skipRunIds,
      );
      if (livePair && staleRuns.some((run) => run.id === livePair.runId)) {
        await this.dockPair(taskId, "Worktree changed.");
      }
    } catch (error) {
      // Removing a stale worktree must not hide the task's persisted run history.
      // There is no current input to compare when the directory is gone, so leave
      // historical run statuses unchanged and let the task remain inspectable.
      if (!isMissingDirectoryError(error)) throw error;
    }
    return this.workflowService.listTaskAgentRuns(taskId);
  }

  listTaskFloorRuns(repoId: string): Promise<FloorRun[]> {
    return this.workflowService.listTaskFloorRuns(repoId);
  }

  getTaskHandoff(taskId: string): Promise<HandoffArtifact | null> {
    return this.workflowService.latestHandoff(taskId);
  }

  listTaskAssignments(taskId: string) {
    return this.workflowService.listTaskAssignments(taskId);
  }

  listRunEvents(runId: string): Promise<RunEventRecord[]> {
    return this.eventStore.list(runId);
  }

  async inspectAgentRunConversation(runId: string): Promise<AgentRunConversationInsight> {
    const run = await this.workflowService.getAgentRun(runId);
    return inspectRunConversation({
      run,
      eventsPath: this.eventStore.eventsFile(runId),
      fs: nodeRunConversationFs({
        homedir: os.homedir(),
        ...(process.env.CODEX_HOME?.trim() ? { codexHome: process.env.CODEX_HOME.trim() } : {}),
      }),
    });
  }

  async revealAgentRunConversationPath(runId: string): Promise<string> {
    const insight = await this.inspectAgentRunConversation(runId);
    const target = conversationRevealPath(insight);
    await mkdir(path.extname(target) ? path.dirname(target) : target, { recursive: true });
    return target;
  }

  getPairQueue(taskId: string): Array<{ id: string; question: string; runId: string; askedAt: string }> {
    let queue = this.pairUndeliveredQuestions.get(taskId);
    if (!queue) {
      queue = [];
      this.pairUndeliveredQuestions.set(taskId, queue);
    }
    return queue;
  }

  async dockPair(taskId: string, reason = "Pair watch was stopped."): Promise<void> {
    this.pairUndeliveredQuestions.delete(taskId);
    this.pairDeliveredThisTurn.delete(taskId);
    this.pairLoopLatch.delete(taskId);
    const livePair = this.livePair(taskId);
    if (livePair) {
      await this.haltActive(livePair, reason);
    }
  }

  async startPairWatch(input: StartPairWatchInput): Promise<AgentRun> {
    const task = await this.projectService.getTask(input.taskId);
    if (["accepted", "abandoned"].includes(task.status)) throw new Error(`Task is ${task.status}.`);
    const runs = await this.workflowService.listTaskAgentRuns(input.taskId);
    const mainRuns = runs.filter((run) => run.lane === "main");
    if (mainRuns.length === 0) throw new Error("Start the task before adding a Pair.");

    const roster = (await this.agentService.listAgents()).filter((agent) => agent.status === "active");
    const agent = roster.find((candidate) => candidate.id === input.agentId);
    if (!agent) throw new Error("Pair must be an active roster Agent.");
    if (agent.id === task.ownerAgentId) throw new Error("The task owner cannot pair with itself.");

    const livePair = this.livePair(input.taskId);
    if (livePair) {
      if (livePair.agentId === input.agentId) {
        return this.workflowService.getAgentRun(livePair.runId);
      }
      throw new Error("Only one Pair may watch this task at a time.");
    }

    const currentFingerprint = await this.projectService.getWorktreeFingerprint(input.taskId);
    const existing = runs.filter((run) => run.lane === "pair" && run.agent.agentId === input.agentId).at(-1) ?? null;
    if (existing) {
      if (existing.inputFingerprint === currentFingerprint && existing.status !== "stale") {
        await this.resumePairRun(existing, input.message?.trim());
        return this.workflowService.getAgentRun(existing.id);
      }
      if (existing.status !== "stale") {
        await this.workflowService.updateAgentRun(existing.id, {
          status: "stale",
          completedAt: new Date().toISOString(),
          issue: "Worktree changed after pair watched.",
        });
      }
    }

    const inventory = await this.runtimeFactory.inspectAll();
    const base = await this.agentService.prepareAgentRun({
      taskId: input.taskId,
      agentId: input.agentId,
      inventory,
      runtimeOverride: input.runtimeOverride ?? null,
    });
    const prepared: PreparedAgentRun = {
      ...base,
      snapshot: { ...base.snapshot, workspaceMode: "read_only", accessCeiling: "ask" },
      effectiveAccessMode: "ask",
    };
    const run = await this.workflowService.createAgentRun({
      taskId: input.taskId,
      lane: "pair",
      prepared,
      inputFingerprint: currentFingerprint,
    });
    const opening = input.message?.trim();
    const parentContext = await this.parentLaneContext(input.taskId, DIRECT_PARENT_MESSAGE_COUNT, DIRECT_PARENT_CONTEXT_MAX);
    const stageInstructions = [
      "You are a read-only navigator sitting with the main Agent (driver). Speak to the main Agent, not the human.",
      "Watch the main-lane digest you are given. Ask at most one sharp question via ask_main_agent when you see a bad assumption, a missed risk, or a cheaper path. If nothing is worth asking, do not call the tool.",
      "Never interrupt; you only run at turn boundaries. Do not loop: after the main Agent answers you, wait for new work.",
      "Read-only: no ownership, no delivery, no ctx mutation, no assigning others.",
      "Visible scope: main-lane user messages + owner text + bounded tool titles. Never side / member / other pair / other direct / other tasks.",
      ...(opening ? ["", "Opening instruction:", opening] : ["", "You are now watching this task. Wait for the next work-turn digest."]),
      ...(parentContext ? ["", "Recent main conversation (oldest to newest):", parentContext] : []),
    ].join("\n");

    const messageText = opening || "You are now watching this task. Wait for the next work-turn digest.";
    await this.executeAgentRun(
      run,
      prepared,
      stageInstructions,
      null,
      null,
      { id: `message_${run.id}`, message: messageText, attachments: [], source: "initial" },
    );
    return this.workflowService.getAgentRun(run.id);
  }

  private async resumePairRun(run: AgentRun, opening?: string): Promise<void> {
    const task = await this.projectService.getTask(run.taskId);
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const resumed: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: "pair",
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: "read_only",
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
    };
    this.listenToService(resumed);
    this.setActive(resumed);
    try {
      await this.workflowService.updateAgentRun(run.id, { status: "starting", issue: null, completedAt: null });
      await this.attachToolSession(resumed);
      await service.start({
        cwd: task.worktreePath,
        accessMode: run.effectiveAccessMode,
        workspaceMode: "read_only",
        target: run.runtimeTarget,
        ...(resumed.toolSession ? { toolSession: resumed.toolSession } : {}),
      });
      let rejoined = false;
      let sessionId: string | null = null;
      if (run.sessionId && service.resumeSession) {
        try {
          await service.resumeSession(run.sessionId);
          sessionId = run.sessionId;
          rejoined = true;
        } catch {
          sessionId = null;
        }
      }
      if (!sessionId) sessionId = await service.createSession(`${run.agent.name} pair sidecar`);
      resumed.sessionId = sessionId;
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      await this.recordAndEmit(resumed, {
        taskId: run.taskId,
        kind: "status",
        status: "running",
        message: rejoined
          ? `Resumed pair watch with ${runtimeLabel(run.runtimeTarget)}.`
          : `Restarted pair watch with ${runtimeLabel(run.runtimeTarget)}.`,
      });
      const message = opening || "Resumed watching this task. Wait for the next work-turn digest.";
      await this.recordAndEmit(resumed, {
        taskId: run.taskId,
        kind: "followup",
        messageId: `followup_${randomBytes(6).toString("hex")}`,
        message,
        attachments: [],
        status: "sent",
        source: "followup",
      });
      await this.recordTurnPrompt(resumed, message, undefined, resumed.target.model ?? undefined, false);
      await service.prompt(sessionId, message, undefined, resumed.target.model ?? undefined);
    } catch (error) {
      this.clearActive(resumed);
      await this.workflowService.updateAgentRun(run.id, {
        status: "failed",
        completedAt: new Date().toISOString(),
        issue: errorMessage(error),
      });
      throw error;
    }
  }

  readImageAttachment(storageId: string): Promise<Uint8Array> {
    return this.eventStore.readImageAttachment(storageId);
  }

  async startSideChat(input: StartSideChatInput): Promise<AgentRun> {
    const task = await this.projectService.getTask(input.taskId);
    assertRunnableTask(task, true);
    if (this.live(input.taskId, "member")) {
      throw new Error("Wait for the assigned squad member to finish before starting a side chat.");
    }
    const active = this.live(input.taskId, "side") ?? this.liveMain(input.taskId);
    if (active) {
      if (active.lane === "side") throw new Error("Finish or stop the current side chat before starting another one.");
      if (!active.sessionIdle) throw new Error("Wait for the active Agent to become idle before starting a side chat.");
      await this.completeAndReleaseActive(active, []);
    }
    const message = input.message.trim() || SIDE_CHAT_DEFAULT_OPENING;
    const inventory = await this.runtimeFactory.inspectAll();
    const base = await this.agentService.prepareAgentRun({
      taskId: input.taskId,
      agentId: input.agentId,
      inventory,
      runtimeOverride: input.runtimeOverride ?? null,
    });
    // Side chats share the main task worktree without owning it, so they are
    // always read-only regardless of the selected Agent workspace mode or access ceiling.
    const prepared: PreparedAgentRun = {
      ...base,
      snapshot: { ...base.snapshot, workspaceMode: "read_only", accessCeiling: "ask" },
      effectiveAccessMode: "ask",
    };
    const snapshot = await this.projectService.captureDeliverySnapshot(input.taskId);
    const run = await this.workflowService.createAgentRun({
      taskId: input.taskId,
      lane: "side",
      prepared,
      inputFingerprint: snapshot.worktreeFingerprint,
    });
    await this.executeAgentRun(
      run,
      prepared,
      message,
      null,
      snapshot,
      { id: `message_${run.id}`, message, attachments: [] },
    );
    return this.workflowService.getAgentRun(run.id);
  }

  async resumeSideChat(input: ResumeSideChatInput): Promise<AgentRun> {
    const run = await this.workflowService.getAgentRun(input.runId);
    if (run.lane !== "side") throw new Error("Only a side chat can be resumed.");
    const message = input.message.trim() || SIDE_CHAT_DEFAULT_FOLLOWUP;
    const liveSide = this.live(run.taskId, "side");
    const live = liveSide?.runId === run.id ? liveSide : this.liveByRunId(run.id);
    if (live) {
      const followup: QueuedFollowup = {
        id: `followup_${randomBytes(6).toString("hex")}`,
        message,
        attachments: [],
        source: "followup",
      };
      live.pendingFollowups.push(followup);
      await this.recordAndEmit(live, {
        taskId: run.taskId,
        kind: "followup",
        messageId: followup.id,
        message,
        attachments: [],
        status: "queued",
        source: "followup",
      });
      if (live.sessionIdle && !live.idleHandling) await this.dispatchNextFollowup(live);
      return this.workflowService.getAgentRun(run.id);
    }
    if (this.live(run.taskId, "member")) {
      throw new Error("Wait for the assigned squad member to finish before resuming a side chat.");
    }
    const currentSide = this.live(run.taskId, "side");
    if (currentSide && currentSide.runId !== run.id) {
      throw new Error("Finish or stop the current side chat before resuming another one.");
    }
    const liveMain = this.liveMain(run.taskId);
    if (liveMain) {
      if (!liveMain.sessionIdle) throw new Error("Wait for the active Agent to become idle before resuming a side chat.");
      await this.completeAndReleaseActive(liveMain, []);
    }
    if (run.status === "stale") throw new Error("This side chat inspected an older worktree snapshot. Start a new side chat instead.");
    if (run.status === "completed") throw new Error("This side chat was already sent to the main Agent. Start a new side chat instead.");
    if (!["idle", "needs_attention", "stopped", "failed"].includes(run.status)) {
      throw new Error("Wait for the side chat to finish responding before resuming it.");
    }
    const task = await this.projectService.getTask(run.taskId);
    assertRunnableTask(task, true);
    const currentFingerprint = await this.projectService.getWorktreeFingerprint(run.taskId);
    if (currentFingerprint !== run.inputFingerprint) {
      await this.workflowService.updateAgentRun(run.id, {
        status: "stale",
        completedAt: new Date().toISOString(),
        issue: "Worktree changed while this read-only side chat was open.",
      });
      throw new Error("The worktree changed since this side chat was opened. Start a new side chat against the current snapshot.");
    }
    // Reactivate the same AgentRun so the drawer keeps one continuous timeline.
    // The runtime process is gone, so rejoin the persisted provider session when
    // the runtime supports it; otherwise start a fresh session re-seeded with
    // the recorded transcript.
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const resumed: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: "side",
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: run.agent.workspaceMode,
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
    };
    this.listenToService(resumed);
    this.setActive(resumed);
    try {
      await this.workflowService.updateAgentRun(run.id, { status: "starting", issue: null, completedAt: null });
      await service.start({
        cwd: task.worktreePath,
        accessMode: run.effectiveAccessMode,
        workspaceMode: "read_only",
        target: run.runtimeTarget,
      });
      const rejoined = await this.tryResumeSession(service, run.sessionId, run.runtimeTarget);
      const sessionId = rejoined ? run.sessionId! : await service.createSession(`${run.agent.name} side chat`);
      resumed.sessionId = sessionId;
      // Capture the transcript before the new user message is recorded, so the
      // re-seed prompt never echoes the message it is about to deliver.
      const transcript = rejoined ? null : await this.transcriptExcerpt(run.id);
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      await this.recordAndEmit(resumed, {
        taskId: run.taskId,
        kind: "status",
        status: "running",
        message: rejoined
          ? `Resumed the side chat with ${runtimeLabel(run.runtimeTarget)}.`
          : `Restarted the side chat with ${runtimeLabel(run.runtimeTarget)} from the recorded transcript.`,
      });
      await this.recordAndEmit(resumed, {
        taskId: run.taskId,
        kind: "followup",
        messageId: `followup_${randomBytes(6).toString("hex")}`,
        message,
        attachments: [],
        status: "sent",
        source: "followup",
      });
      if (rejoined) {
        await this.recordTurnPrompt(resumed, message, undefined, resumed.target.model ?? undefined, false);
        await service.prompt(sessionId, message, undefined, resumed.target.model ?? undefined);
      } else {
        const briefing = await this.projectService.getTaskBriefing(run.taskId) ?? await this.projectService.buildTaskBriefing(run.taskId);
        const stageInstructions = [
          "This side chat was restarted after its previous session ended. Continue the advisory conversation from the recorded transcript.",
          ...(transcript ? [`Transcript so far:\n\n${transcript}`] : []),
          `Latest message from the user:\n\n${message}`,
        ].join("\n\n");
        const prompt = this.promptBuilder.build({ task, briefing, agent: run.agent, lane: "side", stageInstructions, handoff: null, repositorySnapshot: null });
        await this.recordTurnPrompt(resumed, prompt.prompt, prompt.system, resumed.target.model ?? undefined, false);
        await service.prompt(sessionId, prompt.prompt, prompt.system, resumed.target.model ?? undefined);
      }
    } catch (error) {
      if (resumed.reconnect?.turnPrompt && await this.retryOrFailActiveRun(resumed, errorMessage(error))) {
        return this.workflowService.getAgentRun(run.id);
      }
      await this.failActiveRun(resumed, error);
      throw error;
    }
    return this.workflowService.getAgentRun(run.id);
  }

  async finishSideChat(runId: string): Promise<string> {
    const run = await this.workflowService.getAgentRun(runId);
    if (run.lane !== "side") throw new Error("Only a side chat can be sent to the main Agent.");
    if (run.status === "stale") throw new Error("This side chat inspected an older worktree snapshot. Start a new side chat before sending advice to main.");
    const stored = await this.sideChatSummary(run.id);
    if (stored) return stored;
    if (run.status === "completed") throw new Error("The completed side chat has no summary to send.");
    const liveSide = this.live(run.taskId, "side");
    const active = liveSide?.runId === run.id ? liveSide : this.liveByRunId(run.id);
    if (!active || active.runId !== run.id || active.lane !== "side") {
      // The session is gone (app restart, ended chat, or a failed run) but the
      // recorded transcript may still hold advice worth sending to main.
      if (["pending", "starting", "running", "checking", "needs_permission", "needs_input"].includes(run.status)) {
        throw new Error("This side chat is no longer active.");
      }
      const currentFingerprint = await this.projectService.getWorktreeFingerprint(run.taskId);
      if (currentFingerprint !== run.inputFingerprint) {
        await this.workflowService.updateAgentRun(run.id, {
          status: "stale",
          completedAt: new Date().toISOString(),
          issue: "Worktree changed while this read-only side chat was open.",
        });
        throw new Error("The worktree changed while this side chat was open. Start a new side chat against the current snapshot.");
      }
      const summary = await this.sideChatTranscriptSummary(run.id);
      if (!summary) throw new Error("This side chat has no recorded reply to send.");
      await this.workflowService.updateAgentRun(run.id, {
        status: "completed",
        outputFingerprint: hashText(`${currentFingerprint}\0${summary}`),
        completedAt: new Date().toISOString(),
        issue: null,
      });
      await this.eventStore.append({ runId: run.id, taskId: run.taskId, kind: "side-chat-summary", payload: { summary } });
      this.emit({
        taskId: run.taskId,
        runId: run.id,
        agentId: run.agent.agentId,
        lane: run.lane,
        kind: "side-chat-summary",
        summary,
        occurredAt: new Date().toISOString(),
      });
      return summary;
    }
    if (!active.sessionIdle) throw new Error("Wait for the side Agent to finish responding before sending the chat to main.");
    const currentFingerprint = await this.projectService.getWorktreeFingerprint(active.taskId);
    if (currentFingerprint !== run.inputFingerprint) {
      await this.workflowService.updateAgentRun(run.id, {
        status: "stale",
        completedAt: new Date().toISOString(),
        issue: "Worktree changed while this read-only side chat was open.",
      });
      await this.releaseActive(active);
      throw new Error("The worktree changed while this side chat was open. Start a new side chat against the current snapshot.");
    }
    const summary = await this.requestSideChatSummary(active);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      runId: active.runId,
      agentId: active.agentId,
      kind: "side-chat-summary",
      summary,
    });
    await this.completeAndReleaseActive(active, [], hashText(`${currentFingerprint}\0${active.outputText}`));
    return summary;
  }

  /** Card follow-up: queue into the live direct session or resume the ended one. */
  private async sendDirectCardFollowup(taskId: string, runId: string, message: string): Promise<void> {
    const run = await this.workflowService.getAgentRun(runId);
    if (run.taskId !== taskId) throw new Error("That direct conversation belongs to another task.");
    if (run.lane !== "direct") throw new Error("Card follow-ups target a direct @ conversation run.");
    const live = this.liveByRunId(run.id);
    if (live) {
      const followup: QueuedFollowup = { id: `followup_${randomBytes(6).toString("hex")}`, message, attachments: [], source: "direct-mention" };
      live.pendingFollowups.push(followup);
      await this.recordAndEmit(live, {
        taskId,
        kind: "followup",
        messageId: followup.id,
        message,
        attachments: [],
        status: "queued",
        source: "direct-mention",
      });
      if (live.sessionIdle && !live.idleHandling) await this.dispatchNextFollowup(live);
      return;
    }
    if (run.status === "stale" || run.status === "completed") {
      throw new Error("This direct conversation is closed. @ the Agent again from the main composer.");
    }
    if (!["idle", "needs_attention", "stopped", "failed"].includes(run.status)) {
      throw new Error("Wait for the direct conversation to finish responding before sending.");
    }
    await this.resumeDirectRun(run, message);
  }

  /**
   * User message with @mentions from the main composer: record it on the main
   * timeline, then start or resume one read-only direct run per mentioned Agent.
   * The owner is never queued and never woken by these messages.
   */
  private async sendMentionFollowup(taskId: string, message: string, mentions: AgentMention[]): Promise<void> {
    const task = await this.projectService.getTask(taskId);
    if (["accepted", "abandoned"].includes(task.status)) throw new Error(`Task is ${task.status}.`);
    const roster = (await this.agentService.listAgents()).filter((agent) => agent.status === "active");
    const seen = new Set<string>();
    const resolved: AgentMention[] = [];
    for (const mention of mentions) {
      if (seen.has(mention.agentId)) continue;
      seen.add(mention.agentId);
      const agent = roster.find((candidate) => candidate.id === mention.agentId);
      if (!agent) throw new Error(`Agent ${mention.agentId} is not on the active roster.`);
      if (agent.id === task.ownerAgentId) throw new Error("@ another Agent, not the task owner — the main composer already talks to the owner.");
      const livePair = this.livePair(taskId);
      if (livePair && livePair.agentId === agent.id) {
        throw new Error(`${agent.name} is already watching as Pair.`);
      }
      resolved.push({
        agentId: agent.id,
        name: agent.name,
        ...(mention.runtimeOverride ? { runtimeOverride: mention.runtimeOverride } : {}),
      });
      if (resolved.length > MENTION_LIMIT) throw new Error(`Mention at most ${MENTION_LIMIT} Agents per message.`);
    }
    // Validate every target before recording the message or interrupting a conversation.
    const inventory = await this.runtimeFactory.inspectAll();
    for (const mention of resolved) {
      const agent = roster.find((candidate) => candidate.id === mention.agentId)!;
      if (agent.id === MANAGER_AGENT_ID) {
        if (mention.runtimeOverride) {
          const liveDesk = this.liveMain(deskTaskId(task.repoId));
          const resolvedTarget = resolveInventoryRuntimeTarget(mention.runtimeOverride, inventory);
          if (liveDesk && !this.canReuseConversation(liveDesk.target, resolvedTarget) && !liveDesk.sessionIdle) {
            throw new Error("Wait for the Manager to finish this turn before switching runtimes.");
          }
        }
        continue;
      }
      const runtimeOverride = mention.runtimeOverride ?? agent.runtimeDefaults;
      const prepared = await this.agentService.prepareAgentRun({ taskId, agentId: agent.id, inventory, ...(runtimeOverride ? { runtimeOverride } : {}) });
      const live = this.liveDirects(taskId).find((active) => active.agentId === agent.id);
      if (live && !this.canReuseConversation(live.target, prepared.runtimeTarget)
        && (!live.sessionIdle || live.pendingFollowups.length > 0 || live.sendingFollowup)) {
        throw new Error(`${agent.name} is still replying. Wait for the reply or stop the conversation before changing its runtime.`);
      }
    }
    const runs = await this.workflowService.listTaskAgentRuns(taskId);
    const latestMain = runs.filter((run) => run.lane === "main").at(-1) ?? null;
    if (!latestMain) throw new Error("Start the task before @-mentioning Agents.");
    // Persist the sent message on the latest main run so the parent timeline
    // shows it, without queueing anything for the owner.
    const messageId = `followup_${randomBytes(6).toString("hex")}`;
    const record = await this.eventStore.append({
      runId: latestMain.id,
      taskId,
      kind: "followup",
      payload: { messageId, message, attachments: [], status: "sent", source: "direct-mention", mentions: resolved },
    });
    this.emit({
      taskId,
      runId: latestMain.id,
      agentId: latestMain.agent.agentId,
      lane: "main",
      kind: "followup",
      messageId,
      message,
      attachments: [],
      status: "sent",
      source: "direct-mention",
      mentions: resolved,
      recordId: record.id,
      sequence: record.sequence,
      occurredAt: record.createdAt,
    });
    for (const mention of resolved) {
      if (mention.agentId === MANAGER_AGENT_ID) {
        await this.routeMentionToManagerDesk(task, message, null, mention.runtimeOverride ?? null);
        const activeMain = this.liveMain(taskId);
        if (activeMain) {
          await this.recordAndEmit(activeMain, {
            taskId,
            kind: "status",
            status: task.status,
            message: "Notified Manager Desk.",
          }).catch(() => undefined);
        }
        continue;
      }
      await this.mentionDirectRun(taskId, mention, message, null);
    }
  }

  /** Route a task-level @Manager mention to the project's Manager Desk. */
  private async routeMentionToManagerDesk(
    task: TaskRecord,
    message: string,
    invitedBy: string | null,
    runtimeOverride?: RuntimeTarget | null,
  ): Promise<void> {
    const deskId = deskTaskId(task.repoId);
    const liveDesk = this.liveMain(deskId);
    const trimmed = message.trim();
    const isAgentMention = invitedBy !== null;
    const deskMessage = !isAgentMention
      ? [
          "[Task @Manager from user]",
          `Task: ${task.id} (${task.title})`,
          `Status: ${task.status}`,
          "",
          trimmed,
        ].join("\n")
      : [
          `[Task @Manager from agent ${invitedBy}]`,
          `Task: ${task.id} (${task.title})`,
          `Status: ${task.status}`,
          "Note: This mention came from the task's Agent, not a human acceptance order. Inspect the task and report to the user (or use message_task_owner to request fixes). Do not call accept_task without explicit human approval.",
          "",
          trimmed,
        ].join("\n");
    await this.sendManagerDesk({
      repoId: task.repoId,
      message: deskMessage,
      ...(liveDesk ? { runId: liveDesk.runId } : {}),
      ...(isAgentMention ? { source: "direct-mention" as const } : {}),
      ...(!isAgentMention && runtimeOverride ? { runtimeTarget: runtimeOverride } : {}),
    });
  }

  /** Start or resume the single direct run between this Agent and the task. */
  private async mentionDirectRun(taskId: string, mention: AgentMention, message: string, invitedBy: string | null): Promise<void> {
    const inventory = await this.runtimeFactory.inspectAll();
    const agent = (await this.agentService.listAgents()).find((candidate) => candidate.id === mention.agentId);
    const runtimeOverride = mention.runtimeOverride ?? agent?.runtimeDefaults;
    const base = await this.agentService.prepareAgentRun({ taskId, agentId: mention.agentId, inventory, ...(runtimeOverride ? { runtimeOverride } : {}) });
    const live = this.liveDirects(taskId).find((active) => active.agentId === mention.agentId);
    if (live && (invitedBy !== null || this.canReuseConversation(live.target, base.runtimeTarget))) {
      if (!invitedBy) {
        live.target = base.runtimeTarget;
        await this.workflowService.updateAgentRun(live.runId, { runtimeTarget: base.runtimeTarget });
      }
      const followup: QueuedFollowup = { id: `followup_${randomBytes(6).toString("hex")}`, message, attachments: [], source: "direct-mention" };
      live.pendingFollowups.push(followup);
      await this.recordAndEmit(live, {
        taskId,
        kind: "followup",
        messageId: followup.id,
        message,
        attachments: [],
        status: "queued",
        source: "direct-mention",
      });
      if (live.sessionIdle && !live.idleHandling) await this.dispatchNextFollowup(live);
      return;
    }
    const liveBrief = live ? await this.captureSessionBrief({
      active: live, sessionId: live.sessionId, target: live.target,
      cwd: await this.workspaceRootFor(taskId), accessMode: live.accessMode,
      workspaceMode: "read_only", runId: live.runId,
    }) : null;
    if (live) await this.stopAgentRun(live.runId);
    const runs = await this.workflowService.listTaskAgentRuns(taskId);
    const ended = runs.filter((run) => run.lane === "direct"
      && run.agent.agentId === mention.agentId
      && ["idle", "needs_attention", "stopped", "failed"].includes(run.status)).at(-1) ?? null;
    if (ended) {
      await this.resumeDirectRun(ended, message, invitedBy ? ended.runtimeTarget : base.runtimeTarget, live ? liveBrief : undefined);
      return;
    }
    // Direct conversations share the task worktree without owning it: always
    // read-only, regardless of the mentioned Agent's roster workspace mode.
    const prepared: PreparedAgentRun = {
      ...base,
      snapshot: { ...base.snapshot, workspaceMode: "read_only", accessCeiling: "ask" },
      effectiveAccessMode: "ask",
    };
    const fingerprint = await this.projectService.getWorktreeFingerprint(taskId);
    const run = await this.workflowService.createAgentRun({
      taskId,
      lane: "direct",
      prepared,
      inputFingerprint: fingerprint,
      ...(invitedBy ? { invitedBy } : {}),
    });
    const parentContext = await this.parentLaneContext(taskId, DIRECT_PARENT_MESSAGE_COUNT, DIRECT_PARENT_CONTEXT_MAX, mention.agentId);
    const stageInstructions = [
      invitedBy
        ? (invitedBy === "Manager"
          ? "Manager mentioned you on this task for a review. Reply directly to that message."
          : `${invitedBy}, the owning Agent of this task, mentioned you in the main conversation. Reply directly to that message.`)
        : "The user mentioned you in the main conversation of this task. Reply directly to that message.",
      "",
      "Mentioning message:",
      message,
      ...(parentContext ? ["", "Recent main conversation (oldest to newest):", parentContext] : []),
    ].join("\n");
    await this.executeAgentRun(
      run,
      prepared,
      stageInstructions,
      null,
      null,
      { id: `message_${run.id}`, message, attachments: [], source: "direct-mention" },
    );
  }

  /** Resume an ended direct run on the same run id, like side-chat resume. */
  private async resumeDirectRun(run: AgentRun, message: string, target = run.runtimeTarget, capturedBrief?: string | null): Promise<void> {
    const previousTarget = run.runtimeTarget;
    run = await this.workflowService.updateAgentRun(run.id, { runtimeTarget: target });
    const task = await this.projectService.getTask(run.taskId);
    const compatibleSession = this.canReuseConversation(previousTarget, target);
    const handoffBrief = !compatibleSession && capturedBrief === undefined
      ? await this.captureSessionBrief({
          sessionId: run.sessionId,
          target: previousTarget,
          cwd: task.worktreePath,
          accessMode: run.effectiveAccessMode,
          workspaceMode: "read_only",
          runId: run.id,
        })
      : capturedBrief;
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const resumed: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: "direct",
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: "read_only",
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
    };
    this.listenToService(resumed);
    this.setActive(resumed);
    try {
      await this.workflowService.updateAgentRun(run.id, { status: "starting", issue: null, completedAt: null });
      await this.attachToolSession(resumed);
      await service.start({
        cwd: task.worktreePath,
        accessMode: run.effectiveAccessMode,
        workspaceMode: "read_only",
        target: run.runtimeTarget,
        ...(resumed.toolSession ? { toolSession: resumed.toolSession } : {}),
      });
      const rejoined = compatibleSession && await this.tryResumeSession(service, run.sessionId, target);
      const transcript = rejoined
        ? null
        : handoffBrief !== undefined
          ? handoffBrief
          : compatibleSession
            ? await this.transcriptExcerpt(run.id)
            : null;
      const sessionId = rejoined ? run.sessionId! : await service.createSession(`${run.agent.name} direct conversation`);
      resumed.sessionId = sessionId;
      // Capture the transcript before the new message is recorded so a re-seed
      // never echoes the message it is about to deliver.
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      await this.recordAndEmit(resumed, {
        taskId: run.taskId,
        kind: "status",
        status: "running",
        message: rejoined
          ? `Resumed the direct conversation with ${runtimeLabel(run.runtimeTarget)}.`
          : `Restarted the direct conversation with ${runtimeLabel(run.runtimeTarget)} from the recorded transcript.`,
      });
      await this.recordAndEmit(resumed, {
        taskId: run.taskId,
        kind: "followup",
        messageId: `followup_${randomBytes(6).toString("hex")}`,
        message,
        attachments: [],
        status: "sent",
        source: "direct-mention",
      });
      if (rejoined) {
        await this.recordTurnPrompt(resumed, message, undefined, resumed.target.model ?? undefined, false);
        await service.prompt(sessionId, message, undefined, resumed.target.model ?? undefined);
      } else {
        const briefing = await this.projectService.getTaskBriefing(run.taskId) ?? await this.projectService.buildTaskBriefing(run.taskId);
        const parentContext = await this.parentLaneContext(run.taskId, DIRECT_PARENT_MESSAGE_COUNT, DIRECT_PARENT_CONTEXT_MAX, run.agent.agentId);
        const stageInstructions = [
          "This direct @ conversation was restarted after its previous session ended. Continue the conversation from the recorded transcript.",
          ...(transcript ? [`Transcript so far:\n\n${transcript}`] : []),
          ...(parentContext ? [`Recent main conversation (oldest to newest):\n\n${parentContext}`] : []),
          `Latest message:\n\n${message}`,
        ].join("\n\n");
        const prompt = this.promptBuilder.build({ task, briefing, agent: run.agent, lane: "direct", stageInstructions, handoff: null, repositorySnapshot: null });
        await this.recordTurnPrompt(resumed, prompt.prompt, prompt.system, resumed.target.model ?? undefined, false);
        await service.prompt(sessionId, prompt.prompt, prompt.system, resumed.target.model ?? undefined);
      }
    } catch (error) {
      if (resumed.reconnect?.turnPrompt && await this.retryOrFailActiveRun(resumed, errorMessage(error))) {
        return;
      }
      await this.failActiveRun(resumed, error);
      throw error;
    }
  }

  /**
   * Parse the owner turn's text for @mentions once it goes idle and spawn or
   * resume direct runs. Unresolved or ambiguous tokens never spawn anything;
   * they are noted on the owner run. Failures here never fail the owner run.
   */
  private async spawnDirectMentionsFromOwnerTurn(active: ActiveRun): Promise<void> {
    const baseline = Math.min(active.mentionScanBaseline ?? 0, active.outputText.length);
    active.mentionScanBaseline = active.outputText.length;
    const text = active.outputText.slice(baseline);
    if (!text.includes("@")) return;
    const roster = (await this.agentService.listAgents()).filter((agent) => agent.status === "active");
    const resolution = parseMentions(text, roster, active.agentId);
    if (resolution.mentions.length === 0 && resolution.unresolved.length === 0 && !(resolution.invalid && resolution.invalid.length > 0)) return;
    const notes: string[] = [];
    for (const token of resolution.unresolved) notes.push(`@${token} did not match a single active roster Agent`);
    for (const token of resolution.dropped) notes.push(`@${token} exceeded the ${MENTION_LIMIT}-mention limit`);
    for (const item of resolution.invalid ?? []) notes.push(item);
    if (notes.length > 0) {
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: `No direct conversation started: ${notes.join("; ")}.`,
      });
    }
    const ownerName = (await this.workflowService.getAgentRun(active.runId)).agent.name;
    for (const mention of resolution.mentions) {
      if (this.livePair(active.taskId)?.agentId === mention.agentId) {
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "status",
          status: "running",
          message: `No direct conversation started: ${mention.name} is already watching as Pair.`,
        }).catch(() => undefined);
        continue;
      }
      try {
        if (mention.agentId === MANAGER_AGENT_ID && !isDeskTaskId(active.taskId)) {
          const task = await this.projectService.getTask(active.taskId);
          await this.routeMentionToManagerDesk(task, text.trim().slice(0, 4000), ownerName, null);
          await this.recordAndEmit(active, {
            taskId: active.taskId,
            kind: "status",
            status: "running",
            message: "Notified Manager Desk.",
          }).catch(() => undefined);
          continue;
        }
        await this.mentionDirectRun(active.taskId, mention, text.trim().slice(0, 4000), ownerName);
      } catch (error) {
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "status",
          status: "running",
          message: `Could not start the direct conversation with ${mention.name}: ${errorMessage(error)}`,
        }).catch(() => undefined);
      }
    }
  }

  /** Messages of this task's main lane only: initial request, user follow-ups, and owner assistant text. */
  private async parentLaneMessages(taskId: string, excludeDirectAgentId?: string): Promise<Array<{ role: "user" | "assistant"; name: string; text: string; createdAt: string }>> {
    const [task, runs] = await Promise.all([
      this.projectService.getTask(taskId),
      this.workflowService.listTaskAgentRuns(taskId),
    ]);
    const mainRuns = runs.filter((run) => run.lane === "main");
    const messages: Array<{ role: "user" | "assistant"; name: string; text: string; createdAt: string }> = [{
      role: "user",
      name: "User",
      text: task.initialMessage ?? task.title,
      createdAt: task.createdAt,
    }];
    for (const run of mainRuns) {
      const events = await this.eventStore.list(run.id);
      let assistant = "";
      let assistantAt = "";
      const flushAssistant = () => {
        const text = assistant.trim();
        assistant = "";
        if (text) messages.push({ role: "assistant", name: run.agent.name, text, createdAt: assistantAt });
      };
      for (const record of events) {
        if (record.kind === "text" && typeof record.payload.text === "string") {
          assistant += record.payload.text;
          assistantAt = record.createdAt;
          continue;
        }
        // Squad-assignment result blobs are leader-only; direct mentions are user messages.
        if (record.kind === "followup"
          && typeof record.payload.message === "string"
          && record.payload.message.trim()
          && record.payload.status === "sent"
          && record.payload.source !== "initial"
          && record.payload.source !== "squad-assignment"
          && !(record.payload.source === "direct-mention"
            && excludeDirectAgentId
            && Array.isArray(record.payload.mentions)
            && record.payload.mentions.some((mention) => mention.agentId === excludeDirectAgentId))) {
          flushAssistant();
          const name = record.payload.source === "pair-question"
            ? (typeof record.payload.pairAgentName === "string" ? `Pair (${record.payload.pairAgentName})` : "Pair")
            : record.payload.source === "manager-intervention"
              ? "Manager"
              : "User";
          messages.push({ role: "user", name, text: record.payload.message.trim(), createdAt: record.createdAt });
        }
      }
      flushAssistant();
    }
    return messages;
  }

  /** The last `limit` main-lane messages, hard-capped at `cap` characters. */
  private async parentLaneContext(taskId: string, limit: number, cap: number, excludeDirectAgentId?: string): Promise<string> {
    // Direct messages have their own sent/cancelled history. Do not re-inject
    // this Agent's main-timeline mirrors (which can include an undelivered send).
    const page = (await this.parentLaneMessages(taskId, excludeDirectAgentId)).slice(-limit);
    const joined = page.map((message) => `${message.name}: ${message.text}`).join("\n\n");
    return joined.length > cap ? `…\n\n${joined.slice(-cap)}` : joined;
  }

  /**
   * One compact notice for the owner's next prompt when the user talked to
   * Agents directly since the owner's last turn. Computed from recorded event
   * timestamps, never a transcript; owner-invited directs are excluded.
   */
  private async directActivityNotice(taskId: string, excludeMessageId?: string): Promise<string | null> {
    const runs = await this.workflowService.listTaskAgentRuns(taskId);
    const mainRuns = runs.filter((run) => run.lane === "main");
    const directRuns = runs.filter((run) => run.lane === "direct" && !run.invitedBy);
    if (mainRuns.length === 0 || directRuns.length === 0) return null;
    let ownerLastAt = "";
    for (const run of mainRuns) {
      for (const record of await this.eventStore.list(run.id)) {
        if (record.kind !== "text" && record.kind !== "followup") continue;
        // The follow-up being dispatched right now is already recorded; it is
        // the owner's current turn, not a boundary for direct activity.
        if (excludeMessageId && record.kind === "followup" && record.payload.messageId === excludeMessageId) continue;
        // @-mention messages on the main timeline are not owner turns either:
        // the boundary stays at the owner's last actual message.
        if (record.kind === "followup" && record.payload.source === "direct-mention") continue;
        if (record.createdAt > ownerLastAt) ownerLastAt = record.createdAt;
      }
    }
    const parts: string[] = [];
    for (const run of directRuns) {
      let count = 0;
      let previousKind = "";
      for (const record of await this.eventStore.list(run.id)) {
        // Same-millisecond records as the owner's last message still count:
        // sequential appends can share a timestamp.
        if (record.createdAt < ownerLastAt) {
          previousKind = record.kind;
          continue;
        }
        if (record.kind === "followup" && record.payload.status === "sent") count += 1;
        else if (record.kind === "text" && previousKind !== "text") count += 1;
        previousKind = record.kind;
      }
      if (count > 0) parts.push(`${run.agent.name} (${count} message${count === 1 ? "" : "s"})`);
    }
    if (parts.length === 0) return null;
    return `Since your last turn, the user talked directly with ${parts.join(", ")}. This is not accepted Context; the cards in the timeline are the record.`;
  }

  /** read_parent_transcript: paged older main-lane messages for a direct run. */
  private async executeReadParentTranscript(context: ToolContext, input: ReadParentTranscriptInput): Promise<string> {
    const active = this.activeForTool(context);
    if (active.lane !== "direct" && active.lane !== "pair") throw new Error("Only a direct @ conversation or pair watch can read the parent transcript.");
    const before = input.before;
    const page = (await this.parentLaneMessages(context.taskId))
      .filter((message) => !before || message.createdAt < before)
      .slice(-input.limit);
    if (page.length === 0) return "No earlier main-conversation messages.";
    const joined = page.map((message) => {
      const text = message.text.length > DIRECT_TRANSCRIPT_MESSAGE_MAX
        ? `${message.text.slice(0, DIRECT_TRANSCRIPT_MESSAGE_MAX)}…`
        : message.text;
      return `[${message.createdAt}] ${message.name}: ${text}`;
    }).join("\n\n");
    return joined.length > DIRECT_TRANSCRIPT_TOTAL_MAX ? `…\n\n${joined.slice(-DIRECT_TRANSCRIPT_TOTAL_MAX)}` : joined;
  }

  /** read_task_transcript: bounded cross-task main-lane history for Manager. */
  private async executeReadTaskTranscript(context: ToolContext, input: ReadTaskTranscriptInput): Promise<string> {
    const active = this.activeForTool(context);
    if (!isDeskTaskId(active.taskId)) throw new Error("Only Manager can read another task's transcript.");
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    const page = (await this.parentLaneMessages(task.id))
      .filter((message) => !input.before || message.createdAt < input.before)
      .slice(-input.limit);
    if (page.length === 0) return "No earlier main-conversation messages.";
    const joined = page.map((message) => {
      const text = message.text.length > DIRECT_TRANSCRIPT_MESSAGE_MAX
        ? `${message.text.slice(0, DIRECT_TRANSCRIPT_MESSAGE_MAX)}…`
        : message.text;
      return `[${message.createdAt}] ${message.name}: ${text}`;
    }).join("\n\n");
    return joined.length > DIRECT_TRANSCRIPT_TOTAL_MAX ? `…\n\n${joined.slice(-DIRECT_TRANSCRIPT_TOTAL_MAX)}` : joined;
  }

  private async executeAskMainAgent(context: ToolContext, input: AskMainAgentInput): Promise<string> {
    const active = this.activeForTool(context);
    if (active.lane !== "pair") throw new Error("Only a pair sidecar can ask the main Agent.");
    if (this.pairDeliveredThisTurn.has(active.taskId)) {
      throw new Error("already asked this turn");
    }
    const queue = this.getPairQueue(active.taskId);
    if (queue.length >= 3) {
      throw new Error("queue full");
    }
    const record = {
      id: `pair_q_${randomBytes(6).toString("hex")}`,
      question: input.question,
      runId: active.runId,
      askedAt: new Date().toISOString(),
    };
    queue.push(record);
    return JSON.stringify({ question: input.question, status: "queued" });
  }

  private async executeMessageTaskOwner(context: ToolContext, input: MessageTaskOwnerInput): Promise<string> {
    const active = this.activeForTool(context);
    if (!isDeskTaskId(active.taskId)) throw new Error("Only Manager can message another task's owner.");
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot be messaged.`);
    }
    if (!task.conversation && !task.agentSnapshot) {
      throw new Error("Task has no owner session to message.");
    }
    const liveMain = this.liveMain(task.id);
    const wakeIdle = Boolean(liveMain?.sessionIdle && !liveMain.idleHandling && !liveMain.sendingFollowup);
    if (active.currentFollowupPolicy) {
      await this.supervisor.assertAuthorized(active.currentFollowupPolicy, task.id, "message_task_owner");
      // No queued background commands and no fresh fallback. The existing idle owner is the entire execution surface.
      if (!liveMain?.sessionIdle || liveMain.idleHandling || liveMain.sendingFollowup || !liveMain.sessionId
        || this.sessionRuntimeDiffers(liveMain, task) || this.sessionAccessModeDiffers(liveMain, task)) throw new Error("Original owner session is unavailable or busy; review before continuing. No replacement session was created.");
      const policy = active.currentFollowupPolicy;
      const messageId = `manager_${policy.actionId}`;
      await this.recordAndEmit(liveMain, { taskId: task.id, kind: "followup", messageId, message: input.message, attachments: [], status: "queued", source: "manager-intervention" });
      await this.supervisor.assertAuthorized(policy, task.id, "message_task_owner");
      if (!this.isCurrentActive(liveMain) || !liveMain.sessionIdle || liveMain.pendingFollowups.length) throw new Error("Owner session changed before dispatch.");
      liveMain.sessionIdle = false;
      try {
        await this.workflowService.updateAgentRun(liveMain.runId, { status: "running", issue: null, completedAt: null });
        await this.supervisor.assertAuthorized(policy, task.id, "message_task_owner", true);
        if (!this.isCurrentActive(liveMain) || liveMain.stopping) throw new Error("Owner session stopped before dispatch.");
        await liveMain.service.prompt(liveMain.sessionId, ownerFollowupPromptText({ message: input.message, source: "manager-intervention" }), undefined, liveMain.target.model ?? undefined);
        await this.recordAndEmit(liveMain, { taskId: task.id, kind: "followup", messageId, message: input.message, attachments: [], status: "sent", source: "manager-intervention" });
        await this.supervisor.result(policy, `已向 ${task.title} 的原会话发送一次修正`);
      } catch (e) {
        await this.supervisor.finishTurn(policy, errorMessage(e));
        throw e;
      }
      return JSON.stringify({ taskId: task.id, status: "sent" });
    }
    await this.sendFollowup({
      taskId: task.id,
      message: input.message,
      source: "manager-intervention",
      ...(input.reason ? { reason: input.reason } : {}),
    });
    const delivery = !liveMain || wakeIdle ? "sent" : "queued";
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: delivery === "queued"
        ? `Queued a Manager intervention for task ${task.title}.`
        : `Messaged the owner of task ${task.title}.`,
    });
    return JSON.stringify({
      taskId: task.id,
      title: task.title,
      status: delivery,
      reason: input.reason,
      deliveredAt: new Date().toISOString(),
    });
  }

  private async executeMentionTaskAgent(context: ToolContext, input: MentionTaskAgentInput): Promise<string> {
    const active = this.activeForTool(context);
    if (!isDeskTaskId(active.taskId)) throw new Error("Only Manager can mention an Agent on another task.");
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot be messaged.`);
    }
    const runs = await this.workflowService.listTaskAgentRuns(task.id);
    const latestMain = runs.filter((run) => run.lane === "main").at(-1) ?? null;
    if (!latestMain) throw new Error("Start the task before mentioning Agents.");

    const roster = (await this.agentService.listAgents()).filter((agent) => agent.status === "active");
    const agent = roster.find((candidate) => candidate.id === input.agentId);
    if (!agent) throw new Error(`Agent ${input.agentId} is not on the active roster.`);
    if (agent.id === task.ownerAgentId) {
      throw new Error(`Agent ${agent.name} is the owning Agent of this task; use message_task_owner to message the owner.`);
    }
    if (agent.id === MANAGER_AGENT_ID) {
      throw new Error("Manager cannot mention itself on a construction task.");
    }
    const livePair = this.livePair(task.id);
    if (livePair && livePair.agentId === agent.id) {
      throw new Error(`${agent.name} is already watching as Pair.`);
    }

    const mention: AgentMention = {
      agentId: agent.id,
      name: agent.name,
      ...(input.runtimeOverride ? { runtimeOverride: input.runtimeOverride } : {}),
    };

    const mentionMessage = input.reason
      ? `[Reason: ${input.reason}]\n\n${input.message}`
      : input.message;

    await this.mentionDirectRun(task.id, mention, mentionMessage, "Manager");

    const directRuns = (await this.workflowService.listTaskAgentRuns(task.id)).filter(
      (run) => run.lane === "direct" && run.agent.agentId === agent.id,
    );
    const directRun = directRuns.at(-1);

    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Mentioned @${agent.name} on task ${task.title}.`,
    });

    return JSON.stringify({
      taskId: task.id,
      title: task.title,
      agentId: agent.id,
      agentName: agent.name,
      runId: directRun?.id ?? null,
      status: directRun?.status ?? "started",
      reason: input.reason,
      deliveredAt: new Date().toISOString(),
    });
  }

  async createHandoffTask(input: CreateHandoffTaskInput): Promise<TaskRecord> {
    this.workflowService.emitHandoffProgress(input.taskId, "preparing", "Preparing the handoff…");
    try {
      const source = await this.projectService.getTask(input.taskId);
      if (["accepted", "abandoned"].includes(source.status)) throw new Error(`Task is ${source.status}.`);
      const active = this.activeRun(source.id);
      let summaryDocument: string | null = null;
      if (active) {
        if (!active.sessionIdle) throw new Error("Wait for the active Agent to become idle before handing off.");
        this.workflowService.emitHandoffProgress(input.taskId, "summarizing", "Capturing the previous discussion…");
        summaryDocument = await this.requestHandoffSummary(active, input.note);
        await this.completeAndReleaseActive(active, []);
      }
      this.workflowService.emitHandoffProgress(input.taskId, "capturing", "Checking the current worktree snapshot…");
      const snapshot = await this.projectService.captureDeliverySnapshot(input.taskId);
      if (!snapshot.snapshotStable) throw new Error("The worktree changed during handoff capture. Try again.");
      const inventory = await this.runtimeFactory.inspectAll();
      const newTask = await this.projectService.createTask({
        repoId: source.repoId,
        title: `${source.title} (handoff)`,
        checkCommand: source.checkCommand,
        runtimeTarget: input.runtimeTarget,
        accessMode: source.accessMode ?? "ask",
        ownerAgentId: input.agentId,
      });
      this.workflowService.emitHandoffProgress(input.taskId, "copying", "Carrying changes into the new task…");
      try {
        await this.projectService.carryWorktreeChanges(source.id, newTask.worktreePath);
      } catch (error) {
        throw new Error(`Handoff could not carry the worktree changes: ${errorMessage(error)}`);
      }
      const taskRuns = await this.workflowService.listTaskAgentRuns(source.id);
      const sourceRun = [...taskRuns].reverse().find((run) => run.lane === "main") ?? taskRuns.at(-1) ?? null;
      const note = input.note.trim();
      let resolvedSummary = summaryDocument?.trim() || null;
      if (!resolvedSummary && sourceRun) {
        const excerpt = await this.transcriptExcerpt(sourceRun.id, source.initialMessage ?? source.title);
        if (excerpt) {
          resolvedSummary = note ? `Handoff note:\n${note}\n\n${excerpt}` : excerpt;
        } else if (note) {
          resolvedSummary = `Handoff note:\n${note}`;
        }
      } else if (!resolvedSummary && note) {
        resolvedSummary = `Handoff note:\n${note}`;
      }
      const handoff = await this.workflowService.saveHandoff(
        await this.handoffDraft(newTask, sourceRun, input.agentId, snapshot, note, resolvedSummary),
      );
      await this.projectService.linkHandoffTasks(source.id, newTask.id);
      const prepared = await this.agentService.prepareTaskRun(newTask.id, inventory);
      const fingerprint = await this.projectService.getWorktreeFingerprint(newTask.id);
      const run = await this.workflowService.createAgentRun({
        taskId: newTask.id,
        prepared,
        inputFingerprint: fingerprint,
        inputArtifactIds: [handoff.id],
      });
      this.workflowService.emitHandoffProgress(input.taskId, "starting", "Starting the next Agent with the handoff…");
      const instructions = note || "Take over this task from the structured handoff. The worktree already carries the prior changes; continue from them and complete the task.";
      await this.executeAgentRun(run, prepared, instructions, handoff, null);
      this.workflowService.emitHandoffProgress(input.taskId, "completed", "Handoff ready. Opening the new task…");
      return this.projectService.getTask(newTask.id);
    } catch (error) {
      this.workflowService.emitHandoffProgress(input.taskId, "failed", `Handoff stopped: ${errorMessage(error)}`);
      throw error;
    }
  }

  async retryAgentRun(runId: string): Promise<AgentRun> {
    const previous = await this.workflowService.getAgentRun(runId);
    if (previous.lane === "direct") {
      throw new Error("Continue a direct conversation with @ or the card follow-up, not Retry run.");
    }
    if (previous.lane === "pair") {
      throw new Error("Start pair watch again, not Retry run.");
    }
    if (this.live(previous.taskId, previous.lane) || this.livesForTask(previous.taskId).length > 0) {
      throw new Error("Stop or finish the active Agent Run before retrying.");
    }
    const task = await this.projectService.getTask(previous.taskId);
    await this.pauseTaskFollowups(task.id);
    if (task.status === "accepted" || task.status === "abandoned") {
      throw new Error(`Task is ${task.status} and cannot be retried.`);
    }
    if (!["failed", "stopped", "stale", "needs_attention", "completed"].includes(previous.status)) {
      throw new Error(`Agent Run ${runId} is ${previous.status} and cannot be retried.`);
    }
    const inventory = await this.runtimeFactory.inspectAll();
    const basePrepared = await this.agentService.prepareAgentRun({
      taskId: previous.taskId,
      agentId: previous.agent.agentId,
      inventory,
      runtimeOverride: previous.runtimeTarget,
    });
    const prepared: PreparedAgentRun = previous.lane === "side"
      ? {
          ...basePrepared,
          snapshot: { ...basePrepared.snapshot, workspaceMode: "read_only", accessCeiling: "ask" },
          effectiveAccessMode: "ask",
        }
      : basePrepared;
    const snapshot = previous.lane === "side" || previous.agent.workspaceMode === "read_only"
      ? await this.projectService.captureDeliverySnapshot(previous.taskId)
      : null;
    const fingerprint = snapshot?.worktreeFingerprint ?? await this.projectService.getWorktreeFingerprint(previous.taskId);
    let handoff = previous.inputArtifactIds.length ? await this.workflowService.latestHandoff(previous.taskId, previous.agent.agentId) : null;
    if (snapshot && handoff?.worktreeFingerprint !== snapshot.worktreeFingerprint) handoff = null;
    const retry = await this.workflowService.createAgentRun({
      taskId: previous.taskId,
      lane: previous.lane,
      prepared,
      inputFingerprint: fingerprint,
      inputArtifactIds: handoff ? [handoff.id] : [],
    });
    let stage = "Retry this stage using the recorded evidence and address the prior issue.";
    if (previous.lane === "member") {
      const assignment = (await this.workflowService.listTaskAssignments(previous.taskId))
        .find((item) => item.memberRunId === previous.id);
      if (assignment) {
        await this.workflowService.updateAssignment(assignment.id, {
          memberRunId: retry.id,
          status: "running",
          completedAt: null,
          resultSummary: null,
        });
        stage = assignment.goal || stage;
      }
    }
    await this.executeAgentRun(retry, prepared, stage, handoff, snapshot);
    return this.workflowService.getAgentRun(retry.id);
  }

  async stopAgentRun(runId: string): Promise<AgentRun> {
    const run = await this.workflowService.getAgentRun(runId);
    const live = this.liveByRunId(runId);
    if (live) {
      if (run.lane === "side") {
        await this.haltActive(live, "Side chat was ended by the user.");
        return this.workflowService.getAgentRun(runId);
      }
      if (run.lane === "member") {
        await this.haltActive(live, "Squad assignment was stopped by the user.");
        await this.closeMemberAssignment(run.taskId, run.id, "stopped", "Squad assignment was stopped by the user.");
        await this.resumeLeaderAfterAssignment(run.taskId, "Squad assignment was stopped by the user. Continue as squad leader.");
        return this.workflowService.getAgentRun(runId);
      }
      if (run.lane === "direct") {
        await this.haltActive(live, "Direct conversation was ended by the user.");
        return this.workflowService.getAgentRun(runId);
      }
      if (run.lane === "pair") {
        await this.haltActive(live, "Pair watch was ended by the user.");
        await this.dockPair(run.taskId, "Pair watch was ended by the user.");
        return this.workflowService.getAgentRun(runId);
      }
      await this.stopTask(run.taskId);
      return this.workflowService.getAgentRun(runId);
    }
    if (["pending", "needs_attention"].includes(run.status)) {
      if (run.lane === "pair") {
        await this.dockPair(run.taskId, "Pair watch was ended by the user.");
      }
      return this.workflowService.updateAgentRun(runId, {
        status: "stopped",
        completedAt: new Date().toISOString(),
        issue: "Agent Run was stopped by the user.",
      });
    }
    return run;
  }

  /** Parks the image attachments a queued todo sends with its first run; bytes are content-addressed on disk. */
  async setTaskPendingInitialAttachments(input: SetTaskPendingInitialAttachmentsInput): Promise<TaskRecord> {
    const task = await this.projectService.getTask(input.taskId);
    if (task.status !== "ready_to_run" && task.status !== "needs_attention") {
      throw new Error(`Task is ${task.status} and cannot queue image attachments for its first run.`);
    }
    const metadata = await this.eventStore.saveImageAttachments(input.attachments);
    return this.projectService.setTaskPendingInitialAttachments(input.taskId, metadata);
  }

  /** Schedule a queued task's one-shot first run in the main process. */
  scheduleTask(task: TaskRecord): void {
    this.clearScheduledTask(task.id);
    if (task.startMode !== "scheduled" || task.status !== "ready_to_run" || !task.scheduledAt) return;
    const scheduledAt = Date.parse(task.scheduledAt);
    if (!Number.isFinite(scheduledAt)) return;
    const delay = Math.max(0, Math.min(scheduledAt - this.nowMs(), MAX_SCHEDULE_DELAY_MS));
    const timer = setTimeout(() => {
      this.scheduledTimers.delete(task.id);
      void this.startScheduledTask(task.id);
    }, delay);
    this.scheduledTimers.set(task.id, timer);
  }

  async updateTaskSchedule(input: UpdateTaskScheduleInput): Promise<TaskRecord> {
    const task = await this.projectService.updateTaskSchedule(input.taskId, input.startMode, input.scheduledAt);
    this.scheduleTask(task);
    return task;
  }

  private async startScheduledTask(taskId: string): Promise<void> {
    const task = await this.projectService.getTask(taskId).catch(() => null);
    if (!task || task.startMode !== "scheduled" || task.status !== "ready_to_run" || !task.scheduledAt) return;
    const scheduledAt = Date.parse(task.scheduledAt);
    if (!Number.isFinite(scheduledAt)) return;
    if (scheduledAt > this.nowMs()) {
      this.scheduleTask(task);
      return;
    }
    await this.runTask(taskId).catch((error: unknown) => {
      console.error(`Scheduled task ${taskId} could not start: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  private clearScheduledTask(taskId: string): void {
    const timer = this.scheduledTimers.get(taskId);
    if (!timer) return;
    clearTimeout(timer);
    this.scheduledTimers.delete(taskId);
  }

  private async recoverScheduledTasks(): Promise<void> {
    const tasks = await this.projectService.listTasks();
    for (const task of tasks) {
      this.scheduleTask(task);
      // Delayed-delivery follow-ups survive restarts on the task record; overdue
      // ones arm with a zero delay and deliver immediately.
      for (const followup of task.scheduledFollowups ?? []) {
        this.scheduleFollowupDelivery(task.id, followup);
      }
    }
  }

  /** Arm (or re-arm) the timer for one parked delayed-delivery follow-up. */
  private scheduleFollowupDelivery(taskId: string, followup: TaskScheduledFollowup): void {
    this.clearScheduledFollowup(followup.id);
    const deliverAt = Date.parse(followup.deliverAt);
    if (!Number.isFinite(deliverAt)) return;
    const delay = Math.max(0, Math.min(deliverAt - this.nowMs(), MAX_SCHEDULE_DELAY_MS));
    const timer = setTimeout(() => {
      this.scheduledFollowupTimers.delete(followup.id);
      void this.deliverScheduledFollowup(taskId, followup.id);
    }, delay);
    this.scheduledFollowupTimers.set(followup.id, timer);
  }

  private clearScheduledFollowup(followupId: string): void {
    const timer = this.scheduledFollowupTimers.get(followupId);
    if (!timer) return;
    clearTimeout(timer);
    this.scheduledFollowupTimers.delete(followupId);
  }

  private async deliverScheduledFollowup(taskId: string, followupId: string): Promise<void> {
    const task = await this.projectService.getTask(taskId).catch(() => null);
    const followup = task?.scheduledFollowups?.find((entry) => entry.id === followupId);
    if (!task || !followup) return; // discarded while the timer was in flight
    const deliverAt = Date.parse(followup.deliverAt);
    if (Number.isFinite(deliverAt) && deliverAt > this.nowMs()) {
      this.scheduleFollowupDelivery(taskId, followup);
      return;
    }
    await this.projectService.setTaskScheduledFollowups(taskId, (task.scheduledFollowups ?? []).filter((entry) => entry.id !== followupId));
    const attachments = await this.readScheduledFollowupAttachments(followup);
    // Delivery is exactly what the send button does; the follow-up path owns
    // queuing, resume, and idle-session handling.
    await this.sendFollowup({ taskId, message: followup.message, ...(attachments.length ? { attachments } : {}) })
      .catch((error: unknown) => {
        console.error(`Scheduled follow-up on ${taskId} could not be delivered: ${error instanceof Error ? error.message : String(error)}`);
      });
  }

  private async readScheduledFollowupAttachments(followup: TaskScheduledFollowup): Promise<ImageAttachmentInput[]> {
    const metadata = followup.attachments ?? [];
    if (metadata.length === 0) return [];
    return Promise.all(metadata.map(async (attachment) => {
      if (!attachment.storageId) throw new Error("A scheduled message image attachment has no storage id.");
      return {
        name: attachment.name,
        mimeType: attachment.mimeType,
        data: await this.eventStore.readImageAttachment(attachment.storageId),
      };
    }));
  }

  async runTask(taskId: string, attachments: ImageAttachmentInput[] = [], beforeStart?: () => Promise<void>): Promise<TaskRunResult> {
    const inFlight = this.startingTaskPromises.get(taskId);
    if (inFlight) return inFlight;
    this.clearScheduledTask(taskId);
    const request = this.startTaskRun(taskId, attachments, beforeStart).finally(() => {
      if (this.startingTaskPromises.get(taskId) === request) this.startingTaskPromises.delete(taskId);
    });
    this.startingTaskPromises.set(taskId, request);
    return request;
  }

  private async startTaskRun(taskId: string, attachments: ImageAttachmentInput[] = [], beforeStart?: () => Promise<void>): Promise<TaskRunResult> {
    const existing = this.liveMain(taskId);
    const task = await this.projectService.getTask(taskId);
    if (task.status === "accepted" || task.status === "abandoned") throw new Error(`Task is ${task.status} and cannot be started again.`);
    if (existing?.sessionId) {
      return { task, sessionId: existing.sessionId, runId: existing.runId, agentId: existing.agentId };
    }
    if (task.status !== "ready_to_run" && task.status !== "needs_attention") {
      throw new Error(`Task must be ready_to_run or needs_attention before starting an agent; found ${task.status}.`);
    }
    await beforeStart?.();
    const currentTask = task.status === "ready_to_run" && typeof this.projectService.rebaseTaskWorktree === "function"
      ? await this.projectService.rebaseTaskWorktree(taskId)
      : task;
    const inventory = await this.runtimeFactory.inspectAll();
    const [prepared, fingerprint] = await Promise.all([
      currentTask.agentSnapshot === null || currentTask.agentSnapshot === undefined
        ? this.agentService.prepareTaskRun(taskId, inventory)
        : this.agentService.prepareAgentRun({ taskId, agentId: currentTask.ownerAgentId, inventory }),
      this.projectService.getWorktreeFingerprint(taskId),
    ]);
    const run = await this.workflowService.createAgentRun({ taskId, prepared, inputFingerprint: fingerprint });
    const pendingInitial = (currentTask.pendingInitialAttachments?.length ?? 0) > 0
      ? await this.readPendingInitialAttachments(taskId)
      : [];
    const result = await this.executeAgentRun(
      run,
      prepared,
      ["Initial human task request:", currentTask.initialMessage ?? currentTask.title, "", "Complete this task within the Agent contract above."].join("\n"),
      null,
      null,
      null,
      [...pendingInitial, ...attachments],
      beforeStart,
    );
    await this.projectService.setTaskPendingInitialAttachments(taskId, []);
    await this.persistTaskConversation(run, result.sessionId);
    return result;
  }

  /** Rehydrates parked todo attachments into model inputs; the task record keeps them until the run succeeds. */
  private async readPendingInitialAttachments(taskId: string): Promise<ImageAttachmentInput[]> {
    const task = await this.projectService.getTask(taskId);
    const metadata = task.pendingInitialAttachments ?? [];
    if (metadata.length === 0) return [];
    return Promise.all(metadata.map(async (attachment) => {
      if (!attachment.storageId) throw new Error("A queued task image attachment has no storage id.");
      return {
        name: attachment.name,
        mimeType: attachment.mimeType,
        data: await this.eventStore.readImageAttachment(attachment.storageId),
      };
    }));
  }

  async sendFollowup(input: TaskFollowupInput): Promise<void> {
    const message = input.message.trim();
    const attachments = input.attachments ?? [];
    if (input.interrupt) {
      const active = this.liveMain(input.taskId) ?? this.live(input.taskId, "side");
      if (!active) throw new Error("No active Agent session for this task.");
      if (!input.messageId) throw new Error("An interrupting follow-up must identify a queued message.");
      if (message || attachments.length) throw new Error("An interrupting follow-up cannot replace the queued message content.");
      const sent = await this.interruptPendingFollowup(active, input.messageId);
      if (!sent) throw new Error("The queued follow-up could not be sent as an interruption.");
      return;
    }
    if (input.discard) {
      if (!input.messageId) throw new Error("A discarded follow-up must identify a queued message.");
      if (message || attachments.length) throw new Error("A discarded follow-up cannot replace the queued message content.");
      const active = this.liveMain(input.taskId) ?? this.live(input.taskId, "side");
      if (active && await this.discardPendingFollowup(active, input.messageId)) {
        await this.removeOutboxFollowup(input.taskId, input.messageId);
        return;
      }
      // Queued follow-ups outlive their session: on stop/shutdown they move into the
      // persisted conversation outbox. The trash can must reach them there too,
      // otherwise a "deleted" message is silently delivered with the next run.
      if (await this.discardOutboxFollowup(input.taskId, input.messageId)) return;
      // Delayed sends are parked on the task record until their timer fires; discard removes them there too.
      const parked = (await this.projectService.getTask(input.taskId).catch(() => null))?.scheduledFollowups ?? [];
      if (parked.some((entry) => entry.id === input.messageId)) {
        this.clearScheduledFollowup(input.messageId);
        await this.projectService.setTaskScheduledFollowups(input.taskId, parked.filter((entry) => entry.id !== input.messageId));
        return;
      }
      throw new Error("The queued follow-up could not be discarded.");
    }
    if (!message && attachments.length === 0) throw new Error("A follow-up message or image attachment is required.");
    // Delayed delivery: park this one message on the task record and hand it to the
    // normal follow-up path when its time comes. This defers a single message only —
    // it does not schedule the task itself (that is the task-level scheduledAt).
    if (input.deliverAt) {
      if (input.runId || (input.mentions?.length ?? 0) > 0) {
        throw new Error("A delayed send cannot target a direct conversation or add mentions.");
      }
      const deliverAtMs = Date.parse(input.deliverAt);
      if (!Number.isFinite(deliverAtMs)) throw new Error("The send time is not a valid date.");
      if (deliverAtMs <= this.nowMs()) throw new Error("Choose a send time in the future.");
      const task = await this.projectService.getTask(input.taskId);
      const parked: TaskScheduledFollowup = {
        id: `followup_${randomBytes(6).toString("hex")}`,
        message,
        deliverAt: input.deliverAt,
        createdAt: new Date(this.nowMs()).toISOString(),
        ...(attachments.length ? { attachments: await this.attachmentMetadata(attachments) } : {}),
      };
      await this.projectService.setTaskScheduledFollowups(input.taskId, [...(task.scheduledFollowups ?? []), parked]);
      this.scheduleFollowupDelivery(input.taskId, parked);
      return;
    }
    // Card follow-up: send into a specific direct conversation, never the owner.
    if (input.runId) {
      await this.sendDirectCardFollowup(input.taskId, input.runId, message);
      return;
    }
    // @mentions: record the message on the main timeline and talk to each
    // mentioned Agent directly. The owner is never queued or woken for these.
    const mentions = input.mentions ?? [];
    if (mentions.length > 0) {
      if (attachments.length > 0) throw new Error("Direct @ messages cannot include image attachments.");
      await this.sendMentionFollowup(input.taskId, message, mentions);
      return;
    }
    if (input.source !== "manager-intervention") {
      await this.pauseTaskFollowups(input.taskId);
    }
    const followup: QueuedFollowup = {
      id: `followup_${randomBytes(6).toString("hex")}`,
      message,
      attachments,
      source: input.source ?? "followup",
      ...(input.reason ? { reason: input.reason } : {}),
    };
    const mainOnly = followup.source === "manager-intervention";
    const live = this.liveMain(input.taskId) ?? (mainOnly ? null : this.live(input.taskId, "side"));
    if (live && this.sessionRuntimeDiffers(live, await this.projectService.getTask(input.taskId))) {
      if (!live.sessionIdle) throw new Error("Wait for the Agent to finish this turn before switching runtimes.");
      await this.handoffLiveSessionForRuntimeSwitch(live);
    }
    const liveMain = this.liveMain(input.taskId);
    if (liveMain && this.sessionAccessModeDiffers(liveMain, await this.projectService.getTask(input.taskId))) {
      if (!liveMain.sessionIdle) throw new Error("Wait for the Agent to finish this turn before changing access.");
      await this.recycleLiveSessionForAccessMode(liveMain);
    }
    if (!this.liveMain(input.taskId) && (mainOnly || !this.live(input.taskId, "side"))) {
      const task = await this.projectService.getTask(input.taskId);
      if (task.status !== "ready_to_run" && task.status !== "needs_attention" && task.status !== "delivery_review") {
        throw new Error("No active Agent session for this task.");
      }
      const inventory = await this.runtimeFactory.inspectAll();
      const preparedBase = await this.agentService.prepareAgentRun({ taskId: task.id, agentId: task.ownerAgentId, inventory });
      const prepared = {
        ...preparedBase,
        effectiveAccessMode: this.desiredEffectiveAccessMode(task, preparedBase.snapshot.accessCeiling),
      };
      const fingerprint = await this.projectService.getWorktreeFingerprint(task.id);
      const run = await this.workflowService.createAgentRun({ taskId: task.id, prepared, inputFingerprint: fingerprint });
      const currentBriefingHash = await this.currentBriefingHash(task.id);
      const canResume = this.runtimeSupportsResume(prepared.runtimeTarget);
      const continuity = this.evaluateContinuity(task, prepared.runtimeTarget, currentBriefingHash, canResume);
      const switchedRuntime = Boolean(task.conversation && !this.canReuseConversation(
        task.conversation.target ?? { ...prepared.runtimeTarget, runtimeId: task.conversation.runtimeId as RuntimeTarget["runtimeId"], profileId: null },
        prepared.runtimeTarget,
      ));
      const messages: QueuedFollowup[] = [...(task.conversationOutbox ?? []).map((entry) => ({
        id: entry.id,
        message: entry.message,
        attachments: [] as ImageAttachmentInput[],
        ...(entry.source ? { source: entry.source } : {}),
        ...(entry.reason ? { reason: entry.reason } : {}),
      })), followup];
      let strandedAfterResume: QueuedFollowup[] = [];
      if (continuity.mode === "resume" && task.conversation) {
        try {
          await this.resumeConversationRun(run, prepared, messages, task.conversation);
          return;
        } catch (error) {
          strandedAfterResume = error instanceof ResumeConversationFailedError ? error.undelivered : [];
        }
      }
      let handoff = await this.workflowService.latestHandoff(task.id, task.ownerAgentId);
      const conversationRun = task.conversation
        ? [...await this.workflowService.listTaskAgentRuns(task.id)]
            .reverse()
            .find((candidate) => candidate.sessionId === task.conversation?.sessionId) ?? null
        : null;
      const alreadyCaptured = Boolean(
        handoff?.summaryDocument
        && handoff.fromRunId === conversationRun?.id
        && handoff.successCriteria.includes(RUNTIME_SWITCH_INSTRUCTIONS),
      );
      if (task.conversation && !alreadyCaptured) {
        await this.emitStatusEvent(
          run.taskId,
          run.id,
          run.agent.agentId,
          "running",
          switchedRuntime
            ? "Summarizing the previous conversation before switching runtimes."
            : "Rebuilding the conversation from its previous session or recorded history.",
        );
        handoff = await this.captureConversationBrief(task, task.conversation, switchedRuntime) ?? handoff;
      }
      if (continuity.mode === "fresh" && task.conversation && continuity.reason !== "first-run") {
        const reasonMessage = switchedRuntime
          ? `Switched from ${runtimeIdLabel(task.conversation.runtimeId)} to ${runtimeLabel(prepared.runtimeTarget)}.`
          : continuityReasonMessage(continuity.reason);
        await this.emitStatusEvent(run.taskId, run.id, run.agent.agentId, "running", reasonMessage);
      }
      const stashedNotes = await this.popPersistedSquadFailureNotes(task.id);
      const outboxText = continuity.mode === "fresh"
        ? (task.conversationOutbox ?? []).map((entry) => entry.message.trim()).filter(Boolean).join("\n\n")
        : "";
      const directNotice = await this.directActivityNotice(task.id);
      const stageInstructions = [stashedNotes.join("\n\n"), outboxText, directNotice, ownerFollowupPromptText(followup)].filter(Boolean).join("\n\n")
        || "Review the attached image and continue the task.";
      const pendingInitial = await this.readPendingInitialAttachments(input.taskId);
      const result = await this.executeAgentRun(
        run,
        prepared,
        stageInstructions,
        handoff,
        null,
        followup,
        [...pendingInitial, ...attachments],
      );
      await this.projectService.setTaskPendingInitialAttachments(input.taskId, []);
      await this.persistTaskConversation(run, result.sessionId);
      const freshActive = this.liveMain(run.taskId);
      if (continuity.mode === "fresh" && (task.conversationOutbox?.length ?? 0) > 0) {
        await this.projectService.setTaskConversationOutbox(run.taskId, []);
      }
      if (strandedAfterResume.length && freshActive?.runId === run.id) {
        for (const queued of strandedAfterResume) {
          freshActive.pendingFollowups.push(queued);
          await this.recordAndEmit(freshActive, {
            taskId: run.taskId,
            kind: "followup",
            messageId: queued.id,
            message: queued.message,
            attachments: await this.attachmentMetadata(queued.attachments),
            status: "queued",
            source: queued.source ?? "followup",
            ...(queued.reason ? { reason: queued.reason } : {}),
          });
        }
        await this.projectService.setTaskConversationOutbox(run.taskId, []);
      }
      return;
    }
    const active = this.liveMain(input.taskId) ?? (mainOnly ? null : this.live(input.taskId, "side"));
    if (!active) throw new Error("No active Agent session for this task.");
    if (!active.sessionId) throw new Error("Agent session is not ready.");
    active.pendingFollowups.push(followup);
    await this.recordAndEmit(active, {
      taskId: input.taskId,
      kind: "followup",
      messageId: followup.id,
      message,
      attachments: await this.attachmentMetadata(attachments),
      status: "queued",
      source: followup.source ?? "followup",
      ...(followup.reason ? { reason: followup.reason } : {}),
    });
    if (active.sessionIdle && !active.idleHandling) await this.dispatchNextFollowup(active);
  }

  async sendManagerDesk(input: ManagerDeskSendInput): Promise<AgentRun> {
    const repoId = input.repoId.trim();
    if (!repoId) throw new Error("repoId required");
    const deskId = deskTaskId(repoId);
    const message = input.message.trim();
    const attachments = input.attachments ?? [];
    if (input.entrustment) {
      if (input.source || input.interrupt || input.discard || !message) throw new Error("A new human message is required for entrustment.");
      if (this.isDeskBusy(repoId)) throw new Error("Manager 正在处理另一条指令。请在本轮结束后发送，草稿已保留。");
    }
    if (input.interrupt) {
      const active = this.requireActive(deskId);
      if (!input.messageId) throw new Error("An interrupting follow-up must identify a queued message.");
      if (message || attachments.length) throw new Error("An interrupting follow-up cannot replace the queued message content.");
      const sent = await this.interruptPendingFollowup(active, input.messageId);
      if (!sent) throw new Error("The queued follow-up could not be sent as an interruption.");
      return this.workflowService.getAgentRun(active.runId);
    }
    if (input.discard) {
      if (!input.messageId) throw new Error("A discarded follow-up must identify a queued message.");
      if (message || attachments.length) throw new Error("A discarded follow-up cannot replace the queued message content.");
      const active = this.activeRun(deskId);
      if (active && await this.discardPendingFollowup(active, input.messageId)) {
        return this.workflowService.getAgentRun(active.runId);
      }
      throw new Error("The queued follow-up could not be discarded.");
    }
    if (!message && attachments.length === 0) throw new Error("A follow-up message or image attachment is required.");
    const isHumanDeskMessage = !input.source || input.source === "followup";
    if (isHumanDeskMessage) {
      const current = this.liveMain(deskId);
      if (current) current.currentHumanMessage = undefined;
      // A form submission can only create a new arrangement. Free-form messages
      // can revise any existing instruction and still suspend the whole project.
      if (!input.entrustment) await this.supervisor.suspend(repoId);
    } else if (input.source === "manager-supervisor") {
      if (!input.followupPolicy || !input.runId) throw new Error("A persisted follow-up and bound Manager session are required.");
      await this.supervisor.assertAuthorized(input.followupPolicy, input.followupPolicy.taskId, "inspect_task");
    }
    const live = this.liveMain(deskId);
    if (input.source === "manager-supervisor" && live && (live.runId !== input.runId || this.isDeskBusy(repoId))) throw new Error("Manager conversation is busy or a different conversation is selected.");
    const startFresh = input.newSession === true;
    if (startFresh && live) {
      if (!live.sessionIdle) {
        throw new Error("Wait for the Manager to finish this turn before starting a new session.");
      }
      await this.releaseDeskLive(live);
    }
    const targetRunId = startFresh ? null : (input.runId ?? (live ? live.runId : null));
    // A follow-up targets the selected conversation. When a different run is
    // selected, or when switching Agent runtimes, the live one is released
    // first — only one live desk at a time.
    if (targetRunId) {
      const switchedTarget = Boolean(
        input.runtimeTarget && live && live.runId === targetRunId
        && !this.canReuseConversation(live.target, input.runtimeTarget),
      );
      if (switchedTarget && live && !live.sessionIdle) {
        throw new Error("Wait for the Manager to finish this turn before switching runtimes.");
      }
      if (live && (live.runId !== targetRunId || switchedTarget)) {
        await this.releaseDeskLive(live);
      }
      if (live && live.runId === targetRunId && !switchedTarget) {
        if (input.runtimeTarget) {
          live.target = resolveInventoryRuntimeTarget(input.runtimeTarget, await this.runtimeFactory.inspectAll());
          await this.workflowService.updateAgentRun(live.runId, { runtimeTarget: live.target });
        }
        return this.sendDeskFollowup(live, message, attachments, input.source, input.actionClass, input.followupPolicy, input.entrustment);
      }
      const run = await this.workflowService.getAgentRun(targetRunId).catch(() => null);
      if (run) {
        if (run.taskId !== deskId) throw new Error("The selected Manager conversation does not belong to this project.");
        if (this.liveMain(deskId)) throw new Error("This desk already has a live conversation.");
        return this.resumeDeskRun(run, message, attachments, input.runtimeTarget ?? null, input.source, input.actionClass, input.followupPolicy, input.entrustment);
      }
      if (input.source !== "manager-supervisor") {
        throw new Error(`The selected Manager conversation ${targetRunId} could not be found.`);
      }
    }
    if (input.source === "manager-supervisor") throw new Error("Bound Manager session is missing; rebind explicitly before continuing.");
    const inventory = await this.runtimeFactory.inspectAll();
    const prepared = await this.agentService.prepareDeskRun({
      repoId,
      inventory,
      runtimeOverride: input.runtimeTarget ?? null,
    });
    const run = await this.workflowService.createAgentRun({
      taskId: deskId,
      prepared,
      inputFingerprint: `desk:${repoId}:${prepared.baseHead}`,
      baseHead: prepared.baseHead,
    });
    const followup: QueuedFollowup = {
      id: `followup_${randomBytes(6).toString("hex")}`,
      message,
      attachments,
      entrustment: input.entrustment,
      ...(input.source !== undefined ? { source: input.source } : {}),
      ...(input.actionClass !== undefined ? { actionClass: input.actionClass } : {}),
    };
    await this.executeDeskRun(run, prepared, message, followup, attachments);
    return this.workflowService.getAgentRun(run.id);
  }

  private async sendDeskFollowup(
    active: ActiveRun,
    message: string,
    attachments: ImageAttachmentInput[],
    source?: FollowupSource,
    actionClass?: SupervisorActionClass,
    followupPolicy?: FollowupPolicy,
    entrustment?: ManagerEntrustmentScope,
  ): Promise<AgentRun> {
    if (!active.sessionId) throw new Error("Agent session is not ready.");
    if (followupPolicy && (!active.sessionIdle || active.pendingFollowups.length || active.sendingFollowup)) throw new Error("Manager is busy; background actions are not queued.");
    const followup: QueuedFollowup = {
      id: `followup_${randomBytes(6).toString("hex")}`,
      message,
      attachments,
      entrustment,
      ...(source !== undefined ? { source } : {}),
      ...(actionClass !== undefined ? { actionClass } : {}),
      ...(followupPolicy ? { followupPolicy } : {}),
    };
    active.pendingFollowups.push(followup);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "followup",
      messageId: followup.id,
      message,
      attachments: await this.attachmentMetadata(attachments),
      status: "queued",
      source: followup.source ?? "followup",
    });
    if (active.sessionIdle && !active.idleHandling) await this.dispatchNextFollowup(active);
    return this.workflowService.getAgentRun(active.runId);
  }

  async releaseManagerDesk(repoId: string): Promise<AgentRun | null> {
    this.invalidateManagerInstruction(repoId);
    await this.supervisor.suspend(repoId);
    const deskId = deskTaskId(repoId);
    const actives = this.livesForTask(deskId);
    if (actives.length === 0) {
      const runs = await this.workflowService.listTaskAgentRuns(deskId);
      return runs.at(-1) ?? null;
    }
    for (const active of actives) {
      await this.releaseDeskLive(active);
    }
    return this.workflowService.getAgentRun(actives[0]!.runId);
  }

  /** Park the live desk conversation so another run can take the single slot.
   *  An idle run keeps its "idle" status and can be resumed later; a mid-turn
   *  run cannot be parked safely and is stopped like a user stop. */
  private async releaseDeskLive(active: ActiveRun): Promise<void> {
    if (active.sessionIdle) {
      await this.releaseActive(active);
      return;
    }
    await this.haltActive(active, "Manager conversation was released while the Agent was working.");
  }

  async stopManagerDesk(repoId: string): Promise<AgentRun | null> {
    this.invalidateManagerInstruction(repoId);
    await this.supervisor.suspend(repoId);
    const deskId = deskTaskId(repoId);
    const actives = this.livesForTask(deskId);
    if (actives.length === 0) {
      const runs = await this.workflowService.listTaskAgentRuns(deskId);
      return runs.at(-1) ?? null;
    }
    for (const active of actives) {
      await this.haltActive(active, "Manager desk was stopped by the user.");
    }
    return this.workflowService.getAgentRun(actives[0]!.runId);
  }

  async updateTaskRuntimeTarget(input: UpdateTaskRuntimeTargetInput): Promise<TaskRecord> {
    return this.updateTaskRuntimeSelection({
      taskId: input.taskId,
      runtimeSelection: { mode: "override", target: input.runtimeTarget },
    });
  }

  async updateTaskRuntimeSelection(input: UpdateTaskRuntimeSelectionInput): Promise<TaskRecord> {
    const task = await this.projectService.getTask(input.taskId);
    if (task.status === "accepted" || task.status === "abandoned") throw new Error(`Task is ${task.status} and its runtime can no longer be changed.`);
    if (taskRosterOwner(task).type === "squad" && input.runtimeSelection.mode === "override") {
      throw new Error("Squad owners cannot override runtime");
    }
    const nextTarget = await this.projectService.resolveTaskRuntimeSelection(input.taskId, input.runtimeSelection);
    const active = this.activeRun(input.taskId);
    const runtimeChanged = Boolean(active && !this.canReuseConversation(active.target, nextTarget));
    if (active && runtimeChanged && !active.sessionIdle) {
      throw new Error("Wait for the Agent to finish this turn before switching runtimes.");
    }
    await this.pauseTaskFollowups(input.taskId);
    const updated = await this.projectService.setTaskRuntimeSelection(input.taskId, input.runtimeSelection);
    if (active && !runtimeChanged) active.target = nextTarget;
    return updated;
  }

  async respondPermission(input: TaskPermissionResponseInput): Promise<boolean> {
    const active = this.liveByRunId(input.runId);
    if (!active || active.taskId !== input.taskId) throw new Error("Permission response does not match the active Agent Run.");
    if (active.sessionId !== input.sessionId) throw new Error("Permission response does not match the active task session.");

    const pending = active.pendingToolApprovals?.get(input.requestId);
    if (pending && active.pendingToolApprovals) {
      active.pendingToolApprovals.delete(input.requestId);
      const allowed = input.reply === "once";
      active.sessionIdle = false;
      await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null });
      if (active.lane !== "side" && active.lane !== "direct" && !isDeskTaskId(active.taskId)) {
        const nextStatus = pending.previousTaskStatus === "delivery_review" ? "delivery_review" : "running";
        await this.projectService.setTaskStatus(active.taskId, nextStatus);
      }
      pending.resolve(allowed);
      const identity = { taskId: active.taskId, runId: active.runId, agentId: active.agentId };
      await this.recordAndEmit(active, {
        ...identity,
        kind: "permission-replied",
        sessionId: input.sessionId,
        requestId: input.requestId,
        reply: input.reply,
      });
      return true;
    }

    const reply = input.reply satisfies AgentRuntimePermissionReply;
    const result = await active.service.respondPermission(input.sessionId, input.requestId, reply);
    if (result) await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null });
    return result;
  }

  async respondQuestion(input: TaskQuestionResponseInput): Promise<boolean> {
    const active = this.liveByRunId(input.runId);
    if (!active || active.taskId !== input.taskId) throw new Error("Question response does not match the active Agent Run.");
    if (active.sessionId !== input.sessionId) throw new Error("Question response does not match the active task session.");
    const respond = active.service.respondQuestion;
    if (!respond) return false;
    const result = await respond.call(active.service, input.sessionId, input.requestId, input.answers, input.reject === true);
    if (result) {
      active.sessionIdle = false;
      await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null });
    }
    return result;
  }

  async getLatestDeliveryReview(taskId: string): Promise<DeliveryReview | null> {
    return this.projectService.getLatestDeliveryReview(taskId);
  }

  async runDeliveryReview(taskId: string): Promise<DeliveryReview> {
    const active = this.activeRun(taskId);
    if (this.hasOutstandingSquadWork(taskId, active)) {
      throw new Error("Wait for the assigned squad member to finish before delivery inspection.");
    }
    if (active && active.lane !== "side") {
      if (!active.sessionIdle) throw new Error("Agent session is not idle; wait for idle or stop before reviewing delivery.");
      return this.reviewActiveRun(active);
    }
    const task = await this.projectService.getTask(taskId);
    if (["running", "needs_permission", "needs_input", "checking"].includes(task.status)) throw new Error(`Task is ${task.status}; delivery review must be owned by the active Agent session.`);
    return this.projectService.runDeliveryReview(taskId);
  }

  async recordProvisionalDecision(taskId: string, decision: ProvisionalDecision): Promise<DeliveryReview> {
    this.assertDeliveryInspectionAllowed(taskId);
    return this.projectService.recordProvisionalDecision(taskId, decision);
  }

  async verifyImpactedClaim(taskId: string, claimId: string): Promise<DeliveryReview> {
    this.assertDeliveryInspectionAllowed(taskId);
    return this.projectService.verifyImpactedClaim(taskId, claimId);
  }

  async acceptDelivery(
    taskId: string,
    options: {
      onCheckEvent?: (event: DeliveryCheckEvent) => void;
      skipCheck?: boolean;
      skipMerge?: boolean;
    } = {},
  ): Promise<DeliveryReceipt> {
    const active = this.activeRun(taskId);
    if (this.live(taskId, "side")) throw new Error("Finish or stop the side chat before accepting delivery.");
    if (this.live(taskId, "member")) throw new Error("Wait for the assigned squad member to finish before accepting delivery.");
    this.assertDeliveryInspectionAllowed(taskId);
    if (this.deliveryCheckAbort.has(taskId)) throw new Error("Acceptance check is already running for this task.");
    const abort = new AbortController();
    this.deliveryCheckAbort.set(taskId, abort);
    try {
      const receipt = await this.projectService.acceptDelivery(taskId, {
        ...options,
        signal: abort.signal,
      });
      await this.dockPair(taskId, "Task delivery was accepted.");
      if (this.activeRun(taskId)) await this.completeAndReleaseActive(this.requireActive(taskId), [receipt.id]);
      // Skipping checks or merge does not override the app's worktree policy.
      if ((await this.projectService.getAppSettings()).deleteWorktreeOnAccept) {
        await this.projectService.removeClosedTaskWorktree(taskId).catch(() => undefined);
      }
      const task = await this.projectService.getTask(taskId).catch(() => null);
      if (task?.repoId) {
        this.supervisor.notifyRepoChanged(task.repoId);
      }
      return receipt;
    } finally {
      this.deliveryCheckAbort.delete(taskId);
    }
  }

  async stopDeliveryCheck(taskId: string): Promise<void> {
    this.deliveryCheckAbort.get(taskId)?.abort();
  }

  async abandonTask(taskId: string): Promise<TaskRecord> {
    await this.dockPair(taskId, "Task was abandoned.");
    const current = await this.projectService.getTask(taskId);
    if (current.status === "abandoned") return current;
    if (current.status === "accepted") throw new Error("Task is accepted and can no longer be abandoned.");

    const actives = this.livesForTask(taskId);
    for (const active of actives) {
      await this.haltActive(active, "Task was abandoned by the user.");
    }
    await this.workflowService.reconcileAssignments(taskId, "stopped", "Task was abandoned by the user.");

    const abandoned = await this.projectService.setTaskStatus(
      taskId,
      "abandoned",
      "Task was abandoned by the user.",
    );

    const runs = await this.workflowService.listTaskAgentRuns(taskId);
    const latest = runs.filter((run) => run.lane !== "side").at(-1) ?? runs.at(-1);
    const message = abandoned.issue ?? "Task was abandoned by the user.";
    if (latest) await this.emitStatusEvent(taskId, latest.id, latest.agent.agentId, "abandoned", message);
    else this.emit({ taskId, kind: "status", status: "abandoned", message });
    if ((await this.projectService.getAppSettings()).deleteWorktreeOnAccept) {
      await this.projectService.removeClosedTaskWorktree(taskId).catch(() => undefined);
    }
    return abandoned;
  }

  async deleteTask(taskId: string): Promise<TaskRecord> {
    await this.dockPair(taskId, "Task was deleted.");
    const actives = this.livesForTask(taskId);
    if (actives.length > 0) throw new Error("Cannot delete a task with active runs.");
    const deleted = await this.projectService.deleteTask(taskId);
    this.emit({ taskId, kind: "task-deleted" });
    return deleted;
  }

  async stopTask(taskId: string): Promise<TaskRecord> {
    await this.pauseTaskFollowups(taskId);
    await this.dockPair(taskId, "Task was stopped.");
    const actives = this.livesForTask(taskId);
    // Idempotent: no live session means the process is already gone.
    if (actives.length === 0) return this.projectService.getTask(taskId);
    // Stopping an Agent while its delivery review is already running is a
    // different operation: the user stopped the acceptance check, so keep the
    // task in needs_attention instead of immediately starting a second review.
    const reviewWasInFlight = actives.some((active) => active.checkAbort !== null);
    for (const active of actives) {
      await this.haltActive(active, "Agent Run was stopped by the user.");
    }
    await this.workflowService.reconcileAssignments(taskId, "stopped", "Agent session was stopped by the user.");
    const main = actives.find((active) => active.lane === "main") ?? actives[0]!;
    if (reviewWasInFlight) {
      const task = await this.projectService.setTaskStatus(taskId, "needs_attention", "Agent session was stopped by the user.");
      await this.recordAndEmit(main, { taskId, kind: "status", status: "needs_attention", message: task.issue ?? "Task needs attention." });
      return task;
    }
    return this.reviewStoppedTask(main, "Agent session was stopped by the user.");
  }

  async abortToolCall(input: AbortToolCallInput): Promise<string> {
    const taskId = input.taskId.trim();
    if (!taskId) throw new Error("taskId required");

    let active: ActiveRun | null = null;
    let targetRunId: string | null = null;
    let targetAgentId: string | null = null;
    let targetLane: AgentRun["lane"] = "main";

    if (input.runId) {
      active = this.liveByRunId(input.runId);
      if (active && active.taskId !== taskId) {
        throw new Error("Run does not belong to this task.");
      }
      if (!active) {
        const run = await this.workflowService.getAgentRun(input.runId);
        if (run.taskId !== taskId) {
          throw new Error("Run does not belong to this task.");
        }
        targetRunId = run.id;
        targetAgentId = run.agent.agentId;
        targetLane = run.lane;
      } else {
        targetRunId = active.runId;
        targetAgentId = active.agentId;
        targetLane = active.lane;
      }
    } else {
      active = this.liveMain(taskId) ?? this.activeRun(taskId);
      if (active) {
        targetRunId = active.runId;
        targetAgentId = active.agentId;
        targetLane = active.lane;
      } else {
        const runs = await this.workflowService.listTaskAgentRuns(taskId);
        const lastRun = runs.at(-1);
        if (!lastRun) throw new Error("No Agent Run found for this task.");
        targetRunId = lastRun.id;
        targetAgentId = lastRun.agent.agentId;
        targetLane = lastRun.lane;
      }
    }

    const events = await this.eventStore.list(targetRunId);
    interface RunningToolState {
      tool: string;
      callId: string | null;
      sessionId: string;
      title: string | null;
      detail: string | null;
      status: string;
    }
    const toolsByKey = new Map<string, RunningToolState>();
    for (const record of events) {
      if (record.kind !== "tool") continue;
      const payload = record.payload as {
        tool?: unknown;
        status?: unknown;
        callId?: unknown;
        title?: unknown;
        detail?: unknown;
        sessionId?: unknown;
      };
      if (typeof payload.tool !== "string" || typeof payload.status !== "string") continue;
      const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
      const callId = typeof payload.callId === "string" && payload.callId ? payload.callId : null;
      const key = callId ? `${sessionId}:${callId}` : `${sessionId}:${payload.tool}`;
      const existing = toolsByKey.get(key);
      const isNewInvocation = !existing || existing.status !== "running";
      const detail = typeof payload.detail === "string"
        ? (isNewInvocation ? payload.detail : mergeToolDetail(existing.detail, payload.detail))
        : (isNewInvocation ? null : (existing?.detail ?? null));
      const title = typeof payload.title === "string"
        ? payload.title
        : (isNewInvocation ? null : (existing?.title ?? null));

      toolsByKey.set(key, {
        tool: payload.tool,
        callId,
        sessionId,
        title,
        detail: detail ?? null,
        status: payload.status,
      });
    }

    const runningTools = Array.from(toolsByKey.values()).filter((tool) => tool.status === "running");

    const targetCallId = input.callId?.trim() || undefined;
    const targetSessionId = input.sessionId?.trim() || undefined;

    let runningTool: RunningToolState | undefined;
    if (targetCallId) {
      const matches = runningTools.filter((tool) => {
        if (tool.callId !== targetCallId) return false;
        if (targetSessionId && tool.sessionId !== targetSessionId) return false;
        return true;
      });
      if (matches.length === 0) {
        throw new Error(`No running tool call found with callId: ${targetCallId}`);
      }
      if (matches.length > 1) {
        throw new Error(`Multiple running tool calls found with callId: ${targetCallId}; sessionId is required.`);
      }
      runningTool = matches[0]!;
    } else {
      const matches = targetSessionId
        ? runningTools.filter((tool) => tool.sessionId === targetSessionId)
        : runningTools;
      if (matches.length === 0) {
        throw new Error("No running tool call found.");
      }
      if (matches.length > 1) {
        throw new Error("Multiple running tool calls found; callId is required.");
      }
      runningTool = matches[0]!;
    }

    const abortedInSession = Boolean(active?.toolSession && runningTool.callId && active.toolSession.abort(runningTool.callId));

    if (!abortedInSession && active && runningTool.sessionId) {
      active.toolAbortContinuation = true;
      const followupId = `followup_${randomBytes(6).toString("hex")}`;
      const followupMessage = `Tool call ${runningTool.tool} was force-ended by the user. Continue the task.`;
      active.pendingFollowups.push({
        id: followupId,
        message: followupMessage,
        attachments: [],
        source: "followup",
      });
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "followup",
        messageId: followupId,
        message: followupMessage,
        attachments: [],
        status: "queued",
        source: "followup",
      });
      await active.service.abort(runningTool.sessionId).catch(() => false);
    }

    const prevDetail = runningTool.detail?.trim();
    const mergedDetail = prevDetail ? `${prevDetail}\n\nForce-ended` : "Force-ended";

    if (!active) {
      const record = await this.eventStore.append({
        runId: targetRunId,
        taskId,
        kind: "tool",
        payload: {
          sessionId: runningTool.sessionId,
          tool: runningTool.tool,
          status: "error",
          title: runningTool.title,
          callId: runningTool.callId,
          detail: mergedDetail,
        },
      });

      this.emit({
        taskId,
        runId: targetRunId,
        agentId: targetAgentId,
        lane: targetLane,
        kind: "tool",
        sessionId: runningTool.sessionId,
        tool: runningTool.tool,
        status: "error",
        title: runningTool.title,
        callId: runningTool.callId,
        detail: mergedDetail,
        recordId: record.id,
        sequence: record.sequence,
        occurredAt: record.createdAt,
      });
    } else {
      await this.recordAndEmit(active, {
        taskId,
        runId: targetRunId,
        agentId: targetAgentId,
        lane: targetLane,
        kind: "tool",
        sessionId: runningTool.sessionId,
        tool: runningTool.tool,
        status: "error",
        title: runningTool.title,
        callId: runningTool.callId,
        detail: mergedDetail,
      });
    }

    return `Force-ended tool call ${runningTool.tool}${runningTool.callId ? ` (${runningTool.callId})` : ""}.`;
  }

  private async haltActive(active: ActiveRun, issue: string): Promise<void> {
    active.stopping = true;
    active.toolAbortContinuation = false;
    active.checkAbort?.abort();
    this.clearReconnect(active);
    await this.drainPendingFollowups(active);
    if (active.pendingToolApprovals && active.pendingToolApprovals.size > 0) {
      const identity = { taskId: active.taskId, runId: active.runId, agentId: active.agentId };
      for (const [requestId, pending] of active.pendingToolApprovals.entries()) {
        pending.resolve(false);
        void this.recordAndEmit(active, {
          ...identity,
          kind: "permission-replied",
          sessionId: active.sessionId ?? "",
          requestId,
          reply: "reject",
        }).catch(() => undefined);
      }
      active.pendingToolApprovals.clear();
    }
    if (active.sessionId) await active.service.abort(active.sessionId).catch(() => false);
    await active.service.stop();
    active.unsubscribe();
    await this.closeToolSession(active);
    this.clearActive(active);
    await this.workflowService.updateAgentRun(active.runId, {
      status: "stopped",
      completedAt: new Date().toISOString(),
      issue,
    });
    if (active.lane === "member") {
      await this.closeMemberAssignment(active.taskId, active.runId, "stopped", issue);
    }
  }

  async recoverAfterRestart(): Promise<void> {
    await this.workflowService.recoverInterruptedRuns();
    await this.recoverScheduledTasks();
    await this.supervisor.recover();
  }

  async shutdown(): Promise<void> {
    this.supervisor.stop();
    for (const timer of this.scheduledTimers.values()) clearTimeout(timer);
    this.scheduledTimers.clear();
    for (const timer of this.scheduledFollowupTimers.values()) clearTimeout(timer);
    this.scheduledFollowupTimers.clear();
    const actives = [...this.activeRuns.values()];
    if (actives.length === 0) return;
    await Promise.all(actives.map(async (active) => {
      active.stopping = true;
      active.checkAbort?.abort();
      this.clearReconnect(active);
      await this.drainPendingFollowups(active).catch(() => undefined);
      const park = await this.isParkedDeliverySession(active);
      await active.service.stop().catch(() => undefined);
      active.unsubscribe();
      await this.closeToolSession(active);
      this.clearActive(active);
      if (active.lane === "side") {
        await this.workflowService.updateAgentRun(active.runId, {
          status: "needs_attention",
          completedAt: new Date().toISOString(),
          issue: "App shut down while this side chat was open. Retry it to continue against a fresh snapshot.",
        }).catch(() => undefined);
        return;
      }
      if (active.lane === "member") {
        await this.workflowService.updateAgentRun(active.runId, {
          status: "needs_attention",
          completedAt: new Date().toISOString(),
          issue: "App shut down while this squad assignment was active.",
        }).catch(() => undefined);
        await this.closeMemberAssignment(active.taskId, active.runId, "stopped", "App shut down while this squad assignment was active.").catch(() => undefined);
        return;
      }
      if (active.lane === "direct" || active.lane === "pair") {
        // Read-only direct and pair conversations never flag the task itself on shutdown.
        await this.workflowService.updateAgentRun(active.runId, {
          status: "needs_attention",
          completedAt: new Date().toISOString(),
          issue: "App shut down while this direct conversation was open. Send a card follow-up to resume it.",
        }).catch(() => undefined);
        return;
      }
      // Idle delivery review is waiting on the human, not an in-flight Agent turn.
      // Closing the app should keep Accept delivery / follow-up, not look like a stop.
      if (park) return;
      // An idle Manager desk was not mid-work: keep the run idle and let the
      // next message start a fresh session after restart.
      if (isDeskTaskId(active.taskId) && active.sessionIdle) return;
      await this.workflowService.updateAgentRun(active.runId, { status: "needs_attention", completedAt: new Date().toISOString(), issue: "App shut down while this Agent Run was active. Inspect evidence before retrying." }).catch(() => undefined);
      if (!isDeskTaskId(active.taskId)) {
        await this.projectService.setTaskStatus(active.taskId, "needs_attention", "App shut down while the Agent session was active. Re-run or inspect before continuing.").catch(() => undefined);
      }
    }));
  }

  private async loadModels(repoId: string, target: RuntimeTarget): Promise<RuntimeModelCatalog> {
    const cwd = await this.projectService.getRepositoryRoot(repoId);
    const service = this.runtimeFactory.createService(target);
    try {
      await service.start({ cwd, target });
      return await service.listModels();
    } finally {
      await service.stop().catch(() => undefined);
    }
  }

  private async executeAgentRun(
    run: AgentRun,
    prepared: PreparedAgentRun,
    stageInstructions: string,
    handoff: HandoffArtifact | null,
    repositorySnapshot: CapturedDeliverySnapshot | null,
    visibleFollowup: QueuedFollowup | null = null,
    initialAttachments: ImageAttachmentInput[] = [],
    beforeStart?: () => Promise<void>,
  ): Promise<TaskRunResult> {
    if (run.lane === "member") {
      if (run.agent.workspaceMode === "read_write" && this.writableMemberLive(run.taskId)) {
        throw new Error("A writable squad member is already running on this task.");
      }
    } else if (run.lane !== "direct") {
      // Direct conversations are keyed by run id; several can run in parallel.
      this.assertLaneFree(run.taskId, run.lane);
    }
    const briefing = await this.projectService.getTaskBriefing(run.taskId) ?? await this.projectService.buildTaskBriefing(run.taskId);
    const assignment = run.lane === "member"
      ? (await this.workflowService.listTaskAssignments(run.taskId)).find((item) => item.memberRunId === run.id) ?? null
      : null;
    const prompt = this.promptBuilder.build({
      task: prepared.task,
      briefing,
      agent: prepared.snapshot,
      lane: run.lane,
      stageInstructions,
      handoff,
      repositorySnapshot,
      squad: prepared.task.squadSnapshot ?? null,
      assignment,
    });
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const active: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: run.lane,
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: run.agent.workspaceMode,
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
      stashedSquadFailureNotes: [],
    };
    if (run.lane === "main") {
      active.stashedSquadFailureNotes = await this.popPersistedSquadFailureNotes(run.taskId);
      active.currentTurnText = "";
      active.currentTurnTools = [];
      this.lastMainTurnKind.set(run.taskId, "work");
      this.pairDeliveredThisTurn.delete(run.taskId);
    }
    this.listenToService(active);
    this.setActive(active);
    try {
      await Promise.all([
        this.workflowService.updateAgentRun(run.id, { status: "starting", startedAt: new Date().toISOString(), issue: null }),
        this.attachToolSession(active),
      ]);
      await beforeStart?.();
      await service.start({
        cwd: prepared.task.worktreePath,
        accessMode: run.effectiveAccessMode,
        workspaceMode: run.lane === "side" || run.lane === "direct" || run.lane === "pair" ? "read_only" : run.agent.workspaceMode,
        target: run.runtimeTarget,
        ...(active.toolSession ? { toolSession: active.toolSession } : {}),
      });
      await beforeStart?.();
      const sessionId = await service.createSession(prepared.task.title.split(/\r?\n/, 1)[0]?.slice(0, 120) || "ctx task");
      active.sessionId = sessionId;
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      const task = await this.projectService.getTask(run.taskId);
      await this.recordAndEmit(active, { taskId: run.taskId, kind: "status", status: "running", message: `${run.agent.name} started with ${runtimeLabel(run.runtimeTarget)}.` });
      if (visibleFollowup) {
        await this.recordAndEmit(active, {
          taskId: run.taskId,
          kind: "followup",
          messageId: visibleFollowup.id,
          message: visibleFollowup.message,
          attachments: await this.attachmentMetadata(visibleFollowup.attachments),
          status: "sent",
          source: visibleFollowup.source ?? "followup",
          ...(visibleFollowup.reason ? { reason: visibleFollowup.reason } : {}),
        });
      }
      if (run.lane === "main" && initialAttachments.length > 0) {
        await this.recordAndEmit(active, {
          taskId: run.taskId,
          kind: "followup",
          messageId: `initial_${run.id}`,
          message: prepared.task.initialMessage ?? prepared.task.title,
          attachments: await this.attachmentMetadata(initialAttachments),
          status: "sent",
          source: "initial",
        });
      }
      await beforeStart?.();
      await this.recordTurnPrompt(active, prompt.prompt, prompt.system, active.target.model ?? undefined, initialAttachments.length > 0);
      await service.prompt(sessionId, prompt.prompt, prompt.system, active.target.model ?? undefined, initialAttachments);
      return { task, sessionId, runId: run.id, agentId: run.agent.agentId };
    } catch (error) {
      // A transport/provider failure on a fresh prompt can reconnect on the same
      // session before the run is given up as failed.
      if (active.reconnect?.turnPrompt && await this.retryOrFailActiveRun(active, errorMessage(error))) {
        const kept = await this.projectService.getTask(run.taskId);
        return { task: kept, sessionId: active.sessionId!, runId: run.id, agentId: run.agent.agentId };
      }
      await this.failActiveRun(active, error);
      throw error;
    }
  }

  private async executeDeskRun(
    run: AgentRun,
    prepared: PreparedDeskRun,
    stageInstructions: string,
    visibleFollowup: QueuedFollowup,
    attachments: ImageAttachmentInput[],
  ): Promise<void> {
    this.assertLaneFree(run.taskId, run.lane);
    const prompt = this.promptBuilder.buildDesk({
      agent: prepared.snapshot,
      stageInstructions,
    });
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const active: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: run.lane,
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: run.agent.workspaceMode,
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
    };
    this.listenToService(active);
    this.setActive(active);
    try {
      await Promise.all([
        this.workflowService.updateAgentRun(run.id, { status: "starting", startedAt: new Date().toISOString(), issue: null }),
        this.attachToolSession(active),
      ]);
      await service.start({
        cwd: prepared.cwd,
        accessMode: run.effectiveAccessMode,
        workspaceMode: run.agent.workspaceMode,
        target: run.runtimeTarget,
        ...(active.toolSession ? { toolSession: active.toolSession } : {}),
      });
      const sessionId = await service.createSession(stageInstructions.split(/\r?\n/, 1)[0]?.slice(0, 120) || "Manager desk");
      active.sessionId = sessionId;
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      await this.recordAndEmit(active, { taskId: run.taskId, kind: "status", status: "running", message: `${run.agent.name} started with ${runtimeLabel(run.runtimeTarget)}.` });
      active.currentHumanMessage = !visibleFollowup.source || visibleFollowup.source === "followup" ? { id: visibleFollowup.id, text: visibleFollowup.message, entrustment: visibleFollowup.entrustment } : undefined;
      active.currentFollowupPolicy = visibleFollowup.followupPolicy;
      active.currentTurnSource = visibleFollowup.source ?? "followup";
      active.currentTurnActionClass = visibleFollowup.actionClass;
      await this.recordAndEmit(active, {
        taskId: run.taskId,
        kind: "followup",
        messageId: visibleFollowup.id,
        message: visibleFollowup.message,
        attachments: await this.attachmentMetadata(visibleFollowup.attachments),
        status: "sent",
        source: visibleFollowup.source ?? "followup",
      });
      await this.recordTurnPrompt(active, prompt.prompt, prompt.system, active.target.model ?? undefined, attachments.length > 0);
      await service.prompt(sessionId, prompt.prompt, prompt.system, active.target.model ?? undefined, attachments);
    } catch (error) {
      if (active.reconnect?.turnPrompt && await this.retryOrFailActiveRun(active, errorMessage(error))) return;
      await this.failActiveRun(active, error);
      throw error;
    }
  }

  /** Rejoin a parked or failed desk run. Same runtime session when the runtime
   *  supports resume; a fresh session re-seeded from the recorded transcript
   *  when it does not. A different selected runtime uses the same capture path
   *  as task composer: original-session brief, transcript fallback, then a
   *  fresh session on the new runtime. */
  private async resumeDeskRun(
    run: AgentRun,
    message: string,
    attachments: ImageAttachmentInput[],
    runtimeOverride?: RuntimeTarget | null,
    source?: FollowupSource,
    actionClass?: SupervisorActionClass,
    followupPolicy?: FollowupPolicy,
    entrustment?: ManagerEntrustmentScope,
  ): Promise<AgentRun> {
    const deskId = run.taskId;
    this.assertLaneFree(deskId, "main");
    const previousTarget = run.runtimeTarget;
    let target = previousTarget;
    let switchedRuntime = false;
    let continuityBrief: string | null = null;
    if (runtimeOverride && runtimeTargetKey(runtimeOverride) !== runtimeTargetKey(previousTarget)) {
      const inventory = await this.runtimeFactory.inspectAll();
      target = resolveInventoryRuntimeTarget(runtimeOverride, inventory);
      switchedRuntime = !this.canReuseConversation(previousTarget, target);
      if (switchedRuntime) {
        // Mark the run busy before the brief capture so the desk panel head and
        // the thread are never left on a blank "Idle" while the handoff is active.
        run = await this.workflowService.updateAgentRun(run.id, { status: "running", completedAt: null });
        await this.emitStatusEvent(
          deskId,
          run.id,
          run.agent.agentId,
          "running",
          "Summarizing the previous conversation before switching runtimes.",
        );
        continuityBrief = await this.captureSessionBrief({
          sessionId: run.sessionId,
          target: previousTarget,
          cwd: await this.workspaceRootFor(deskId),
          accessMode: run.effectiveAccessMode,
          workspaceMode: "read_only",
          runId: run.id,
        });
      }
      run = await this.workflowService.updateAgentRun(run.id, { runtimeTarget: target });
    }
    const service = this.runtimeFactory.createService(target);
    const active: ActiveRun = {
      taskId: deskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: run.lane,
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: run.agent.workspaceMode,
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
    };
    this.listenToService(active);
    this.setActive(active);
    try {
      await this.workflowService.updateAgentRun(run.id, { status: "starting", issue: null, completedAt: null });
      await this.attachToolSession(active);
      await service.start({
        cwd: await this.workspaceRootFor(deskId),
        accessMode: run.effectiveAccessMode,
        workspaceMode: run.agent.workspaceMode,
        target,
        ...(active.toolSession ? { toolSession: active.toolSession } : {}),
      });
      const rejoined = !switchedRuntime && await this.tryResumeSession(service, run.sessionId, target);
      if (!rejoined && source === "manager-supervisor") throw new Error("Original Manager session cannot resume; no replacement session was created.");
      if (!rejoined && !switchedRuntime) {
        continuityBrief = await this.transcriptExcerpt(run.id);
      }
      const sessionId = rejoined ? run.sessionId! : await service.createSession("Manager desk");
      active.sessionId = sessionId;
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      await this.recordAndEmit(active, {
        taskId: deskId,
        kind: "status",
        status: "running",
        message: rejoined
          ? `Resumed the Manager conversation with ${runtimeLabel(target)}.`
          : switchedRuntime
            ? `Switched from ${runtimeIdLabel(previousTarget.runtimeId)} to ${runtimeLabel(target)}.`
            : `Restarted the Manager conversation with ${runtimeLabel(target)} from the recorded transcript.`,
      });
      const messageId = `followup_${randomBytes(6).toString("hex")}`;
      active.currentHumanMessage = !source || source === "followup" ? { id: messageId, text: message, entrustment } : undefined;
      active.currentFollowupPolicy = followupPolicy;
      active.currentTurnSource = source ?? "followup";
      active.currentTurnActionClass = actionClass;
      await this.recordAndEmit(active, {
        taskId: deskId,
        kind: "followup",
        messageId,
        message,
        attachments: await this.attachmentMetadata(attachments),
        status: "sent",
        source: source ?? "followup",
      });
      if (rejoined) {
        if (followupPolicy) await this.supervisor.assertAuthorized(followupPolicy, followupPolicy.taskId, "inspect_task");
        await this.recordTurnPrompt(active, message, undefined, active.target.model ?? undefined, attachments.length > 0);
        await service.prompt(sessionId, message, undefined, active.target.model ?? undefined, attachments);
      } else {
        const transcript = continuityBrief;
        const stageInstructions = [
          switchedRuntime
            ? "This Manager conversation was restarted after switching Agent runtimes."
            : "This Manager conversation was restarted after its previous session ended. Continue the conversation from the recorded transcript.",
          ...(transcript ? [switchedRuntime ? transcript : `Transcript so far:\n\n${transcript}`] : []),
          `Latest message from the user:\n\n${message}`,
        ].join("\n\n");
        const prompt = this.promptBuilder.buildDesk({ agent: run.agent, stageInstructions });
        await this.recordTurnPrompt(active, prompt.prompt, prompt.system, active.target.model ?? undefined, attachments.length > 0);
        await service.prompt(sessionId, prompt.prompt, prompt.system, active.target.model ?? undefined, attachments);
      }
    } catch (error) {
      if (active.reconnect?.turnPrompt && await this.retryOrFailActiveRun(active, errorMessage(error))) {
        return this.workflowService.getAgentRun(run.id);
      }
      await this.failActiveRun(active, error);
      throw error;
    }
    return this.workflowService.getAgentRun(run.id);
  }

  private listenToService(active: ActiveRun): void {
    const queue = new RuntimeEventQueue((event) => this.handleServiceEvent(active, event));
    active.unsubscribe = active.service.subscribe((event) => queue.push(event));
  }

  private async handleServiceEvent(active: ActiveRun, event: AgentRuntimeEvent): Promise<void> {
    if (!this.isCurrentActive(active)) return;
    const identity = { taskId: active.taskId, runId: active.runId, agentId: active.agentId, lane: active.lane };
    if (event.kind === "text") {
      if (!this.isActiveSessionEvent(active, event.sessionId)) return;
      if (active.lane === "member") active.sendingFollowup = false;
      await this.emitReconnectResumed(active);
      if (active.reconnect) {
        active.reconnect.streamed = true;
        // Output started, so the channel is back and any queued retry is redundant.
        if (active.reconnect.timer) {
          clearTimeout(active.reconnect.timer);
          active.reconnect.timer = null;
        }
      }
      const text = event.delta ?? event.text;
      active.outputText = boundedAppend(active.outputText, text, 80_000);
      if (active.lane === "main") {
        active.currentTurnText = boundedAppend(active.currentTurnText ?? "", text, 80_000);
      }
      if (active.suppressTextCapture) return;
      await this.recordAndEmit(active, { ...identity, kind: "text", sessionId: event.sessionId, text });
      return;
    }
    if (event.kind === "tool") {
      if (!this.isActiveSessionEvent(active, event.sessionId)) return;
      if (active.lane === "member") active.sendingFollowup = false;
      await this.emitReconnectResumed(active);
      if (active.lane === "main") {
        if (!active.currentTurnTools) active.currentTurnTools = [];
        active.currentTurnTools.push(event.title || event.tool);
      }
      if (active.reconnect) {
        active.reconnect.streamed = true;
        if (active.reconnect.timer) {
          clearTimeout(active.reconnect.timer);
          active.reconnect.timer = null;
        }
      }
      await this.recordAndEmit(active, {
        ...identity,
        kind: "tool",
        sessionId: event.sessionId,
        tool: event.tool,
        status: event.status,
        title: event.title ?? null,
        callId: event.callId ?? null,
        detail: event.detail ?? null,
        abortScope: active.toolSession?.ownsTool(event.tool)
          || (event.title ? active.toolSession?.ownsTool(event.title) : false)
          ? "tool"
          : "turn",
      });
      return;
    }
    if (event.kind === "permission") {
      if (!this.isActiveSessionEvent(active, event.request.sessionId)) return;
      if (active.lane === "member") active.sendingFollowup = false;
      const record = await this.eventStore.append({ runId: active.runId, taskId: active.taskId, kind: "permission", payload: { request: event.request } });
      await this.workflowService.updateAgentRun(active.runId, { status: "needs_permission" });
      if (active.lane !== "side" && active.lane !== "direct" && !isDeskTaskId(active.taskId)) await this.projectService.setTaskStatus(active.taskId, "needs_permission");
      this.emit({ ...identity, kind: "permission", request: event.request, recordId: record.id, sequence: record.sequence, occurredAt: record.createdAt });
      if (active.lane === "main" && this.writableMemberLive(active.taskId) && isMutatingPermissionAction(event.request.action)) {
        await this.respondPermission({
          taskId: active.taskId,
          runId: active.runId,
          sessionId: event.request.sessionId,
          requestId: event.request.requestId,
          reply: "reject",
        });
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "status",
          status: "running",
          message: "Write access is locked while a squad member is editing the worktree.",
        });
      }
      return;
    }
    if (event.kind === "permission-replied") {
      if (!this.isActiveSessionEvent(active, event.sessionId)) return;
      active.sessionIdle = false;
      await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null });
      await this.recordAndEmit(active, { ...identity, kind: "permission-replied", sessionId: event.sessionId, requestId: event.requestId, reply: event.reply });
      return;
    }
    if (event.kind === "question") {
      if (!this.isActiveSessionEvent(active, event.request.sessionId)) return;
      if (active.lane === "member") active.sendingFollowup = false;
      active.sessionIdle = false;
      await this.workflowService.updateAgentRun(active.runId, { status: "needs_input" });
      const preview = taskQuestionText(event.request);
      if (active.lane !== "side" && active.lane !== "direct" && !isDeskTaskId(active.taskId)) await this.projectService.setTaskStatus(active.taskId, "needs_input", preview);
      await this.recordAndEmit(active, { ...identity, kind: "question", request: event.request });
      return;
    }
    if (event.kind === "question-replied") {
      if (!this.isActiveSessionEvent(active, event.sessionId)) return;
      active.sessionIdle = false;
      await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null });
      if (active.lane !== "side" && active.lane !== "direct" && !isDeskTaskId(active.taskId)) await this.projectService.setTaskStatus(active.taskId, "running");
      await this.recordAndEmit(active, {
        ...identity,
        kind: "question-replied",
        sessionId: event.sessionId,
        requestId: event.requestId,
        answers: event.answers,
        ...(event.rejected !== undefined ? { rejected: event.rejected } : {}),
      });
      return;
    }
    if (event.kind === "idle") {
      if (!this.isActiveSessionEvent(active, event.sessionId)) return;
      if (active.toolAbortContinuation) {
        active.toolAbortContinuation = false;
        active.sessionIdle = true;
        this.clearReconnect(active);
        await this.recordAndEmit(active, { ...identity, kind: "idle", sessionId: event.sessionId });
        try {
          await this.dispatchNextFollowup(active);
        } catch (error) {
          if (!active.stopping) await this.failActiveRun(active, error);
        }
        return;
      }
      // Interrupting a turn can produce an idle notification for the aborted
      // turn before the replacement prompt is admitted. Do not run delivery
      // review or complete the task while the replacement is being sent.
      if (active.sendingFollowup) {
        active.sessionIdle = true;
        active.sendingFollowup = false;
        return;
      }
      // A pending handoff summary request owns this idle: capture everything the
      // Agent wrote for the brief and skip the normal idle completion flow — the
      // handoff path completes and releases this session itself right after.
      if (active.handoffSummary) {
        const request = active.handoffSummary;
        active.handoffSummary = null;
        clearTimeout(request.timer);
        active.sessionIdle = true;
        await this.recordAndEmit(active, { ...identity, kind: "idle", sessionId: event.sessionId });
        const text = active.outputText.slice(request.baseline).trim();
        request.resolve(text ? text.slice(-20_000) : null);
        return;
      }
      if (active.idleHandling) return;
      active.sessionIdle = true;
      // A reconnect is already queued: the provider dropped the channel and the
      // runtime went idle with the interrupted turn. Keep the run alive instead
      // of running a delivery review on partial output; the retry will resume it.
      if (active.reconnect?.timer) return;
      // A turn that is about to complete normally ends the reconnect watch; the
      // next prompt dispatch re-arms it with fresh content.
      await this.emitReconnectResumed(active);
      this.clearReconnect(active);
      active.idleHandling = true;
      try {
        await this.recordAndEmit(active, { ...identity, kind: "idle", sessionId: event.sessionId });
        if (await this.dispatchNextFollowup(active)) return;
        if (isDeskTaskId(active.taskId)) {
          await this.completeDeskIdle(active);
          return;
        }
        if (active.lane === "side") {
          await this.workflowService.updateAgentRun(active.runId, { status: "idle", issue: null });
          return;
        }
        if (active.lane === "direct") {
          // Direct conversations never own task status, delivery, or the write lock.
          await this.workflowService.updateAgentRun(active.runId, { status: "idle", issue: null });
          return;
        }
        if (active.lane === "pair") {
          await this.handlePairIdle(active);
          return;
        }
        if (active.lane === "member") {
          await this.finishMemberAssignment(active, "completed");
          return;
        }
        if (active.lane === "main") {
          // The owner turn is idle: @mentions in its text spawn direct runs now,
          // never mid-stream.
          await this.spawnDirectMentionsFromOwnerTurn(active);
          await this.startQueuedSquadAssignments(active);
        }
        if (this.hasOutstandingSquadWork(active.taskId, active)) {
          await this.workflowService.updateAgentRun(active.runId, { status: "idle", issue: null });
          return;
        }
        await this.completeLegacyImplementationIdle(active);
        if (active.lane === "main") {
          await this.handleMainIdleForPair(active);
        }
        if (this.isCurrentActive(active)) await this.dispatchNextFollowup(active);
      } catch (error) {
        if (!active.stopping) await this.failActiveRun(active, error);
      } finally {
        active.idleHandling = false;
        if (isDeskTaskId(active.taskId)) {
          const repoId = repoIdFromDeskTaskId(active.taskId);
          if (repoId) this.supervisor.notifyRepoChanged(repoId);
        }
      }
      return;
    }
    if (event.kind === "error" || (event.kind === "server" && event.status === "crashed")) {
      if (event.kind === "error" && event.sessionId && !this.isActiveSessionEvent(active, event.sessionId)) return;
      if (event.kind === "error" && active.toolAbortContinuation) {
        active.toolAbortContinuation = false;
        active.sessionIdle = true;
        this.clearReconnect(active);
        try {
          await this.dispatchNextFollowup(active);
        } catch (error) {
          if (!active.stopping) await this.failActiveRun(active, error);
        }
        return;
      }
      const failure = event.kind === "error" ? event.message : event.detail ?? "Agent runtime crashed.";
      // A live server that reports a provider/channel failure can be retried on
      // the same session; a crashed runtime cannot.
      if (event.kind === "error") {
        if (event.runtimeError?.category !== "rate_limit" && await this.retryOrFailActiveRun(active, failure)) return;
      }
      await this.failActiveRun(active, failure, event.kind === "error" ? event.runtimeError : undefined);
      return;
    }
    if (event.kind === "retrying") {
      // The runtime is reconnecting the provider channel on its own (codex/pi
      // willRetry, opencode session.status retry). Keep the run alive and let
      // the user see that the provider channel is the problem, not the Agent.
      if (event.sessionId && !this.isActiveSessionEvent(active, event.sessionId)) return;
      await this.emitReconnectStatus(active, event.sessionId ?? active.sessionId, event.attempt, event.message);
      return;
    }
  }

  /** Visible "provider connection lost / reconnecting" status line for a live session. */
  private async emitReconnectStatus(active: ActiveRun, sessionId: string | null, attempt: number | undefined, detail: string): Promise<void> {
    if (sessionId && !this.isActiveSessionEvent(active, sessionId)) return;
    const message = reconnectRuntimeMessage(attempt, detail);
    if (active.lastReconnectKey === message) return;
    active.lastReconnectKey = message;
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "running", message });
  }

  private async emitReconnectResumed(active: ActiveRun): Promise<void> {
    if (active.lastReconnectKey === null) return;
    active.lastReconnectKey = null;
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "running", message: reconnectResumedMessage() });
  }

  private async recordTurnPrompt(active: ActiveRun, text: string, system: string | null | undefined, model: RuntimeModelRef | null | undefined, withAttachments: boolean): Promise<void> {
    await this.workflowService.updateAgentRun(active.runId, { promptStartedAt: new Date().toISOString() });
    // Reconnect re-issues plain prompts on the same session. Turns that carried
    // image attachments are not replayed (the data is not retained), so those
    // keep the old fail-fast path.
    if (active.stopping || withAttachments || !active.sessionId) {
      this.clearReconnect(active);
      return;
    }
    active.reconnect = {
      attemptsLeft: this.reconnectAttempts,
      totalAttempts: this.reconnectAttempts,
      timer: null,
      turnPrompt: { sessionId: active.sessionId, text, system: system ?? null, model: model ?? null },
      streamed: false,
    };
  }

  private clearReconnect(active: ActiveRun): void {
    if (active.reconnect?.timer) clearTimeout(active.reconnect.timer);
    active.reconnect = null;
    active.lastReconnectKey = null;
  }

  /** True when a transport/provider failure was scheduled for a bounded automatic
   *  reconnect; false means the caller must fail the run. */
  private async retryOrFailActiveRun(active: ActiveRun, message: string): Promise<boolean> {
    if (active.stopping || active.currentFollowupPolicy || !this.isCurrentActive(active)) return false;
    if (!isTransportFailure(message)) return false;
    const state = active.reconnect;
    const turn = state?.turnPrompt;
    // Never resend a prompt whose turn has already streamed assistant output or
    // run tools: a reconnect would duplicate side effects.
    if (!state || state.streamed || !turn || !active.sessionId) return false;
    return await this.scheduleReconnectAttempt(active, message);
  }

  private async scheduleReconnectAttempt(active: ActiveRun, lastError: string): Promise<boolean> {
    const state = active.reconnect;
    if (!state || active.stopping || !this.isCurrentActive(active)) return false;
    if (state.timer) {
      // Another failure arrived while a retry is already queued; ignore it and
      // let the scheduled attempt observe the recovered channel.
      void lastError;
      return true;
    }
    if (state.attemptsLeft <= 0) return false;
    state.attemptsLeft -= 1;
    const attempt = state.totalAttempts - state.attemptsLeft;
    const message = reconnectStatusDetail(Math.max(1, Math.round(this.reconnectDelayMs / 1_000)), attempt, state.totalAttempts, lastError);
    if (active.lastReconnectKey !== message) {
      active.lastReconnectKey = message;
      await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "running", message });
    }
    state.timer = setTimeout(() => {
      state.timer = null;
      void this.attemptReconnect(active);
    }, this.reconnectDelayMs);
    return true;
  }

  private async attemptReconnect(active: ActiveRun): Promise<void> {
    if (active.stopping || !this.isCurrentActive(active)) return;
    const state = active.reconnect;
    const turn = state?.turnPrompt;
    if (!state || !turn || state.timer || active.service.status === "crashed") {
      if (active.reconnect) this.clearReconnect(active);
      return;
    }
    try {
      await active.service.prompt(turn.sessionId, turn.text, turn.system ?? undefined, turn.model ?? undefined);
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: reconnectResumedMessage(),
      });
      this.clearReconnect(active);
    } catch (error) {
      const message = errorMessage(error);
      if (state.attemptsLeft <= 0 || !isTransportFailure(message) || !(await this.scheduleReconnectAttempt(active, message))) {
        this.clearReconnect(active);
        await this.failActiveRun(active, message);
        return;
      }
    }
  }

  private async completeDeskIdle(active: ActiveRun): Promise<void> {
    if (!this.isCurrentActive(active) || active.stopping) return;
    if (active.currentFollowupPolicy) await this.supervisor.finishTurn(active.currentFollowupPolicy, active.currentTurnText?.trim() ? `Manager 未执行自动动作，给出的说明：${active.currentTurnText.trim().slice(0, 1200)}` : undefined);
    active.currentFollowupPolicy = undefined;
    active.currentHumanMessage = undefined;
    active.currentTurnSource = undefined;
    active.currentTurnActionClass = undefined;
    if (await this.dispatchNextFollowup(active)) return;
    await this.workflowService.updateAgentRun(active.runId, {
      status: "idle",
      issue: null,
      completedAt: new Date().toISOString(),
    });
    if (await this.dispatchNextFollowup(active)) return;
    // The desk keeps its live session between replies: the next message
    // continues this conversation. A fresh session starts only when the live
    // session is gone — stop, crash, or app restart.
  }

  private async completeLegacyImplementationIdle(active: ActiveRun): Promise<void> {
    if (!this.isCurrentActive(active) || active.stopping) return;
    await this.workflowService.updateAgentRun(active.runId, { status: "checking" });
    if (!this.isCurrentActive(active) || active.stopping) return;
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "checking", message: "Agent is idle. Summarizing changes and checking Context." });
    if (!this.isCurrentActive(active) || active.stopping) return;
    const review = await this.reviewActiveRun(active);
    if (!this.isCurrentActive(active) || active.stopping) return;
    const outputFingerprint = hashText(`${review.worktreeFingerprint}\0${active.outputText}`);
    await this.workflowService.updateAgentRun(active.runId, { status: "idle", outputFingerprint, outputArtifactIds: [review.id] });
    if (!this.isCurrentActive(active) || active.stopping) return;
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "delivery-review", review });
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "delivery_review",
      message: deliveryReviewStatusMessage(review),
    });
  }

  private async wakePairWithDigest(pair: ActiveRun, digest: string): Promise<void> {
    const followup: QueuedFollowup = {
      id: `followup_${randomBytes(6).toString("hex")}`,
      message: digest,
      attachments: [],
      source: "followup",
    };
    pair.pendingFollowups.push(followup);
    await this.recordAndEmit(pair, {
      taskId: pair.taskId,
      kind: "followup",
      messageId: followup.id,
      message: digest,
      attachments: [],
      status: "queued",
      source: "followup",
    });
    if (pair.sessionIdle && !pair.idleHandling) {
      await this.dispatchNextFollowup(pair);
    }
  }

  private isMainBlocked(main: ActiveRun): boolean {
    return Boolean(main.pendingToolApprovals && main.pendingToolApprovals.size > 0);
  }

  private async handleMainIdleForPair(active: ActiveRun): Promise<void> {
    if (await this.taskIsTerminal(active.taskId)) {
      await this.dockPair(active.taskId, "Task completed.");
      return;
    }
    const turnKind = this.lastMainTurnKind.get(active.taskId) ?? "work";
    if (turnKind === "pair-answer") {
      this.pairLoopLatch.add(active.taskId);
      return;
    }
    this.pairDeliveredThisTurn.delete(active.taskId);
    this.pairLoopLatch.delete(active.taskId);

    const livePair = this.livePair(active.taskId);
    if (!livePair) return;

    const queue = this.getPairQueue(active.taskId);
    if (queue.length > 0 && livePair.sessionIdle && !livePair.sendingFollowup && !livePair.idleHandling) {
      const question = queue.shift();
      if (question) {
        this.pairDeliveredThisTurn.add(active.taskId);
        const pairRun = await this.workflowService.getAgentRun(livePair.runId);
        const followup: QueuedFollowup = {
          id: `followup_${randomBytes(6).toString("hex")}`,
          message: question.question,
          attachments: [],
          source: "pair-question",
          pairAgentName: pairRun.agent.name,
        };
        active.pendingFollowups.push(followup);
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "followup",
          messageId: followup.id,
          message: question.question,
          attachments: [],
          status: "queued",
          source: "pair-question",
          pairAgentName: pairRun.agent.name,
        });
        await this.dispatchNextFollowup(active);
        return;
      }
    }

    const toolList = (active.currentTurnTools ?? []).slice(0, 10).join(", ");
    const textExcerpt = (active.currentTurnText ?? "").trim().slice(-4000);
    const digest = [
      "Main Agent completed a work turn.",
      ...(toolList ? [`Tools used: ${toolList}`] : []),
      ...(textExcerpt ? [`Output:\n${textExcerpt}`] : []),
    ].join("\n\n");

    await this.wakePairWithDigest(livePair, digest);
  }

  private async handlePairIdle(active: ActiveRun): Promise<void> {
    await this.workflowService.updateAgentRun(active.runId, { status: "idle", issue: null });
    const queue = this.getPairQueue(active.taskId);
    if (queue.length === 0) return;

    const main = this.liveMain(active.taskId);
    if (!main || !main.sessionId) return;
    if (this.isMainBlocked(main)) return;
    if (!main.sessionIdle || main.sendingFollowup || main.idleHandling) return;
    if (this.pairDeliveredThisTurn.has(active.taskId)) return;

    const question = queue.shift();
    if (!question) return;

    this.pairDeliveredThisTurn.add(active.taskId);
    const pairRun = await this.workflowService.getAgentRun(active.runId);
    const followup: QueuedFollowup = {
      id: `followup_${randomBytes(6).toString("hex")}`,
      message: question.question,
      attachments: [],
      source: "pair-question",
      pairAgentName: pairRun.agent.name,
    };
    main.pendingFollowups.push(followup);
    await this.recordAndEmit(main, {
      taskId: active.taskId,
      kind: "followup",
      messageId: followup.id,
      message: question.question,
      attachments: [],
      status: "queued",
      source: "pair-question",
      pairAgentName: pairRun.agent.name,
    });
    await this.dispatchNextFollowup(main);
  }

  private async dispatchNextFollowup(active: ActiveRun): Promise<boolean> {
    if (!this.isCurrentActive(active) || !active.sessionId || !active.sessionIdle || active.sendingFollowup) return false;
    const followup = active.pendingFollowups.shift();
    if (!followup) return false;
    active.sendingFollowup = true;
    active.sessionIdle = false;
    if (active.lane === "main") {
      active.currentTurnText = "";
      active.currentTurnTools = [];
      if (followup.source === "pair-question") {
        this.lastMainTurnKind.set(active.taskId, "pair-answer");
      } else {
        this.lastMainTurnKind.set(active.taskId, "work");
        this.pairDeliveredThisTurn.delete(active.taskId);
      }
    }
    active.currentHumanMessage = isDeskTaskId(active.taskId) && (!followup.source || followup.source === "followup") ? { id: followup.id, text: followup.message, entrustment: followup.entrustment } : undefined;
    active.currentFollowupPolicy = followup.followupPolicy;
    active.currentTurnSource = followup.source ?? "followup";
    active.currentTurnActionClass = followup.actionClass;
    try {
      await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null, completedAt: null });
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "followup",
        messageId: followup.id,
        message: followup.message,
        attachments: await this.attachmentMetadata(followup.attachments),
        status: "sent",
        source: followup.source ?? "followup",
        ...(followup.reason ? { reason: followup.reason } : {}),
        ...(followup.pairAgentName ? { pairAgentName: followup.pairAgentName } : {}),
      });
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: active.pendingFollowups.length
          ? `Follow-up sent. ${active.pendingFollowups.length} more queued.`
          : "Follow-up sent to the same Agent session.",
      });
      const stashedNotes = await this.popStashedSquadFailureNotes(active);
      const userPrompt = ownerFollowupPromptText(followup);
      const promptBase = stashedNotes.length ? `${stashedNotes.join("\n\n")}\n\n${userPrompt}` : userPrompt;
      const promptText = await this.ownerPromptText(active, promptBase, followup.id);
      if (followup.followupPolicy) await this.supervisor.assertAuthorized(followup.followupPolicy, followup.followupPolicy.taskId, "inspect_task");
      await this.recordTurnPrompt(active, promptText, undefined, active.target.model ?? undefined, followup.attachments.length > 0);
      await active.service.prompt(
        active.sessionId,
        promptText,
        undefined,
        active.target.model ?? undefined,
        followup.attachments,
      );
      return true;
    } catch (error) {
      if (active.reconnect?.turnPrompt && await this.retryOrFailActiveRun(active, errorMessage(error))) {
        return true;
      }
      throw error;
    } finally {
      active.sendingFollowup = false;
    }
  }

  private async interruptPendingFollowup(active: ActiveRun, messageId: string): Promise<boolean> {
    if (!this.isCurrentActive(active) || !active.sessionId || active.sendingFollowup) return false;
    const steer = active.service.steer;
    if (!steer) return false;
    const index = active.pendingFollowups.findIndex((followup) => followup.id === messageId);
    if (index < 0) return false;
    if (active.pendingFollowups[index]?.entrustment) throw new Error("A scoped entrustment must start on its own Manager turn.");
    const [followup] = active.pendingFollowups.splice(index, 1);
    if (!followup) return false;
    active.sendingFollowup = true;
    active.sessionIdle = false;
    try {
      await this.workflowService.updateAgentRun(active.runId, { status: "running", issue: null, completedAt: null });
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "followup",
        messageId: followup.id,
        message: followup.message,
        attachments: await this.attachmentMetadata(followup.attachments),
        status: "sent",
        source: followup.source ?? "followup",
        ...(followup.reason ? { reason: followup.reason } : {}),
      });
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: "Follow-up sent as an interruption.",
      });
      const stashedNotes = await this.popStashedSquadFailureNotes(active);
      const userPrompt = ownerFollowupPromptText(followup);
      const promptBase = stashedNotes.length ? `${stashedNotes.join("\n\n")}\n\n${userPrompt}` : userPrompt;
      const promptText = await this.ownerPromptText(active, promptBase, followup.id);
      await this.workflowService.updateAgentRun(active.runId, { promptStartedAt: new Date().toISOString() });
      const sent = await steer.call(active.service, active.sessionId, promptText, followup.attachments, active.target.model ?? undefined);
      if (!sent) throw new Error("The Agent runtime did not accept the interruption.");
      return true;
    } catch (error) {
      active.pendingFollowups.unshift(followup);
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "followup",
        messageId: followup.id,
        message: followup.message,
        attachments: await this.attachmentMetadata(followup.attachments),
        status: "queued",
        source: followup.source ?? "followup",
        ...(followup.reason ? { reason: followup.reason } : {}),
      }).catch(() => undefined);
      throw error;
    } finally {
      active.sendingFollowup = false;
    }
  }

  private async discardPendingFollowup(active: ActiveRun, messageId: string): Promise<boolean> {
    if (!this.isCurrentActive(active)) return false;
    const index = active.pendingFollowups.findIndex((followup) => followup.id === messageId);
    if (index < 0) return false;
    const [followup] = active.pendingFollowups.splice(index, 1);
    if (!followup) return false;
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "followup",
      messageId: followup.id,
      message: followup.message,
      attachments: await this.attachmentMetadata(followup.attachments),
      status: "cancelled",
      source: followup.source ?? "followup",
      ...(followup.reason ? { reason: followup.reason } : {}),
    });
    return true;
  }

  private async removeOutboxFollowup(taskId: string, messageId: string): Promise<void> {
    const task = await this.projectService.getTask(taskId);
    const outbox = task.conversationOutbox ?? [];
    if (!outbox.some((entry) => entry.id === messageId)) return;
    await this.projectService.setTaskConversationOutbox(taskId, outbox.filter((entry) => entry.id !== messageId));
  }

  private async discardOutboxFollowup(taskId: string, messageId: string): Promise<boolean> {
    const task = await this.projectService.getTask(taskId);
    const outbox = task.conversationOutbox ?? [];
    const entry = outbox.find((candidate) => candidate.id === messageId);
    if (!entry) return false;
    await this.projectService.setTaskConversationOutbox(taskId, outbox.filter((candidate) => candidate.id !== messageId));
    // Record the cancellation on the latest main run so the timeline swaps the queued
    // strip entry for a "Not sent" marker instead of resurrecting it on next launch.
    const runs = await this.workflowService.listTaskAgentRuns(taskId);
    const latest = runs.filter((run) => run.lane !== "side").at(-1) ?? runs.at(-1) ?? null;
    const event: TaskRunEvent = {
      taskId,
      ...(latest ? { runId: latest.id, agentId: latest.agent.agentId } : {}),
      kind: "followup",
      messageId,
      message: entry.message,
      status: "cancelled",
      source: "followup",
    };
    const kind = latest ? persistedKind(event) : null;
    const record = kind && latest
      ? await this.eventStore.append({ runId: latest.id, taskId, kind, payload: eventPayload(event) })
      : null;
    this.emit(record
      ? { ...event, recordId: record.id, sequence: record.sequence, occurredAt: record.createdAt }
      : event);
    return true;
  }

  private async completeAndReleaseActive(active: ActiveRun, artifacts: string[], outputFingerprint?: string): Promise<void> {
    if (!this.isCurrentActive(active)) return;
    const fingerprint = outputFingerprint ?? hashText(`${await this.projectService.getWorktreeFingerprint(active.taskId)}\0${active.outputText}`);
    await this.workflowService.updateAgentRun(active.runId, { status: "completed", outputFingerprint: fingerprint, outputArtifactIds: artifacts, completedAt: new Date().toISOString(), issue: null });
    await this.eventStore.append({ runId: active.runId, taskId: active.taskId, kind: "terminal", payload: { status: "completed", outputFingerprint: fingerprint } });
    if (!active.lane || active.lane === "main" || active.lane === "side") {
      const candidates = extractContinuityCandidates(active.outputText);
      if (candidates.length) await this.agentService.proposeContinuityCandidates(active.agentId, active.taskId, active.runId, candidates);
    }
    await this.releaseActive(active);
  }

  private async releaseActive(active: ActiveRun): Promise<void> {
    active.toolAbortContinuation = false;
    if (active.stashedSquadFailureNotes?.length) {
      await this.persistStashedSquadFailureNotes(active.taskId, active.stashedSquadFailureNotes);
      active.stashedSquadFailureNotes = [];
    }
    if (active.handoffSummary) {
      clearTimeout(active.handoffSummary.timer);
      active.handoffSummary.resolve(null);
      active.handoffSummary = null;
    }
    this.clearReconnect(active);
    await this.drainPendingFollowups(active);
    await active.service.stop().catch(() => undefined);
    active.unsubscribe();
    await this.closeToolSession(active);
    this.clearActive(active);
  }

  private async requestSideChatSummary(active: ActiveRun): Promise<string> {
    if (!active.sessionId) throw new Error("The side chat session is missing.");
    const prompt = [
      "Create the concise side chat summary that the user can send to the main Agent.",
      "Return only the structured value requested by the application.",
      "The summary field must be Markdown and preserve only useful information from the conversation:",
      "- Conclusions, recommendations, or decisions",
      "- Concrete file, command, or behavior evidence when relevant",
      "- Caveats, disagreements, open questions, or residual risk",
      "- A clear next step for the main Agent when one exists",
      "Do not include transcript filler, greetings, or commentary about this formatting request.",
    ].join("\n");
    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["summary"],
      properties: {
        summary: { type: "string", minLength: 1 },
      },
    };
    active.suppressTextCapture = true;
    try {
      const value = await active.service.promptStructured(active.sessionId, prompt, schema, undefined, active.target.model ?? undefined);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Side chat summary was not an object.");
      const summary = (value as Record<string, unknown>).summary;
      if (typeof summary !== "string" || !summary.trim()) throw new Error("Side chat summary was empty.");
      return summary.trim().slice(0, 20_000);
    } finally {
      active.suppressTextCapture = false;
    }
  }

  private async sideChatSummary(runId: string): Promise<string | null> {
    const events = await this.eventStore.list(runId);
    for (const event of [...events].reverse()) {
      if (event.kind === "side-chat-summary" && typeof event.payload.summary === "string" && event.payload.summary.trim()) {
        return event.payload.summary.trim();
      }
      if (event.kind === "side-review-report" && typeof event.payload.report === "string" && event.payload.report.trim()) {
        return event.payload.report.trim();
      }
    }
    return null;
  }

  /** Salvage a sendable summary from a side chat whose session is already gone. */
  private async sideChatTranscriptSummary(runId: string): Promise<string | null> {
    const events = await this.eventStore.list(runId);
    let assistant = "";
    let lastReply = "";
    for (const event of events) {
      if (event.kind === "text" && typeof event.payload.text === "string") {
        assistant += event.payload.text;
        continue;
      }
      if (event.kind === "followup") {
        if (assistant.trim()) lastReply = assistant.trim();
        assistant = "";
      }
    }
    if (assistant.trim()) lastReply = assistant.trim();
    return lastReply ? lastReply.slice(-20_000) : null;
  }

  private async requestHandoffSummary(active: ActiveRun, note: string): Promise<string | null> {
    if (!this.isCurrentActive(active) || !active.sessionId || active.handoffSummary) return null;
    const baseline = active.outputText.length;
    let request!: HandoffSummaryRequest;
    const prompt = handoffBriefPrompt(note);
    const summary = new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => {
        if (active.handoffSummary !== request) return;
        request.timedOut = true;
        active.handoffSummary = null;
        active.sessionIdle = true;
        const partial = active.outputText.slice(baseline).trim();
        resolve(partial ? partial.slice(-20_000) : null);
      }, this.handoffSummaryTimeoutMs);
      request = { baseline, timer, resolve, timedOut: false };
      active.handoffSummary = request;
    });
    active.sessionIdle = false;
    active.suppressTextCapture = true;
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: "Summarizing the discussion into a handoff brief for the next Agent.",
    });
    try {
      const promptResult = active.service.prompt(active.sessionId, prompt, undefined, active.target.model ?? undefined)
        .then(() => "prompt-complete" as const)
        .catch(() => "prompt-failed" as const);
      const outcome = await Promise.race([
        promptResult,
        summary.then((text) => ({ kind: "summary" as const, text })),
      ]);
      if (outcome === "prompt-failed") {
        clearTimeout(request.timer);
        if (active.handoffSummary === request) active.handoffSummary = null;
        active.sessionIdle = true;
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "status",
          status: "delivery_review",
          message: "Could not capture a handoff brief; continuing with the structured snapshot only.",
        }).catch(() => undefined);
        return null;
      }
      if (typeof outcome === "object") {
        if (request.timedOut) {
          await this.recordAndEmit(active, {
            taskId: active.taskId,
            kind: "status",
            status: "delivery_review",
            message: "The discussion brief took too long; continuing with the structured snapshot.",
          }).catch(() => undefined);
        }
        return outcome.text;
      }
      return await summary;
    } finally {
      active.suppressTextCapture = false;
    }
  }

  private async handoffDraft(
    task: TaskRecord,
    fromRun: AgentRun | null,
    toAgentId: string | null,
    snapshot: CapturedDeliverySnapshot,
    instructions: string,
    summaryDocument: string | null,
  ): Promise<Omit<HandoffArtifact, "id" | "createdAt">> {
    const briefing = await this.projectService.getTaskBriefing(task.id) ?? await this.projectService.buildTaskBriefing(task.id);
    const review = await this.projectService.getLatestDeliveryReview(task.id);
    return {
      taskId: task.id,
      fromRunId: fromRun?.id ?? null,
      toAgentId,
      goal: task.title,
      successCriteria: instructions.trim() ? [instructions.trim().slice(0, 2_000)] : [],
      summaryDocument: summaryDocument?.trim() || null,
      baseHead: task.baseHead,
      repositoryHead: snapshot.repositoryHead,
      worktreeFingerprint: snapshot.worktreeFingerprint,
      ctxBriefingHash: briefingHashOf(briefing),
      changedFiles: snapshot.changedFiles,
      checkResultIds: review ? [review.id] : [],
      impactedClaimIds: snapshot.impacts.map((impact) => impact.claimId),
      findings: fromRun ? findingsFromOutput(fromRun, await this.eventStore.list(fromRun.id)) : [],
      unresolved: fromRun?.issue ? [fromRun.issue] : [],
      exactDiff: snapshot.diffText.slice(0, 40_000),
    };
  }

  private requireActive(taskId: string): ActiveRun {
    const active = this.activeRun(taskId);
    if (!active) throw new Error("No active Agent session for this task.");
    return active;
  }

  private liveKeyFor(active: ActiveRun): string {
    // Member, direct, and pair lanes are keyed by run so several can be live in parallel.
    return active.lane === "member" || active.lane === "direct" || active.lane === "pair"
      ? `${active.taskId}:${active.lane}:${active.runId}`
      : `${active.taskId}:${active.lane}`;
  }

  private live(taskId: string, lane: AgentRun["lane"]): ActiveRun | null {
    if (lane === "member") return this.liveMembers(taskId)[0] ?? null;
    if (lane === "direct") return this.liveDirects(taskId)[0] ?? null;
    if (lane === "pair") return this.livePairs(taskId)[0] ?? null;
    return this.activeRuns.get(`${taskId}:${lane}`) ?? null;
  }

  private liveMain(taskId: string): ActiveRun | null {
    return this.live(taskId, "main");
  }

  private liveMembers(taskId: string): ActiveRun[] {
    return [...this.activeRuns.values()].filter((active) => active.taskId === taskId && active.lane === "member");
  }

  private liveDirects(taskId: string): ActiveRun[] {
    return [...this.activeRuns.values()].filter((active) => active.taskId === taskId && active.lane === "direct");
  }

  private livePairs(taskId: string): ActiveRun[] {
    return [...this.activeRuns.values()].filter((active) => active.taskId === taskId && active.lane === "pair");
  }

  private livePair(taskId: string): ActiveRun | null {
    return this.livePairs(taskId)[0] ?? null;
  }

  private writableMemberLive(taskId: string): ActiveRun | null {
    return this.liveMembers(taskId).find((active) => active.workspaceMode === "read_write") ?? null;
  }

  private leaderPromptText(active: ActiveRun, message: string): string {
    if (active.lane !== "main" || !this.writableMemberLive(active.taskId)) return message;
    return `${LEADER_WRITE_LOCK_NOTICE}

${message}`;
  }

  /** Owner-facing prompt: prepends the compact direct-@ activity notice when due. */
  private async ownerPromptText(active: ActiveRun, promptBase: string, currentMessageId?: string): Promise<string> {
    const notice = active.lane === "main" && !isDeskTaskId(active.taskId)
      ? await this.directActivityNotice(active.taskId, currentMessageId)
      : null;
    return this.leaderPromptText(active, [notice, promptBase].filter(Boolean).join("\n\n"));
  }

  private livesForTask(taskId: string): ActiveRun[] {
    return [...this.activeRuns.values()].filter((active) => active.taskId === taskId);
  }

  private liveByRunId(runId: string): ActiveRun | null {
    return [...this.activeRuns.values()].find((active) => active.runId === runId) ?? null;
  }

  /** User-facing session: the parked/live leader, else side chat, else a member. */
  private activeRun(taskId: string): ActiveRun | null {
    return this.liveMain(taskId) ?? this.live(taskId, "side") ?? this.liveMembers(taskId)[0] ?? null;
  }

  private setActive(active: ActiveRun): void {
    this.activeRuns.set(this.liveKeyFor(active), active);
    this.emitLiveSessions();
  }

  private clearActive(active: ActiveRun): void {
    const key = this.liveKeyFor(active);
    if (this.activeRuns.get(key) !== active) return;
    this.activeRuns.delete(key);
    this.emitLiveSessions();
  }

  private snapshotLiveSessions(): LiveSessionSnapshot {
    return {
      revision: this.liveRevision,
      sessions: [...this.activeRuns.values()].map((active): LiveAgentSession => ({
        taskId: active.taskId,
        runId: active.runId,
        lane: active.lane,
      })),
    };
  }

  private emitLiveSessions(): void {
    this.liveRevision += 1;
    const snapshot = this.snapshotLiveSessions();
    for (const listener of this.liveListeners) listener(snapshot);
  }

  private isCurrentActive(active: ActiveRun): boolean {
    return this.activeRuns.get(this.liveKeyFor(active)) === active;
  }

  private assertLaneFree(taskId: string, lane: AgentRun["lane"]): void {
    if (this.live(taskId, lane)) throw new Error("This task already has an active Agent Run in that lane.");
  }

  private activeForTool(context: ToolContext): ActiveRun {
    const active = this.liveByRunId(context.runId) ?? this.live(context.taskId, context.lane);
    if (!active || active.runId !== context.runId || !this.isCurrentActive(active)) {
      throw new Error("Task is no longer active.");
    }
    return active;
  }

  private async repoIdForRun(taskId: string): Promise<string> {
    const deskRepoId = repoIdFromDeskTaskId(taskId);
    if (deskRepoId) return deskRepoId;
    return (await this.projectService.getTask(taskId)).repoId;
  }

  private async workspaceRootFor(taskId: string): Promise<string> {
    const deskRepoId = repoIdFromDeskTaskId(taskId);
    if (deskRepoId) return this.projectService.getRepositoryRoot(deskRepoId);
    return (await this.projectService.getTask(taskId)).worktreePath;
  }

  private assertNoOtherActive(taskId: string): void {
    this.assertLaneFree(taskId, "main");
  }

  private async isParkedDeliverySession(active: ActiveRun): Promise<boolean> {
    // Park on task status, not sessionIdle/idleHandling: delivery_review means the
    // human gate is already up. A follow-up in flight is the exception — that turn
    // is work, so shutdown should flag needs_attention and recoverInterruptedRuns
    // can reconcile later.
    if (active.sendingFollowup) return false;
    const task = await this.projectService.getTask(active.taskId).catch(() => null);
    return task?.status === "delivery_review";
  }

  private async currentBriefingHash(taskId: string): Promise<string> {
    const briefing = await this.projectService.getTaskBriefing(taskId) ?? await this.projectService.buildTaskBriefing(taskId);
    return briefingHashOf(briefing);
  }

  private async persistTaskConversation(run: AgentRun, sessionId: string): Promise<void> {
    if (run.lane !== "main" || isDeskTaskId(run.taskId)) return;
    const task = await this.projectService.getTask(run.taskId);
    await this.projectService.setTaskConversation(run.taskId, {
      sessionId,
      runtimeId: run.runtimeTarget.runtimeId,
      briefingHash: await this.currentBriefingHash(run.taskId),
      updatedAt: new Date().toISOString(),
      target: structuredClone(run.runtimeTarget),
    });
  }

  private runtimeSupportsResume(target: RuntimeTarget): boolean {
    return this.runtimeFactory.supportsConversationResume?.(target)
      ?? target.runtimeId !== "codex";
  }

  private canReuseConversation(previous: RuntimeTarget, next: RuntimeTarget): boolean {
    return this.runtimeFactory.canReuseConversation?.(previous, next)
      ?? canReuseConversationTarget(previous, next);
  }

  private async tryResumeSession(service: AgentRuntimeService, sessionId: string | null, target: RuntimeTarget): Promise<boolean> {
    if (!sessionId || !this.runtimeSupportsResume(target) || !service.resumeSession) return false;
    try {
      await service.resumeSession(sessionId);
      return true;
    } catch {
      return false;
    }
  }

  private sessionRuntimeDiffers(active: ActiveRun, task: TaskRecord): boolean {
    if (active.lane !== "main") return false;
    const desired = task.runtimeTarget;
    if (!desired) return false;
    return !this.canReuseConversation(active.target, desired);
  }

  private desiredEffectiveAccessMode(task: TaskRecord, fallbackCeiling: TaskAccessMode): TaskAccessMode {
    return intersectAccessModes(task.accessMode ?? "ask", task.agentSnapshot?.accessCeiling ?? fallbackCeiling);
  }

  private sessionAccessModeDiffers(active: ActiveRun, task: TaskRecord): boolean {
    return this.desiredEffectiveAccessMode(task, active.accessMode) !== active.accessMode;
  }

  private async recycleLiveSessionForAccessMode(active: ActiveRun): Promise<void> {
    await this.completeAndReleaseActive(active, []);
  }

  private async handoffLiveSessionForRuntimeSwitch(active: ActiveRun): Promise<void> {
    const task = await this.projectService.getTask(active.taskId);
    const brief = await this.captureSessionBrief({
      active, sessionId: active.sessionId, target: active.target, cwd: task.worktreePath,
      accessMode: active.accessMode, workspaceMode: active.workspaceMode, runId: active.runId,
      initialUserMessage: task.initialMessage ?? task.title,
    });
    const snapshot = await this.projectService.captureDeliverySnapshot(active.taskId);
    const fromRun = await this.workflowService.getAgentRun(active.runId);
    await this.workflowService.saveHandoff(
      await this.handoffDraft(task, fromRun, task.ownerAgentId, snapshot, RUNTIME_SWITCH_INSTRUCTIONS, brief),
    );
    await this.completeAndReleaseActive(active, []);
  }

  /** Shared runtime-switch fallback: a sent-message transcript excerpt from one run. */
  private async transcriptExcerpt(runId: string, initialUserMessage?: string | null): Promise<string | null> {
    const events = await this.eventStore.list(runId);
    // Follow-up records are append-only: one message produces queued -> sent/cancelled
    // records. Resolve the latest status per messageId first so a discarded message
    // never leaks into the next conversation and a sent message is listed once.
    const latestFollowupStatus = new Map<string, unknown>();
    for (const event of events) {
      if (event.kind === "followup" && typeof event.payload.messageId === "string") {
        latestFollowupStatus.set(event.payload.messageId, event.payload.status);
      }
    }
    const briefedFollowups = new Set<string>();
    const lines: string[] = [];
    const initial = initialUserMessage?.trim();
    if (initial) lines.push(`User: ${initial}`);
    for (const event of events) {
      if (event.kind === "followup" && typeof event.payload.message === "string") {
        const text = event.payload.message.trim();
        const messageId = typeof event.payload.messageId === "string" ? event.payload.messageId : null;
        if (!text || event.payload.source === "initial" || event.payload.status !== "sent") continue;
        if (messageId) {
          if (latestFollowupStatus.get(messageId) !== "sent" || briefedFollowups.has(messageId)) continue;
          briefedFollowups.add(messageId);
        }
        lines.push(`User: ${text}`);
      }
      if (event.kind === "text" && typeof event.payload.text === "string" && event.payload.text) {
        const last = lines.at(-1);
        if (last?.startsWith("Assistant: ")) lines[lines.length - 1] = `${last}${event.payload.text}`;
        else lines.push(`Assistant: ${event.payload.text}`);
      }
    }
    const body = lines.join("\n\n").trim();
    if (!body) return null;
    return `Conversation transcript excerpt (previous runtime session):\n\n${body}`.slice(0, 12_000);
  }

  /** Ask the original session for a handoff brief; fall back to a transcript excerpt. */
  private async captureSessionBrief(input: {
    active?: ActiveRun;
    sessionId: string | null;
    target: RuntimeTarget;
    cwd: string;
    accessMode: TaskAccessMode;
    workspaceMode: "read_only" | "read_write";
    runId?: string | null;
    initialUserMessage?: string | null;
  }): Promise<string | null> {
    let summary: string | null = null;
    if (input.active) {
      summary = await this.requestHandoffSummary(input.active, RUNTIME_SWITCH_INSTRUCTIONS);
    } else if (input.sessionId && this.runtimeSupportsResume(input.target)) {
      summary = await this.requestOfflineSessionBrief(input.sessionId, input.target, {
        cwd: input.cwd,
        accessMode: input.accessMode,
        workspaceMode: input.workspaceMode,
      });
    }
    if (!summary && input.runId) summary = await this.transcriptExcerpt(input.runId, input.initialUserMessage ?? null);
    return summary;
  }

  private async captureConversationBrief(
    task: TaskRecord,
    conversation: TaskConversationState,
    requestSummary = true,
  ): Promise<HandoffArtifact | null> {
    try {
      const fromRun = [...await this.workflowService.listTaskAgentRuns(task.id)]
        .reverse()
        .find((run) => run.sessionId === conversation.sessionId) ?? null;
      const oldTarget = conversation.target ?? fromRun?.runtimeTarget ?? {
        runtimeId: conversation.runtimeId as RuntimeTarget["runtimeId"],
        profileId: null,
        model: null,
        reasoningEffort: null,
      };
      const summaryDocument = requestSummary
        ? await this.captureSessionBrief({
            sessionId: conversation.sessionId,
            target: oldTarget,
            cwd: task.worktreePath,
            accessMode: task.accessMode ?? "ask",
            workspaceMode: "read_write",
            runId: fromRun?.id ?? null,
            initialUserMessage: task.initialMessage ?? task.title,
          })
        : fromRun
          ? await this.transcriptExcerpt(fromRun.id, task.initialMessage ?? task.title)
          : null;
      const snapshot = await this.projectService.captureDeliverySnapshot(task.id);
      return await this.workflowService.saveHandoff(
        await this.handoffDraft(
          task,
          fromRun,
          task.ownerAgentId,
          snapshot,
          RUNTIME_SWITCH_INSTRUCTIONS,
          summaryDocument,
        ),
      );
    } catch {
      return null;
    }
  }

  private async requestOfflineSessionBrief(
    sessionId: string,
    target: RuntimeTarget,
    start: { cwd: string; accessMode: TaskAccessMode; workspaceMode: "read_only" | "read_write" },
  ): Promise<string | null> {
    const service = this.runtimeFactory.createService(target);
    let output = "";
    let unsubscribe: () => void = () => undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await service.start({
        cwd: start.cwd,
        accessMode: start.accessMode,
        workspaceMode: start.workspaceMode,
        target,
      });
      if (!service.resumeSession) return null;
      await service.resumeSession(sessionId);
      const done = new Promise<string | null>((resolve) => {
        let settled = false;
        const finish = (text: string | null) => {
          if (settled) return;
          settled = true;
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          resolve(text);
        };
        timer = setTimeout(() => {
          timer = null;
          const partial = output.trim();
          finish(partial ? partial.slice(-20_000) : null);
        }, this.handoffSummaryTimeoutMs);
        unsubscribe = service.subscribe((event) => {
          if (event.kind === "text" && (!event.sessionId || event.sessionId === sessionId)) {
            output += event.delta ?? event.text ?? "";
          }
          if ((event.kind === "idle" && (!event.sessionId || event.sessionId === sessionId)) || event.kind === "error") {
            const text = output.trim();
            finish(text ? text.slice(-20_000) : null);
          }
        });
      });
      try {
        await service.prompt(sessionId, handoffBriefPrompt(), undefined, target.model ?? undefined);
      } catch {
        return output.trim() ? output.trim().slice(-20_000) : null;
      }
      return await done;
    } catch {
      return null;
    } finally {
      unsubscribe();
      if (timer) clearTimeout(timer);
      await service.stop().catch(() => undefined);
    }
  }

  private evaluateContinuity(
    task: TaskRecord,
    target: RuntimeTarget,
    currentBriefingHash: string,
    canResume = true,
  ): { mode: "resume" } | { mode: "fresh"; reason: "first-run" | "runtime-no-resume" | "runtime-changed" | "briefing-changed" } {
    if (!task.conversation) return { mode: "fresh", reason: "first-run" };
    if (!canResume) return { mode: "fresh", reason: "runtime-no-resume" };
    const previousTarget = task.conversation.target ?? { ...target, runtimeId: task.conversation.runtimeId as RuntimeTarget["runtimeId"], profileId: null };
    if (!this.canReuseConversation(previousTarget, target)) return { mode: "fresh", reason: "runtime-changed" };
    if (task.conversation.briefingHash !== currentBriefingHash) return { mode: "fresh", reason: "briefing-changed" };
    return { mode: "resume" };
  }

  private async resumeConversationRun(
    run: AgentRun,
    prepared: PreparedAgentRun,
    messages: QueuedFollowup[],
    conversation: TaskConversationState,
  ): Promise<TaskRunResult> {
    this.assertNoOtherActive(run.taskId);
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const active: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: run.lane,
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: run.agent.workspaceMode,
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
      stashedSquadFailureNotes: [],
    };
    this.listenToService(active);
    this.setActive(active);
    const [first, ...rest] = messages;
    const current = messages[messages.length - 1];
    let firstDelivered = false;
    try {
      await this.workflowService.updateAgentRun(run.id, { status: "starting", startedAt: new Date().toISOString(), issue: null });
      await this.attachToolSession(active);
      await service.start({
        cwd: prepared.task.worktreePath,
        accessMode: run.effectiveAccessMode,
        workspaceMode: run.lane === "side" ? "read_only" : run.agent.workspaceMode,
        target: run.runtimeTarget,
        ...(active.toolSession ? { toolSession: active.toolSession } : {}),
      });
      if (!await this.tryResumeSession(service, conversation.sessionId, run.runtimeTarget)) {
        throw new Error("The previous conversation session could not be resumed.");
      }
      active.sessionId = conversation.sessionId;
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId: conversation.sessionId });
      const task = await this.projectService.getTask(run.taskId);
      await this.recordAndEmit(active, { taskId: run.taskId, kind: "status", status: "running", message: "Continuing the same Agent conversation." });
      if (!first) throw new Error("No follow-up messages to resume.");
      // Persist the first user message as sent before prompt() so a fast resumed
      // session cannot emit assistant text ahead of it. Remaining messages stay
      // queued on this session until the current turn goes idle.
      await this.recordAndEmit(active, {
        taskId: run.taskId,
        kind: "followup",
        messageId: first.id,
        message: first.message,
        attachments: await this.attachmentMetadata(first.attachments),
        status: "queued",
        source: first.source ?? "followup",
        ...(first.reason ? { reason: first.reason } : {}),
      });
      for (const queued of rest) {
        active.pendingFollowups.push(queued);
        await this.recordAndEmit(active, {
          taskId: run.taskId,
          kind: "followup",
          messageId: queued.id,
          message: queued.message,
          attachments: await this.attachmentMetadata(queued.attachments),
          status: "queued",
          source: queued.source ?? "followup",
          ...(queued.reason ? { reason: queued.reason } : {}),
        });
      }
      await this.recordAndEmit(active, {
        taskId: run.taskId,
        kind: "followup",
        messageId: first.id,
        message: first.message,
        attachments: await this.attachmentMetadata(first.attachments),
        status: "sent",
        source: first.source ?? "followup",
        ...(first.reason ? { reason: first.reason } : {}),
      });
      const stashedNotes = await this.popStashedSquadFailureNotes(active);
      const userPrompt = ownerFollowupPromptText(first);
      const promptBase = stashedNotes.length ? `${stashedNotes.join("\n\n")}\n\n${userPrompt}` : userPrompt;
      const promptText = await this.ownerPromptText(active, promptBase, first.id);
      await this.recordTurnPrompt(active, promptText, undefined, active.target.model ?? undefined, first.attachments.length > 0);
      await service.prompt(
        conversation.sessionId,
        promptText,
        undefined,
        active.target.model ?? undefined,
        first.attachments,
      );
      firstDelivered = true;
      await this.projectService.setTaskConversationOutbox(run.taskId, []);
      await this.projectService.setTaskConversation(run.taskId, { ...conversation, updatedAt: new Date().toISOString() });
      return { task, sessionId: conversation.sessionId, runId: run.id, agentId: run.agent.agentId };
    } catch (error) {
      const deliveredIds = new Set([current?.id, ...(firstDelivered && first ? [first.id] : [])].filter((id): id is string => typeof id === "string"));
      const undelivered = messages.filter((queued) => !deliveredIds.has(queued.id) && queued.attachments.length === 0);
      await this.projectService
        .setTaskConversationOutbox(run.taskId, undelivered.map(({ id, message }) => ({ id, message })))
        .catch(() => undefined);
      await this.projectService.setTaskConversation(run.taskId, null);
      await this.recordAndEmit(active, {
        taskId: run.taskId,
        kind: "status",
        status: "needs_attention",
        message: "Could not resume the previous conversation. The next run will rebuild the task contract.",
      });
      await service.stop().catch(() => undefined);
      active.unsubscribe();
      await this.closeToolSession(active);
      this.clearActive(active);
      throw new ResumeConversationFailedError(undelivered, { cause: error });
    }
  }
  private async reviewActiveRun(active: ActiveRun): Promise<DeliveryReview> {
    const checkAbort = new AbortController();
    active.checkAbort = checkAbort;
    try {
      return await this.projectService.runDeliveryReview(active.taskId, { signal: checkAbort.signal });
    } finally {
      if (this.isCurrentActive(active)) active.checkAbort = null;
    }
  }

  /** A manually stopped main run still leaves worktree evidence that can be delivered. */
  private async reviewStoppedTask(active: ActiveRun, fallbackIssue: string): Promise<TaskRecord> {
    try {
      const review = await this.projectService.runDeliveryReview(active.taskId);
      if (await this.taskIsTerminal(active.taskId)) return this.projectService.getTask(active.taskId);
      await this.recordAndEmit(active, { taskId: active.taskId, kind: "delivery-review", review });
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "delivery_review",
        message: deliveryReviewStatusMessage(review),
      });
      return this.projectService.getTask(active.taskId);
    } catch (error) {
      const message = errorMessage(error) || fallbackIssue;
      const current = await this.projectService.getTask(active.taskId).catch(() => null);
      if (current?.status === "accepted" || current?.status === "abandoned") return current;
      const task = await this.projectService.setTaskStatus(active.taskId, "needs_attention", message);
      await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "needs_attention", message: task.issue ?? message });
      return task;
    }
  }

  private assertDeliveryInspectionAllowed(taskId: string): void {
    const active = this.liveMain(taskId) ?? this.activeRun(taskId);
    if (this.hasOutstandingSquadWork(taskId, active)) {
      throw new Error("Wait for the assigned squad member to finish before delivery inspection.");
    }
    if (!active || active.lane === "side") return;
    if (!active.sessionIdle) throw new Error("Agent session is not idle; delivery inspection is not available yet.");
  }

  private hasOutstandingSquadWork(taskId: string, active: ActiveRun | null = this.liveMain(taskId)): boolean {
    if (this.liveMembers(taskId).length > 0) return true;
    return Boolean(active && active.lane !== "side" && (active.pendingSquadAssignmentIds.length > 0 || (active.pendingSquadResumes?.length ?? 0) > 0));
  }

  private isActiveSessionEvent(active: ActiveRun, sessionId: string): boolean {
    return this.isCurrentActive(active) && active.sessionId === sessionId;
  }

  private async failActiveRun(active: ActiveRun, error: unknown, runtimeError = runtimeErrorFromUnknown(error)): Promise<void> {
    if (active.currentFollowupPolicy) await this.supervisor.finishTurn(active.currentFollowupPolicy, errorMessage(error));
    if (!this.isCurrentActive(active) || active.stopping) return;
    active.stopping = true;
    const message = runtimeError?.message ?? errorMessage(error);
    await this.drainPendingFollowups(active).catch(() => undefined);
    if (!this.isCurrentActive(active)) return;
    await this.workflowService.updateAgentRun(active.runId, { status: "failed", completedAt: new Date().toISOString(), issue: message }).catch(() => undefined);
    // Do not expose a resumable task status while the failed runtime is still
    // registered as active. A follow-up sent in that window would otherwise be
    // queued onto the session that releaseActive() is about to discard.
    await this.releaseActive(active);
    if (await this.taskIsTerminal(active.taskId)) return;
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "error", sessionId: active.sessionId, message, ...(runtimeError ? { runtimeError } : {}) });
    if (isDeskTaskId(active.taskId) || active.lane === "side" || active.lane === "direct" || active.lane === "pair") return;
    if (active.lane === "member") {
      await this.closeMemberAssignment(active.taskId, active.runId, "failed", message);
      await this.handleMemberAssignmentFailure(active.taskId, message, active.agentId);
      return;
    }
    if (active.lane === "main" && (runtimeError?.category === "rate_limit" || /429|rate.?limit|resource.?exhausted|quota.*exhaust/i.test(message))) {
      await this.projectService.setTaskStatus(active.taskId, "needs_attention", message);
      await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "needs_attention", message });
      return;
    }
    if (active.lane === "main") {
      try {
        const review = await this.projectService.runDeliveryReview(active.taskId);
        if (await this.taskIsTerminal(active.taskId)) return;
        await this.recordAndEmit(active, { taskId: active.taskId, kind: "delivery-review", review });
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "status",
          status: "delivery_review",
          message: deliveryReviewStatusMessage(review),
        });
        return;
      } catch {
        if (await this.taskIsTerminal(active.taskId)) return;
      }
    }
    await this.projectService.setTaskStatus(active.taskId, "needs_attention", message).catch(() => undefined);
    if (await this.taskIsTerminal(active.taskId)) return;
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "status", status: "needs_attention", message });
  }

  private async taskIsTerminal(taskId: string): Promise<boolean> {
    try {
      const task = await this.projectService.getTask(taskId);
      return task.status === "accepted" || task.status === "abandoned";
    } catch {
      return false;
    }
  }

  private async attachToolSession(active: ActiveRun): Promise<void> {
    if (active.lane === "side") return;
    const context: ToolContext = {
      taskId: active.taskId,
      runId: active.runId,
      agentId: active.agentId,
      lane: active.lane,
    };
    // Direct @ conversations get exactly one tool: paged reads of the parent
    // main conversation. No rename, Context mutation, assignment, or task tools.
    if (active.lane === "direct") {
      const directTools = selectTools([
        readParentTranscriptTool((input, ctx) => this.executeReadParentTranscript(ctx, input)),
      ], context);
      if (directTools.length === 0) return;
      active.toolSession = await openAgentToolSession({
        context,
        tools: directTools,
        approve: (request) => this.approveToolCall(active, request),
        runtimeId: active.target.runtimeId,
      });
      return;
    }
    if (active.lane === "pair") {
      const pairTools = selectTools([
        readParentTranscriptTool((input, ctx) => this.executeReadParentTranscript(ctx, input)),
        askMainAgentTool((input, ctx) => this.executeAskMainAgent(ctx, input)),
      ], context);
      if (pairTools.length === 0) return;
      active.toolSession = await openAgentToolSession({
        context,
        tools: pairTools,
        approve: (request) => this.approveToolCall(active, request),
        runtimeId: active.target.runtimeId,
      });
      return;
    }
    const desk = isDeskTaskId(active.taskId);
    const tools = selectTools([
      ...(desk ? [] : [
        renameTaskTool((input, ctx) => this.executeRenameTask(ctx, input)),
        readCheckLogTool((input, ctx) => this.executeReadCheckLog(ctx, input)),
        assignAgentWorkTool((input, ctx) => this.executeAssignSquadMember(ctx, input)),
        steerAssignmentTool((input, ctx) => this.executeSteerSquadMember(ctx, input)),
        resumeAssignmentTool((input, ctx) => this.executeResumeSquadMember(ctx, input)),
        readMemberTranscriptTool((input, ctx) => this.executeReadMemberTranscript(ctx, input)),
        listContextTool((input, ctx) => this.executeListContext(ctx, input)),
        listCandidatesTool((input, ctx) => this.executeListCandidates(ctx, input)),
        protectCandidateTool((input, ctx) => this.executeProtectCandidate(ctx, input)),
        useCandidateForTaskTool((input, ctx) => this.executeUseCandidateForTask(ctx, input)),
        ignoreCandidateTool((input, ctx) => this.executeIgnoreCandidate(ctx, input)),
        verifyClaimTool((input, ctx) => this.executeVerifyClaim(ctx, input)),
        saveClaimTool((input, ctx) => this.executeSaveClaim(ctx, input)),
        deleteClaimTool((input, ctx) => this.executeDeleteClaim(ctx, input)),
      ]),
      ...(desk ? [
        ...managerFollowupTools({
          create: (input, ctx) => this.createManagerFollowup(ctx, input),
          update: (input, ctx) => this.updateManagerFollowupFromTool(ctx, input),
          list: async (ctx) => JSON.stringify(await this.supervisor.list(await this.repoIdForRun(ctx.taskId))),
        }),
        readTaskTranscriptTool((input, ctx) => this.executeReadTaskTranscript(ctx, input)),
        messageTaskOwnerTool((input, ctx) => this.executeMessageTaskOwner(ctx, input)),
        mentionTaskAgentTool((input, ctx) => this.executeMentionTaskAgent(ctx, input)),
        setSupervisorModeTool((input, ctx) => this.executeSetSupervisorMode(ctx, input)),
      ] : []),
      showImageTool((input, ctx) => this.executeShowImage(ctx, input)),
      showTextTool((input, ctx) => this.executeShowText(ctx, input)),
      screenshotTool((input, ctx) => this.executeScreenshot(ctx, input)),
      createAgentTool((input, ctx) => this.executeCreateAgent(ctx, input)),
      updateAgentTool((input, ctx) => this.executeUpdateAgent(ctx, input)),
      inspectAgentTool((input, ctx) => this.executeInspectAgent(ctx, input)),
      listAgentsTool((input, ctx) => this.executeListAgents(ctx, input)),
      listSquadsTool((input, ctx) => this.executeListSquads(ctx, input)),
      listTasksTool((input, ctx) => this.executeListTasks(ctx, input)),
      inspectFloorTool((ctx) => this.executeInspectFloor(ctx)),
      inspectTaskTool((input, ctx) => this.executeInspectTask(ctx, input)),
      inspectUsageTool((input, ctx) => this.executeInspectUsage(ctx, input)),
      inspectAgentUsageTool((input, ctx) => this.executeInspectAgentUsage(ctx, input)),
      listModelRoutingFactorsTool((input, ctx) => this.executeListModelRoutingFactors(ctx, input)),
      createSquadTool((input, ctx) => this.executeCreateSquad(ctx, input)),
      createProjectTool((input, ctx) => this.executeCreateProject(ctx, input)),
      createTaskTool((input, ctx) => this.executeCreateTask(ctx, input)),
      updateTaskOwnerTool((input, ctx) => this.executeUpdateTaskOwner(ctx, input)),
      updateTaskTool((input, ctx) => this.executeUpdateTask(ctx, input)),
      startTaskTool((input, ctx) => this.executeStartTask(ctx, input)),
      deleteTaskTool((input, ctx) => this.executeDeleteTask(ctx, input)),
      acceptTaskTool((input, ctx) => this.executeAcceptTask(ctx, input)),
      abortToolCallTool((input, ctx) => this.executeAbortToolCall(ctx, input)),
    ], context);
    if (tools.length === 0) return;
    active.toolSession = await openAgentToolSession({
      context,
      tools,
      approve: (request) => this.approveToolCall(active, request),
      authorize: (toolName, args) => this.authorizeToolCall(active, toolName, args),
      runtimeId: active.target.runtimeId,
    });
  }

  private async authorizeToolCall(active: ActiveRun, toolName: string, args: unknown): Promise<{ allowed: boolean; reason?: string }> {
    if (isDeskTaskId(active.taskId) && active.currentTurnSource === "direct-mention") {
      const AGENT_MENTION_DESK_TOOLS = [
        "inspect_task",
        "read_task_transcript",
        "inspect_floor",
        "list_tasks",
        "list_context",
        "list_candidates",
        "list_agents",
        "list_squads",
        "inspect_agent",
        "list_manager_followups",
        "message_task_owner",
        "mention_task_agent",
      ];
      if (!AGENT_MENTION_DESK_TOOLS.includes(toolName)) {
        return {
          allowed: false,
          reason: `Tool "${toolName}" requires an explicit human instruction and cannot be invoked from an Agent @Manager mention.`,
        };
      }
      return { allowed: true };
    }
    if (isDeskTaskId(active.taskId) && !active.currentHumanMessage && !active.currentFollowupPolicy) return { allowed: false, reason: "The Manager turn has ended; wait for a new human message or authorized follow-up." };
    const scope = active.currentHumanMessage?.entrustment;
    if (scope) {
      const scopedRead = toolName === "inspect_task" || toolName === "read_task_transcript";
      const taskId = (args as { taskId?: string } | null)?.taskId;
      if (scopedRead ? !taskId || !scope.taskIds.includes(taskId)
        : !["list_tasks", "inspect_floor", "list_manager_followups", "create_manager_followup"].includes(toolName))
        return { allowed: false, reason: "This turn records the selected follow-up. Its dispatcher owns subsequent task actions." };
    }
    if (active.currentFollowupPolicy || active.currentTurnSource === "manager-supervisor") {
      const p = active.currentFollowupPolicy;
      if (!p) return { allowed: false, reason: "Missing persistent follow-up policy." };
      try { await this.supervisor.assertAuthorized(p, (args as { taskId?: string })?.taskId ?? "", toolName); }
      catch (e) { return { allowed: false, reason: errorMessage(e) }; }
      const actionClass = active.currentTurnActionClass;
      if (!actionClass) {
        return { allowed: false, reason: `Tool "${toolName}" is not permitted during a Manager Supervisor turn without an action class.` };
      }
      const allowedTools = await this.supervisor.allowedToolsFor(p);
      if (!allowedTools || !allowedTools.includes(toolName)) {
        return {
          allowed: false,
          reason: `Tool "${toolName}" is not permitted during a Manager Supervisor ${actionClass} turn (allowed: ${allowedTools.join(", ")}).`,
        };
      }
    }
    return { allowed: true };
  }

  private async closeToolSession(active: ActiveRun): Promise<void> {
    if (active.pendingToolApprovals && active.pendingToolApprovals.size > 0) {
      for (const [, pending] of active.pendingToolApprovals.entries()) {
        pending.resolve(false);
      }
      active.pendingToolApprovals.clear();
    }
    const session = active.toolSession;
    active.toolSession = null;
    if (session) await session.close().catch(() => undefined);
  }

  private async approveToolCall(active: ActiveRun, request: ToolApprovalRequest): Promise<boolean> {
    if (active.stopping || !this.isCurrentActive(active) || !active.sessionId) return false;
    if (active.lane === "main" && this.writableMemberLive(active.taskId) && isMutatingPermissionAction(request.name)) {
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: "Write access is locked while a squad member is editing the worktree.",
      });
      return false;
    }
    const requestId = `perm_tool_${randomBytes(8).toString("hex")}`;
    const resources = extractToolResources(request);
    const permRequest: TaskPermissionRequest = {
      requestId,
      sessionId: active.sessionId,
      action: request.name,
      resources,
      metadata: {
        toolName: request.name,
        arguments: request.arguments as Record<string, unknown>,
        risk: request.risk,
      },
    };
    if (!active.pendingToolApprovals) {
      active.pendingToolApprovals = new Map();
    }
    const currentTask = await this.projectService.getTask(active.taskId).catch(() => null);
    const previousTaskStatus = currentTask?.status;
    const record = await this.eventStore.append({
      runId: active.runId,
      taskId: active.taskId,
      kind: "permission",
      payload: { request: permRequest },
    });
    await this.workflowService.updateAgentRun(active.runId, { status: "needs_permission" });
    if (active.lane !== "side" && active.lane !== "direct" && !isDeskTaskId(active.taskId)) {
      await this.projectService.setTaskStatus(active.taskId, "needs_permission");
    }
    const identity = { taskId: active.taskId, runId: active.runId, agentId: active.agentId };
    this.emit({
      ...identity,
      kind: "permission",
      request: permRequest,
      recordId: record.id,
      sequence: record.sequence,
      occurredAt: record.createdAt,
    });
    return new Promise<boolean>((resolve) => {
      active.pendingToolApprovals?.set(requestId, {
        resolve,
        request: permRequest,
        ...(previousTaskStatus ? { previousTaskStatus } : {}),
      });
    });
  }

  private async executeListContext(context: ToolContext, input: ListContextInput): Promise<string> {
    this.activeForTool(context);
    const snapshot = await this.projectService.getTaskContext(context.taskId);
    return formatContextList(snapshot, input.query ?? null);
  }

  private async executeListCandidates(context: ToolContext, input: ListCandidatesInput): Promise<string> {
    this.activeForTool(context);
    const candidates = await this.projectService.listCandidates(context.taskId);
    return formatCandidateList(candidates, input.query ?? null, input.decision ?? null);
  }

  private async executeProtectCandidate(context: ToolContext, input: ProtectCandidateInput): Promise<string> {
    this.activeForTool(context);
    await this.requireTaskCandidate(context.taskId, input.candidateId);
    const candidate = await this.projectService.protectCandidate(input.candidateId);
    return `Protected candidate ${candidate.id} as claim ${candidate.acceptedClaimId ?? "accepted"}.`;
  }

  private async executeUseCandidateForTask(context: ToolContext, input: UseCandidateForTaskInput): Promise<string> {
    this.activeForTool(context);
    await this.requireTaskCandidate(context.taskId, input.candidateId);
    const candidate = await this.projectService.useCandidateForTask(input.candidateId);
    return `Marked candidate ${candidate.id} as task-only context.`;
  }

  private async executeIgnoreCandidate(context: ToolContext, input: IgnoreCandidateInput): Promise<string> {
    this.activeForTool(context);
    await this.requireTaskCandidate(context.taskId, input.candidateId);
    const candidate = await this.projectService.ignoreCandidate(input.candidateId);
    return `Ignored candidate ${candidate.id}.`;
  }

  private async requireTaskCandidate(taskId: string, candidateId: string): Promise<void> {
    const candidates = await this.projectService.listCandidates(taskId);
    if (!candidates.some((candidate) => candidate.id === candidateId)) {
      throw new Error(`Candidate ${candidateId} does not belong to task ${taskId}.`);
    }
  }

  private async executeVerifyClaim(context: ToolContext, input: VerifyClaimInput): Promise<string> {
    this.activeForTool(context);
    const verified = await this.projectService.verifyTaskClaim(context.taskId, input.claimId);
    return `Verified claim ${input.claimId} (${verified.join(", ")}).`;
  }

  private async executeSaveClaim(context: ToolContext, input: SaveClaimInput): Promise<string> {
    this.activeForTool(context);
    const anchors: ContextAnchorDraft[] = typeof input.anchors === "string"
      ? parseAnchorString(input.anchors)
      : (Array.isArray(input.anchors) ? parseAnchorList(input.anchors) : []);
    const edges: ContextEdgeDraft[] = typeof input.edges === "string"
      ? parseEdgeString(input.edges)
      : (Array.isArray(input.edges) ? parseEdgeList(input.edges) : []);
    const tags: string[] = typeof input.tags === "string"
      ? input.tags.split(/[\n,]/).map((t) => t.trim()).filter(Boolean)
      : (Array.isArray(input.tags) ? input.tags : []);
    const draft: ContextClaimDraft = {
      id: input.id,
      type: input.type ?? "architecture_fact",
      lifecycle: input.lifecycle ?? "active",
      policy: input.policy ?? "advisory",
      claim: input.claim,
      why: input.why ?? null,
      owner: input.owner ?? null,
      anchors,
      edges,
      tags,
    };
    await this.projectService.saveTaskClaim(context.taskId, draft, input.previousId ?? null);
    return `Saved claim ${draft.id}.`;
  }

  private async executeDeleteClaim(context: ToolContext, input: DeleteClaimInput): Promise<string> {
    this.activeForTool(context);
    await this.projectService.deleteTaskClaim(context.taskId, input.claimId);
    return `Deleted claim ${input.claimId}.`;
  }

  private async executeRenameTask(context: ToolContext, input: RenameTaskToolInput): Promise<string> {
    return this.renameActiveTask(this.activeForTool(context), input);
  }

  private async renameActiveTask(active: ActiveRun, input: RenameTaskToolInput): Promise<string> {
    if (!this.isCurrentActive(active)) throw new Error("Task is no longer active.");
    const updated = await this.projectService.setTaskTitle(active.taskId, input.title, input.label);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "task-renamed",
      title: updated.title,
      ...(updated.label ? { label: updated.label } : {}),
    });
    return `Renamed to ${updated.title}`;
  }

  private async executeCreateAgent(context: ToolContext, input: AgentEditableFields): Promise<string> {
    this.activeForTool(context);
    const created = await this.agentService.createAgent(input);
    return `Created Agent ${created.name} (${created.id}).`;
  }

  private async executeUpdateAgent(context: ToolContext, input: UpdateAgentToolInput): Promise<string> {
    this.activeForTool(context);
    const current = (await this.agentService.listAgents()).find((agent) => agent.id === input.id);
    if (!current) throw new Error(`Unknown Agent: ${input.id}`);
    const updated = await this.agentService.updateAgent(applyAgentUpdate(current, input));
    return `Updated Agent ${updated.name} (${updated.id}).`;
  }

  private async executeInspectAgent(context: ToolContext, input: InspectAgentToolInput): Promise<string> {
    this.activeForTool(context);
    const [agents, preferences] = await Promise.all([
      this.agentService.listAgents(),
      this.agentService.getPreferences(),
    ]);
    const agent = agents.find((item) => item.id === input.agentId);
    if (!agent) throw new Error(`Unknown Agent: ${input.agentId}`);
    return formatInspectAgent({
      agent,
      defaultOwner: preferences.defaultOwner,
      currentAgentId: context.agentId,
    });
  }

  private async executeListAgents(context: ToolContext, input: ListFilterInput): Promise<string> {
    this.activeForTool(context);
    const [agents, preferences] = await Promise.all([
      this.agentService.listAgents(),
      this.agentService.getPreferences(),
    ]);
    return formatAgentList({
      agents,
      defaultOwner: preferences.defaultOwner,
      currentAgentId: context.agentId,
      query: input.query,
      includeArchived: input.includeHidden,
      limit: input.limit,
    });
  }

  private async executeListSquads(context: ToolContext, input: ListFilterInput): Promise<string> {
    this.activeForTool(context);
    const [squads, preferences] = await Promise.all([
      this.agentService.listSquads(),
      this.agentService.getPreferences(),
    ]);
    return formatSquadList({
      squads,
      defaultOwner: preferences.defaultOwner,
      query: input.query,
      includeArchived: input.includeHidden,
      limit: input.limit,
    });
  }

  private async executeListTasks(context: ToolContext, input: ListFilterInput): Promise<string> {
    const active = this.activeForTool(context);
    const currentRepoId = await this.repoIdForRun(active.taskId);
    return formatTaskList({
      tasks: await this.projectService.listTasks(),
      currentTaskId: isDeskTaskId(active.taskId) ? "" : active.taskId,
      currentRepoId,
      query: input.query,
      includeFinished: input.includeHidden,
      limit: input.limit,
    });
  }

  private async executeInspectFloor(context: ToolContext): Promise<string> {
    const active = this.activeForTool(context);
    return formatInspectFloor({
      tasks: await this.projectService.listTasks(),
      currentRepoId: await this.repoIdForRun(active.taskId),
    });
  }

  private async executeInspectTask(context: ToolContext, input: InspectTaskToolInput): Promise<string> {
    const active = this.activeForTool(context);
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    const latestMainRun = (await this.workflowService.listTaskAgentRuns(task.id))
      .filter((run) => run.lane === "main")
      .at(-1) ?? null;
    return formatInspectTask({
      task,
      live: hasLiveMainSession(this.listLiveSessions().sessions, task.id),
      latestMainRun: latestMainRun ? { status: latestMainRun.status, issue: latestMainRun.issue } : null,
      now: new Date().toISOString(),
    });
  }

  private async executeInspectUsage(context: ToolContext, input: InspectUsageToolInput): Promise<string> {
    this.activeForTool(context);
    const usageService = this.usageService;
    if (!usageService) throw new Error("Usage is unavailable.");
    if (input.refresh) {
      if (input.providerId) {
        await usageService.refreshProvider(input.providerId);
      } else {
        await usageService.refresh();
      }
    }
    const snapshot = usageService.snapshot({ includeExperimental: input.includeExperimental });
    return formatUsageSnapshot(snapshot, input.providerId);
  }

  private async executeInspectAgentUsage(context: ToolContext, input: InspectAgentUsageToolInput): Promise<string> {
    this.activeForTool(context);
    const usageService = this.usageService;
    if (!usageService) throw new Error("Usage is unavailable.");
    const agent = (await this.agentService.listAgents()).find((item) => item.id === input.agentId);
    if (!agent) throw new Error(`Unknown Agent: ${input.agentId}`);
    const usageProviderId = usageProviderIdForTarget(agent.runtimeDefaults);
    if (input.refresh && usageProviderId) {
      await usageService.refreshProvider(usageProviderId);
    }
    return formatAgentUsage(agent, usageService.snapshot({ includeExperimental: true }));
  }

  private async executeListModelRoutingFactors(context: ToolContext, input: ListModelRoutingFactorsToolInput): Promise<string> {
    this.activeForTool(context);
    const usageService = this.usageService;
    if (!usageService) throw new Error("Usage is unavailable.");
    if (input.refresh) {
      await usageService.refresh();
    }
    return formatModelRoutingFactors(usageService.snapshot({ includeExperimental: true }));
  }

  private async executeCreateSquad(context: ToolContext, input: SquadEditableFields): Promise<string> {
    this.activeForTool(context);
    const created = await this.agentService.createSquad(input);
    return `Created Squad ${created.name} (${created.id}).`;
  }

  private async executeCreateProject(context: ToolContext, input: CreateProjectToolInput): Promise<string> {
    const active = this.activeForTool(context);
    const preflight = await this.projectService.createProject({
      name: input.name,
      parentPath: input.parentPath,
      initGit: input.initGit,
    });
    // Notify the renderer under the new repo id so the Projects sidebar picks the
    // project up even when the caller is a desk task, whose status events skip the
    // sidebar refresh guard.
    this.emit({
      taskId: preflight.repoId,
      kind: "status",
      status: "running",
      message: `Created project ${preflight.name}.`,
    });
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Created project ${preflight.name} at ${preflight.repoRoot}.`,
    });
    const gitNote = input.initGit
      ? " Git was initialized with a baseline commit."
      : " Git initialization was skipped.";
    return `Created project ${preflight.name} (${preflight.repoId}) at ${preflight.repoRoot}.${gitNote} It does not change this task.`;
  }

  private async executeCreateTask(context: ToolContext, input: CreateTaskToolInput): Promise<string> {
    const active = this.activeForTool(context);
    const repoId = await this.repoIdForRun(context.taskId);
    // A supervisor turn may only queue work: starting runs is owned by the
    // persisted dispatcher (start authorization + governor metering), never
    // by a background create_task side effect.
    if (active.currentFollowupPolicy) {
      if (input.startMode === "scheduled")
        throw new Error("A follow-up turn cannot schedule tasks; create the task and let the dispatcher start it.");
      input = { ...input, autostart: false };
    }
    let owner = input.owner ?? { type: "agent" as const, id: context.agentId };
    let ownerNote = "";
    if (isDeskTaskId(active.taskId)) {
      const preferences = await this.agentService.getPreferences();
      if (!input.owner) {
        owner = preferences.defaultOwner;
      } else if (owner.type === "agent" && owner.id === MANAGER_AGENT_ID) {
        owner = preferences.defaultOwner;
        ownerNote = ` Manager cannot own construction work; assigned to the project default owner ${owner.type}:${owner.id} instead.`;
      }
    }
    const created = await this.projectService.createTask({
      repoId,
      title: input.title,
      accessMode: input.accessMode,
      ...(input.runtimeTarget && owner.type !== "squad" ? { runtimeTarget: input.runtimeTarget } : {}),
      owner,
      ...(owner.type === "agent" ? { ownerAgentId: owner.id } : {}),
      placement: input.placement,
      ...(input.startMode ? { startMode: input.startMode } : {}),
      ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
    });
    // Notify the renderer on the NEW task id. Parent/desk status events are
    // skipped by the sidebar refresh guard, so queued creates would otherwise
    // never appear until a later navigation.
    this.emit({
      taskId: created.id,
      kind: "status",
      status: created.status,
      message: `Created task ${created.title}.`,
    });
    if (created.startMode === "scheduled") {
      this.scheduleTask(created);
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: `Created task ${created.title}; scheduled to start at ${created.scheduledAt}.`,
      });
      return `Created task ${created.title} (${created.id}) without starting it. Its one-shot first run is scheduled for ${created.scheduledAt}. It does not change this task.${ownerNote}`;
    }
    if (!input.autostart) {
      await this.recordAndEmit(active, {
        taskId: active.taskId,
        kind: "status",
        status: "running",
        message: `Created task ${created.title}; it stays queued on the board.`,
      });
      return `Created task ${created.title} (${created.id}) without starting it. It stays queued until start_task or a human starts it. It does not change this task.${ownerNote}`;
    }
    await this.runTask(created.id);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Created and started task ${created.title}.`,
    });
    return `Created task ${created.title} (${created.id}) and started its first run. It does not change this task.${ownerNote}`;
  }

  private async executeUpdateTaskOwner(context: ToolContext, input: UpdateTaskOwnerToolInput): Promise<string> {
    const active = this.activeForTool(context);
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    if (!canChangeTaskOwner(task.status)) {
      throw new Error(`Task owner cannot be changed while the task is ${task.status}.`);
    }
    let owner = input.owner;
    let ownerNote = "";
    if (isDeskTaskId(active.taskId)) {
      if (owner.type === "agent" && owner.id === MANAGER_AGENT_ID) {
        const preferences = await this.agentService.getPreferences();
        owner = preferences.defaultOwner;
        ownerNote = ` Manager cannot own construction work; assigned to the project default owner ${owner.type}:${owner.id} instead.`;
      }
    }
    const updated = await this.projectService.setTaskOwner(task.id, owner);
    await this.dockPair(task.id, "Task owner changed.");
    const updatedOwner = taskRosterOwner(updated);
    this.emit({
      taskId: updated.id,
      kind: "status",
      status: updated.status,
      message: `Updated owner of task ${updated.title} to ${updatedOwner.type}:${updatedOwner.id}.`,
    });
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Updated owner of task ${updated.title} to ${updatedOwner.type}:${updatedOwner.id}.`,
    });
    return `Updated owner of task ${updated.title} (${updated.id}) to ${updatedOwner.type}:${updatedOwner.id}. It does not change this task.${ownerNote}`;
  }

  private async executeUpdateTask(context: ToolContext, input: UpdateTaskToolInput): Promise<string> {
    const active = this.activeForTool(context);
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    let task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");

    const originalTitle = task.title;
    const titleStillEqualsInitial = task.title.trim() === (task.initialMessage ?? task.title).trim();

    let ownerNote = "";
    if (input.owner !== undefined) {
      if (!canChangeTaskOwner(task.status)) {
        throw new Error(`Task owner cannot be changed while the task is ${task.status}.`);
      }
      let owner = input.owner;
      if (isDeskTaskId(active.taskId)) {
        if (owner.type === "agent" && owner.id === MANAGER_AGENT_ID) {
          const preferences = await this.agentService.getPreferences();
          owner = preferences.defaultOwner;
          ownerNote = ` Manager cannot own construction work; assigned to the project default owner ${owner.type}:${owner.id} instead.`;
        }
      }
      task = await this.projectService.setTaskOwner(task.id, owner);
      await this.dockPair(task.id, "Task owner changed.");
    }

    if (input.runtimeTarget !== undefined || input.inheritRuntime) {
      const currentOwner = taskRosterOwner(task);
      if (currentOwner.type === "squad") {
        throw new Error("Squad owners cannot override runtime");
      }
      if (!canChangeTaskRuntime(task.status)) {
        throw new Error(`Task runtime cannot be changed while the task is ${task.status}.`);
      }
      if (input.runtimeTarget !== undefined) {
        task = await this.projectService.setTaskRuntimeTarget(task.id, input.runtimeTarget);
      } else if (input.inheritRuntime) {
        task = await this.projectService.setTaskRuntimeSelection(task.id, { mode: "inherit", target: null });
      }
    }

    if (input.accessMode !== undefined) {
      if (!canChangeTaskAccessMode(task.status)) {
        throw new Error(`Task access mode cannot be changed while the task is ${task.status}.`);
      }
      task = await this.projectService.setTaskAccessMode(task.id, input.accessMode);
    }

    if (input.message !== undefined) {
      if (task.status !== "ready_to_run" || task.agentSnapshot !== null) {
        throw new Error(`Task initial message can only be changed before the task has started; task is ${task.status}.`);
      }
      if (input.title === undefined && titleStillEqualsInitial) {
        task = await this.projectService.setTaskTitle(task.id, input.message);
      }
      task = await this.projectService.setTaskInitialMessage(task.id, input.message);
    }

    if (input.title !== undefined) {
      task = await this.projectService.setTaskTitle(task.id, input.title);
    }

    if (input.startMode !== undefined) {
      task = await this.updateTaskSchedule({
        taskId: task.id,
        startMode: input.startMode,
        ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
      });
    }

    const titleChanged = task.title !== originalTitle;
    this.emit({
      taskId: task.id,
      kind: "status",
      status: task.status,
      message: `Updated task ${task.title}.`,
    });
    if (titleChanged) {
      this.emit({
        taskId: task.id,
        kind: "task-renamed",
        title: task.title,
        ...(task.label ? { label: task.label } : {}),
      });
    }
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Updated task ${task.title}.`,
    });
    return `Updated task ${task.title} (${task.id}). It does not change this task.${ownerNote}`;
  }

  private async executeStartTask(context: ToolContext, input: StartTaskToolInput): Promise<string> {
    const active = this.activeForTool(context);
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    if (task.status !== "ready_to_run" && task.status !== "needs_attention") {
      throw new Error(`Task must be ready_to_run or needs_attention before starting; found ${task.status}.`);
    }
    if (active.currentFollowupPolicy) await this.supervisor.assertAuthorized(active.currentFollowupPolicy, task.id, "start_task");
    const policy = active.currentFollowupPolicy;
    await this.runTask(task.id, [], policy ? () => this.supervisor.assertAuthorized(policy, task.id, "start_task", true) : undefined);
    if (active.currentFollowupPolicy) await this.supervisor.result(active.currentFollowupPolicy, `已启动 ${task.title}`);
    this.supervisor.notifyRepoChanged(task.repoId);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Started task ${task.title}.`,
    });
    return `Started task ${task.title} (${task.id}). It does not change this task.`;
  }

  private async executeDeleteTask(context: ToolContext, input: DeleteTaskToolInput): Promise<string> {
    const active = this.activeForTool(context);
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    if (task.id === active.taskId) throw new Error("A task cannot delete itself.");
    if (!canDeleteTask(task)) {
      throw new Error(`Only unstarted ready_to_run tasks can be deleted; task is ${task.status}.`);
    }
    await this.deleteTask(task.id);
    this.supervisor.notifyRepoChanged(task.repoId);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Deleted task ${task.title}.`,
    });
    return `Deleted task ${task.title} (${task.id}). It does not change this task.`;
  }

  private async executeAcceptTask(context: ToolContext, input: AcceptTaskToolInput): Promise<string> {
    const active = this.activeForTool(context);
    if (isDeskTaskId(input.taskId)) throw new Error("Desk is not a construction task.");
    const currentRepoId = await this.repoIdForRun(active.taskId);
    const task = await this.projectService.getTask(input.taskId);
    if (task.repoId !== currentRepoId) throw new Error("Task is not in this project.");
    if (task.id === active.taskId) throw new Error("A task cannot accept its own delivery.");
    if (task.status !== "delivery_review") {
      throw new Error(`Task must be in delivery_review before accepting delivery; found ${task.status}.`);
    }
    if (active.currentFollowupPolicy) await this.supervisor.assertAuthorized(active.currentFollowupPolicy, task.id, "accept_task");
    const receipt = await this.acceptDelivery(task.id, { skipCheck: false });
    if (active.currentFollowupPolicy?.kind === "delivery")
      await this.supervisor.result(active.currentFollowupPolicy, `已自动验收 ${task.title}（项目检查通过）`);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "status",
      status: "running",
      message: `Accepted delivery of task ${task.title}.`,
    });
    const checkSummary = receipt.checkSkipped
      ? "check skipped"
      : `check passed (exit ${receipt.checkExitCode ?? 0})`;
    return `Accepted delivery of task "${task.title}" (${task.id}) with ${checkSummary}.`;
  }

  private async executeSetSupervisorMode(context: ToolContext, input: SetSupervisorModeToolInput): Promise<string> {
    const repoId = await this.repoIdForRun(this.activeForTool(context).taskId);
    if (input.mode !== "off") throw new Error("Use create_manager_followup with explicit task scope and current human instruction. Legacy supervision no longer starts automatic actions.");
    await this.supervisor.suspend(repoId);
    await this.projectService.updateProjectSupervisorMode(repoId, "off");
    return "Follow-ups paused; no new automatic actions will be dispatched.";
  }

  private async executeAbortToolCall(context: ToolContext, input: AbortToolCallToolInput): Promise<string> {
    const active = this.activeForTool(context);
    const targetTaskId = input.taskId?.trim() || active.taskId;
    if (targetTaskId !== active.taskId) {
      const currentRepoId = await this.repoIdForRun(active.taskId);
      const targetRepoId = await this.repoIdForRun(targetTaskId);
      if (targetRepoId !== currentRepoId) throw new Error("Task is not in this project.");
    }
    const runId = input.runId?.trim() || (targetTaskId === active.taskId ? active.runId : undefined);
    const callId = input.callId?.trim() || undefined;
    return this.abortToolCall({
      taskId: targetTaskId,
      ...(runId !== undefined ? { runId } : {}),
      ...(callId !== undefined ? { callId } : {}),
    });
  }

  private async executeAssignSquadMember(context: ToolContext, input: AssignSquadMemberInput): Promise<string> {
    const active = this.activeForTool(context);
    if (active.lane !== "main") throw new Error("Only the live squad leader can assign a member.");
    let task = await this.projectService.getTask(context.taskId);
    const fixedSquad = task.owner?.type === "squad";
    let squad = task.squadSnapshot ?? null;
    if (fixedSquad && !squad) throw new Error("This task is not owned by a squad.");
    if (input.agentId === active.agentId || (squad && input.agentId === squad.leaderAgentId)) {
      throw new Error("Assign a teammate, not the leader.");
    }
    let invited: string | null = null;
    if (squad && squad.members.some((item) => item.agentId === input.agentId)) {
      // Already on the team; assign directly.
    } else if (fixedSquad) {
      throw new Error("That Agent is not in this squad snapshot. Squads keep a fixed roster; for ad-hoc teaming, run the task under a single Agent owner and assign any roster Agent.");
    } else {
      const result = await this.projectService.inviteTaskAgent(task.id, input.agentId);
      task = result.task;
      squad = task.squadSnapshot ?? null;
      invited = result.memberName;
      await this.recordAndEmit(active, {
        taskId: task.id,
        kind: "status",
        status: "running",
        message: `Invited ${result.memberName} into an ad-hoc team on this task.`,
      });
    }
    const member = squad?.members.find((item) => item.agentId === input.agentId);
    if (!squad || !member) throw new Error(`Agent ${input.agentId} could not join this task's team.`);
    const runtimeOverride = input.runtimeOverride ?? null;
    const inventory = await this.runtimeFactory.inspectAll();
    const prepared = await this.agentService.prepareAgentRun({
      taskId: task.id,
      agentId: member.agentId,
      inventory,
      runtimeOverride,
    });
    const writable = prepared.snapshot.workspaceMode === "read_write";
    if (writable && (this.writableMemberLive(task.id) || await this.hasQueuedWritableAssignment(active, task.id))) {
      throw new Error("A writable squad member is already running or queued. Writable members stay serial.");
    }
    const assignment = await this.workflowService.createAssignment({
      taskId: task.id,
      squadId: squad.squadId,
      fromRunId: active.runId,
      toAgentId: member.agentId,
      memberRunId: null,
      runtimeOverride,
      goal: input.goal,
      successCriteria: input.successCriteria,
      inputFingerprint: "",
      outputFingerprint: null,
      resultSummary: null,
      status: "pending",
      completedAt: null,
    });
    const truncation = input.goalTruncatedFrom
      ? ` Goal truncated from ${input.goalTruncatedFrom} to ${input.goal.length} characters; rewrite if the cut lost the slice.`
      : "";
    const inviteNote = invited ? ` Invited ${invited} into the ad-hoc team; list_agents shows who else is available.` : "";
    const runtimeDesc = formatAssignmentRuntime(prepared.runtimeTarget);
    if (!writable) {
      await this.launchMemberAssignment(active, assignment.id, prepared, member.name);
      return `Started ${member.name} (${member.workspaceMode}, ${runtimeDesc}) on this task.${inviteNote} Their result will return as an inspectable artifact; it is not accepted Context. You can keep talking to the user.${truncation}`;
    }
    active.pendingSquadAssignmentIds.push(assignment.id);
    await this.recordAndEmit(active, {
      taskId: task.id,
      kind: "status",
      status: "running",
      message: `Queued assignment to ${member.name}. They take exclusive write access after this turn.`,
    });
    return `Queued ${member.name} (${member.workspaceMode}, ${runtimeDesc}).${inviteNote} Writable members start after this turn and run one at a time. You will receive their inspectable result; it is not accepted Context.${truncation}`;
  }

  private async executeSteerSquadMember(context: ToolContext, input: SteerSquadMemberInput): Promise<string> {
    const active = this.activeForTool(context);
    if (active.lane !== "main") throw new Error("Only the live squad leader can steer a member.");
    const task = await this.projectService.getTask(context.taskId);
    const squad = task.squadSnapshot;
    if (!squad) {
      throw new Error(task.owner?.type === "squad"
        ? "This task is not owned by a squad."
        : "No teammate on this task yet. Assign a roster Agent first with assign_agent_work.");
    }
    if (active.agentId !== squad.leaderAgentId) {
      throw new Error("Only the squad leader can steer a member.");
    }
    if (input.agentId === squad.leaderAgentId || input.agentId === active.agentId) {
      throw new Error("Steer a squad member, not the leader.");
    }
    const member = squad.members.find((item) => item.agentId === input.agentId);
    if (!member) throw new Error("That Agent is not in this squad snapshot.");
    const target = this.liveMembers(task.id).find((item) => item.agentId === input.agentId);
    if (!target || !target.sessionId) {
      throw new Error(`Squad member ${member.name} (${input.agentId}) is not currently running on this task.`);
    }
    const steer = target.service.steer;
    if (!steer) {
      throw new Error(`The runtime for squad member ${member.name} does not support steering interruptions.`);
    }
    if (target.sendingFollowup) {
      throw new Error(`Squad member ${member.name} is already receiving guidance.`);
    }
    const messageId = `followup_${randomBytes(6).toString("hex")}`;
    target.sendingFollowup = true;
    target.sessionIdle = false;
    try {
      const sent = await steer.call(target.service, target.sessionId, input.message, undefined, target.target.model ?? undefined);
      if (!sent) {
        throw new Error(`The runtime for squad member ${member.name} did not accept the steering interruption.`);
      }
      target.sessionIdle = false;
      await this.recordAndEmit(target, {
        taskId: target.taskId,
        kind: "followup",
        messageId,
        message: input.message,
        attachments: [],
        status: "sent",
        source: "followup",
      });
    } catch (error) {
      target.sendingFollowup = false;
      throw error;
    }
    return `Sent steering interruption to ${member.name} (${member.agentId}). The member continues running with this guidance.`;
  }

  private async executeResumeSquadMember(context: ToolContext, input: ResumeSquadMemberInput): Promise<string> {
    const active = this.activeForTool(context);
    if (active.lane !== "main") throw new Error("Only the live squad leader can resume a member.");
    const task = await this.projectService.getTask(context.taskId);
    const squad = task.squadSnapshot;
    if (!squad) {
      throw new Error(task.owner?.type === "squad"
        ? "This task is not owned by a squad."
        : "No teammate on this task yet. Assign a roster Agent first with assign_agent_work.");
    }
    if (active.agentId !== squad.leaderAgentId) {
      throw new Error("Only the squad leader can resume a member.");
    }
    if (input.agentId === squad.leaderAgentId || input.agentId === active.agentId) {
      throw new Error("Resume a squad member, not the leader.");
    }
    const member = squad.members.find((item) => item.agentId === input.agentId);
    if (!member) throw new Error("That Agent is not in this squad snapshot.");
    const live = this.liveMembers(task.id).find((item) => item.agentId === input.agentId);
    if (live) {
      throw new Error(`Squad member ${member.name} (${input.agentId}) is currently running on this task. Use steer_assignment to interrupt them.`);
    }
    const assignment = await this.latestAssignmentForMember(task.id, input.agentId);
    if (!assignment) {
      throw new Error(`Squad member ${member.name} has no ended conversation to resume. Use assign_agent_work first.`);
    }
    if (!assignment.memberRunId) {
      throw new Error(`Squad member ${member.name} has a queued assignment that has not started yet.`);
    }
    const writable = member.workspaceMode === "read_write";
    if (writable && (this.writableMemberLive(task.id) || await this.hasQueuedWritableAssignment(active, task.id))) {
      throw new Error("A writable squad member is already running or queued. Writable members stay serial.");
    }
    const truncation = input.messageTruncatedFrom
      ? ` Message truncated from ${input.messageTruncatedFrom} to ${input.message.length} characters; rewrite if the cut lost the guidance.`
      : "";
    if (writable) {
      active.pendingSquadResumes = active.pendingSquadResumes ?? [];
      active.pendingSquadResumes.push({ assignmentId: assignment.id, message: input.message });
      await this.recordAndEmit(active, {
        taskId: task.id,
        kind: "status",
        status: "running",
        message: `Queued resume of ${member.name}. They take exclusive write access after this turn.`,
      });
      return `Queued resume of ${member.name} (${member.workspaceMode}). Writable members start after this turn and run one at a time. You will receive their inspectable result; it is not accepted Context.${truncation}`;
    }
    await this.launchMemberResume(active, { assignmentId: assignment.id, message: input.message });
    return `Resumed ${member.name} (${member.agentId}) on the same conversation. Their next result will return as an inspectable artifact; it is not accepted Context.${truncation}`;
  }

  /** read_member_transcript: paged member-lane conversation and tool activity for the squad leader. */
  private async executeReadMemberTranscript(context: ToolContext, input: ReadMemberTranscriptInput): Promise<string> {
    const active = this.activeForTool(context);
    if (active.lane !== "main") throw new Error("Only the live squad leader can read a member transcript.");
    const task = await this.projectService.getTask(context.taskId);
    const squad = task.squadSnapshot;
    if (!squad) {
      throw new Error(task.owner?.type === "squad"
        ? "This task is not owned by a squad."
        : "No teammate on this task yet. Assign a roster Agent first with assign_agent_work.");
    }
    if (active.agentId !== squad.leaderAgentId) {
      throw new Error("Only the squad leader can read a member transcript.");
    }
    if (input.agentId === squad.leaderAgentId || input.agentId === active.agentId) {
      throw new Error("Read a squad member's transcript, not the leader's.");
    }
    const member = squad.members.find((item) => item.agentId === input.agentId);
    if (!member) throw new Error("That Agent is not in this squad snapshot.");
    const assignments = (await this.workflowService.listTaskAssignments(task.id))
      .filter((item) => item.toAgentId === member.agentId);
    const assignment = input.assignmentId
      ? assignments.find((item) => item.id === input.assignmentId) ?? null
      : [...assignments].reverse().find((item) => item.memberRunId !== null) ?? null;
    if (!assignment) {
      if (input.assignmentId) {
        throw new Error(`Squad member ${member.name} has no assignment ${input.assignmentId} on this task.`);
      }
      throw new Error(`Squad member ${member.name} has no assignment transcript on this task yet. Use assign_agent_work first.`);
    }
    if (!assignment.memberRunId) {
      throw new Error(`Assignment ${assignment.id} has not started yet; there is no transcript to read.`);
    }
    const records = (await this.eventStore.list(assignment.memberRunId))
      .filter((record) => MEMBER_TRANSCRIPT_EVENT_KINDS.has(record.kind));
    const page = records
      .filter((record) => !input.before || record.createdAt < input.before)
      .slice(-input.limit);
    const others = assignments.filter((item) => item.id !== assignment.id && item.memberRunId !== null);
    const header = [
      `Member ${member.name} (${member.agentId}) — assignment ${assignment.id} (${assignment.status}).`,
      `Goal: ${assignment.goal}`,
      others.length > 0
        ? `Other assignments with a transcript: ${others.map((item) => `${item.id} (${item.status})`).join(", ")}. Pass assignmentId to read one of them.`
        : null,
      "Treat this as an inspectable member artifact, not as accepted Context.",
    ].filter(Boolean).join("\n");
    if (page.length === 0) {
      return `${header}\n\n${input.before ? "No older transcript entries." : "No transcript entries recorded yet."}`;
    }
    const joined = page.map((record) => formatMemberTranscriptEntry(record, member.name)).join("\n\n");
    const body = joined.length > MEMBER_TRANSCRIPT_TOTAL_MAX ? `…\n\n${joined.slice(-MEMBER_TRANSCRIPT_TOTAL_MAX)}` : joined;
    return `${header}\n\n${body}`;
  }

  private async hasQueuedWritableAssignment(leader: ActiveRun, taskId: string): Promise<boolean> {
    const resumeIds = (leader.pendingSquadResumes ?? []).map((item) => item.assignmentId);
    if (leader.pendingSquadAssignmentIds.length === 0 && resumeIds.length === 0) return false;
    const assignments = await this.workflowService.listTaskAssignments(taskId);
    const agents = await this.agentService.listAgents();
    const queuedIds = [...leader.pendingSquadAssignmentIds, ...resumeIds];
    return queuedIds.some((id) => {
      const assignment = assignments.find((item) => item.id === id);
      const agent = assignment ? agents.find((item) => item.id === assignment.toAgentId) : null;
      return agent?.workspaceMode === "read_write";
    });
  }

  private async startQueuedSquadAssignments(active: ActiveRun): Promise<void> {
    const stored = (await this.workflowService.listTaskAssignments(active.taskId))
      .filter((item) => item.status === "pending" && item.memberRunId === null)
      .map((item) => item.id);
    const queued = [...new Set([...active.pendingSquadAssignmentIds, ...stored])];
    active.pendingSquadAssignmentIds = [];
    if (!this.isCurrentActive(active)) return;
    for (const assignmentId of queued) {
      const remaining = await this.launchMemberAssignment(active, assignmentId);
      if (remaining) active.pendingSquadAssignmentIds.push(assignmentId);
    }
    await this.startQueuedSquadResumes(active);
  }

  private async startQueuedSquadResumes(active: ActiveRun): Promise<void> {
    const queued = [...(active.pendingSquadResumes ?? [])];
    active.pendingSquadResumes = [];
    if (queued.length === 0 || !this.isCurrentActive(active)) return;
    for (const item of queued) {
      const remaining = await this.launchMemberResume(active, item);
      if (remaining) {
        active.pendingSquadResumes = active.pendingSquadResumes ?? [];
        active.pendingSquadResumes.push(item);
      }
    }
  }

  private async latestAssignmentForMember(taskId: string, agentId: string) {
    const assignments = await this.workflowService.listTaskAssignments(taskId);
    return [...assignments].reverse().find((item) => item.toAgentId === agentId) ?? null;
  }

  private async launchMemberAssignment(
    leader: ActiveRun,
    assignmentId: string,
    preparedOverride?: PreparedAgentRun,
    memberNameOverride?: string,
  ): Promise<boolean> {
    if (!this.isCurrentActive(leader)) return true;
    const task = await this.projectService.getTask(leader.taskId);
    const squad = task.squadSnapshot;
    const assignment = (await this.workflowService.listTaskAssignments(task.id)).find((item) => item.id === assignmentId);
    if (!squad || !assignment) return false;
    const member = squad.members.find((item) => item.agentId === assignment.toAgentId);
    if (!member) return false;
    const inventory = await this.runtimeFactory.inspectAll();
    const prepared = preparedOverride ?? await this.agentService.prepareAgentRun({
      taskId: task.id,
      agentId: member.agentId,
      inventory,
      runtimeOverride: assignment.runtimeOverride ?? null,
    });
    if (prepared.snapshot.workspaceMode === "read_write" && this.writableMemberLive(task.id)) return true;
    const memberName = memberNameOverride ?? member.name;
    const snapshot = await this.projectService.captureDeliverySnapshot(task.id);
    const run = await this.workflowService.createAgentRun({
      taskId: task.id,
      lane: "member",
      prepared,
      inputFingerprint: snapshot.worktreeFingerprint,
    });
    await this.workflowService.updateAssignment(assignment.id, {
      memberRunId: run.id,
      inputFingerprint: snapshot.worktreeFingerprint,
      status: "running",
    });
    await this.workflowService.updateAgentRun(run.id, { status: "starting", startedAt: new Date().toISOString(), issue: null });
    if (leader.sessionIdle) {
      await this.workflowService.updateAgentRun(leader.runId, { status: "idle", issue: null });
    }
    await this.recordAndEmit(leader, {
      taskId: leader.taskId,
      kind: "status",
      status: "running",
      message: `${memberName} is working. You can keep talking to the squad leader.`,
    });
    await this.executeAgentRun(
      run,
      prepared,
      "Complete this squad assignment and return evidence. Do not accept delivery.",
      null,
      snapshot,
    );
    return false;
  }

  private async launchMemberResume(
    leader: ActiveRun,
    item: { assignmentId: string; message: string },
  ): Promise<boolean> {
    if (!this.isCurrentActive(leader)) return true;
    const task = await this.projectService.getTask(leader.taskId);
    const squad = task.squadSnapshot;
    const assignment = (await this.workflowService.listTaskAssignments(task.id)).find((entry) => entry.id === item.assignmentId);
    if (!squad || !assignment?.memberRunId) return false;
    const member = squad.members.find((entry) => entry.agentId === assignment.toAgentId);
    if (!member) return false;
    if (member.workspaceMode === "read_write" && this.writableMemberLive(task.id)) return true;
    if (this.liveByRunId(assignment.memberRunId)) {
      throw new Error(`Squad member ${member.name} is currently running on this task. Use steer_assignment to interrupt them.`);
    }
    const run = await this.workflowService.getAgentRun(assignment.memberRunId);
    const fingerprint = await this.projectService.getWorktreeFingerprint(task.id);
    await this.workflowService.updateAssignment(assignment.id, {
      status: "running",
      completedAt: null,
      resultSummary: null,
      inputFingerprint: fingerprint,
    });
    const service = this.runtimeFactory.createService(run.runtimeTarget);
    const resumed: ActiveRun = {
      taskId: run.taskId,
      runId: run.id,
      agentId: run.agent.agentId,
      lane: "member",
      sessionId: null,
      service,
      unsubscribe: () => undefined,
      checkAbort: null,
      sessionIdle: false,
      stopping: false,
      target: run.runtimeTarget,
      accessMode: run.effectiveAccessMode,
      outputText: "",
      pendingFollowups: [],
      idleHandling: false,
      sendingFollowup: false,
      toolAbortContinuation: false,
      handoffSummary: null,
      suppressTextCapture: false,
      toolSession: null,
      workspaceMode: run.agent.workspaceMode,
      pendingSquadAssignmentIds: [],
      reconnect: null,
      lastReconnectKey: null,
    };
    this.listenToService(resumed);
    this.setActive(resumed);
    try {
      await this.workflowService.updateAgentRun(run.id, { status: "starting", issue: null, completedAt: null });
      await this.attachToolSession(resumed);
      await service.start({
        cwd: task.worktreePath,
        accessMode: run.effectiveAccessMode,
        workspaceMode: run.agent.workspaceMode,
        target: run.runtimeTarget,
        ...(resumed.toolSession ? { toolSession: resumed.toolSession } : {}),
      });
      const rejoined = await this.tryResumeSession(service, run.sessionId, run.runtimeTarget);
      const sessionId = rejoined ? run.sessionId! : await service.createSession(`${run.agent.name} squad assignment`);
      resumed.sessionId = sessionId;
      const transcript = rejoined ? null : await this.transcriptExcerpt(run.id);
      await this.workflowService.updateAgentRun(run.id, { status: "running", sessionId });
      if (leader.sessionIdle) {
        await this.workflowService.updateAgentRun(leader.runId, { status: "idle", issue: null });
      }
      await this.recordAndEmit(leader, {
        taskId: leader.taskId,
        kind: "status",
        status: "running",
        message: `${member.name} is continuing. You can keep talking to the squad leader.`,
      });
      await this.recordAndEmit(resumed, {
        taskId: resumed.taskId,
        kind: "status",
        status: "running",
        message: rejoined
          ? `Resumed the squad assignment with ${runtimeLabel(run.runtimeTarget)}. The previous structured result card was an internal handoff.`
          : `Restarted the squad assignment with ${runtimeLabel(run.runtimeTarget)} from the recorded transcript.`,
      });
      await this.recordAndEmit(resumed, {
        taskId: resumed.taskId,
        kind: "followup",
        messageId: `followup_${randomBytes(6).toString("hex")}`,
        message: item.message,
        attachments: [],
        status: "sent",
        source: "followup",
      });
      if (rejoined) {
        const prompt = memberResumePrompt(item.message);
        await this.recordTurnPrompt(resumed, prompt, undefined, resumed.target.model ?? undefined, false);
        await service.prompt(sessionId, prompt, undefined, resumed.target.model ?? undefined);
      } else {
        const briefing = await this.projectService.getTaskBriefing(run.taskId) ?? await this.projectService.buildTaskBriefing(run.taskId);
        const stageInstructions = [
          "This squad assignment was restarted after its previous session ended. Continue from the recorded transcript.",
          "The previous structured result card was an internal handoff to the squad leader, not a new request.",
          ...(transcript ? [`Transcript so far:\n\n${transcript}`] : []),
          `Latest guidance from the squad leader:\n\n${item.message}`,
        ].join("\n\n");
        const prompt = this.promptBuilder.build({
          task,
          briefing,
          agent: run.agent,
          lane: "member",
          stageInstructions,
          handoff: null,
          repositorySnapshot: null,
          squad,
          assignment: { ...assignment, status: "running", memberRunId: run.id, inputFingerprint: fingerprint },
        });
        await this.recordTurnPrompt(resumed, prompt.prompt, prompt.system, resumed.target.model ?? undefined, false);
        await service.prompt(sessionId, prompt.prompt, prompt.system, resumed.target.model ?? undefined);
      }
    } catch (error) {
      if (resumed.reconnect?.turnPrompt && await this.retryOrFailActiveRun(resumed, errorMessage(error))) {
        return false;
      }
      await this.failActiveRun(resumed, error);
      throw error;
    }
    return false;
  }

  private async requestMemberAssignmentSummary(active: ActiveRun): Promise<string | null> {
    const fallback = fallbackMemberAssignmentSummary(active.outputText);
    if (!active.sessionId || !active.outputText.trim()) return fallback;
    const prompt = [
      "Create the concise squad assignment result that the squad leader can use.",
      "Return only the structured value requested by the application.",
      "Each field must be Markdown and preserve only useful information from this assignment:",
      "- conclusions: what was done or found",
      "- evidence: concrete files, commands, or behavior",
      "- risks: caveats, disagreements, open questions, or residual risk",
      "- nextStep: what the squad leader should do next",
      "Do not include transcript filler, greetings, or commentary about this formatting request.",
    ].join("\n");
    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["conclusions", "evidence", "risks", "nextStep"],
      properties: {
        conclusions: { type: "string", minLength: 1 },
        evidence: { type: "string" },
        risks: { type: "string" },
        nextStep: { type: "string" },
      },
    };
    active.suppressTextCapture = true;
    try {
      const value = await active.service.promptStructured(active.sessionId, prompt, schema, undefined, active.target.model ?? undefined);
      return memberAssignmentCardFromStructured(value) ?? fallback;
    } catch {
      return fallback;
    } finally {
      active.suppressTextCapture = false;
    }
  }

  private async finishMemberAssignment(active: ActiveRun, status: "completed" | "failed"): Promise<void> {
    if (!this.isCurrentActive(active)) return;
    // Compress the member return into a bounded card before injecting it into
    // the parked leader session. Raw member output stays on the member run
    // events; the leader prompt must not accumulate 20KB dumps.
    const rawOutput = active.outputText;
    const summary = await this.requestMemberAssignmentSummary(active);
    if (!this.isCurrentActive(active)) return;
    active.outputText = rawOutput;
    const fingerprint = await this.projectService.getWorktreeFingerprint(active.taskId);
    await this.closeMemberAssignment(active.taskId, active.runId, status, summary);
    await this.completeAndReleaseActive(active, [], fingerprint);
    const assignment = (await this.workflowService.listTaskAssignments(active.taskId)).find((item) => item.memberRunId === active.runId);
    const name = assignment ? (await this.projectService.getTask(active.taskId)).squadSnapshot?.members.find((member) => member.agentId === assignment.toAgentId)?.name ?? "member" : "member";
    const result = [
      `Squad assignment result from ${name}:`,
      assignment ? `Goal: ${assignment.goal}` : null,
      summary ? `Summary:\n${summary}` : "The member returned no summary.",
      "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.",
    ].filter(Boolean).join("\n\n");
    await this.resumeLeaderAfterAssignment(active.taskId, result);
    const leader = this.liveMain(active.taskId);
    if (leader && (leader.pendingSquadAssignmentIds.length || (leader.pendingSquadResumes?.length ?? 0))) {
      await this.startQueuedSquadAssignments(leader);
    }
  }

  private async closeMemberAssignment(
    taskId: string,
    memberRunId: string,
    status: "completed" | "failed" | "stopped",
    summary: string | null,
  ): Promise<void> {
    const assignment = (await this.workflowService.listTaskAssignments(taskId)).find((item) => item.memberRunId === memberRunId);
    if (!assignment) return;
    const fingerprint = status === "completed" ? await this.projectService.getWorktreeFingerprint(taskId) : assignment.outputFingerprint;
    await this.workflowService.updateAssignment(assignment.id, {
      status,
      resultSummary: summary,
      outputFingerprint: fingerprint,
      completedAt: new Date().toISOString(),
    });
  }

  private squadFailureNotesPath(): string {
    return path.join(this.projectService.getStateStore().stateRoot, "squad-failure-notes.json");
  }

  private async readAllPersistedSquadFailureNotes(): Promise<Record<string, string[]>> {
    try {
      const text = await readFile(this.squadFailureNotesPath(), "utf8");
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed)) return {};
      const result: Record<string, string[]> = {};
      for (const [key, val] of Object.entries(parsed)) {
        if (Array.isArray(val) && val.every((item) => typeof item === "string")) {
          result[key] = val;
        }
      }
      return result;
    } catch (error) {
      const isEnoent = isRecord(error) && error.code === "ENOENT";
      if (!isEnoent) {
        console.warn("Failed to read squad failure notes:", error);
      }
      return {};
    }
  }

  private async persistStashedSquadFailureNotes(taskId: string, notes: string[]): Promise<void> {
    if (notes.length === 0) return;
    try {
      const all = await this.readAllPersistedSquadFailureNotes();
      all[taskId] = [...(all[taskId] ?? []), ...notes];
      const filePath = this.squadFailureNotesPath();
      await mkdir(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${randomBytes(4).toString("hex")}.tmp`;
      await writeFile(tmpPath, JSON.stringify(all, null, 2), "utf8");
      await rename(tmpPath, filePath);
    } catch (error) {
      console.warn("Failed to persist squad failure notes:", error);
    }
  }

  private async popPersistedSquadFailureNotes(taskId: string): Promise<string[]> {
    try {
      const all = await this.readAllPersistedSquadFailureNotes();
      const notes = all[taskId] ?? [];
      if (notes.length > 0) {
        delete all[taskId];
        const filePath = this.squadFailureNotesPath();
        const tmpPath = `${filePath}.${randomBytes(4).toString("hex")}.tmp`;
        await writeFile(tmpPath, JSON.stringify(all, null, 2), "utf8");
        await rename(tmpPath, filePath);
      }
      return notes;
    } catch (error) {
      console.warn("Failed to pop persisted squad failure notes:", error);
      return [];
    }
  }

  private async popStashedSquadFailureNotes(active: ActiveRun): Promise<string[]> {
    const memoryNotes = (active.stashedSquadFailureNotes ?? []).splice(0);
    const persistedNotes = await this.popPersistedSquadFailureNotes(active.taskId);
    return [...persistedNotes, ...memoryNotes];
  }

  private async handleMemberAssignmentFailure(taskId: string, message: string, memberAgentId?: string): Promise<void> {
    if (await this.taskIsTerminal(taskId)) return;
    const memberName = memberAgentId
      ? (await this.projectService.getTask(taskId).catch(() => null))?.squadSnapshot?.members.find((item) => item.agentId === memberAgentId)?.name ?? null
      : null;
    const who = memberName && memberAgentId ? `${memberName} (${memberAgentId})` : memberAgentId ?? null;
    const inspectHint = who
      ? `\n\n${who} ran this assignment. Use read_member_transcript to see what they said and did before deciding next steps.`
      : "";
    const failureNote = `Squad assignment failed: ${message}${inspectHint}\n\nThe failed member has been released. Use resume_assignment to continue their conversation, assign_agent_work for a fresh attempt (with a runtime override if needed), or finish the work yourself. Inspect partial changes before retrying; do not blindly repeat side effects. Continue as squad leader.`;
    const followupId = `followup_${randomBytes(6).toString("hex")}`;
    const leader = this.liveMain(taskId);
    if (leader) {
      // Failures need the same real delivery path as successful member results:
      // wake a parked leader now, or queue behind its current turn. Merely
      // recording a sent event leaves it unaware until the next user message.
      await this.resumeLeaderAfterAssignment(taskId, failureNote);
      return;
    }
    const latest = (await this.workflowService.listTaskAgentRuns(taskId))
      .filter((run) => run.lane !== "side" && run.lane !== "member")
      .at(-1);
    if (latest) {
      const event: TaskRunEvent = {
        taskId,
        runId: latest.id,
        agentId: latest.agent.agentId,
        lane: "main",
        kind: "followup",
        messageId: followupId,
        message: failureNote,
        attachments: [],
        status: "sent",
        source: "squad-assignment",
      };
      const record = await this.eventStore.append({
        runId: latest.id,
        taskId,
        kind: "followup",
        payload: eventPayload(event),
      });
      this.emit({
        ...event,
        recordId: record.id,
        sequence: record.sequence,
        occurredAt: record.createdAt,
      });
    }
    await this.persistStashedSquadFailureNotes(taskId, [failureNote]);
  }

  private async resumeLeaderAfterAssignment(taskId: string, message: string): Promise<void> {
    if (await this.taskIsTerminal(taskId)) return;
    const leader = this.liveMain(taskId);
    if (leader?.sessionId) {
      const followup = { id: `followup_${randomBytes(6).toString("hex")}`, message, attachments: [] as ImageAttachmentInput[], source: "squad-assignment" as const };
      leader.pendingFollowups.push(followup);
      if (!leader.sessionIdle) {
        await this.recordAndEmit(leader, {
          taskId,
          kind: "followup",
          messageId: followup.id,
          message,
          attachments: [],
          status: "queued",
          source: "squad-assignment",
        });
        return;
      }
      await this.dispatchNextFollowup(leader);
      return;
    }
    await this.sendFollowup({ taskId, message });
  }

  private async executeShowImage(context: ToolContext, input: ShowImageInput): Promise<string> {
    const active = this.activeForTool(context);
    const attachment = await this.storeWorktreeImage(await this.workspaceRootFor(active.taskId), input.path);
    await this.recordAndEmit(active, { taskId: active.taskId, kind: "image", attachment, caption: input.caption });
    return `Shown in the conversation: ${attachment.name} (${Math.ceil(attachment.size / 1024)} KB)`;
  }

  private async executeShowText(context: ToolContext, input: ShowTextInput): Promise<string> {
    const active = this.activeForTool(context);
    const preview = await readWorktreeTextPreview(await this.workspaceRootFor(active.taskId), input.path);
    await this.recordAndEmit(active, {
      taskId: active.taskId,
      kind: "text-preview",
      name: preview.name,
      content: preview.content,
      caption: input.caption,
      truncated: preview.truncated,
    });
    return preview.truncated
      ? `Shown in the conversation: ${preview.name} (truncated)`
      : `Shown in the conversation: ${preview.name}`;
  }

  private async executeReadCheckLog(context: ToolContext, input: ReadCheckLogInput): Promise<string> {
    this.activeForTool(context);
    return this.projectService.readCheckLog(context.taskId, input);
  }

  private async executeScreenshot(context: ToolContext, input: ScreenshotInput): Promise<string> {
    const active = this.activeForTool(context);
    if (input.target === "list") return this.screenshotBackend.list();
    const captured: CapturedScreenshot = await this.screenshotBackend.capture(input);
    const dir = path.join(this.projectService.getStateStore().stateRoot, "screenshots", active.taskId);
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `screenshot-${input.target}-${stamp}.png`;
    const filePath = path.join(dir, name);
    await writeFile(filePath, captured.png);
    const kb = Math.max(1, Math.ceil(captured.png.byteLength / 1024));
    if (captured.png.byteLength <= MAX_IMAGE_ATTACHMENT_BYTES) {
      const [attachment] = await this.eventStore.saveImageAttachments([{ name, mimeType: "image/png", data: captured.png }]);
      if (attachment) {
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "image",
          attachment,
          caption: `${captured.sourceLabel} → ${captured.width}×${captured.height} (${kb} KB)`,
        });
      }
    }
    return `Screenshot saved: ${filePath} (${captured.sourceLabel}, ${captured.width}×${captured.height} PNG, ${kb} KB). `
      + "Read this file with your file-reading tool to view the image; it has also been shown in the conversation.";
  }

  private async storeWorktreeImage(worktreePath: string, imagePath: string): Promise<ImageAttachmentMetadata> {
    if (!path.isAbsolute(imagePath)) throw new Error("show_image path must be absolute.");
    const realRoot = await realpath(worktreePath);
    const resolved = await realpath(path.resolve(imagePath)).catch(() => null);
    if (!resolved || (resolved !== realRoot && !resolved.startsWith(realRoot + path.sep))) {
      throw new Error("show_image path must be a file inside the task worktree.");
    }
    const mimeType = imageMimeTypeForPath(resolved);
    if (!mimeType) throw new Error("show_image supports PNG, JPEG, WebP, or GIF files.");
    const info = await stat(resolved);
    if (!info.isFile()) throw new Error("show_image path is not a file.");
    if (info.size === 0 || info.size > MAX_IMAGE_ATTACHMENT_BYTES) {
      throw new Error(`show_image file must be between 1 byte and ${MAX_IMAGE_ATTACHMENT_BYTES} bytes.`);
    }
    const data = await readFile(resolved);
    const [attachment] = await this.eventStore.saveImageAttachments([{ name: path.basename(resolved), mimeType, data }]);
    if (!attachment) throw new Error("show_image could not store the image.");
    return attachment;
  }

  private async recordAndEmit(active: ActiveRun, event: TaskRunEvent): Promise<void> {
    const stamped = { ...event, occurredAt: event.occurredAt ?? new Date().toISOString() } as TaskRunEvent;
    const kind = persistedKind(stamped);
    const record = kind
      ? await this.eventStore.append({ runId: active.runId, taskId: active.taskId, kind, payload: eventPayload(stamped) })
      : null;
    const delta = stamped.kind === "text" ? stamped.text : undefined;
    this.emit({
      runId: active.runId,
      agentId: active.agentId,
      lane: active.lane,
      ...stamped,
      ...(record ? { recordId: record.id, sequence: record.sequence, occurredAt: record.createdAt } : {}),
      ...(stamped.kind === "text" && record && typeof record.payload.text === "string"
        ? { text: record.payload.text, ...(delta !== undefined ? { delta } : {}) }
        : {}),
    });
  }

  private emit(event: TaskRunEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private async emitStatusEvent(taskId: string, runId: string, agentId: string, status: TaskRecord["status"], message: string): Promise<void> {
    const record = await this.eventStore.append({ runId, taskId, kind: "status", payload: { status, message } });
    this.emit({ taskId, runId, agentId, kind: "status", status, message, recordId: record.id, sequence: record.sequence, occurredAt: record.createdAt });
  }

  private async drainPendingFollowups(active: ActiveRun): Promise<void> {
    if (active.stashedSquadFailureNotes?.length) {
      await this.persistStashedSquadFailureNotes(active.taskId, active.stashedSquadFailureNotes);
      active.stashedSquadFailureNotes = [];
    }
    const pending = active.pendingFollowups.splice(0);
    const textOnly: QueuedFollowup[] = [];
    for (const followup of pending) {
      if (followup.attachments.length > 0) {
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "followup",
          messageId: followup.id,
          message: followup.message,
          attachments: await this.attachmentMetadata(followup.attachments),
          status: "cancelled",
        });
        continue;
      }
      textOnly.push(followup);
    }
    if (textOnly.length === 0) return;
    if (isDeskTaskId(active.taskId)) {
      for (const followup of textOnly) {
        await this.recordAndEmit(active, {
          taskId: active.taskId,
          kind: "followup",
          messageId: followup.id,
          message: followup.message,
          attachments: [],
          status: "cancelled",
          source: "followup",
        });
      }
      return;
    }
    const task = await this.projectService.getTask(active.taskId);
    const existing = task.conversationOutbox ?? [];
    const seen = new Set(existing.map((entry) => entry.id));
    const appended: TaskConversationOutboxMessage[] = existing.concat(
      textOnly.filter((followup) => !seen.has(followup.id)).map((followup) => ({
        id: followup.id,
        message: followup.message,
        ...(followup.source && followup.source !== "followup" ? { source: followup.source } : {}),
        ...(followup.reason ? { reason: followup.reason } : {}),
      })),
    );
    await this.projectService.setTaskConversationOutbox(active.taskId, appended);
  }

  private attachmentMetadata(attachments: ImageAttachmentInput[]): Promise<ImageAttachmentMetadata[]> {
    return this.eventStore.saveImageAttachments(attachments);
  }
}

class ResumeConversationFailedError extends Error {
  readonly undelivered: QueuedFollowup[];

  constructor(undelivered: QueuedFollowup[], options?: { cause?: unknown }) {
    super("Resuming the previous Agent conversation failed.", options);
    this.undelivered = undelivered;
  }
}

const HANDOFF_SUMMARY_TIMEOUT_MS = 45_000;
const DEFAULT_RECONNECT_ATTEMPTS = 3;
const DEFAULT_RECONNECT_DELAY_MS = 5_000;

/** read_member_transcript shows the member's messages, tool activity, guidance, and errors. */
const MEMBER_TRANSCRIPT_EVENT_KINDS = new Set<RunEventRecord["kind"]>(["text", "tool", "followup", "error"]);

function formatMemberTranscriptEntry(record: RunEventRecord, memberName: string): string {
  const payload = record.payload;
  let line: string;
  if (record.kind === "text") {
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    line = `[${record.createdAt}] ${memberName}: ${text || "(empty)"}`;
  } else if (record.kind === "tool") {
    const tool = typeof payload.tool === "string" && payload.tool ? payload.tool : "tool";
    const status = typeof payload.status === "string" && payload.status ? payload.status : "unknown";
    const title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : null;
    const detail = typeof payload.detail === "string" && payload.detail.trim() ? payload.detail.trim() : null;
    line = `[${record.createdAt}] tool ${tool} (${status})${title ? `: ${title}` : ""}`;
    if (detail && detail !== title) line = `${line}\n${detail}`;
  } else if (record.kind === "followup") {
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    const status = typeof payload.status === "string" && payload.status ? payload.status : "sent";
    line = `[${record.createdAt}] guidance to ${memberName} (${status}): ${message || "(empty)"}`;
  } else {
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    line = `[${record.createdAt}] error: ${message || "(unknown error)"}`;
  }
  return line.length > MEMBER_TRANSCRIPT_ENTRY_MAX ? `${line.slice(0, MEMBER_TRANSCRIPT_ENTRY_MAX)}…` : line;
}
