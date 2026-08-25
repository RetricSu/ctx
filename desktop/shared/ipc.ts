export const EXPECTED_OPENCODE_VERSION = "1.17.15";

export const DESKTOP_IPC = {
  inspectRuntime: "ctx-desktop:runtime:inspect",
  listRuntimeModels: "ctx-desktop:runtime:list-models",
  inspectSpeech: "ctx-desktop:speech:inspect",
  transcribeSpeech: "ctx-desktop:speech:transcribe",
  synthesizeSpeech: "ctx-desktop:speech:synthesize",
  chooseProject: "ctx-desktop:project:choose",
  listProjects: "ctx-desktop:project:list",
  refreshProject: "ctx-desktop:project:refresh",
  listTasks: "ctx-desktop:task:list",
  createTask: "ctx-desktop:task:create",
  updateTaskModel: "ctx-desktop:task:update-model",
  updateTaskAccessMode: "ctx-desktop:task:update-access-mode",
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
  stopTask: "ctx-desktop:task:stop",
  respondTaskPermission: "ctx-desktop:task:respond-permission",
  taskEvent: "ctx-desktop:task:event",
  runDeliveryReview: "ctx-desktop:delivery:run-review",
  verifyImpactedClaim: "ctx-desktop:delivery:verify-claim",
  acceptDelivery: "ctx-desktop:delivery:accept",
} as const;

export interface RuntimeInspection {
  installed: boolean;
  compatible: boolean;
  expectedVersion: string;
  binaryPath: string | null;
  version: string | null;
  issue: string | null;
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

export interface DesktopApi {
  inspectRuntime(): Promise<RuntimeInspection>;
  listRuntimeModels(repoId: string): Promise<OpenCodeModelCatalog>;
  inspectSpeech(): Promise<SpeechInspection>;
  transcribeSpeech(input: TranscribeSpeechInput): Promise<SpeechTranscription>;
  synthesizeSpeech(input: SynthesizeSpeechInput): Promise<SpeechSynthesis>;
  chooseProject(): Promise<ProjectSelectionResult>;
  listProjects(): Promise<SavedProject[]>;
  refreshProject(repoId: string): Promise<ProjectPreflight>;
  listTasks(): Promise<TaskRecord[]>;
  createTask(input: CreateTaskInput): Promise<TaskRecord>;
  updateTaskModel(input: UpdateTaskModelInput): Promise<TaskRecord>;
  updateTaskAccessMode(input: UpdateTaskAccessModeInput): Promise<TaskRecord>;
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
  runTask(taskId: string): Promise<TaskRunResult>;
  sendTaskFollowup(input: TaskFollowupInput): Promise<void>;
  stopTask(taskId: string): Promise<TaskRecord>;
  respondTaskPermission(input: TaskPermissionResponseInput): Promise<boolean>;
  onTaskEvent(listener: (event: TaskRunEvent) => void): () => void;
  runDeliveryReview(taskId: string): Promise<DeliveryReview>;
  verifyImpactedClaim(input: VerifyImpactedClaimInput): Promise<DeliveryReview>;
  acceptDelivery(taskId: string): Promise<DeliveryReceipt>;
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
}
export type TaskStatus =
  | "context_review"
  | "ready_to_run"
  | "running"
  | "needs_permission"
  | "needs_attention"
  | "checking"
  | "delivery_review"
  | "accepted"
  | "abandoned";
export type CtxInitState = "not_needed" | "pending" | "initialized";
export type TaskAccessMode = "ask" | "auto" | "full";

export interface ProjectPreflight {
  repoId: string;
  repoRoot: string;
  name: string;
  branch: string | null;
  head: string | null;
  hasCommit: boolean;
  dirty: boolean;
  dirtySummary: string[];
  ctxStatus: CtxStatus;
  ctxSummary: string;
  canCreateTask: boolean;
  issue: string | null;
  checkedAt: string;
}

export interface ProjectSelectionResult {
  cancelled: boolean;
  project: ProjectPreflight | null;
}

export interface SavedProject extends ProjectPreflight {
  updatedAt: string;
}

export interface TaskRecord {
  id: string;
  repoId: string;
  title: string;
  checkCommand: string;
  model?: OpenCodeModelRef | null;
  accessMode?: TaskAccessMode;
  status: TaskStatus;
  ctxInit: CtxInitState;
  branchName: string;
  baseHead: string;
  worktreePath: string;
  createdAt: string;
  updatedAt: string;
  issue: string | null;
}

export interface CreateTaskInput {
  repoId: string;
  title: string;
  checkCommand?: string;
  model?: OpenCodeModelRef | null;
  accessMode?: TaskAccessMode;
}

export interface UpdateTaskModelInput {
  taskId: string;
  model: OpenCodeModelRef | null;
}

export interface UpdateTaskAccessModeInput {
  taskId: string;
  accessMode: TaskAccessMode;
}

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
  model?: OpenCodeModelRef | null;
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
  model?: OpenCodeModelRef | null;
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
  origin: "opencode" | "imported";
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

export type TaskRunEvent =
  | { taskId: string; kind: "status"; status: TaskStatus; message: string }
  | { taskId: string; kind: "text"; sessionId: string; text: string }
  | { taskId: string; kind: "tool"; sessionId: string; tool: string; status: string; title: string | null }
  | { taskId: string; kind: "permission"; request: TaskPermissionRequest }
  | { taskId: string; kind: "permission-replied"; sessionId: string; requestId: string; reply: string }
  | { taskId: string; kind: "idle"; sessionId: string }
  | { taskId: string; kind: "delivery-review"; review: DeliveryReview }
  | { taskId: string; kind: "error"; sessionId: string | null; message: string };

export interface TaskRunResult {
  task: TaskRecord;
  sessionId: string;
}

export interface TaskFollowupInput {
  taskId: string;
  message: string;
}

export interface TaskPermissionResponseInput {
  taskId: string;
  sessionId: string;
  requestId: string;
  reply: PermissionReply;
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
}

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
  changedFiles: ChangedFileSummary[];
  impacts: DeliveryImpactCard[];
  ctxDiagnostics: CtxDiagnosticCard[];
  worktreeFingerprint: string;
  reviewId: string;
  resolutions: DeliveryResolution[];
  provisionalDecision: ProvisionalDecision | null;
  finalDecision: "accepted";
}
