import { contextBridge, ipcRenderer } from "electron";
import {
  type AnswerMemoryInterviewInput,
  type AnswerProjectMemoryInterviewInput,
  DESKTOP_IPC,
  type CreateTaskInput,
  type CompleteMemoryInterviewInput,
  type CompleteProjectMemoryInterviewInput,
  type DesktopApi,
  type GenerateCandidatesInput,
  type StartMemoryInterviewInput,
  type StartProjectMemoryInterviewInput,
  type SynthesizeSpeechInput,
  type TranscribeSpeechInput,
  type TaskFollowupInput,
  type UpdateTaskModelInput,
  type UpdateTaskAccessModeInput,
  type TaskPermissionResponseInput,
  type TaskRunEvent,
  type VerifyImpactedClaimInput,
} from "../shared/ipc.js";

const api: DesktopApi = Object.freeze({
  inspectRuntime: () => ipcRenderer.invoke(DESKTOP_IPC.inspectRuntime),
  listRuntimeModels: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.listRuntimeModels, repoId),
  inspectSpeech: () => ipcRenderer.invoke(DESKTOP_IPC.inspectSpeech),
  transcribeSpeech: (input: TranscribeSpeechInput) => ipcRenderer.invoke(DESKTOP_IPC.transcribeSpeech, input),
  synthesizeSpeech: (input: SynthesizeSpeechInput) => ipcRenderer.invoke(DESKTOP_IPC.synthesizeSpeech, input),
  chooseProject: () => ipcRenderer.invoke(DESKTOP_IPC.chooseProject),
  listProjects: () => ipcRenderer.invoke(DESKTOP_IPC.listProjects),
  refreshProject: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.refreshProject, repoId),
  listTasks: () => ipcRenderer.invoke(DESKTOP_IPC.listTasks),
  createTask: (input: CreateTaskInput) => ipcRenderer.invoke(DESKTOP_IPC.createTask, input),
  updateTaskModel: (input: UpdateTaskModelInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskModel, input),
  updateTaskAccessMode: (input: UpdateTaskAccessModeInput) => ipcRenderer.invoke(DESKTOP_IPC.updateTaskAccessMode, input),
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
  runTask: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.runTask, taskId),
  sendTaskFollowup: (input: TaskFollowupInput) => ipcRenderer.invoke(DESKTOP_IPC.sendTaskFollowup, input),
  stopTask: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.stopTask, taskId),
  respondTaskPermission: (input: TaskPermissionResponseInput) => ipcRenderer.invoke(DESKTOP_IPC.respondTaskPermission, input),
  onTaskEvent: (listener: (event: TaskRunEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: TaskRunEvent) => listener(payload);
    ipcRenderer.on(DESKTOP_IPC.taskEvent, wrapped);
    return () => ipcRenderer.removeListener(DESKTOP_IPC.taskEvent, wrapped);
  },
  runDeliveryReview: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.runDeliveryReview, taskId),
  verifyImpactedClaim: (input: VerifyImpactedClaimInput) => ipcRenderer.invoke(DESKTOP_IPC.verifyImpactedClaim, input),
  acceptDelivery: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.acceptDelivery, taskId),
});

contextBridge.exposeInMainWorld("ctxDesktop", api);
