import type { ManagerFollowup, UpdateManagerFollowupInput } from "../shared/manager-followups.js";
import type { MarkdownResourceInput } from "../shared/markdown-resources.js";
import { contextBridge, ipcRenderer } from "electron";
import { TaskEventReceiver, type TaskEventEnvelope } from "../shared/task-event-transport.js";
import {
  type AnswerMemoryInterviewInput,
  type AnswerProjectMemoryInterviewInput,
  type CreateAgentInput,
  type CreateAgentContinuityInput,
  type CreateProjectInput,
  type ChooseDirectoryOptions,
  type InitGitRepositoryInput,
  type CreateInitialCommitInput,
  type CreateSquadInput,
  type CreateHandoffTaskInput,
  type RosterOwner,
  DESKTOP_IPC,
  type CreateTaskInput,
  type SetTaskTitleInput,
  type SetTaskPinnedInput,
  type SetTaskInitialMessageInput,
  type CompleteMemoryInterviewInput,
  type CompleteProjectMemoryInterviewInput,
  type DesktopApi,
  type GenerateCandidatesInput,
  type InspectUsageInput,
  type SetUsageCredentialInput,
  type ListRuntimeModelsInput,
  type SaveProjectClaimInput,
  type DeleteProjectClaimInput,
  type StartSideChatInput,
  type ResumeSideChatInput,
  type StartMemoryInterviewInput,
  type StartProjectMemoryInterviewInput,
  type SynthesizeSpeechInput,
  type TranscribeSpeechInput,
  type TaskFollowupInput,
  type ManagerDeskSendInput,
  type UpdateProjectAcceptCheckInput,
  type UpdateProjectSupervisorModeInput,
  type UpdateTaskRuntimeTargetInput,
  type UpdateTaskRuntimeSelectionInput,
  type UpdateTaskAccessModeInput,
  type UpdateTaskScheduleInput,
  type UpdateTaskOwnerInput,
  type UpdateAgentInput,
  type UpdateAgentContinuityInput,
  type UpdateSquadInput,
  type SetAgentAvatarInput,
  type TaskPermissionResponseInput,
  type TaskQuestionResponseInput,
  type TaskRunInput,
  type AbortToolCallInput,
  type SetTaskPendingInitialAttachmentsInput,
  type LiveSessionSnapshot,
  type TaskRunEvent,
  type DeliveryCheckEvent,
  type VerifyProjectClaimInput,
  type VerifyImpactedClaimInput,
  type ListProjectFileTreeInput,
  type ListCommitHistoryInput,
  type PreviewProjectFileInput,
  type ProjectTerminalEvent,
  type RemoveProjectWorktreeInput,
  type ResizeProjectTerminalInput,
  type StartProjectTerminalInput,
  type SpeechStreamChunkInput,
  type SpeechStreamEvent,
  type StartSpeechStreamInput,
  type WriteProjectTerminalInput,
  type WorkflowEvent,
  type TrayPreview,
  type AppSettings,
  type UpdatePhoneBridgeInput,
  type PhoneBridgeStatus,
  type StartPairWatchInput,
  type TrayHistoryWindow,
  type UsageEventPayload,
} from "../shared/ipc.js";

// Install and activate the transport before exposing any API. History reads wait
// for activation, closing the gap between a snapshot and live notifications.
const taskEventSubscriptionId = globalThis.crypto.randomUUID();
const taskEvents = new TaskEventReceiver(taskEventSubscriptionId);
ipcRenderer.on(DESKTOP_IPC.taskEvent, (_event, envelope: TaskEventEnvelope) => taskEvents.receive(envelope));
const taskEventSubscriptionReady = ipcRenderer.invoke(DESKTOP_IPC.subscribeTaskEvents, taskEventSubscriptionId);
void taskEventSubscriptionReady.catch(console.error);

const api: DesktopApi = Object.freeze({
  getAppInfo: () => ipcRenderer.invoke(DESKTOP_IPC.getAppInfo),
  getAppSettings: () => ipcRenderer.invoke(DESKTOP_IPC.getAppSettings),
  updateAppSettings: (settings: AppSettings) => ipcRenderer.invoke(DESKTOP_IPC.updateAppSettings, settings),
  inspectPhoneBridge: () => ipcRenderer.invoke(DESKTOP_IPC.inspectPhoneBridge),
  updatePhoneBridge: (input: UpdatePhoneBridgeInput) => ipcRenderer.invoke(DESKTOP_IPC.updatePhoneBridge, input),
  startPhoneTunnel: () => ipcRenderer.invoke(DESKTOP_IPC.startPhoneTunnel),
  stopPhoneTunnel: () => ipcRenderer.invoke(DESKTOP_IPC.stopPhoneTunnel),
  onPhoneBridgeEvent: (listener: (status: PhoneBridgeStatus) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, status: PhoneBridgeStatus) => listener(status);
    ipcRenderer.on(DESKTOP_IPC.phoneBridgeEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.phoneBridgeEvent, wrapped);
  },
  inspectRuntimes: () => ipcRenderer.invoke(DESKTOP_IPC.inspectRuntimes),
  listRuntimeModels: (input: ListRuntimeModelsInput) => ipcRenderer.invoke(DESKTOP_IPC.listRuntimeModels, input),
  inspectUsage: (input: InspectUsageInput) => ipcRenderer.invoke(DESKTOP_IPC.inspectUsage, input),
  refreshUsage: () => ipcRenderer.invoke(DESKTOP_IPC.refreshUsage),
  onUsageEvent: (listener: (payload: UsageEventPayload) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: UsageEventPayload) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.usageEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.usageEvent, wrapped);
  },
  setUsageCredential: (input: SetUsageCredentialInput) => ipcRenderer.invoke(DESKTOP_IPC.setUsageCredential, input),
  prepareSpeechSynthesis: () => ipcRenderer.invoke(DESKTOP_IPC.prepareSpeechSynthesis),
  inspectSpeech: () => ipcRenderer.invoke(DESKTOP_IPC.inspectSpeech),
  transcribeSpeech: (input: TranscribeSpeechInput) => ipcRenderer.invoke(DESKTOP_IPC.transcribeSpeech, input),
  synthesizeSpeech: (input: SynthesizeSpeechInput) => ipcRenderer.invoke(DESKTOP_IPC.synthesizeSpeech, input),
  startSpeechStream: (input: StartSpeechStreamInput) => ipcRenderer.invoke(DESKTOP_IPC.startSpeechStream, input),
  pushSpeechStreamChunk: (input: SpeechStreamChunkInput) => {
    // Fire-and-forget: partial transcripts stream back through speechStreamEvent.
    void ipcRenderer.invoke(DESKTOP_IPC.pushSpeechStreamChunk, input).catch(() => undefined);
  },
  endSpeechStream: () => ipcRenderer.invoke(DESKTOP_IPC.endSpeechStream),
  cancelSpeechStream: () => ipcRenderer.invoke(DESKTOP_IPC.cancelSpeechStream),
  onSpeechStreamEvent: (listener: (event: SpeechStreamEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SpeechStreamEvent) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.speechStreamEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.speechStreamEvent, wrapped);
  },
  getPreferredSystemLanguages: () => ipcRenderer.invoke(DESKTOP_IPC.getPreferredSystemLanguages),
  inspectTrayPreview: (selectedTaskId?: string | null, history?: TrayHistoryWindow): Promise<TrayPreview> => ipcRenderer.invoke(DESKTOP_IPC.inspectTrayPreview, selectedTaskId ?? null, history),
  openTaskFromTray: (taskId?: string | null) => ipcRenderer.invoke(DESKTOP_IPC.openTaskFromTray, taskId ?? null),
  setTrayHeight: (height: number): Promise<number> => ipcRenderer.invoke(DESKTOP_IPC.setTrayHeight, height),
  onTrayTaskOpened: (listener: (taskId: string) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, taskId: string) => listener(taskId);
    ipcRenderer.on(DESKTOP_IPC.trayTaskOpened, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.trayTaskOpened, wrapped);
  },
  markRemindersSeen: (taskIds?: string[] | null) => ipcRenderer.invoke(DESKTOP_IPC.markRemindersSeen, taskIds ?? null),
  chooseProject: () => ipcRenderer.invoke(DESKTOP_IPC.chooseProject),
  createProject: (input: CreateProjectInput) => ipcRenderer.invoke(DESKTOP_IPC.createProject, input),
  chooseDirectory: (options?: ChooseDirectoryOptions) => ipcRenderer.invoke(DESKTOP_IPC.chooseDirectory, options),
  initGitRepository: (input: InitGitRepositoryInput) => ipcRenderer.invoke(DESKTOP_IPC.initGitRepository, input),
  createInitialCommit: (input: CreateInitialCommitInput) => ipcRenderer.invoke(DESKTOP_IPC.createInitialCommit, input),
  getDefaultProjectParent: () => ipcRenderer.invoke(DESKTOP_IPC.getDefaultProjectParent),
  listProjects: () => ipcRenderer.invoke(DESKTOP_IPC.listProjects),
  refreshProject: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.refreshProject, repoId),
  reorderProjects: (repoIds: string[]) => ipcRenderer.invoke(DESKTOP_IPC.reorderProjects, repoIds),
  revealProject: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.revealProject, repoId),
  removeProject: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.removeProject, repoId),
  updateProjectAcceptCheck: (input: UpdateProjectAcceptCheckInput) => ipcRenderer.invoke(DESKTOP_IPC.updateProjectAcceptCheck, input),
  listManagerFollowups: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.listManagerFollowups, repoId),
  entrustmentStatus: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.entrustmentStatus, repoId),
  updateManagerFollowup: (input: UpdateManagerFollowupInput) => ipcRenderer.invoke(DESKTOP_IPC.updateManagerFollowup, input),
  onManagerFollowupsEvent: (listener: (items: ManagerFollowup[]) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, items: ManagerFollowup[]) => listener(items);
    ipcRenderer.on(DESKTOP_IPC.managerFollowupsEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.managerFollowupsEvent, wrapped);
  },
  updateProjectSupervisorMode: (input: UpdateProjectSupervisorModeInput) => ipcRenderer.invoke(DESKTOP_IPC.updateProjectSupervisorMode, input),
  listTasks: () => ipcRenderer.invoke(DESKTOP_IPC.listTasks),
  createTask: (input: CreateTaskInput) => ipcRenderer.invoke(DESKTOP_IPC.createTask, input),
  setTaskTitle: (input: SetTaskTitleInput) => ipcRenderer.invoke(DESKTOP_IPC.setTaskTitle, input),
  setTaskPinned: (input: SetTaskPinnedInput) => ipcRenderer.invoke(DESKTOP_IPC.setTaskPinned, input),
  setTaskInitialMessage: (input: SetTaskInitialMessageInput) => ipcRenderer.invoke(DESKTOP_IPC.setTaskInitialMessage, input),
  updateTaskSchedule: (input: UpdateTaskScheduleInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskSchedule, input),
  updateTaskOwner: (input: UpdateTaskOwnerInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskOwner, input),
  updateTaskRuntimeTarget: (input: UpdateTaskRuntimeTargetInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskRuntimeTarget, input),
  updateTaskRuntimeSelection: (input: UpdateTaskRuntimeSelectionInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskRuntimeSelection, input),
  updateTaskAccessMode: (input: UpdateTaskAccessModeInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskAccessMode, input),
  listAgents: () => ipcRenderer.invoke(DESKTOP_IPC.listAgents),
  getAgentPreferences: () => ipcRenderer.invoke(DESKTOP_IPC.getAgentPreferences),
  createAgent: (input: CreateAgentInput) => ipcRenderer.invoke(DESKTOP_IPC.createAgent, input),
  updateAgent: (input: UpdateAgentInput) => ipcRenderer.invoke(DESKTOP_IPC.updateAgent, input),
  archiveAgent: (agentId: string) => ipcRenderer.invoke(DESKTOP_IPC.archiveAgent, agentId),
  setDefaultAgent: (agentId: string) => ipcRenderer.invoke(DESKTOP_IPC.setDefaultAgent, agentId),
  setAgentAvatar: (input: SetAgentAvatarInput) => ipcRenderer.invoke(DESKTOP_IPC.setAgentAvatar, input),
  clearAgentAvatar: (agentId: string) => ipcRenderer.invoke(DESKTOP_IPC.clearAgentAvatar, agentId),
  readAgentAvatar: (storageId: string) => ipcRenderer.invoke(DESKTOP_IPC.readAgentAvatar, storageId),
  listSquads: () => ipcRenderer.invoke(DESKTOP_IPC.listSquads),
  createSquad: (input: CreateSquadInput) => ipcRenderer.invoke(DESKTOP_IPC.createSquad, input),
  updateSquad: (input: UpdateSquadInput) => ipcRenderer.invoke(DESKTOP_IPC.updateSquad, input),
  archiveSquad: (squadId: string) => ipcRenderer.invoke(DESKTOP_IPC.archiveSquad, squadId),
  setDefaultOwner: (owner: RosterOwner) => ipcRenderer.invoke(DESKTOP_IPC.setDefaultOwner, owner),
  listTaskAssignments: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.listTaskAssignments, taskId),
  listAgentContinuity: (agentId: string) => ipcRenderer.invoke(DESKTOP_IPC.listAgentContinuity, agentId),
  createAgentContinuity: (input: CreateAgentContinuityInput) => ipcRenderer.invoke(DESKTOP_IPC.createAgentContinuity, input),
  retainAgentContinuity: (id: string) => ipcRenderer.invoke(DESKTOP_IPC.retainAgentContinuity, id),
  dismissAgentContinuity: (id: string) => ipcRenderer.invoke(DESKTOP_IPC.dismissAgentContinuity, id),
  dismissAgentContinuityCandidates: (agentId: string) => ipcRenderer.invoke(DESKTOP_IPC.dismissAgentContinuityCandidates, agentId),
  updateAgentContinuity: (input: UpdateAgentContinuityInput) => ipcRenderer.invoke(DESKTOP_IPC.updateAgentContinuity, input),
  listTaskAgentRuns: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.listTaskAgentRuns, taskId),
  listTaskFloorRuns: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.listTaskFloorRuns, repoId),
  getTaskHandoff: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.getTaskHandoff, taskId),
  listRunEvents: async (runId: string) => {
    await taskEventSubscriptionReady;
    return ipcRenderer.invoke(DESKTOP_IPC.listRunEvents, runId);
  },
  inspectAgentRunConversation: (runId: string) => ipcRenderer.invoke(DESKTOP_IPC.inspectAgentRunConversation, runId),
  revealAgentRunConversation: (runId: string) => ipcRenderer.invoke(DESKTOP_IPC.revealAgentRunConversation, runId),
  readImageAttachment: (storageId: string) => ipcRenderer.invoke(DESKTOP_IPC.readImageAttachment, storageId),
  readMarkdownImage: (input: MarkdownResourceInput) => ipcRenderer.invoke(DESKTOP_IPC.readMarkdownImage, input),
  openMarkdownLink: (input: MarkdownResourceInput) => ipcRenderer.invoke(DESKTOP_IPC.openMarkdownLink, input),
  startPairWatch: (input: StartPairWatchInput) => ipcRenderer.invoke(DESKTOP_IPC.startPairWatch, input),
  startSideChat: (input: StartSideChatInput) => ipcRenderer.invoke(DESKTOP_IPC.startSideChat, input),
  resumeSideChat: (input: ResumeSideChatInput) => ipcRenderer.invoke(DESKTOP_IPC.resumeSideChat, input),
  finishSideChat: (runId: string) => ipcRenderer.invoke(DESKTOP_IPC.finishSideChat, runId),
  createHandoffTask: (input: CreateHandoffTaskInput) => ipcRenderer.invoke(DESKTOP_IPC.createHandoffTask, input),
  retryAgentRun: (runId: string) => ipcRenderer.invoke(DESKTOP_IPC.retryAgentRun, runId),
  stopAgentRun: (runId: string) => ipcRenderer.invoke(DESKTOP_IPC.stopAgentRun, runId),
  listLiveSessions: () => ipcRenderer.invoke(DESKTOP_IPC.listLiveSessions),
  onLiveSessions: (listener: (snapshot: LiveSessionSnapshot) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: LiveSessionSnapshot) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.liveSessionEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.liveSessionEvent, wrapped);
  },
  onWorkflowEvent: (listener: (event: WorkflowEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: WorkflowEvent) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.workflowEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.workflowEvent, wrapped);
  },
  discoverProjectSources: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.discoverProjectSources, repoId),
  startProjectMemoryInterview: (input: StartProjectMemoryInterviewInput) => ipcRenderer.invoke(DESKTOP_IPC.startProjectMemoryInterview, input),
  answerProjectMemoryInterview: (input: AnswerProjectMemoryInterviewInput) => ipcRenderer.invoke(DESKTOP_IPC.answerProjectMemoryInterview, input),
  completeProjectMemoryInterview: (input: CompleteProjectMemoryInterviewInput) => ipcRenderer.invoke(DESKTOP_IPC.completeProjectMemoryInterview, input),
  listProjectCandidates: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.listProjectCandidates, repoId),
  discoverSources: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.discoverSources, taskId),
  startMemoryInterview: (input: StartMemoryInterviewInput) => ipcRenderer.invoke(DESKTOP_IPC.startMemoryInterview, input),
  answerMemoryInterview: (input: AnswerMemoryInterviewInput) => ipcRenderer.invoke(DESKTOP_IPC.answerMemoryInterview, input),
  completeMemoryInterview: (input: CompleteMemoryInterviewInput) => ipcRenderer.invoke(DESKTOP_IPC.completeMemoryInterview, input),
  generateCandidates: (input: GenerateCandidatesInput) => ipcRenderer.invoke(DESKTOP_IPC.generateCandidates, input),
  listCandidates: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.listCandidates, taskId),
  protectCandidate: (candidateId: string) => ipcRenderer.invoke(DESKTOP_IPC.protectCandidate, candidateId),
  useCandidateForTask: (candidateId: string) => ipcRenderer.invoke(DESKTOP_IPC.useCandidateForTask, candidateId),
  ignoreCandidate: (candidateId: string) => ipcRenderer.invoke(DESKTOP_IPC.ignoreCandidate, candidateId),
  runTask: (input: TaskRunInput) => ipcRenderer.invoke(DESKTOP_IPC.runTask, input),
  sendTaskFollowup: (input: TaskFollowupInput) => ipcRenderer.invoke(DESKTOP_IPC.sendTaskFollowup, input),
  setTaskPendingInitialAttachments: (input: SetTaskPendingInitialAttachmentsInput) => ipcRenderer.invoke(DESKTOP_IPC.setTaskPendingInitialAttachments, input),
  sendManagerDesk: (input: ManagerDeskSendInput) => ipcRenderer.invoke(DESKTOP_IPC.sendManagerDesk, input),
  stopManagerDesk: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.stopManagerDesk, repoId),
  releaseManagerDesk: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.releaseManagerDesk, repoId),
  stopTask: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.stopTask, taskId),
  abortToolCall: (input: AbortToolCallInput) => ipcRenderer.invoke(DESKTOP_IPC.abortToolCall, input),
  deleteTask: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.deleteTask, taskId),
  abandonTask: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.abandonTask, taskId),
  respondTaskPermission: (input: TaskPermissionResponseInput) => ipcRenderer.invoke(DESKTOP_IPC.respondTaskPermission, input),
  respondTaskQuestion: (input: TaskQuestionResponseInput) => ipcRenderer.invoke(DESKTOP_IPC.respondTaskQuestion, input),
  onTaskEvent: (listener: (event: TaskRunEvent) => void) => taskEvents.subscribe(listener),
  runDeliveryReview: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.runDeliveryReview, taskId),
  getLatestDeliveryReview: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.getLatestDeliveryReview, taskId),
  verifyImpactedClaim: (input: VerifyImpactedClaimInput) => ipcRenderer.invoke(DESKTOP_IPC.verifyImpactedClaim, input),
  acceptDelivery: (taskId: string, options?: { skipCheck?: boolean; skipMerge?: boolean }) => ipcRenderer.invoke(DESKTOP_IPC.acceptDelivery, taskId, options),
  stopDeliveryCheck: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.stopDeliveryCheck, taskId),
  onDeliveryCheckEvent: (listener: (event: DeliveryCheckEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: DeliveryCheckEvent) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.deliveryCheckEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.deliveryCheckEvent, wrapped);
  },
  getProjectContext: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.getProjectContext, repoId),
  saveProjectClaim: (input: SaveProjectClaimInput) => ipcRenderer.invoke(DESKTOP_IPC.saveProjectClaim, input),
  deleteProjectClaim: (input: DeleteProjectClaimInput) => ipcRenderer.invoke(DESKTOP_IPC.deleteProjectClaim, input),
  verifyProjectClaim: (input: VerifyProjectClaimInput) => ipcRenderer.invoke(DESKTOP_IPC.verifyProjectClaim, input),
  listProjectWorktrees: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.listProjectWorktrees, repoId),
  removeProjectWorktree: (input: RemoveProjectWorktreeInput) => ipcRenderer.invoke(DESKTOP_IPC.removeProjectWorktree, input),
  removeStaleProjectWorktrees: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.removeStaleProjectWorktrees, repoId),
  listProjectFileTree: (input: ListProjectFileTreeInput) => ipcRenderer.invoke(DESKTOP_IPC.listProjectFileTree, input),
  listWorktreeDiffSummary: (input: ListProjectFileTreeInput) => ipcRenderer.invoke(DESKTOP_IPC.listWorktreeDiffSummary, input),
  listCommitHistory: (input: ListCommitHistoryInput) => ipcRenderer.invoke(DESKTOP_IPC.listCommitHistory, input),
  previewProjectFile: (input: PreviewProjectFileInput) => ipcRenderer.invoke(DESKTOP_IPC.previewProjectFile, input),
  startProjectTerminal: (input: StartProjectTerminalInput) => ipcRenderer.invoke(DESKTOP_IPC.startProjectTerminal, input),
  writeProjectTerminal: (input: WriteProjectTerminalInput) => ipcRenderer.invoke(DESKTOP_IPC.writeProjectTerminal, input),
  pasteProjectTerminal: (sessionId: string) => ipcRenderer.invoke(DESKTOP_IPC.pasteProjectTerminal, sessionId),
  resizeProjectTerminal: (input: ResizeProjectTerminalInput) => ipcRenderer.invoke(DESKTOP_IPC.resizeProjectTerminal, input),
  stopProjectTerminal: (sessionId: string) => ipcRenderer.invoke(DESKTOP_IPC.stopProjectTerminal, sessionId),
  detachProjectTerminal: (sessionId: string) => ipcRenderer.invoke(DESKTOP_IPC.detachProjectTerminal, sessionId),
  onTerminalEvent: (listener: (event: ProjectTerminalEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: ProjectTerminalEvent) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.terminalEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.terminalEvent, wrapped);
  },
});

contextBridge.exposeInMainWorld("ctxDesktop", api);
