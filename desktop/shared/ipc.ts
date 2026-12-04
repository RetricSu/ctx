import type { ManagerEntrustmentScope, ManagerFollowup, UpdateManagerFollowupInput, FollowupPolicy } from "./manager-followups.js";
import type { MarkdownResourceInput } from "./markdown-resources.js";
export const EXPECTED_OPENCODE_VERSION = "1.18.32";

export const MAX_IMAGE_ATTACHMENTS = 4;
export const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES = 20 * 1024 * 1024;

export const MAX_AGENT_AVATAR_BYTES = 1 * 1024 * 1024;

export const AGENT_AVATAR_MIME_TYPES: readonly ImageAttachmentMimeType[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

export const MANAGER_AGENT_ID = "agent_manager";
export const DESK_TASK_PREFIX = "desk:";

/** Prompt used when a side chat is opened without a message: the Agent already has
 * the task context (briefing, snapshot, instructions) and should offer advice on its own. */
export const SIDE_CHAT_DEFAULT_OPENING = "Review the task and offer your advice.";

/** Prompt used when a side chat follow-up is sent without text: nudge the Agent to
 * continue with what it already knows from the advisory conversation. */
export const SIDE_CHAT_DEFAULT_FOLLOWUP = "Continue.";

export function deskTaskId(repoId: string): string {
  return `${DESK_TASK_PREFIX}${repoId}`;
}

export function isDeskTaskId(taskId: string): boolean {
  return taskId.startsWith(DESK_TASK_PREFIX) && taskId.length > DESK_TASK_PREFIX.length;
}

export function repoIdFromDeskTaskId(taskId: string): string | null {
  if (!isDeskTaskId(taskId)) return null;
  return taskId.slice(DESK_TASK_PREFIX.length);
}

export type ImageAttachmentMimeType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

/** Content-addressed reference to an Agent avatar stored outside desktop-state.json. */
export interface AgentAvatarRef {
  /** sha256 hex digest of the stored bytes. */
  storageId: string;
  mimeType: ImageAttachmentMimeType;
}

export interface ImageAttachmentInput {
  name: string;
  mimeType: ImageAttachmentMimeType;
  data: Uint8Array;
}

export interface ImageAttachmentMetadata {
  name: string;
  mimeType: ImageAttachmentMimeType;
  size: number;
  /** Content-addressed renderer preview stored outside the bounded event log. */
  storageId?: string;
}

export const DESKTOP_IPC = {
  getAppInfo: "ctx-desktop:app:info",
  getAppSettings: "ctx-desktop:app:get-settings",
  updateAppSettings: "ctx-desktop:app:update-settings",
  inspectPhoneBridge: "ctx-desktop:phone:inspect",
  updatePhoneBridge: "ctx-desktop:phone:update",
  startPhoneTunnel: "ctx-desktop:phone:tunnel-start",
  stopPhoneTunnel: "ctx-desktop:phone:tunnel-stop",
  phoneBridgeEvent: "ctx-desktop:phone:event",
  inspectRuntimes: "ctx-desktop:runtime:inspect-all",
  listRuntimeModels: "ctx-desktop:runtime:list-models",
  inspectUsage: "ctx-desktop:usage:inspect",
  refreshUsage: "ctx-desktop:usage:refresh",
  setUsageCredential: "ctx-desktop:usage:set-credential",
  usageEvent: "ctx-desktop:usage:event",
  prepareSpeechSynthesis: "ctx-desktop:speech:prepare-synthesis",
  inspectSpeech: "ctx-desktop:speech:inspect",
  transcribeSpeech: "ctx-desktop:speech:transcribe",
  synthesizeSpeech: "ctx-desktop:speech:synthesize",
  startSpeechStream: "ctx-desktop:speech:stream-start",
  pushSpeechStreamChunk: "ctx-desktop:speech:stream-chunk",
  endSpeechStream: "ctx-desktop:speech:stream-end",
  cancelSpeechStream: "ctx-desktop:speech:stream-cancel",
  speechStreamEvent: "ctx-desktop:speech:stream-event",
  getPreferredSystemLanguages: "ctx-desktop:system:preferred-languages",
  inspectTrayPreview: "ctx-desktop:tray:inspect-preview",
  openTaskFromTray: "ctx-desktop:tray:open-task",
  setTrayHeight: "ctx-desktop:tray:set-height",
  trayTaskOpened: "ctx-desktop:tray:task-opened",
  markRemindersSeen: "ctx-desktop:reminders:mark-seen",
  chooseProject: "ctx-desktop:project:choose",
  createProject: "ctx-desktop:project:create",
  chooseDirectory: "ctx-desktop:project:choose-directory",
  initGitRepository: "ctx-desktop:project:init-git",
  createInitialCommit: "ctx-desktop:project:create-initial-commit",
  getDefaultProjectParent: "ctx-desktop:project:get-default-parent",
  listProjects: "ctx-desktop:project:list",
  refreshProject: "ctx-desktop:project:refresh",
  reorderProjects: "ctx-desktop:project:reorder",
  revealProject: "ctx-desktop:project:reveal",
  removeProject: "ctx-desktop:project:remove",
  updateProjectAcceptCheck: "ctx-desktop:project:update-accept-check",
  listManagerFollowups: "ctx-desktop:manager-followups:list",
  entrustmentStatus: "ctx-desktop:manager-followups:status",
  updateManagerFollowup: "ctx-desktop:manager-followups:update",
  managerFollowupsEvent: "ctx-desktop:manager-followups:event",
  updateProjectSupervisorMode: "ctx-desktop:project:update-supervisor-mode",
  listTasks: "ctx-desktop:task:list",
  createTask: "ctx-desktop:task:create",
  setTaskTitle: "ctx-desktop:task:set-title",
  setTaskInitialMessage: "ctx-desktop:task:set-initial-message",
  updateTaskSchedule: "ctx-desktop:task:update-schedule",
  updateTaskOwner: "ctx-desktop:task:update-owner",
  updateTaskRuntimeTarget: "ctx-desktop:task:update-runtime-target",
  updateTaskRuntimeSelection: "ctx-desktop:task:update-runtime-selection",
  updateTaskAccessMode: "ctx-desktop:task:update-access-mode",
  listAgents: "ctx-desktop:agent:list",
  getAgentPreferences: "ctx-desktop:agent:get-preferences",
  createAgent: "ctx-desktop:agent:create",
  updateAgent: "ctx-desktop:agent:update",
  archiveAgent: "ctx-desktop:agent:archive",
  setDefaultAgent: "ctx-desktop:agent:set-default",
  setAgentAvatar: "ctx-desktop:agent:set-avatar",
  clearAgentAvatar: "ctx-desktop:agent:clear-avatar",
  readAgentAvatar: "ctx-desktop:agent:read-avatar",
  listSquads: "ctx-desktop:squad:list",
  createSquad: "ctx-desktop:squad:create",
  updateSquad: "ctx-desktop:squad:update",
  archiveSquad: "ctx-desktop:squad:archive",
  setDefaultOwner: "ctx-desktop:roster:set-default",
  listTaskAssignments: "ctx-desktop:squad:list-assignments",
  listAgentContinuity: "ctx-desktop:agent:list-continuity",
  createAgentContinuity: "ctx-desktop:agent:create-continuity",
  retainAgentContinuity: "ctx-desktop:agent:retain-continuity",
  dismissAgentContinuity: "ctx-desktop:agent:dismiss-continuity",
  dismissAgentContinuityCandidates: "ctx-desktop:agent:dismiss-continuity-candidates",
  updateAgentContinuity: "ctx-desktop:agent:update-continuity",
  listTaskAgentRuns: "ctx-desktop:workflow:list-task-runs",
  listTaskFloorRuns: "ctx-desktop:workflow:list-floor-runs",
  getTaskHandoff: "ctx-desktop:workflow:get-task-handoff",
  listRunEvents: "ctx-desktop:workflow:list-run-events",
  inspectAgentRunConversation: "ctx-desktop:run:inspect-conversation",
  revealAgentRunConversation: "ctx-desktop:run:reveal-conversation",
  readImageAttachment: "ctx-desktop:attachment:read-image",
  readMarkdownImage: "ctx-desktop:markdown:read-image",
  openMarkdownLink: "ctx-desktop:markdown:open-link",
  startPairWatch: "ctx-desktop:workflow:start-pair-watch",
  startSideChat: "ctx-desktop:workflow:side-chat",
  resumeSideChat: "ctx-desktop:workflow:resume-side-chat",
  finishSideChat: "ctx-desktop:workflow:finish-side-chat",
  createHandoffTask: "ctx-desktop:task:create-handoff",
  retryAgentRun: "ctx-desktop:workflow:retry-run",
  stopAgentRun: "ctx-desktop:workflow:stop-run",
  listLiveSessions: "ctx-desktop:session:list",
  liveSessionEvent: "ctx-desktop:session:event",
  workflowEvent: "ctx-desktop:workflow:event",
  discoverProjectSources: "ctx-desktop:project:discover-sources",
  startProjectMemoryInterview: "ctx-desktop:project:start-memory-interview",
  answerProjectMemoryInterview: "ctx-desktop:project:answer-memory-interview",
  completeProjectMemoryInterview: "ctx-desktop:project:complete-memory-interview",
  listProjectCandidates: "ctx-desktop:project:list-candidates",
  discoverSources: "ctx-desktop:task:discover-sources",
  startMemoryInterview: "ctx-desktop:task:start-memory-interview",
  answerMemoryInterview: "ctx-desktop:task:answer-memory-interview",
  completeMemoryInterview: "ctx-desktop:task:complete-memory-interview",
  generateCandidates: "ctx-desktop:task:generate-candidates",
  listCandidates: "ctx-desktop:task:list-candidates",
  protectCandidate: "ctx-desktop:candidate:protect",
  useCandidateForTask: "ctx-desktop:candidate:use-for-task",
  ignoreCandidate: "ctx-desktop:candidate:ignore",
  runTask: "ctx-desktop:task:run",
  sendTaskFollowup: "ctx-desktop:task:follow-up",
  setTaskPendingInitialAttachments: "ctx-desktop:task:set-pending-initial-attachments",
  sendManagerDesk: "ctx-desktop:desk:send",
  stopManagerDesk: "ctx-desktop:desk:stop",
  releaseManagerDesk: "ctx-desktop:desk:release",
  stopTask: "ctx-desktop:task:stop",
  abortToolCall: "ctx-desktop:run:abort-tool-call",
  deleteTask: "ctx-desktop:task:delete",
  setTaskPinned: "ctx-desktop:task:set-pinned",
  abandonTask: "ctx-desktop:task:abandon",
  respondTaskPermission: "ctx-desktop:task:respond-permission",
  respondTaskQuestion: "ctx-desktop:task:respond-question",
  taskEvent: "ctx-desktop:task:event",
  subscribeTaskEvents: "ctx-desktop:task:event-subscription",
  runDeliveryReview: "ctx-desktop:delivery:run-review",
  getLatestDeliveryReview: "ctx-desktop:delivery:latest-review",
  verifyImpactedClaim: "ctx-desktop:delivery:verify-claim",
  acceptDelivery: "ctx-desktop:delivery:accept",
  stopDeliveryCheck: "ctx-desktop:delivery:stop-check",
  deliveryCheckEvent: "ctx-desktop:delivery:check-event",
  getProjectContext: "ctx-desktop:context:get",
  saveProjectClaim: "ctx-desktop:context:save-claim",
  deleteProjectClaim: "ctx-desktop:context:delete-claim",
  verifyProjectClaim: "ctx-desktop:context:verify-claim",
  listProjectWorktrees: "ctx-desktop:workspace:list-worktrees",
  removeProjectWorktree: "ctx-desktop:workspace:remove-worktree",
  removeStaleProjectWorktrees: "ctx-desktop:workspace:remove-stale-worktrees",
  listProjectFileTree: "ctx-desktop:workspace:list-file-tree",
  listWorktreeDiffSummary: "ctx-desktop:workspace:list-diff-summary",
  listCommitHistory: "ctx-desktop:workspace:list-commit-history",
  previewProjectFile: "ctx-desktop:workspace:preview-file",
  startProjectTerminal: "ctx-desktop:workspace:start-terminal",
  writeProjectTerminal: "ctx-desktop:workspace:write-terminal",
  pasteProjectTerminal: "ctx-desktop:workspace:paste-terminal",
  resizeProjectTerminal: "ctx-desktop:workspace:resize-terminal",
  stopProjectTerminal: "ctx-desktop:workspace:stop-terminal",
  detachProjectTerminal: "ctx-desktop:workspace:detach-terminal",
  terminalEvent: "ctx-desktop:workspace:terminal-event",
} as const;

export interface RuntimeInspection {
  installed: boolean;
  compatible: boolean;
  expectedVersion: string;
  binaryPath: string | null;
  version: string | null;
  issue: string | null;
}

export type RuntimeId = "opencode" | "codex" | "pi" | "omp" | "dsh" | "agy";

/**
 * Runtime-native failures normalized at the runtime boundary. The runtime
 * adapter owns decoding and classification; consumers should not inspect the
 * provider's raw payload again.
 */
export type RuntimeErrorCategory = "provider" | "transport" | "auth" | "protocol" | "tool" | "rate_limit" | "unknown";

export interface RuntimeError {
  runtimeId: RuntimeId;
  category: RuntimeErrorCategory;
  message: string;
  code?: string | number;
  status?: string | number;
  retryable: boolean;
}

export interface RuntimeProfileOption {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface RuntimeDescriptor extends RuntimeInspection {
  id: RuntimeId;
  label: string;
  profiles: RuntimeProfileOption[];
  supportsConversationResume?: boolean;
}

export interface RuntimeInventory {
  runtimes: RuntimeDescriptor[];
}

export type UsageProviderId = "codex" | "claude" | "grok" | "kimi" | "deepseek" | "opencode" | "gemini" | "cursor";

export type UsageProviderStatus =
  | "ready"
  | "no-credentials"
  | "auth-expired"
  | "network-error"
  | "schema-changed"
  | "unsupported";

export type UsageSource = "app-server" | "official-api" | "private-api" | "local";

export type UsageProfileScope = "chatgpt" | "api";

/** Codex-only per-profile classification; never carries keys, urls, or tokens. */
export interface UsageProfileSnapshot {
  id: string;
  label: string;
  scope: UsageProfileScope;
  status: UsageProviderStatus;
  message: string;
  /** Display name of the configured custom provider; null for ChatGPT profiles. */
  providerName: string | null;
}

export interface UsageWindow {
  id: string;
  label: string;
  usedPercent: number | null;
  resetsAt: number | null;
  windowDurationMinutes: number | null;
}

export interface UsageConsumption {
  periodLabel: string;
  totalTokens: number | null;
  estimatedCost: number | null;
  currency: string | null;
  source: "account" | "local";
}

export interface UsageBalance {
  amount: number;
  currency: string;
}

export interface UsageProviderSnapshot {
  id: UsageProviderId;
  label: string;
  mark: string;
  status: UsageProviderStatus;
  plan: string | null;
  windows: UsageWindow[];
  consumption: UsageConsumption | null;
  balance: UsageBalance | null;
  source: UsageSource | null;
  confidence: "reported" | "estimated" | "unavailable";
  fetchedAt: string | null;
  message: string;
  experimental: boolean;
  /** Codex only: per-profile classification of $CODEX_HOME configs. */
  profiles?: UsageProfileSnapshot[];
  stale?: boolean;
}

export interface UsageSnapshot {
  fetchedAt: string;
  providers: UsageProviderSnapshot[];
}

export interface UsageEventPayload {
  snapshot: UsageSnapshot;
  refreshing: boolean;
}

/** Heartbeat projection of the entrustment governor for one project. */
export interface EntrustmentProviderStatus {
  providerId: string;
  tier: "normal" | "throttled" | "paused";
  reason: string;
  dayActions: number;
  avgActionCostPercent: number | null;
  updatedAt: string;
}
export interface EntrustmentStatus {
  providers: EntrustmentProviderStatus[];
  /** Earliest scheduled automatic check across active entrustments. */
  nextCheckAt: string | null;
  needsTriage: boolean;
}

export interface InspectUsageInput {
  includeExperimental: boolean;
}

export interface SetUsageCredentialInput {
  providerId: UsageProviderId;
  secret: string;
}

export interface RuntimeModelRef {
  providerId: string | null;
  modelId: string;
}

export interface RuntimeTarget {
  runtimeId: RuntimeId;
  profileId: string | null;
  model: RuntimeModelRef | null;
  reasoningEffort: string | null;
}

export interface RuntimeModelOption extends RuntimeModelRef {
  runtimeId: RuntimeId;
  profileId: string | null;
  providerName: string | null;
  modelName: string;
  status: "alpha" | "beta" | "deprecated" | "active";
  variants: string[];
  reasoningEfforts: string[];
  defaultReasoningEffort: string | null;
  isDefault: boolean;
}

export interface RuntimeModelCatalog {
  runtimeId: RuntimeId;
  profileId: string | null;
  models: RuntimeModelOption[];
}

export interface ListRuntimeModelsInput {
  repoId: string;
  target: RuntimeTarget;
}

export interface SpeechCapability {
  ready: boolean;
  provider: string;
  model: string | null;
  detail: string;
}

export interface SpeechInspection {
  transcription: SpeechCapability;
  synthesis: SpeechCapability;
}

export interface TranscribeSpeechInput {
  audio: Uint8Array;
  mimeType: "audio/wav";
  language?: string;
}

export interface SpeechTranscription {
  text: string;
  provider: string;
  model: string | null;
}

export interface StartSpeechStreamInput {
  language?: string;
}

/** One streaming audio chunk: mono, 16 kHz, 16-bit little-endian PCM (headerless). */
export interface SpeechStreamChunkInput {
  samples: Uint8Array;
}

export type SpeechStreamEvent =
  | { kind: "partial"; text: string };

export const MAX_SPEECH_SYNTHESIS_CHARACTERS = 1_200;

export interface SynthesizeSpeechInput {
  text: string;
  language?: string;
}

export interface SpeechSynthesis {
  audio: Uint8Array;
  mimeType: "audio/wav";
  provider: string;
  model: string;
}

/** Global app-level preferences that apply to every project. */
export interface AppSettings {
  /** Application chrome theme. The persisted choice is applied to every renderer window. */
  theme?: "light" | "dark";
  /**
   * When true, accepting a delivery (including skipped checks/merge) or abandoning
   * a task removes its isolated worktree after runs are released.
   * Default false (the worktree is retained and stays
   * visible in Worktrees). Never removes the primary checkout.
   */
  deleteWorktreeOnAccept: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "light",
  deleteWorktreeOnAccept: false,
};

/** Bleeding-edge app metadata shown in the Settings panel: the packaged version and the source SHA it was built from. */
export interface AppInfo {
  version: string;
  commit: string | null;
}

export interface PhoneBridgeStatus {
  enabled: boolean;
  listening: boolean;
  port: number;
  localUrl: string;
  lanUrls: string[];
  /** Displayed only in the trusted desktop settings surface. */
  pin: string;
  activeCall: boolean;
  error: string | null;
  tunnel: {
    state: "unavailable" | "stopped" | "starting" | "running" | "failed";
    publicUrl: string | null;
    detail: string;
    installCommand: string;
  };
}

export interface UpdatePhoneBridgeInput {
  enabled?: boolean;
  port?: number;
  resetPin?: boolean;
}

export interface DesktopApi {
  getAppInfo(): Promise<AppInfo>;
  getAppSettings(): Promise<AppSettings>;
  updateAppSettings(settings: AppSettings): Promise<AppSettings>;
  inspectPhoneBridge(): Promise<PhoneBridgeStatus>;
  updatePhoneBridge(input: UpdatePhoneBridgeInput): Promise<PhoneBridgeStatus>;
  startPhoneTunnel(): Promise<PhoneBridgeStatus>;
  stopPhoneTunnel(): Promise<PhoneBridgeStatus>;
  onPhoneBridgeEvent(listener: (status: PhoneBridgeStatus) => void): () => void;
  inspectRuntimes(): Promise<RuntimeInventory>;
  listRuntimeModels(input: ListRuntimeModelsInput): Promise<RuntimeModelCatalog>;
  inspectUsage(input: InspectUsageInput): Promise<UsageSnapshot>;
  refreshUsage(): Promise<void>;
  onUsageEvent(listener: (payload: UsageEventPayload) => void): () => void;
  setUsageCredential(input: SetUsageCredentialInput): Promise<void>;
  prepareSpeechSynthesis(): Promise<void>;
  inspectSpeech(): Promise<SpeechInspection>;
  transcribeSpeech(input: TranscribeSpeechInput): Promise<SpeechTranscription>;
  synthesizeSpeech(input: SynthesizeSpeechInput): Promise<SpeechSynthesis>;
  startSpeechStream(input: StartSpeechStreamInput): Promise<void>;
  pushSpeechStreamChunk(input: SpeechStreamChunkInput): void;
  endSpeechStream(): Promise<SpeechTranscription>;
  cancelSpeechStream(): Promise<void>;
  onSpeechStreamEvent(listener: (event: SpeechStreamEvent) => void): () => void;
  getPreferredSystemLanguages(): Promise<string[]>;
  inspectTrayPreview(selectedTaskId?: string | null, history?: TrayHistoryWindow): Promise<TrayPreview>;
  openTaskFromTray(taskId?: string | null): Promise<void>;
  setTrayHeight(height: number): Promise<number>;
  onTrayTaskOpened(listener: (taskId: string) => void): () => void;
  markRemindersSeen(taskIds?: string[] | null): Promise<void>;
  chooseProject(): Promise<ProjectSelectionResult>;
  createProject(input: CreateProjectInput): Promise<ProjectPreflight>;
  chooseDirectory(options?: ChooseDirectoryOptions): Promise<ChooseDirectoryResult>;
  initGitRepository(input: InitGitRepositoryInput): Promise<ProjectPreflight>;
  createInitialCommit(input: CreateInitialCommitInput): Promise<ProjectPreflight>;
  getDefaultProjectParent(): Promise<string>;
  listProjects(): Promise<SavedProject[]>;
  refreshProject(repoId: string): Promise<ProjectPreflight>;
  revealProject(repoId: string): Promise<void>;
  reorderProjects(repoIds: string[]): Promise<SavedProject[]>;
  removeProject(repoId: string): Promise<void>;
  updateProjectAcceptCheck(input: UpdateProjectAcceptCheckInput): Promise<SavedProject>;
  updateProjectSupervisorMode(input: UpdateProjectSupervisorModeInput): Promise<SavedProject>;
  listManagerFollowups(repoId: string): Promise<ManagerFollowup[]>;
  entrustmentStatus(repoId: string): Promise<EntrustmentStatus>;
  updateManagerFollowup(input: UpdateManagerFollowupInput): Promise<ManagerFollowup>;
  onManagerFollowupsEvent(listener: (items: ManagerFollowup[]) => void): () => void;
  listTasks(): Promise<TaskRecord[]>;
  createTask(input: CreateTaskInput): Promise<TaskRecord>;
  setTaskTitle(input: SetTaskTitleInput): Promise<TaskRecord>;
  setTaskPinned(input: SetTaskPinnedInput): Promise<TaskRecord>;
  setTaskInitialMessage(input: SetTaskInitialMessageInput): Promise<TaskRecord>;
  updateTaskSchedule(input: UpdateTaskScheduleInput): Promise<TaskRecord>;
  updateTaskOwner(input: UpdateTaskOwnerInput): Promise<TaskRecord>;
  updateTaskRuntimeTarget(input: UpdateTaskRuntimeTargetInput): Promise<TaskRecord>;
  updateTaskRuntimeSelection(input: UpdateTaskRuntimeSelectionInput): Promise<TaskRecord>;
  updateTaskAccessMode(input: UpdateTaskAccessModeInput): Promise<TaskRecord>;
  listAgents(): Promise<AgentDefinition[]>;
  getAgentPreferences(): Promise<AgentPreferences>;
  createAgent(input: CreateAgentInput): Promise<AgentDefinition>;
  updateAgent(input: UpdateAgentInput): Promise<AgentDefinition>;
  archiveAgent(agentId: string): Promise<AgentDefinition>;
  setDefaultAgent(agentId: string): Promise<AgentPreferences>;
  setAgentAvatar(input: SetAgentAvatarInput): Promise<AgentDefinition>;
  clearAgentAvatar(agentId: string): Promise<AgentDefinition>;
  readAgentAvatar(storageId: string): Promise<Uint8Array | null>;
  listSquads(): Promise<AgentSquad[]>;
  createSquad(input: CreateSquadInput): Promise<AgentSquad>;
  updateSquad(input: UpdateSquadInput): Promise<AgentSquad>;
  archiveSquad(squadId: string): Promise<AgentSquad>;
  setDefaultOwner(owner: RosterOwner): Promise<AgentPreferences>;
  listTaskAssignments(taskId: string): Promise<SquadAssignment[]>;
  listAgentContinuity(agentId: string): Promise<AgentContinuityEntry[]>;
  createAgentContinuity(input: CreateAgentContinuityInput): Promise<AgentContinuityEntry>;
  retainAgentContinuity(id: string): Promise<AgentContinuityEntry>;
  dismissAgentContinuity(id: string): Promise<AgentContinuityEntry>;
  dismissAgentContinuityCandidates(agentId: string): Promise<number>;
  updateAgentContinuity(input: UpdateAgentContinuityInput): Promise<AgentContinuityEntry>;
  listTaskAgentRuns(taskId: string): Promise<AgentRun[]>;
  listTaskFloorRuns(repoId: string): Promise<FloorRun[]>;
  getTaskHandoff(taskId: string): Promise<HandoffArtifact | null>;
  listRunEvents(runId: string): Promise<RunEventRecord[]>;
  inspectAgentRunConversation(runId: string): Promise<AgentRunConversationInsight>;
  revealAgentRunConversation(runId: string): Promise<void>;
  readImageAttachment(storageId: string): Promise<Uint8Array>;
  readMarkdownImage(input: MarkdownResourceInput): Promise<ImageAttachmentInput>;
  openMarkdownLink(input: MarkdownResourceInput): Promise<void>;
  startPairWatch(input: StartPairWatchInput): Promise<AgentRun>;
  startSideChat(input: StartSideChatInput): Promise<AgentRun>;
  resumeSideChat(input: ResumeSideChatInput): Promise<AgentRun>;
  finishSideChat(runId: string): Promise<string>;
  createHandoffTask(input: CreateHandoffTaskInput): Promise<TaskRecord>;
  retryAgentRun(runId: string): Promise<AgentRun>;
  stopAgentRun(runId: string): Promise<AgentRun>;
  listLiveSessions(): Promise<LiveSessionSnapshot>;
  onLiveSessions(listener: (snapshot: LiveSessionSnapshot) => void): () => void;
  onWorkflowEvent(listener: (event: WorkflowEvent) => void): () => void;
  discoverProjectSources(repoId: string): Promise<SourceInventory>;
  startProjectMemoryInterview(input: StartProjectMemoryInterviewInput): Promise<MemoryInterview>;
  answerProjectMemoryInterview(input: AnswerProjectMemoryInterviewInput): Promise<MemoryInterview>;
  completeProjectMemoryInterview(input: CompleteProjectMemoryInterviewInput): Promise<CandidateGenerationResult>;
  listProjectCandidates(repoId: string): Promise<CandidateRecord[]>;
  discoverSources(taskId: string): Promise<SourceInventory>;
  startMemoryInterview(input: StartMemoryInterviewInput): Promise<MemoryInterview>;
  answerMemoryInterview(input: AnswerMemoryInterviewInput): Promise<MemoryInterview>;
  completeMemoryInterview(input: CompleteMemoryInterviewInput): Promise<CandidateGenerationResult>;
  generateCandidates(input: GenerateCandidatesInput): Promise<CandidateGenerationResult>;
  listCandidates(taskId: string): Promise<CandidateRecord[]>;
  protectCandidate(candidateId: string): Promise<CandidateRecord>;
  useCandidateForTask(candidateId: string): Promise<CandidateRecord>;
  ignoreCandidate(candidateId: string): Promise<CandidateRecord>;
  runTask(input: TaskRunInput): Promise<TaskRunResult>;
  sendTaskFollowup(input: TaskFollowupInput): Promise<void>;
  setTaskPendingInitialAttachments(input: SetTaskPendingInitialAttachmentsInput): Promise<TaskRecord>;
  sendManagerDesk(input: ManagerDeskSendInput): Promise<AgentRun>;
  stopManagerDesk(repoId: string): Promise<AgentRun | null>;
  releaseManagerDesk(repoId: string): Promise<AgentRun | null>;
  stopTask(taskId: string): Promise<TaskRecord>;
  abortToolCall(input: AbortToolCallInput): Promise<string>;
  deleteTask(taskId: string): Promise<TaskRecord>;
  abandonTask(taskId: string): Promise<TaskRecord>;
  respondTaskPermission(input: TaskPermissionResponseInput): Promise<boolean>;
  respondTaskQuestion(input: TaskQuestionResponseInput): Promise<boolean>;
  onTaskEvent(listener: (event: TaskRunEvent) => void): () => void;
  runDeliveryReview(taskId: string): Promise<DeliveryReview>;
  getLatestDeliveryReview(taskId: string): Promise<DeliveryReview | null>;
  verifyImpactedClaim(input: VerifyImpactedClaimInput): Promise<DeliveryReview>;
  acceptDelivery(taskId: string, options?: { skipCheck?: boolean; skipMerge?: boolean }): Promise<DeliveryReceipt>;
  stopDeliveryCheck(taskId: string): Promise<void>;
  onDeliveryCheckEvent(listener: (event: DeliveryCheckEvent) => void): () => void;
  getProjectContext(repoId: string): Promise<ProjectContextSnapshot>;
  saveProjectClaim(input: SaveProjectClaimInput): Promise<ProjectContextSnapshot>;
  deleteProjectClaim(input: DeleteProjectClaimInput): Promise<ProjectContextSnapshot>;
  verifyProjectClaim(input: VerifyProjectClaimInput): Promise<ProjectContextSnapshot>;
  listProjectWorktrees(repoId: string): Promise<ProjectWorktreeSnapshot>;
  removeProjectWorktree(input: RemoveProjectWorktreeInput): Promise<ProjectWorktreeSnapshot>;
  removeStaleProjectWorktrees(repoId: string): Promise<ProjectWorktreeSnapshot>;
  listProjectFileTree(input: ListProjectFileTreeInput): Promise<ProjectFileTree>;
  listWorktreeDiffSummary(input: ListProjectFileTreeInput): Promise<WorktreeDiffSummary>;
  listCommitHistory(input: ListCommitHistoryInput): Promise<ProjectCommitHistory>;
  previewProjectFile(input: PreviewProjectFileInput): Promise<ProjectFilePreview>;
  startProjectTerminal(input: StartProjectTerminalInput): Promise<ProjectTerminalSession>;
  writeProjectTerminal(input: WriteProjectTerminalInput): Promise<void>;
  pasteProjectTerminal(sessionId: string): Promise<void>;
  resizeProjectTerminal(input: ResizeProjectTerminalInput): Promise<void>;
  stopProjectTerminal(sessionId: string): Promise<void>;
  detachProjectTerminal(sessionId: string): Promise<void>;
  onTerminalEvent(listener: (event: ProjectTerminalEvent) => void): () => void;
}

export type CtxStatus = "uninitialized" | "empty" | "clean" | "needs_attention";

export interface OpenCodeModelRef {
  providerId: string;
  modelId: string;
}

export interface OpenCodeModelOption extends OpenCodeModelRef {
  providerName: string;
  modelName: string;
  status: "alpha" | "beta" | "deprecated" | "active";
  variants: string[];
}

export interface OpenCodeModelCatalog {
  models: OpenCodeModelOption[];
  defaultModel: OpenCodeModelRef | null;
}
export type TaskStatus =
  | "context_review"
  | "ready_to_run"
  | "running"
  | "needs_permission"
  | "needs_input"
  | "needs_attention"
  | "checking"
  | "delivery_review"
  | "accepted"
  | "abandoned";
export type TaskFloorBand = "delivery" | "unblock" | "repair" | "running" | "queued";

export function taskFloorBand(status: TaskStatus): TaskFloorBand | null {
  switch (status) {
    case "delivery_review":
      return "delivery";
    case "needs_permission":
    case "needs_input":
      return "unblock";
    case "needs_attention":
    case "context_review":
      return "repair";
    case "running":
    case "checking":
      return "running";
    case "ready_to_run":
      return "queued";
    default:
      return null;
  }
}
export type CtxInitState = "not_needed" | "pending" | "initialized";
export type TaskAccessMode = "ask" | "auto" | "full";
export type TaskPlacement = "isolated" | "primary";
/** How a queued task's first run should be started. Missing on legacy tasks means manual. */
export type TaskStartMode = "manual" | "scheduled";

/** Human can change the responsible Agent before a task has started. */
export function canChangeTaskOwner(status: TaskStatus): boolean {
  return status === "ready_to_run";
}

/** Human can change task access between rounds; mid-turn and terminal states stay locked. */
export function canChangeTaskAccessMode(status: TaskStatus): boolean {
  return status === "context_review"
    || status === "ready_to_run"
    || status === "needs_attention"
    || status === "delivery_review";
}

/** Human can change the runtime/provider between turns, including before the first run. */
export function canChangeTaskRuntime(status: TaskStatus): boolean {
  return canChangeTaskAccessMode(status);
}

/** True only when a task has actually started at least once and may have persisted execution history. */
export function hasTaskStarted(task: { agentSnapshot?: unknown | null; conversation?: unknown | null }): boolean {
  return task.agentSnapshot !== null && task.agentSnapshot !== undefined || Boolean(task.conversation);
}

/** Human or agent can delete unstarted queued tasks on the board. */
export function canDeleteTask(task: { status: TaskStatus; agentSnapshot?: unknown | null }): boolean {
  return task.status === "ready_to_run" && (task.agentSnapshot === null || task.agentSnapshot === undefined);
}

export type AgentStatus = "active" | "archived";
export type AgentWorkspaceMode = "read_only" | "read_write";
export type AgentContinuityKind = "collaboration_preference" | "working_pattern" | "role_lesson";
export type AgentContinuityStatus = "candidate" | "retained" | "dismissed";

export interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  instructions: string;
  outputContract: string;
  icon: string;
  color: string;
  status: AgentStatus;
  workspaceMode: AgentWorkspaceMode;
  accessCeiling: TaskAccessMode;
  runtimeDefaults: RuntimeTarget | null;
  /** Whether learned collaboration continuity is injected and proposed for this Agent. Missing means true. */
  continuityEnabled?: boolean;
  /** Custom avatar; missing or null keeps the glyph+color default. Never contains image bytes. */
  avatar?: AgentAvatarRef | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSnapshot {
  agentId: string;
  name: string;
  instructions: string;
  outputContract: string;
  workspaceMode: AgentWorkspaceMode;
  accessCeiling: TaskAccessMode;
  continuity: Array<{
    id: string;
    kind: AgentContinuityKind;
    text: string;
  }>;
  continuityEnabled?: boolean;
  capturedAt: string;
}

export type RosterOwnerType = "agent" | "squad";

export interface RosterOwner {
  type: RosterOwnerType;
  id: string;
}

export function isRosterOwner(value: unknown): value is RosterOwner {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as { type?: unknown; id?: unknown };
  return (record.type === "agent" || record.type === "squad") && typeof record.id === "string" && record.id.trim() !== "";
}

export function taskRosterOwner(task: Pick<TaskRecord, "ownerAgentId" | "owner">): RosterOwner {
  return task.owner ?? { type: "agent", id: task.ownerAgentId };
}

export function rosterOwnersEqual(left: RosterOwner | null | undefined, right: RosterOwner | null | undefined): boolean {
  return Boolean(left && right && left.type === right.type && left.id === right.id);
}

export interface AgentPreferences {
  defaultAgentId: string;
  defaultOwner: RosterOwner;
}

export type AgentSquadStatus = "active" | "archived";
export type SquadProtocol = "leader_dispatch";

export interface AgentSquad {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  status: AgentSquadStatus;
  leaderAgentId: string;
  memberAgentIds: string[];
  protocol: SquadProtocol;
  createdAt: string;
  updatedAt: string;
}

export interface SquadSnapshot {
  squadId: string;
  name: string;
  leaderAgentId: string;
  members: Array<{
    agentId: string;
    name: string;
    workspaceMode: AgentWorkspaceMode;
  }>;
  protocol: SquadProtocol;
  capturedAt: string;
}

/** Ad-hoc teams are assembled on the fly by the lead Agent of an Agent-owned task; they never join the squad roster. */
export const AD_HOC_SQUAD_ID_PREFIX = "adhoc_";
export const AD_HOC_SQUAD_NAME = "Ad-hoc team";

export function isAdHocSquadId(squadId: string | null | undefined): boolean {
  return Boolean(squadId?.startsWith(AD_HOC_SQUAD_ID_PREFIX));
}

export interface SquadEditableFields {
  name: string;
  description: string;
  icon: string;
  color: string;
  leaderAgentId: string;
  memberAgentIds: string[];
}

export type CreateSquadInput = SquadEditableFields;

export interface UpdateSquadInput extends SquadEditableFields {
  id: string;
}

export type AssignmentStatus = "pending" | "running" | "completed" | "failed" | "stopped" | "stale";

export interface SquadAssignment {
  id: string;
  taskId: string;
  squadId: string;
  fromRunId: string;
  toAgentId: string;
  memberRunId: string | null;
  runtimeOverride?: RuntimeTarget | null;
  goal: string;
  successCriteria: string[];
  inputFingerprint: string;
  outputFingerprint: string | null;
  resultSummary: string | null;
  status: AssignmentStatus;
  createdAt: string;
  completedAt: string | null;
}

export interface AgentContinuityEntry {
  id: string;
  agentId: string;
  kind: AgentContinuityKind;
  text: string;
  sourceTaskId: string | null;
  sourceTaskTitle?: string | null;
  sourceRunId: string | null;
  status: AgentContinuityStatus;
  createdAt: string;
  decidedAt: string | null;
}

export interface CreateAgentContinuityInput {
  agentId: string;
  kind: AgentContinuityKind;
  text: string;
}

export interface UpdateAgentContinuityInput {
  id: string;
  text: string;
}

export interface AgentEditableFields {
  name: string;
  description: string;
  instructions: string;
  outputContract: string;
  icon: string;
  color: string;
  workspaceMode: AgentWorkspaceMode;
  accessCeiling: TaskAccessMode;
  runtimeDefaults: RuntimeTarget | null;
  continuityEnabled?: boolean;
}

export type CreateAgentInput = AgentEditableFields;

export interface UpdateAgentInput extends AgentEditableFields {
  id: string;
}

export interface SetAgentAvatarInput {
  agentId: string;
  mimeType: ImageAttachmentMimeType;
  data: Uint8Array;
}

export interface RuntimeSelection {
  mode: "inherit" | "override";
  target: RuntimeTarget | null;
}

export type ProjectKind = "inbox" | "repo";

export interface ProjectPreflight {
  repoId: string;
  repoRoot: string;
  name: string;
  kind?: ProjectKind;
  branch: string | null;
  head: string | null;
  hasCommit: boolean;
  dirty: boolean;
  dirtySummary: string[];
  ctxStatus: CtxStatus;
  ctxSummary: string;
  canCreateTask: boolean;
  canStartKickoff?: boolean;
  issue: string | null;
  checkedAt: string;
}

export function isInboxProject(project: { kind?: ProjectKind | null }): boolean {
  return project.kind === "inbox";
}

export interface ProjectSelectionResult {
  cancelled: boolean;
  project: ProjectPreflight | null;
  needsGitInit?: boolean;
  directoryPath?: string | null;
}

export interface CreateProjectInput {
  name: string;
  parentPath: string;
  initGit?: boolean;
}

export interface ChooseDirectoryOptions {
  title?: string;
  defaultPath?: string;
}

export interface ChooseDirectoryResult {
  cancelled: boolean;
  directoryPath: string | null;
}

export interface InitGitRepositoryInput {
  directoryPath: string;
}

export interface CreateInitialCommitInput {
  repoId: string;
}

export interface SavedProject extends ProjectPreflight {
  updatedAt: string;
  kind: ProjectKind;
  /** Project-level acceptance check command; empty string means none. */
  acceptCheck: string;
  /** Maximum runtime for the acceptance check. */
  acceptCheckTimeoutMs: number;
  managerFollowupMigrationNotice?: string;
  managerSupervisorMode?: ManagerSupervisorMode;
  managerSupervisorMaxConcurrent?: number;
  managerSupervisorTargetRunId?: string | null;
  /** Manual sidebar position among non-inbox projects; absent means "order by recency". */
  sidebarOrder?: number;
}

export type ManagerSupervisorMode = "off" | "review_and_continue";
export const MANAGER_SUPERVISOR_MODES = ["off", "review_and_continue"] as const;
export function isManagerSupervisorMode(value: unknown): value is ManagerSupervisorMode {
  return typeof value === "string" && (MANAGER_SUPERVISOR_MODES as readonly string[]).includes(value);
}

export type SupervisorActionClass = "delivery" | "attention" | "start" | "triage";
export const SUPERVISOR_ACTION_CLASSES = ["delivery", "attention", "start", "triage"] as const;
export function isSupervisorActionClass(value: unknown): value is SupervisorActionClass {
  return typeof value === "string" && (SUPERVISOR_ACTION_CLASSES as readonly string[]).includes(value);
}

export interface UpdateProjectSupervisorModeInput {
  repoId: string;
  mode: ManagerSupervisorMode;
  maxConcurrent?: number;
  targetRunId?: string | null;
}

export interface UpdateProjectAcceptCheckInput {
  repoId: string;
  acceptCheck: string;
  acceptCheckTimeoutMs: number;
}

export interface TaskConversationState {
  sessionId: string;
  runtimeId: string;
  briefingHash: string;
  updatedAt: string;
  /** Full runtime target of the persisted session; needed to resume Codex (profileId) when switching. */
  target?: RuntimeTarget;
}

export const FOLLOWUP_SOURCES = [
  "initial",
  "followup",
  "squad-assignment",
  "direct-mention",
  "pair-question",
  "manager-intervention",
  "manager-supervisor",
] as const;
export type FollowupSource = (typeof FOLLOWUP_SOURCES)[number];
export function isFollowupSource(value: unknown): value is FollowupSource {
  return typeof value === "string" && (FOLLOWUP_SOURCES as readonly string[]).includes(value);
}

export interface TaskConversationOutboxMessage {
  id: string;
  message: string;
  source?: FollowupSource;
  reason?: string;
}

/**
 * A single follow-up message parked for delayed delivery. Unlike the task-level
 * `scheduledAt` (a one-shot scheduled first run of the whole task), this only
 * defers when one already-composed message lands in the conversation.
 */
export interface TaskScheduledFollowup {
  id: string;
  message: string;
  /** ISO timestamp when the message is delivered as a normal follow-up send. */
  deliverAt: string;
  createdAt: string;
  /** Image payloads are parked in the run event store until delivery. */
  attachments?: ImageAttachmentMetadata[];
}

export const TASK_LABELS = ["feat", "bug", "idea", "docs", "chore"] as const;
export type TaskLabel = (typeof TASK_LABELS)[number];

export function isTaskLabel(value: unknown): value is TaskLabel {
  return typeof value === "string" && (TASK_LABELS as readonly string[]).includes(value);
}

export interface TaskRecord {
  id: string;
  repoId: string;
  title: string;
  label?: TaskLabel;
  /** First user message, editable until the task starts. Legacy tasks fall back to title. */
  initialMessage?: string;
  checkCommand: string;
  runtimeTarget?: RuntimeTarget;
  runtimeSelection: RuntimeSelection;
  /** Legacy state read during the schema-one migration. */
  model?: OpenCodeModelRef | null;
  accessMode?: TaskAccessMode;
  ownerAgentId: string;
  owner?: RosterOwner;
  agentSnapshot: AgentSnapshot | null;
  squadSnapshot?: SquadSnapshot | null;
  handedOffToTaskId?: string | null;
  handedOffFromTaskId?: string | null;
  status: TaskStatus;
  ctxInit: CtxInitState;
  branchName: string;
  baseHead: string;
  worktreePath: string;
  placement?: TaskPlacement;
  createdAt: string;
  updatedAt: string;
  /** When the task last entered its current floor band. Legacy tasks fall back to updatedAt. */
  statusChangedAt?: string;
  /** ISO timestamp when the task was pinned to the top of the sidebar; absent or null means not pinned. */
  pinnedAt?: string | null;
  /** Queued task start policy. Legacy records without this field are manual. */
  startMode?: TaskStartMode;
  /** ISO timestamp for a one-shot scheduled first run. */
  scheduledAt?: string;
  issue: string | null;
  conversation?: TaskConversationState | null;
  conversationOutbox?: TaskConversationOutboxMessage[];
  /** Last observed task-vs-baseHead diff counts; used after the worktree is gone. */
  diffLedger?: TaskDiffLedger | null;
  /** Queued todo image attachments parked in main so the first run still sends them after a reload. */
  pendingInitialAttachments?: ImageAttachmentMetadata[];
  /** Follow-up messages waiting for their delivery time; each sends as a normal follow-up. */
  scheduledFollowups?: TaskScheduledFollowup[];
}

export interface TrayPreviewTask {
  id: string;
  title: string;
  status: TaskStatus;
  updatedAt: string;
  /** Display name of the project (repo) this task belongs to. */
  projectName: string;
}

export interface TrayHistoryWindow {
  /** Keep this first visible record while reading. */
  fromId?: string;
  /** Include another page preceding this record. */
  beforeId?: string;
}

export interface TrayPreviewMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  tool?: { name: string; status: string; title: string | null; detail: string | null };
}

/** A task reminder surfaced by the tray bell. */
export interface TrayNotification {
  id: string;
  title: string;
  detail: string;
  tone: "info" | "warning" | "danger";
  taskId: string | null;
}

/** Which tray selector band is being shown; running falls back to todo, then done. */
export type TrayPreviewTier = "running" | "todo" | "done";

/** The owner mark shown beside assistant bubbles in the tray preview. */
export interface TrayPreviewAgent {
  name: string;
  /** Store the glyph name; missing or null keeps the glyph+color default. */
  icon: string;
  color: string;
  /** Custom avatar; null keeps the glyph+color default. Never contains image bytes. */
  avatar: AgentAvatarRef | null;
}

export interface TrayPreview {
  /** Selector candidates for the active tier, newest first. Empty when there are no project tasks. */
  tasks: TrayPreviewTask[];
  /** The selected task whose chat is rendered below; null when there are no project tasks. */
  task: TrayPreviewTask | null;
  /** The active tier; null when there are no project tasks. */
  tier: TrayPreviewTier | null;
  messages: TrayPreviewMessage[];
  hasEarlierMessages?: boolean;
  /** Waiting task reminders, ordered with the newest task first. */
  notifications: TrayNotification[];
  live: boolean;
  /** Owner mark for the selected task, used to badge assistant bubbles. */
  agent: TrayPreviewAgent | null;
}

export type TaskDiffLedgerSource = "inspect" | "accept" | "abandon";

export interface TaskDiffLedgerFile {
  path: string;
  originalPath?: string;
  status: FileTreeStatus;
  additions: number;
  deletions: number;
  /** Content-addressed compressed preview, stored outside the hot desktop state. */
  previewHash?: string;
}

export interface TaskDiffLedger {
  baseHead: string;
  tipHead: string | null;
  capturedAt: string;
  source: TaskDiffLedgerSource;
  changed: number;
  untracked: number;
  additions: number;
  deletions: number;
  /** True when the worktree held uncommitted changes at capture; false when the diff was already committed. */
  dirty?: boolean;
  files?: TaskDiffLedgerFile[];
}

export function applyTaskStatus(
  task: TaskRecord,
  status: TaskStatus,
  now: string,
  issue: string | null = null,
): TaskRecord {
  const sameBand = taskFloorBand(task.status) === taskFloorBand(status);
  return {
    ...task,
    status,
    issue,
    updatedAt: now,
    statusChangedAt: sameBand ? (task.statusChangedAt ?? now) : now,
  };
}

export function taskOccupiesPrimaryCheckout(task: {
  placement?: TaskPlacement;
  status: TaskStatus;
}): boolean {
  return task.placement === "primary" && task.status !== "accepted" && task.status !== "abandoned";
}

export interface CreateTaskInput {
  repoId: string;
  title: string;
  checkCommand?: string;
  runtimeTarget?: RuntimeTarget;
  accessMode?: TaskAccessMode;
  ownerAgentId?: string;
  owner?: RosterOwner;
  placement?: TaskPlacement;
  startMode?: TaskStartMode;
  scheduledAt?: string;
}

export interface SetTaskTitleInput {
  taskId: string;
  title: string;
  label?: TaskLabel;
}

export interface SetTaskPinnedInput {
  taskId: string;
  pinned: boolean;
}

export interface SetTaskInitialMessageInput {
  taskId: string;
  initialMessage: string;
}

export interface UpdateTaskScheduleInput {
  taskId: string;
  startMode: TaskStartMode;
  scheduledAt?: string;
}

export interface UpdateTaskOwnerInput {
  taskId: string;
  owner: RosterOwner;
}

export interface UpdateTaskRuntimeTargetInput {
  taskId: string;
  runtimeTarget: RuntimeTarget;
}

export interface UpdateTaskRuntimeSelectionInput {
  taskId: string;
  runtimeSelection: RuntimeSelection;
}

export interface UpdateTaskAccessModeInput {
  taskId: string;
  accessMode: TaskAccessMode;
}

export type AgentRunStatus = "pending" | "starting" | "running" | "needs_permission" | "needs_input" | "idle" | "checking" | "completed" | "failed" | "stopped" | "stale" | "needs_attention";

/** A live session can remain open while waiting for delivery review; that is not an executing Agent run. */
export function isAgentRunInProgress(status: AgentRunStatus): boolean {
  return ["pending", "starting", "running", "needs_permission", "needs_input", "checking"].includes(status);
}

/** Agent is executing. Permission, input, and idle delivery waits are not busy. */
export function isAgentRunBusy(status: AgentRunStatus): boolean {
  return status === "starting" || status === "running" || status === "checking";
}

export type AgentRunLane = "main" | "side" | "member" | "direct" | "pair";

/** Structured @mention of a roster Agent on a task message. */
export interface AgentMention {
  agentId: string;
  name: string;
  /** Omitted uses the Agent default; supplied applies to this direct conversation. */
  runtimeOverride?: RuntimeTarget | null;
}

export interface AgentRun {
  id: string;
  taskId: string;
  attempt: number;
  lane: AgentRunLane;
  agent: AgentSnapshot;
  runtimeTarget: RuntimeTarget;
  effectiveAccessMode: TaskAccessMode;
  status: AgentRunStatus;
  sessionId: string | null;
  baseHead: string;
  inputFingerprint: string;
  outputFingerprint: string | null;
  inputArtifactIds: string[];
  outputArtifactIds: string[];
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
  issue: string | null;
  /** When ctx handed the latest turn to the runtime; not provider receipt or model compute time. */
  promptStartedAt?: string;
  /** Accumulated busy execution time. Missing on legacy records. */
  activeMs?: number;
  /** Start of the current busy segment; null when not busy. Missing on legacy records. */
  busyStartedAt?: string | null;
  /** Display label of who invited a direct-lane run (owner name); absent means the user. Missing on legacy records. */
  invitedBy?: string | null;
}

/** Slim duration projection for the task floor. No AgentSnapshot or prompt payload. */
export interface FloorRun {
  id: string;
  taskId: string;
  lane: AgentRunLane;
  status: AgentRunStatus;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
  activeMs?: number;
  busyStartedAt?: string | null;
}

export function toFloorRun(run: FloorRun): FloorRun {
  const floor: FloorRun = {
    id: run.id,
    taskId: run.taskId,
    lane: run.lane,
    status: run.status,
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    completedAt: run.completedAt,
  };
  if (run.activeMs !== undefined) floor.activeMs = run.activeMs;
  if (run.busyStartedAt !== undefined) floor.busyStartedAt = run.busyStartedAt;
  return floor;
}

/** Read-only projection of a run's session occupancy and on-disk conversation file. */
export interface AgentRunConversationInsight {
  runId: string;
  usedTokens: number | null;
  windowTokens: number | null;
  conversationPath: string | null;
  eventsPath: string;
}

/** Process-local presence of an Agent session. Not persisted; never infer this from AgentRun.status. */
export interface LiveAgentSession {
  taskId: string;
  runId: string;
  lane: AgentRunLane;
}

export interface LiveSessionSnapshot {
  revision: number;
  sessions: LiveAgentSession[];
}

export function hasLiveMainSession(sessions: readonly LiveAgentSession[], taskId: string): boolean {
  return sessions.some((session) => session.taskId === taskId && session.lane === "main");
}

export function hasLiveSideSession(sessions: readonly LiveAgentSession[], taskId: string): boolean {
  return sessions.some((session) => session.taskId === taskId && session.lane === "side");
}

export function hasLiveRun(sessions: readonly LiveAgentSession[], runId: string): boolean {
  return sessions.some((session) => session.runId === runId);
}

export interface HandoffFinding {
  severity: "info" | "warning" | "blocking";
  summary: string;
  evidence: string;
}

export interface HandoffArtifact {
  id: string;
  taskId: string;
  fromRunId: string | null;
  toAgentId: string | null;
  goal: string;
  successCriteria: string[];
  /** Handoff brief or discussion transcript fallback from the previous Agent session; null when unavailable. */
  summaryDocument: string | null;
  baseHead: string;
  repositoryHead: string | null;
  worktreeFingerprint: string;
  ctxBriefingHash: string;
  changedFiles: ChangedFileSummary[];
  checkResultIds: string[];
  impactedClaimIds: string[];
  findings: HandoffFinding[];
  unresolved: string[];
  /** Bounded exact diff supplied to independent review; never reconstructed from model prose. */
  exactDiff: string;
  createdAt: string;
}

export interface StartPairWatchInput {
  taskId: string;
  agentId: string;
  message?: string;
  runtimeOverride?: RuntimeTarget;
}

export interface StartSideChatInput {
  taskId: string;
  agentId: string;
  message: string;
  runtimeOverride?: RuntimeTarget;
}

export interface ResumeSideChatInput {
  runId: string;
  message: string;
}

export interface CreateHandoffTaskInput {
  taskId: string;
  agentId: string;
  note: string;
  runtimeTarget: RuntimeTarget;
}

export type HandoffProgressPhase = "preparing" | "summarizing" | "capturing" | "copying" | "starting" | "completed" | "failed";

export interface RunEventRecord {
  id: string;
  /** Stable task-wide order. Missing only on records written by older app versions. */
  sequence?: number | undefined;
  runId: string;
  taskId: string;
  kind: "status" | "task-renamed" | "task-deleted" | "text" | "tool" | "image" | "text-preview" | "followup" | "permission" | "permission-replied" | "question" | "question-replied" | "side-chat-summary" | "side-review-report" | "error" | "terminal";
  payload: Record<string, unknown>;
  createdAt: string;
}

export type WorkflowEvent =
  | { kind: "agent-run"; taskId: string; agentRun: AgentRun }
  | { kind: "handoff"; taskId: string; handoff: HandoffArtifact }
  | { kind: "handoff-progress"; taskId: string; phase: HandoffProgressPhase; message: string }
  | { kind: "squad-assignment"; taskId: string; assignment: SquadAssignment };

export interface CtxInitPreviewFile {
  path: string;
  kind: "file" | "directory";
  bytes: number;
  preview: string | null;
}

export interface CtxInitPreview {
  taskId: string;
  worktreePath: string;
  required: boolean;
  files: CtxInitPreviewFile[];
}

export type SourceKind =
  | "agent_rules"
  | "assistant_rules"
  | "adr"
  | "rfc"
  | "architecture"
  | "design_doc"
  | "project_manifest"
  | "architecture_code"
  | "readme"
  | "contributing"
  | "kickoff_meeting"
  | "user_selected";

export interface SourceInventoryItem {
  path: string;
  kind: SourceKind;
  reason: string;
  bytes: number;
  lineCount: number;
  sha256: string;
  excerpt: string;
  excerptTruncated: boolean;
}

export interface SourceInventory {
  repoId: string;
  taskId: string | null;
  worktreePath: string;
  inventoryHash: string;
  previewToken: string;
  overview?: ProjectOverview;
  sources: SourceInventoryItem[];
}

export interface GenerateCandidatesInput {
  taskId: string;
  inventoryHash: string;
  previewToken: string;
}

export interface ProjectOverview {
  entries: string[];
  sourceCount: number;
  excerptChars: number;
  limits: {
    maxSources: number;
    maxExcerptCharsPerSource: number;
    maxQuestions: number;
  };
}

export interface MemoryInterviewQuestion {
  id: string;
  topicId: string;
  question: string;
  why: string;
  kind: "topic" | "follow_up";
}

export interface MemoryInterviewOutlineItem {
  id: string;
  title: string;
  uncertainty: string;
  why: string;
}

export interface MemoryInterviewTurn extends MemoryInterviewQuestion {
  answer: string | null;
}

export interface MemoryInterview {
  repoId: string;
  taskId: string | null;
  inventoryHash: string;
  previewToken: string;
  overview: ProjectOverview;
  opening: string;
  outline: MemoryInterviewOutlineItem[];
  turns: MemoryInterviewTurn[];
  status: "asking" | "ready_to_synthesize";
  maxTurns: number;
}

export interface StartMemoryInterviewInput extends GenerateCandidatesInput {
  runtimeTarget?: RuntimeTarget;
  locale?: string;
}

export interface MemoryInterviewAnswer {
  questionId: string;
  answer: string;
}

export interface AnswerMemoryInterviewInput extends GenerateCandidatesInput, MemoryInterviewAnswer {}

export interface CompleteMemoryInterviewInput extends GenerateCandidatesInput {
}

export interface ProjectMemoryInput {
  repoId: string;
  inventoryHash: string;
  previewToken: string;
}

export interface StartProjectMemoryInterviewInput extends ProjectMemoryInput {
  runtimeTarget?: RuntimeTarget;
  locale?: string;
}

export interface AnswerProjectMemoryInterviewInput extends ProjectMemoryInput, MemoryInterviewAnswer {}

export interface CompleteProjectMemoryInterviewInput extends ProjectMemoryInput {}

export type CandidateDecision = "pending" | "protected" | "task_only" | "ignored";

export interface CandidateEvidence {
  path: string;
  lineStart: number;
  lineEnd: number;
  quote: string;
  fileSha256: string;
}

export interface CandidateDraft {
  claim: string;
  why?: string;
  risk: string;
  type?: "decision" | "constraint" | "architecture_fact";
  policy?: "advisory" | "blocking";
  evidence: CandidateEvidence;
}

export interface CandidateRecord extends CandidateDraft {
  id: string;
  repoId: string;
  taskId: string | null;
  inventoryHash: string;
  inventorySources: Array<{ path: string; sha256: string }>;
  decision: CandidateDecision;
  origin: RuntimeId | "imported";
  acceptedClaimId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateGenerationResult {
  repoId: string;
  taskId: string | null;
  sourceCount: number;
  candidates: CandidateRecord[];
  rejected: Array<{ claim: string | null; issue: string }>;
}

export interface BriefingAcceptedClaim {
  id: string;
  claim: string;
  why: string | null;
  policy: "advisory" | "blocking";
  anchors: Array<{
    path: string;
    lineStart: number | null;
    lineEnd: number | null;
    quote: string | null;
  }>;
}

export interface TaskBriefing {
  taskId: string;
  title: string;
  worktreePath: string;
  acceptedClaims: BriefingAcceptedClaim[];
  taskOnlyCandidates: CandidateRecord[];
  prompt: string;
  createdAt: string;
}

export type PermissionReply = "once" | "reject";

export interface TaskPermissionRequest {
  requestId: string;
  sessionId: string;
  action: string;
  resources: string[];
  metadata: Record<string, unknown>;
}

export interface TaskQuestionOption {
  label: string;
  description: string;
}

export interface TaskQuestion {
  id: string;
  header: string;
  question: string;
  options: TaskQuestionOption[];
  multiple?: boolean;
  custom?: boolean;
  isOther?: boolean;
  isSecret?: boolean;
}

export interface TaskQuestionRequest {
  requestId: string;
  sessionId: string;
  questions: TaskQuestion[];
  protocol?: "legacy" | "v2";
}

/**
 * Extract question preview text (question text first, falling back to header).
 */
export function taskQuestionText(
  input: TaskQuestionRequest | TaskQuestion | readonly TaskQuestion[] | null | undefined,
): string | null {
  if (!input) return null;
  const item = Array.isArray(input)
    ? input[0]
    : "questions" in input && Array.isArray(input.questions)
      ? input.questions[0]
      : (input as TaskQuestion);
  if (!item) return null;
  const question = typeof item.question === "string" ? item.question.trim() : "";
  if (question) return question;
  const header = typeof item.header === "string" ? item.header.trim() : "";
  return header || null;
}

export interface TaskRunEventIdentity {
  taskId: string;
  runId?: string;
  agentId?: string;
  /** Identity shared by the persisted record and its live IPC notification. */
  recordId?: string;
  sequence?: number | undefined;
  occurredAt?: string;
  lane?: AgentRunLane;
}

export type TaskRunEvent = TaskRunEventIdentity & (
  | { kind: "status"; status: TaskStatus; message: string }
  | { kind: "task-renamed"; title: string; label?: TaskLabel }
  | { kind: "task-deleted" }
  | { kind: "text"; sessionId: string; text: string; delta?: string | undefined }
  | { kind: "image"; attachment: ImageAttachmentMetadata; caption: string | null }
  | { kind: "text-preview"; name: string; content: string; caption: string | null; truncated: boolean }
  | {
      kind: "tool";
      sessionId: string;
      tool: string;
      status: string;
      title: string | null;
      callId?: string | null;
      detail?: string | null;
      abortScope?: "tool" | "turn";
    }
  | {
      kind: "followup";
      messageId: string;
      message: string;
      attachments?: ImageAttachmentMetadata[];
      status: "queued" | "sent" | "cancelled";
      source?: FollowupSource;
      reason?: string;
      mentions?: AgentMention[];
      pairAgentName?: string;
    }
  | { kind: "permission"; request: TaskPermissionRequest }
  | { kind: "permission-replied"; sessionId: string; requestId: string; reply: string }
  | { kind: "question"; request: TaskQuestionRequest }
  | { kind: "question-replied"; sessionId: string; requestId: string; answers: Record<string, string[]>; rejected?: boolean }
  | { kind: "side-chat-summary"; summary: string }
  /** Retained so existing persisted side-review transcripts remain readable. */
  | { kind: "side-review-report"; report: string }
  | { kind: "idle"; sessionId: string }
  | { kind: "delivery-review"; review: DeliveryReview }
  | { kind: "error"; sessionId: string | null; message: string; runtimeError?: RuntimeError }
);

export interface TaskRunResult {
  task: TaskRecord;
  sessionId: string;
  runId?: string;
  agentId?: string;
}

export interface TaskRunInput {
  taskId: string;
  attachments?: ImageAttachmentInput[];
}

export interface AbortToolCallInput {
  taskId: string;
  runId?: string | undefined;
  callId?: string | undefined;
  sessionId?: string | undefined;
}

export interface SetTaskPendingInitialAttachmentsInput {
  taskId: string;
  attachments: ImageAttachmentInput[];
}

export interface TaskFollowupInput {
  taskId: string;
  message: string;
  attachments?: ImageAttachmentInput[];
  /** Internal delivery source. User IPC never sets this. */
  source?: FollowupSource;
  /** Optional Manager reason; user IPC never sets this. */
  reason?: string;
  /** Structured @mentions from the composer: start/resume a read-only direct run per Agent instead of messaging the owner. */
  mentions?: AgentMention[];
  /** Card follow-up: send into the live or ended direct run with this id. */
  runId?: string;
  /** Send an already queued follow-up as an interruption of the active turn. */
  messageId?: string;
  interrupt?: boolean;
  /** Remove an already queued follow-up without ever sending it. */
  discard?: boolean;
  /**
   * ISO timestamp for delayed delivery of this one message. The message is parked
   * on the task record and delivered as a normal follow-up send at that time;
   * it does NOT schedule the task itself (see scheduledAt / task scheduling).
   */
  deliverAt?: string;
}

export interface ManagerDeskSendInput {
  entrustment?: ManagerEntrustmentScope;
  repoId: string;
  message: string;
  attachments?: ImageAttachmentInput[];
  runtimeTarget?: RuntimeTarget;
  /** Continue a specific desk conversation (run id) instead of the live one; a fresh run is created when omitted. */
  runId?: string;
  /** Release any idle live desk session and start a fresh Manager run with the current roster profile. */
  newSession?: boolean;
  /** Send an already queued desk follow-up as an interruption of the active turn. */
  messageId?: string;
  interrupt?: boolean;
  /** Remove an already queued desk follow-up without ever sending it. */
  discard?: boolean;
  source?: FollowupSource;
  actionClass?: SupervisorActionClass;
  /** Main-process only. Never accepted from renderer. */
  followupPolicy?: FollowupPolicy;
}

export interface TaskPermissionResponseInput {
  taskId: string;
  runId: string;
  sessionId: string;
  requestId: string;
  reply: PermissionReply;
}

export interface TaskQuestionResponseInput {
  taskId: string;
  runId: string;
  sessionId: string;
  requestId: string;
  answers: Record<string, string[]>;
  reject?: boolean;
}

export type ProvisionalDecision = "deliver" | "send_back" | "unsure";

export interface CheckResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  startedAt: string;
  completedAt: string;
  timedOut: boolean;
  /** True when the user stopped the in-flight acceptance check. Missing on stored results. */
  stopped?: boolean;
  /** False until Accept delivery runs the command. Missing means a stored already-run result. */
  ran?: boolean;
  /** True when the human skipped the acceptance check and accepted delivery anyway. */
  skipped?: boolean;
  /** UTF-8 size of the on-disk interleaved check log sidecar. */
  logBytes?: number;
  /** Line count of the on-disk interleaved check log sidecar. */
  logLines?: number;
}

export type DeliveryCheckEvent =
  | { taskId: string; kind: "started"; command: string; timeoutMs: number }
  | { taskId: string; kind: "output"; stream: "stdout" | "stderr"; text: string };

export interface ChangedFileSummary {
  path: string;
  status: string;
  tracked: boolean;
  binary: boolean;
  bytes: number | null;
  large: boolean;
}

export interface DeliveryImpactCard {
  claimId: string;
  policy: "advisory" | "blocking";
  claim: string | null;
  why: string | null;
  causes: Array<{ reason: string; anchor: string | null; via: string | null }>;
}

export interface CtxDiagnosticCard {
  level: "error" | "warning";
  code: string;
  message: string;
  claimId: string | null;
  filePath: string | null;
}

export interface DeliveryReview {
  id: string;
  taskId: string;
  baseHead: string;
  worktreePath: string;
  check: CheckResult;
  changedFiles: ChangedFileSummary[];
  diffStat: string;
  diffText: string;
  impacts: DeliveryImpactCard[];
  ctxDiagnostics: CtxDiagnosticCard[];
  worktreeFingerprint: string;
  /** Absent on older reviews, which require an explicit refresh after Git state changes. */
  contentFingerprint?: string;
  snapshotStable: boolean;
  resolutions: DeliveryResolution[];
  provisionalDecision: ProvisionalDecision | null;
  canAccept: boolean;
  acceptBlockers: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryResolution {
  id: string;
  claimId: string;
  resolvedAt: string;
  before: DeliveryImpactCard;
  afterImpacts: DeliveryImpactCard[];
}

export interface VerifyImpactedClaimInput {
  taskId: string;
  claimId: string;
}

export interface DeliveryReceipt {
  id: string;
  taskId: string;
  acceptedAt: string;
  baseHead: string;
  worktreePath: string;
  checkCommand: string;
  checkExitCode: number;
  /** True when the acceptance check was skipped and delivery accepted anyway. */
  checkSkipped?: boolean;
  /** True when the merge step was skipped and delivery accepted without merging. */
  mergeSkipped?: boolean;
  changedFiles: ChangedFileSummary[];
  impacts: DeliveryImpactCard[];
  ctxDiagnostics: CtxDiagnosticCard[];
  worktreeFingerprint: string;
  reviewId: string;
  resolutions: DeliveryResolution[];
  provisionalDecision: ProvisionalDecision | null;
  finalDecision: "accepted";
}

export type ContextClaimType = "decision" | "constraint" | "architecture_fact";
export type ContextClaimLifecycle = "active" | "superseded" | "revoked";
export type ContextClaimPolicy = "blocking" | "advisory";
export type ContextEdgeType =
  | "depends_on"
  | "derived_from"
  | "supersedes"
  | "implements"
  | "constrains"
  | "relates_to"
  | "contradicts";

export interface ContextAnchorDraft {
  path: string;
  watch: "none" | "file" | "lines";
  lineStart: number | null;
  lineEnd: number | null;
  note: string | null;
}

export interface ContextEdgeDraft {
  type: ContextEdgeType;
  target: string;
  note: string | null;
}

export interface ContextClaimDraft {
  id: string;
  type: ContextClaimType;
  lifecycle: ContextClaimLifecycle;
  policy: ContextClaimPolicy;
  claim: string;
  why: string | null;
  owner: string | null;
  anchors: ContextAnchorDraft[];
  edges: ContextEdgeDraft[];
  tags: string[];
}

export interface ContextImpactCause {
  reason: string;
  anchor: string | null;
  via: string | null;
}

export interface ContextGraphNode extends ContextClaimDraft {
  health: "clean" | "impacted" | "invalid" | "inactive";
  causes: ContextImpactCause[];
  filePath: string;
  fileHash: string;
}

export interface ContextGraphEdge extends ContextEdgeDraft {
  source: string;
}

export interface ProjectContextSnapshot {
  repoId: string;
  repoRoot: string;
  status: CtxStatus;
  summary: string;
  nodes: ContextGraphNode[];
  edges: ContextGraphEdge[];
  diagnostics: CtxDiagnosticCard[];
  counts: {
    total: number;
    active: number;
    impacted: number;
    blockingImpacted: number;
  };
  loadedAt: string;
}

export interface SaveProjectClaimInput {
  repoId: string;
  previousId: string | null;
  expectedFileHash: string | null;
  claim: ContextClaimDraft;
}

export interface DeleteProjectClaimInput {
  repoId: string;
  claimId: string;
  expectedFileHash: string;
}

export interface VerifyProjectClaimInput {
  repoId: string;
  claimId: string;
}

export type ProjectWorktreeKind = "primary" | "active" | "merged" | "stale" | "prunable";

export interface ProjectWorktree {
  path: string;
  head: string | null;
  branch: string | null;
  kind: ProjectWorktreeKind;
  reason: string;
  locked: boolean;
  dirty: boolean;
  taskId: string | null;
  taskTitle: string | null;
  taskStatus: TaskStatus | null;
  behindCount: number;
  aheadCount: number;
  sizeBytes: number | null;
  canRemove: boolean;
}

export interface ProjectWorktreeSnapshot {
  repoId: string;
  repoRoot: string;
  worktrees: ProjectWorktree[];
  removableCount: number;
  removableSizeBytes: number;
  loadedAt: string;
}

export interface RemoveProjectWorktreeInput {
  repoId: string;
  worktreePath: string;
  force?: boolean;
}

export interface ListProjectFileTreeInput {
  repoId: string;
  taskId?: string | null;
  view?: "changes" | "all";
}

export interface ListCommitHistoryInput {
  repoId: string;
  taskId?: string | null;
  limit?: number;
}

export interface GitCommitRecord {
  hash: string;
  shortHash: string;
  authorName: string;
  authorEmail: string;
  committedAt: string;
  subject: string;
  body: string;
  stat?: string;
  filesChanged?: number;
  insertions?: number;
  deletions?: number;
}

export interface ProjectCommitHistory {
  repoId: string;
  taskId: string | null;
  branch: string | null;
  head: string | null;
  commits: GitCommitRecord[];
  truncated: boolean;
}

export interface PreviewProjectFileInput {
  repoId: string;
  taskId?: string | null;
  path: string;
}

export type FileTreeStatus = "clean" | "modified" | "added" | "deleted" | "untracked" | "conflict" | "renamed";

export interface FileTreeNode {
  name: string;
  path: string;
  kind: "file" | "directory";
  status: FileTreeStatus;
  additions: number | null;
  deletions: number | null;
  children?: FileTreeNode[];
}

export interface ProjectFileTree {
  repoId: string;
  cwd: string;
  rootName: string;
  truncated: boolean;
  entries: FileTreeNode[];
  stats: {
    files: number;
    changed: number;
    additions: number;
    deletions: number;
  };
  view?: "changes" | "all";
  dirty?: boolean;
  frozen?: boolean;
  note?: string | null;
}

export interface WorktreeDiffSummary {
  repoId: string;
  cwd: string;
  changed: number;
  untracked: number;
  additions: number;
  deletions: number;
  /** True when the worktree holds uncommitted changes (a dirty diff); false means the shown diff is already committed. */
  dirty: boolean;
  frozen?: boolean;
  capturedAt?: string | null;
  baseHead?: string | null;
  tipHead?: string | null;
  files?: TaskDiffLedgerFile[];
}

export type FilePreviewKind = "text" | "image" | "binary";

export interface ProjectFilePreview {
  repoId: string;
  path: string;
  name: string;
  status: FileTreeStatus;
  kind: FilePreviewKind;
  bytes: number | null;
  truncated: boolean;
  content: string | null;
  original: string | null;
  additions: number | null;
  deletions: number | null;
  mimeType: string | null;
  image: Uint8Array | null;
}

export interface StartProjectTerminalInput {
  repoId: string;
  taskId?: string | null;
  cols?: number;
  rows?: number;
}

export interface ProjectTerminalSession {
  sessionId: string;
  cwd: string;
  shell: string;
  /** Bounded recent PTY output for restoring the single terminal view. */
  output: string;
  sequence: number;
  exitCode?: number;
}

export interface WriteProjectTerminalInput {
  sessionId: string;
  data: string;
}

export interface ResizeProjectTerminalInput {
  sessionId: string;
  cols: number;
  rows: number;
}

export type ProjectTerminalEvent =
  | { kind: "data"; sessionId: string; data: string; sequence: number }
  | { kind: "exit"; sessionId: string; exitCode: number | null; sequence: number }
  | { kind: "stopped"; sessionId: string; reason: string; sequence: number }
  | { kind: "stop-error"; sessionId: string; message: string; sequence: number };
