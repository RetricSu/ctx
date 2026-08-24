import { contextBridge, ipcRenderer } from "electron";
import {
  DESKTOP_IPC,
  type CreateTaskInput,
  type DesktopApi,
  type GenerateCandidatesInput,
  type ProvisionalDecisionInput,
  type TaskFollowupInput,
  type TaskPermissionResponseInput,
  type TaskRunEvent,
  type VerifyImpactedClaimInput,
} from "../shared/ipc.js";

const api: DesktopApi = Object.freeze({
  inspectRuntime: () => ipcRenderer.invoke(DESKTOP_IPC.inspectRuntime),
  listRuntimeModels: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.listRuntimeModels, repoId),
  chooseProject: () => ipcRenderer.invoke(DESKTOP_IPC.chooseProject),
  refreshProject: (repoId: string) => ipcRenderer.invoke(DESKTOP_IPC.refreshProject, repoId),
  listTasks: () => ipcRenderer.invoke(DESKTOP_IPC.listTasks),
  createTask: (input: CreateTaskInput) => ipcRenderer.invoke(DESKTOP_IPC.createTask, input),
  previewCtxInit: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.previewCtxInit, taskId),
  confirmCtxInit: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.confirmCtxInit, taskId),
  discoverSources: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.discoverSources, taskId),
  generateCandidates: (input: GenerateCandidatesInput) => ipcRenderer.invoke(DESKTOP_IPC.generateCandidates, input),
  listCandidates: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.listCandidates, taskId),
  protectCandidate: (candidateId: string) => ipcRenderer.invoke(DESKTOP_IPC.protectCandidate, candidateId),
  useCandidateForTask: (candidateId: string) => ipcRenderer.invoke(DESKTOP_IPC.useCandidateForTask, candidateId),
  ignoreCandidate: (candidateId: string) => ipcRenderer.invoke(DESKTOP_IPC.ignoreCandidate, candidateId),
  buildTaskBriefing: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.buildTaskBriefing, taskId),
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
  recordProvisionalDecision: (input: ProvisionalDecisionInput) => ipcRenderer.invoke(DESKTOP_IPC.recordProvisionalDecision, input),
  verifyImpactedClaim: (input: VerifyImpactedClaimInput) => ipcRenderer.invoke(DESKTOP_IPC.verifyImpactedClaim, input),
  acceptDelivery: (taskId: string) => ipcRenderer.invoke(DESKTOP_IPC.acceptDelivery, taskId),
});

contextBridge.exposeInMainWorld("ctxDesktop", api);
