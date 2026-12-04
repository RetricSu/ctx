import { parseManagerEntrustmentScope, parseFollowupUpdate } from "../shared/manager-followups.js";
import { affectsTrayPreview } from "../shared/tray-events.js";
import { TaskEventEncoder } from "../shared/task-event-transport.js";
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  DESKTOP_IPC,
  isDeskTaskId,
  isManagerSupervisorMode,
  isTaskLabel,
  TASK_LABELS,
  type TaskLabel,
  AGENT_AVATAR_MIME_TYPES,
  MAX_AGENT_AVATAR_BYTES,
  MAX_SPEECH_SYNTHESIS_CHARACTERS,
  type AnswerProjectMemoryInterviewInput,
  type AnswerMemoryInterviewInput,
  type AgentContinuityKind,
  type AgentEditableFields,
  type AgentMention,
  type CreateAgentInput,
  type CreateAgentContinuityInput,
  type CreateProjectInput,
  type ChooseDirectoryOptions,
  type InitGitRepositoryInput,
  type CreateInitialCommitInput,
  type CreateTaskInput,
  type TaskStartMode,
  type SetTaskTitleInput,
  type SetTaskPinnedInput,
  type SetTaskInitialMessageInput,
  type SetAgentAvatarInput,
  type CompleteMemoryInterviewInput,
  type CompleteProjectMemoryInterviewInput,
  type GenerateCandidatesInput,
  type CreateHandoffTaskInput,
  type StartPairWatchInput,
  type StartSideChatInput,
  type ResumeSideChatInput,
  type ImageAttachmentInput,
  type ImageAttachmentMimeType,
  type InspectUsageInput,
  type SetUsageCredentialInput,
  type ListRuntimeModelsInput,
  type RuntimeTarget,
  type SaveProjectClaimInput,
  type DeleteProjectClaimInput,
  type StartMemoryInterviewInput,
  type StartProjectMemoryInterviewInput,
  type SpeechStreamChunkInput,
  type SynthesizeSpeechInput,
  type TaskFollowupInput,
  type ManagerDeskSendInput,
  type TaskPermissionResponseInput,
  type TaskQuestionResponseInput,
  type TaskRunInput,
  type AbortToolCallInput,
  type SetTaskPendingInitialAttachmentsInput,
  type TranscribeSpeechInput,
  type UpdateTaskRuntimeTargetInput,
  type UpdateTaskRuntimeSelectionInput,
  type UpdateAgentInput,
  type UpdateAgentContinuityInput,
  type UpdateTaskAccessModeInput,
  type UpdateTaskScheduleInput,
  type UpdateTaskOwnerInput,
  type CreateSquadInput,
  type UpdateSquadInput,
  type RosterOwner,
  taskRosterOwner,
  type TrayPreviewAgent,
  type RunEventRecord,
  type TrayHistoryWindow,
  type VerifyImpactedClaimInput,
  type VerifyProjectClaimInput,
  type ListProjectFileTreeInput,
  type ListCommitHistoryInput,
  type PreviewProjectFileInput,
  type RemoveProjectWorktreeInput,
  type ResizeProjectTerminalInput,
  type StartProjectTerminalInput,
  type WriteProjectTerminalInput,
  type AppSettings,
} from "../shared/ipc.js";
import { parseWorkspaceRelativePath } from "./workspace-view.js";
import { markdownDestination, type MarkdownResourceInput } from "../shared/markdown-resources.js";
import { readMarkdownImage, resolveMarkdownFile } from "./markdown-resources.js";
import { inspectTrayPreview } from "./tray-preview.js";
import { ProjectService } from "./project-service.js";
import { AgentService } from "./agent-service.js";
import { TaskRunService } from "./run-service.js";
import { LocalSpeechService } from "./speech-service.js";
import type { PhoneBridgeService } from "./phone-bridge-service.js";
import { TerminalService } from "./terminal-service.js";
import { UsageService } from "./usage-service.js";

export interface DesktopIpcOptions {
  onOpenTaskFromTray?: (taskId: string | null) => void;
  onRemindersSeen?: (taskIds: string[] | null) => void;
  onSetTrayHeight?: (height: number) => number;
}

export function registerDesktopIpc(
  projectService: ProjectService,
  agentService: AgentService,
  runService: TaskRunService,
  speechService: LocalSpeechService,
  terminalService: TerminalService,
  usageService: UsageService,
  phoneBridge: PhoneBridgeService,
  options: DesktopIpcOptions = {},
): () => void {
  const trayEvents = new Map<string, Promise<RunEventRecord[]>>();
  const markdownWorkspace = async (taskId: string | null): Promise<string> => {
    if (!taskId) throw new Error("A task is required for local Markdown files.");
    if (isDeskTaskId(taskId)) return projectService.getRepositoryRoot(taskId.slice("desk:".length));
    return (await projectService.getTask(taskId)).worktreePath;
  };
  ipcMain.handle(DESKTOP_IPC.readMarkdownImage, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertMarkdownResourceInput(input);
    return readMarkdownImage(await markdownWorkspace(parsed.taskId), parsed.destination);
  });
  ipcMain.handle(DESKTOP_IPC.openMarkdownLink, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertMarkdownResourceInput(input);
    const target = markdownDestination(parsed.destination);
    if (target?.kind === "external") {
      await shell.openExternal(target.value);
    } else if (target?.kind === "local") {
      shell.showItemInFolder(await resolveMarkdownFile(await markdownWorkspace(parsed.taskId), target.value));
    } else {
      throw new Error("Unsupported Markdown link.");
    }
  });
  let trayCachedTask: string | null = null;
  const traySelections = new Map<number, string | null>();
  const taskSubscriptions = new WeakMap<Electron.WebContents, { subscriptionId: string; encoder: TaskEventEncoder }>();
  ipcMain.handle(DESKTOP_IPC.subscribeTaskEvents, (event, subscriptionId: unknown) => {
    assertTrustedSender(event);
    assertString(subscriptionId, "subscriptionId");
    if (subscriptionId.length > 128) throw new Error("Invalid task event subscription.");
    if (!taskSubscriptions.has(event.sender)) {
      // A new preload has new subscription IDs and decoders. Never reuse the
      // old renderer's text bases, including across reload/navigation.
      event.sender.once("did-start-loading", () => taskSubscriptions.delete(event.sender));
    }
    taskSubscriptions.set(event.sender, { subscriptionId, encoder: new TaskEventEncoder() });
  });
  const isTrayWindow = (window: BrowserWindow) => /(?:^|\/)tray\.html(?:[?#]|$)/.test(window.webContents.getURL());
  const unsubscribeRunEvents = runService.subscribe((event) => {
    if (event.runId) trayEvents.delete(event.runId);
    else trayEvents.clear();
    for (const window of BrowserWindow.getAllWindows()) {
      if (isTrayWindow(window) && (!window.isVisible()
        || !affectsTrayPreview(event, traySelections.get(window.webContents.id) ?? null))) continue;
      const subscription = taskSubscriptions.get(window.webContents);
      if (subscription) {
        window.webContents.send(DESKTOP_IPC.taskEvent, {
          subscriptionId: subscription.subscriptionId, event: subscription.encoder.encode(event),
        });
      }
    }
  });
  const unsubscribeManagerFollowups = runService.subscribeManagerFollowups((items) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send(DESKTOP_IPC.managerFollowupsEvent, items);
  });
  ipcMain.handle(DESKTOP_IPC.listManagerFollowups, async (event, repoId: unknown) => {
    assertTrustedSender(event); assertString(repoId, "repoId");
    return runService.listManagerFollowups(repoId);
  });
  ipcMain.handle(DESKTOP_IPC.entrustmentStatus, async (event, repoId: unknown) => {
    assertTrustedSender(event); assertString(repoId, "repoId");
    return runService.entrustmentStatus(repoId);
  });
  ipcMain.handle(DESKTOP_IPC.updateManagerFollowup, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.updateManagerFollowup(parseFollowupUpdate(input));
  });
  const unsubscribeWorkflowEvents = runService.subscribeWorkflow((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.workflowEvent, event);
    }
  });
  const unsubscribeLiveSessions = runService.subscribeLiveSessions((snapshot) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (isTrayWindow(window) && !window.isVisible()) continue;
      window.webContents.send(DESKTOP_IPC.liveSessionEvent, snapshot);
    }
  });
  const unsubscribeSpeechStreamEvents = speechService.onStreamEvent((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.speechStreamEvent, event);
    }
  });
  const unsubscribeUsageEvents = usageService.onEvent((payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.usageEvent, payload);
    }
  });
  const unsubscribePhoneBridgeEvents = phoneBridge.subscribe((status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.phoneBridgeEvent, status);
    }
  });

  ipcMain.handle(DESKTOP_IPC.getAppInfo, (event) => {
    assertTrustedSender(event);
    return { version: app.getVersion(), commit: __APP_COMMIT__ || null };
  });

  ipcMain.handle(DESKTOP_IPC.getAppSettings, async (event) => {
    assertTrustedSender(event);
    return projectService.getAppSettings();
  });

  ipcMain.handle(DESKTOP_IPC.updateAppSettings, async (event, input: unknown) => {
    assertTrustedSender(event);
    return projectService.updateAppSettings(assertAppSettingsInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.inspectPhoneBridge, (event) => {
    assertTrustedSender(event);
    return phoneBridge.status();
  });

  ipcMain.handle(DESKTOP_IPC.updatePhoneBridge, async (event, input: unknown) => {
    assertTrustedSender(event);
    if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("Invalid Phone Bridge settings.");
    const value = input as Record<string, unknown>;
    if (value.enabled !== undefined && typeof value.enabled !== "boolean") throw new Error("enabled must be boolean");
    if (value.port !== undefined && typeof value.port !== "number") throw new Error("port must be a number");
    if (value.resetPin !== undefined && typeof value.resetPin !== "boolean") throw new Error("resetPin must be boolean");
    return phoneBridge.update({
      ...(typeof value.enabled === "boolean" ? { enabled: value.enabled } : {}),
      ...(typeof value.port === "number" ? { port: value.port } : {}),
      ...(typeof value.resetPin === "boolean" ? { resetPin: value.resetPin } : {}),
    });
  });

  ipcMain.handle(DESKTOP_IPC.startPhoneTunnel, async (event) => {
    assertTrustedSender(event);
    return phoneBridge.startTunnel();
  });

  ipcMain.handle(DESKTOP_IPC.stopPhoneTunnel, async (event) => {
    assertTrustedSender(event);
    return phoneBridge.stopTunnel();
  });

  ipcMain.handle(DESKTOP_IPC.inspectRuntimes, async (event) => {
    assertTrustedSender(event);
    return runService.inspectRuntimes();
  });

  ipcMain.handle(DESKTOP_IPC.listRuntimeModels, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertListRuntimeModelsInput(input);
    return runService.listModels(parsed.repoId, parsed.target);
  });

  ipcMain.handle(DESKTOP_IPC.inspectUsage, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertInspectUsageInput(input);
    const snapshot = usageService.snapshot(parsed);
    if (usageService.isStale()) {
      void usageService.refresh().catch(() => undefined);
    }
    return snapshot;
  });

  ipcMain.handle(DESKTOP_IPC.refreshUsage, async (event) => {
    assertTrustedSender(event);
    return usageService.refresh();
  });

  ipcMain.handle(DESKTOP_IPC.setUsageCredential, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertSetUsageCredentialInput(input);
    await usageService.setConfiguredSecret(parsed.providerId, parsed.secret);
    await usageService.refreshProvider(parsed.providerId);
  });

  ipcMain.handle(DESKTOP_IPC.prepareSpeechSynthesis, async (event) => {
    assertTrustedSender(event);
    return speechService.prepareSynthesis();
  });

  ipcMain.handle(DESKTOP_IPC.inspectSpeech, async (event) => {
    assertTrustedSender(event);
    return speechService.inspect();
  });

  ipcMain.handle(DESKTOP_IPC.transcribeSpeech, async (event, input: unknown) => {
    assertTrustedSender(event);
    return speechService.transcribe(assertTranscribeSpeechInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.synthesizeSpeech, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertSynthesizeSpeechInput(input);
    return speechService.synthesize(parsed.text, parsed.language);
  });

  ipcMain.handle(DESKTOP_IPC.startSpeechStream, async (event, input: unknown) => {
    assertTrustedSender(event);
    assertStartSpeechStreamInput(input);
    return speechService.startStream();
  });

  ipcMain.handle(DESKTOP_IPC.pushSpeechStreamChunk, async (event, input: unknown) => {
    assertTrustedSender(event);
    speechService.pushStreamChunk(assertSpeechStreamChunkInput(input).samples);
  });

  ipcMain.handle(DESKTOP_IPC.endSpeechStream, async (event) => {
    assertTrustedSender(event);
    return speechService.endStream();
  });

  ipcMain.handle(DESKTOP_IPC.cancelSpeechStream, async (event) => {
    assertTrustedSender(event);
    return speechService.cancelStream();
  });

  ipcMain.handle(DESKTOP_IPC.getPreferredSystemLanguages, async (event) => {
    assertTrustedSender(event);
    return preferredSystemLanguages();
  });

  ipcMain.handle(DESKTOP_IPC.inspectTrayPreview, async (event, selectedTaskId: unknown, historyInput: unknown) => {
    assertTrustedSender(event);
    if (selectedTaskId != null && selectedTaskId !== "") assertString(selectedTaskId, "selectedTaskId");
    const history: TrayHistoryWindow = {};
    if (historyInput != null) {
      const input = assertObject(historyInput, "Tray history", ["fromId", "beforeId"]);
      for (const key of ["fromId", "beforeId"] as const) {
        if (input[key] !== undefined) {
          assertString(input[key], key);
          history[key] = input[key];
        }
      }
    }
    traySelections.set(event.sender.id, typeof selectedTaskId === "string" ? selectedTaskId : null);
    let projects: ReturnType<ProjectService["listProjects"]> | undefined;
    const preview = await inspectTrayPreview({
      listTasks: () => projectService.listTasks(),
      listTaskAgentRuns: (taskId) => {
        if (trayCachedTask !== taskId) {
          trayEvents.clear();
          trayCachedTask = taskId;
        }
        return runService.listPersistedTaskAgentRuns(taskId);
      },
      listRunEvents: (runId) => {
        let events = trayEvents.get(runId);
        if (!events) {
          events = runService.listRunEvents(runId).catch((error: unknown) => { trayEvents.delete(runId); throw error; });
          trayEvents.set(runId, events);
        }
        return events;
      },
      listLiveSessions: () => runService.listLiveSessions(),
      resolveProjectName: async (repoId) => {
        projects ??= projectService.listProjects();
        return (await projects).find((project) => project.repoId === repoId)?.name ?? repoId;
      },
      resolveOwnerAgent: async (task): Promise<TrayPreviewAgent | null> => {
        const owner = taskRosterOwner(task);
        if (owner.type === "agent") {
          const agents = await agentService.listAgents();
          const agent = agents.find((candidate) => candidate.id === owner.id);
          if (!agent) return null;
          return { name: agent.name, icon: agent.icon, color: agent.color, avatar: agent.avatar ?? null };
        }
        const squads = await agentService.listSquads();
        const squad = squads.find((candidate) => candidate.id === owner.id);
        if (!squad) return null;
        return { name: squad.name, icon: squad.icon, color: squad.color, avatar: null };
      },
    }, selectedTaskId == null || selectedTaskId === "" ? null : selectedTaskId, history);
    traySelections.set(event.sender.id, preview.task?.id ?? null);
    return preview;
  });

  ipcMain.handle(DESKTOP_IPC.openTaskFromTray, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    if (taskId == null || taskId === "") {
      options.onOpenTaskFromTray?.(null);
      return;
    }
    assertString(taskId, "taskId");
    const task = await projectService.getTask(taskId);
    if (isDeskTaskId(task.id)) {
      throw new Error("The tray can only open a project task.");
    }
    options.onOpenTaskFromTray?.(task.id);
  });

  ipcMain.handle(DESKTOP_IPC.setTrayHeight, async (event, heightInput: unknown) => {
    assertTrustedSender(event);
    assertIntegerInRange(heightInput, "tray height", 200, 4000);
    return options.onSetTrayHeight?.(heightInput) ?? heightInput;
  });

  ipcMain.handle(DESKTOP_IPC.markRemindersSeen, async (event, taskIds: unknown) => {
    assertTrustedSender(event);
    const parsed = Array.isArray(taskIds)
      ? taskIds.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 128)
      : null;
    options.onRemindersSeen?.(parsed);
  });

  ipcMain.handle(DESKTOP_IPC.chooseProject, async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "Select a Git repository",
    });
    if (result.canceled || !result.filePaths[0]) {
      return { cancelled: true, project: null };
    }
    const targetPath = result.filePaths[0];
    const isGit = await projectService.isGitRepository(targetPath);
    if (!isGit) {
      return {
        cancelled: false,
        project: null,
        needsGitInit: true,
        directoryPath: targetPath,
      };
    }
    return {
      cancelled: false,
      project: await projectService.selectRepository(targetPath),
    };
  });

  ipcMain.handle(DESKTOP_IPC.createProject, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertCreateProjectInput(input);
    return projectService.createProject(parsed);
  });

  ipcMain.handle(DESKTOP_IPC.chooseDirectory, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertChooseDirectoryOptions(input);
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
      title: parsed.title ?? "Select project location",
      ...(parsed.defaultPath ? { defaultPath: parsed.defaultPath } : {}),
    });
    if (result.canceled || !result.filePaths[0]) {
      return { cancelled: true, directoryPath: null };
    }
    return { cancelled: false, directoryPath: result.filePaths[0] };
  });

  ipcMain.handle(DESKTOP_IPC.initGitRepository, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertInitGitRepositoryInput(input);
    return projectService.initGitRepository(parsed.directoryPath);
  });

  ipcMain.handle(DESKTOP_IPC.createInitialCommit, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertCreateInitialCommitInput(input);
    return projectService.createInitialCommit(parsed.repoId);
  });

  ipcMain.handle(DESKTOP_IPC.getDefaultProjectParent, async (event) => {
    assertTrustedSender(event);
    return projectService.getDefaultProjectParent();
  });

  ipcMain.handle(DESKTOP_IPC.listProjects, async (event) => {
    assertTrustedSender(event);
    return projectService.listProjects();
  });

  ipcMain.handle(DESKTOP_IPC.refreshProject, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return projectService.refreshRepository(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.reorderProjects, async (event, repoIds: unknown) => {
    assertTrustedSender(event);
    if (!Array.isArray(repoIds) || repoIds.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error("reorderProjects expects an array of project ids.");
    }
    return projectService.reorderProjects(repoIds as string[]);
  });

  ipcMain.handle(DESKTOP_IPC.revealProject, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    const error = await shell.openPath(await projectService.getRepositoryRoot(repoId));
    if (error) throw new Error(error);
  });

  ipcMain.handle(DESKTOP_IPC.removeProject, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    await projectService.removeProject(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.updateProjectAcceptCheck, async (event, input: unknown) => {
    assertTrustedSender(event);
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new Error("Accept check input must be an object.");
    }
    const parsed = input as Record<string, unknown>;
    assertString(parsed.repoId, "repoId");
    // Empty acceptCheck clears the project gate, so it must pass validation.
    assertPossiblyEmptyString(parsed.acceptCheck, "acceptCheck");
    assertIntegerInRange(parsed.acceptCheckTimeoutMs, "acceptCheckTimeoutMs", 1_000, 24 * 60 * 60 * 1_000);
    return projectService.updateProjectAcceptCheck(parsed.repoId, parsed.acceptCheck, parsed.acceptCheckTimeoutMs);
  });

  ipcMain.handle(DESKTOP_IPC.updateProjectSupervisorMode, async (event, input: unknown) => {
    assertTrustedSender(event);
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new Error("Supervisor mode input must be an object.");
    }
    const parsed = input as Record<string, unknown>;
    assertString(parsed.repoId, "repoId");
    if (!isManagerSupervisorMode(parsed.mode)) {
      throw new Error(`Invalid supervisor mode: ${String(parsed.mode)}`);
    }
    const maxConcurrent = parsed.maxConcurrent !== undefined
      ? (assertIntegerInRange(parsed.maxConcurrent, "maxConcurrent", 1, 16), parsed.maxConcurrent as number)
      : undefined;
    const targetRunId = parsed.targetRunId !== undefined
      ? (parsed.targetRunId === null ? null : (assertString(parsed.targetRunId, "targetRunId"), parsed.targetRunId as string))
      : undefined;
    if (parsed.mode !== "off") throw new Error("Use the Manager conversation to entrust explicit tasks. Legacy supervision is disabled.");
    for (const r of await runService.listManagerFollowups(parsed.repoId)) if (r.state === "active") await runService.updateManagerFollowup({ id: r.id, operation: "pause" });
    const updated = await projectService.updateProjectSupervisorMode(parsed.repoId, parsed.mode, maxConcurrent, targetRunId);
    runService.notifyRepoChanged(parsed.repoId);
    return updated;
  });

  ipcMain.handle(DESKTOP_IPC.listTasks, async (event) => {
    assertTrustedSender(event);
    return projectService.listTasks();
  });

  ipcMain.handle(DESKTOP_IPC.createTask, async (event, input: unknown) => {
    assertTrustedSender(event);
    const task = await projectService.createTask(assertCreateTaskInput(input));
    runService.scheduleTask(task);
    return task;
  });

  ipcMain.handle(DESKTOP_IPC.setTaskTitle, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertSetTaskTitleInput(input);
    return projectService.setTaskTitle(parsed.taskId, parsed.title, parsed.label);
  });

  ipcMain.handle(DESKTOP_IPC.setTaskPinned, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertSetTaskPinnedInput(input);
    return projectService.setTaskPinned(parsed.taskId, parsed.pinned);
  });

  ipcMain.handle(DESKTOP_IPC.updateTaskSchedule, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.updateTaskSchedule(assertUpdateTaskScheduleInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.setTaskInitialMessage, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertSetTaskInitialMessageInput(input);
    await runService.pauseTaskFollowups(parsed.taskId);
    return projectService.setTaskInitialMessage(parsed.taskId, parsed.initialMessage);
  });

  ipcMain.handle(DESKTOP_IPC.updateTaskOwner, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertUpdateTaskOwnerInput(input);
    await runService.pauseTaskFollowups(parsed.taskId);
    await runService.dockPair(parsed.taskId, "Task owner changed.");
    return projectService.setTaskOwner(parsed.taskId, parsed.owner);
  });

  ipcMain.handle(DESKTOP_IPC.listAgents, async (event) => {
    assertTrustedSender(event);
    return agentService.listAgents();
  });

  ipcMain.handle(DESKTOP_IPC.getAgentPreferences, async (event) => {
    assertTrustedSender(event);
    return agentService.getPreferences();
  });

  ipcMain.handle(DESKTOP_IPC.createAgent, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.createAgent(assertCreateAgentInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.updateAgent, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.updateAgent(assertUpdateAgentInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.archiveAgent, async (event, agentId: unknown) => {
    assertTrustedSender(event);
    assertString(agentId, "agentId");
    return agentService.archiveAgent(agentId);
  });

  ipcMain.handle(DESKTOP_IPC.setDefaultAgent, async (event, agentId: unknown) => {
    assertTrustedSender(event);
    assertString(agentId, "agentId");
    return agentService.setDefaultAgent(agentId);
  });

  ipcMain.handle(DESKTOP_IPC.setAgentAvatar, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.setAgentAvatar(assertSetAgentAvatarInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.clearAgentAvatar, async (event, agentId: unknown) => {
    assertTrustedSender(event);
    assertString(agentId, "agentId");
    return agentService.clearAgentAvatar(agentId);
  });

  ipcMain.handle(DESKTOP_IPC.readAgentAvatar, async (event, storageId: unknown) => {
    assertTrustedSender(event);
    assertString(storageId, "storageId");
    return agentService.readAgentAvatar(storageId);
  });

  ipcMain.handle(DESKTOP_IPC.listSquads, async (event) => {
    assertTrustedSender(event);
    return agentService.listSquads();
  });

  ipcMain.handle(DESKTOP_IPC.createSquad, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.createSquad(assertCreateSquadInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.updateSquad, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.updateSquad(assertUpdateSquadInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.archiveSquad, async (event, squadId: unknown) => {
    assertTrustedSender(event);
    assertString(squadId, "squadId");
    return agentService.archiveSquad(squadId);
  });

  ipcMain.handle(DESKTOP_IPC.setDefaultOwner, async (event, owner: unknown) => {
    assertTrustedSender(event);
    return agentService.setDefaultOwner(assertRosterOwner(owner));
  });

  ipcMain.handle(DESKTOP_IPC.listTaskAssignments, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.listTaskAssignments(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.listAgentContinuity, async (event, agentId: unknown) => {
    assertTrustedSender(event);
    assertString(agentId, "agentId");
    return agentService.listContinuity(agentId);
  });

  ipcMain.handle(DESKTOP_IPC.createAgentContinuity, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.createContinuity(assertCreateAgentContinuityInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.retainAgentContinuity, async (event, id: unknown) => {
    assertTrustedSender(event);
    assertString(id, "continuityId");
    return agentService.retainContinuity(id);
  });

  ipcMain.handle(DESKTOP_IPC.dismissAgentContinuity, async (event, id: unknown) => {
    assertTrustedSender(event);
    assertString(id, "continuityId");
    return agentService.dismissContinuity(id);
  });

  ipcMain.handle(DESKTOP_IPC.dismissAgentContinuityCandidates, async (event, agentId: unknown) => {
    assertTrustedSender(event);
    assertString(agentId, "agentId");
    return agentService.dismissContinuityCandidates(agentId);
  });

  ipcMain.handle(DESKTOP_IPC.updateAgentContinuity, async (event, input: unknown) => {
    assertTrustedSender(event);
    return agentService.updateContinuity(assertUpdateAgentContinuityInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.listTaskAgentRuns, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.listTaskAgentRuns(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.listTaskFloorRuns, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return runService.listTaskFloorRuns(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.getTaskHandoff, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.getTaskHandoff(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.listRunEvents, async (event, runId: unknown) => {
    assertTrustedSender(event);
    assertString(runId, "runId");
    return runService.listRunEvents(runId);
  });

  ipcMain.handle(DESKTOP_IPC.inspectAgentRunConversation, async (event, runId: unknown) => {
    assertTrustedSender(event);
    assertString(runId, "runId");
    return runService.inspectAgentRunConversation(runId);
  });

  ipcMain.handle(DESKTOP_IPC.revealAgentRunConversation, async (event, runId: unknown) => {
    assertTrustedSender(event);
    assertString(runId, "runId");
    const revealPath = await runService.revealAgentRunConversationPath(runId);
    const info = await stat(revealPath).catch(() => null);
    if (info?.isFile()) {
      shell.showItemInFolder(revealPath);
      return;
    }
    const error = await shell.openPath(info?.isDirectory() ? revealPath : path.dirname(revealPath));
    if (error) throw new Error(error);
  });

  ipcMain.handle(DESKTOP_IPC.readImageAttachment, async (event, storageId: unknown) => {
    assertTrustedSender(event);
    assertString(storageId, "storageId");
    return runService.readImageAttachment(storageId);
  });

  ipcMain.handle(DESKTOP_IPC.startPairWatch, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.startPairWatch(assertStartPairWatchInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.startSideChat, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.startSideChat(assertStartSideChatInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.resumeSideChat, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.resumeSideChat(assertResumeSideChatInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.finishSideChat, async (event, runId: unknown) => {
    assertTrustedSender(event);
    assertString(runId, "runId");
    return runService.finishSideChat(runId);
  });

  ipcMain.handle(DESKTOP_IPC.createHandoffTask, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.createHandoffTask(assertCreateHandoffTaskInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.retryAgentRun, async (event, runId: unknown) => {
    assertTrustedSender(event);
    assertString(runId, "runId");
    return runService.retryAgentRun(runId);
  });

  ipcMain.handle(DESKTOP_IPC.stopAgentRun, async (event, runId: unknown) => {
    assertTrustedSender(event);
    assertString(runId, "runId");
    return runService.stopAgentRun(runId);
  });

  ipcMain.handle(DESKTOP_IPC.listLiveSessions, async (event) => {
    assertTrustedSender(event);
    return runService.listLiveSessions();
  });

  ipcMain.handle(DESKTOP_IPC.updateTaskRuntimeTarget, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.updateTaskRuntimeTarget(assertUpdateTaskRuntimeTargetInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.updateTaskRuntimeSelection, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.updateTaskRuntimeSelection(assertUpdateTaskRuntimeSelectionInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.updateTaskAccessMode, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertUpdateTaskAccessModeInput(input);
    await runService.pauseTaskFollowups(parsed.taskId);
    return projectService.setTaskAccessMode(parsed.taskId, parsed.accessMode);
  });

  ipcMain.handle(DESKTOP_IPC.discoverProjectSources, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return projectService.discoverProjectSources(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.startProjectMemoryInterview, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertStartProjectMemoryInterviewInput(input);
    return projectService.startProjectMemoryInterview(
      parsed.repoId,
      parsed.inventoryHash,
      parsed.previewToken,
      parsed.runtimeTarget ?? undefined,
      parsed.locale ?? "en-US",
    );
  });

  ipcMain.handle(DESKTOP_IPC.answerProjectMemoryInterview, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertAnswerProjectMemoryInterviewInput(input);
    return projectService.answerProjectMemoryInterview(
      parsed.repoId,
      parsed.inventoryHash,
      parsed.previewToken,
      parsed.questionId,
      parsed.answer,
    );
  });

  ipcMain.handle(DESKTOP_IPC.completeProjectMemoryInterview, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertCompleteProjectMemoryInterviewInput(input);
    return projectService.completeProjectMemoryInterview(
      parsed.repoId,
      parsed.inventoryHash,
      parsed.previewToken,
    );
  });

  ipcMain.handle(DESKTOP_IPC.listProjectCandidates, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return projectService.listProjectCandidates(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.discoverSources, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return projectService.discoverSources(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.startMemoryInterview, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertStartMemoryInterviewInput(input);
    return projectService.startMemoryInterview(
      parsed.taskId,
      parsed.inventoryHash,
      parsed.previewToken,
      parsed.runtimeTarget ?? undefined,
      parsed.locale ?? "en-US",
    );
  });

  ipcMain.handle(DESKTOP_IPC.answerMemoryInterview, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertAnswerMemoryInterviewInput(input);
    return projectService.answerMemoryInterview(
      parsed.taskId,
      parsed.inventoryHash,
      parsed.previewToken,
      parsed.questionId,
      parsed.answer,
    );
  });

  ipcMain.handle(DESKTOP_IPC.completeMemoryInterview, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertCompleteMemoryInterviewInput(input);
    return projectService.completeMemoryInterview(
      parsed.taskId,
      parsed.inventoryHash,
      parsed.previewToken,
    );
  });

  ipcMain.handle(DESKTOP_IPC.generateCandidates, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertGenerateCandidatesInput(input);
    return projectService.generateCandidates(parsed.taskId, parsed.inventoryHash, parsed.previewToken);
  });

  ipcMain.handle(DESKTOP_IPC.listCandidates, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return projectService.listCandidates(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.protectCandidate, async (event, candidateId: unknown) => {
    assertTrustedSender(event);
    assertString(candidateId, "candidateId");
    return projectService.protectCandidate(candidateId);
  });

  ipcMain.handle(DESKTOP_IPC.useCandidateForTask, async (event, candidateId: unknown) => {
    assertTrustedSender(event);
    assertString(candidateId, "candidateId");
    return projectService.useCandidateForTask(candidateId);
  });

  ipcMain.handle(DESKTOP_IPC.ignoreCandidate, async (event, candidateId: unknown) => {
    assertTrustedSender(event);
    assertString(candidateId, "candidateId");
    return projectService.ignoreCandidate(candidateId);
  });

  ipcMain.handle(DESKTOP_IPC.runTask, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    const input = assertTaskRunInput(taskId);
    return runService.runTask(input.taskId, input.attachments);
  });

  ipcMain.handle(DESKTOP_IPC.sendTaskFollowup, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.sendFollowup(assertTaskFollowupInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.setTaskPendingInitialAttachments, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.setTaskPendingInitialAttachments(assertSetTaskPendingInitialAttachmentsInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.sendManagerDesk, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.sendManagerDesk(assertManagerDeskSendInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.stopManagerDesk, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return runService.stopManagerDesk(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.releaseManagerDesk, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return runService.releaseManagerDesk(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.stopTask, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.stopTask(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.abortToolCall, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertAbortToolCallInput(input);
    return runService.abortToolCall(parsed);
  });

  ipcMain.handle(DESKTOP_IPC.deleteTask, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.deleteTask(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.abandonTask, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.abandonTask(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.respondTaskPermission, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.respondPermission(assertTaskPermissionResponseInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.respondTaskQuestion, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.respondQuestion(assertTaskQuestionResponseInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.runDeliveryReview, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.runDeliveryReview(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.getLatestDeliveryReview, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.getLatestDeliveryReview(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.verifyImpactedClaim, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertVerifyImpactedClaimInput(input);
    return runService.verifyImpactedClaim(parsed.taskId, parsed.claimId);
  });

  ipcMain.handle(DESKTOP_IPC.acceptDelivery, async (event, taskId: unknown, options: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.acceptDelivery(taskId, {
      ...assertAcceptDeliveryOptions(options),
      onCheckEvent: (payload) => {
        if (!event.sender.isDestroyed()) event.sender.send(DESKTOP_IPC.deliveryCheckEvent, payload);
      },
    });
  });

  ipcMain.handle(DESKTOP_IPC.stopDeliveryCheck, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.stopDeliveryCheck(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.getProjectContext, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return projectService.getProjectContext(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.saveProjectClaim, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertSaveProjectClaimInput(input);
    return projectService.saveProjectClaim(
      parsed.repoId,
      parsed.previousId,
      parsed.expectedFileHash,
      parsed.claim,
    );
  });

  ipcMain.handle(DESKTOP_IPC.deleteProjectClaim, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertDeleteProjectClaimInput(input);
    return projectService.deleteProjectClaim(parsed.repoId, parsed.claimId, parsed.expectedFileHash);
  });

  ipcMain.handle(DESKTOP_IPC.verifyProjectClaim, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertVerifyProjectClaimInput(input);
    return projectService.verifyProjectClaim(parsed.repoId, parsed.claimId);
  });

  ipcMain.handle(DESKTOP_IPC.listProjectWorktrees, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return projectService.listProjectWorktrees(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.removeProjectWorktree, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertRemoveProjectWorktreeInput(input);
    return projectService.removeProjectWorktree(parsed.repoId, parsed.worktreePath, parsed.force === true);
  });

  ipcMain.handle(DESKTOP_IPC.removeStaleProjectWorktrees, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return projectService.removeStaleProjectWorktrees(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.listProjectFileTree, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertListProjectFileTreeInput(input);
    return projectService.listProjectFileTree(parsed.repoId, parsed.taskId ?? null, parsed.view);
  });

  ipcMain.handle(DESKTOP_IPC.listWorktreeDiffSummary, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertListProjectFileTreeInput(input);
    return projectService.listWorktreeDiffSummary(parsed.repoId, parsed.taskId ?? null);
  });

  ipcMain.handle(DESKTOP_IPC.listCommitHistory, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertListCommitHistoryInput(input);
    return projectService.listCommitHistory(parsed.repoId, parsed.taskId ?? null, parsed.limit);
  });

  ipcMain.handle(DESKTOP_IPC.previewProjectFile, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertPreviewProjectFileInput(input);
    return projectService.previewProjectFile(parsed.repoId, parsed.taskId ?? null, parsed.path);
  });

  ipcMain.handle(DESKTOP_IPC.startProjectTerminal, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertStartProjectTerminalInput(input);
    const workspace = await projectService.resolveWorkspacePath(parsed.repoId, parsed.taskId ?? null);
    return terminalService.start({
      webContentsId: event.sender.id,
      repoId: parsed.repoId,
      taskId: parsed.taskId ?? null,
      cwd: workspace.cwd,
      ...(parsed.cols === undefined ? {} : { cols: parsed.cols }),
      ...(parsed.rows === undefined ? {} : { rows: parsed.rows }),
    });
  });

  ipcMain.handle(DESKTOP_IPC.writeProjectTerminal, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertWriteProjectTerminalInput(input);
    terminalService.write(parsed.sessionId, parsed.data, event.sender.id);
  });

  ipcMain.handle(DESKTOP_IPC.pasteProjectTerminal, async (event, sessionId: unknown) => {
    assertTrustedSender(event);
    assertString(sessionId, "sessionId");
    terminalService.paste(sessionId, event.sender.id, clipboard.readText());
  });

  ipcMain.handle(DESKTOP_IPC.resizeProjectTerminal, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertResizeProjectTerminalInput(input);
    terminalService.resize(parsed.sessionId, parsed.cols, parsed.rows, event.sender.id);
  });

  ipcMain.handle(DESKTOP_IPC.detachProjectTerminal, async (event, sessionId: unknown) => {
    assertTrustedSender(event);
    assertString(sessionId, "sessionId");
    terminalService.detach(sessionId, event.sender.id);
  });

  ipcMain.handle(DESKTOP_IPC.stopProjectTerminal, async (event, sessionId: unknown) => {
    assertTrustedSender(event);
    assertString(sessionId, "sessionId");
    await terminalService.stop(sessionId, event.sender.id);
  });

  return () => {
    unsubscribeRunEvents();
    unsubscribeManagerFollowups();
    unsubscribeWorkflowEvents();
    unsubscribeLiveSessions();
    unsubscribeSpeechStreamEvents();
    unsubscribeUsageEvents();
    unsubscribePhoneBridgeEvents();
    void terminalService.stopAll().catch(console.error);
    for (const channel of Object.values(DESKTOP_IPC)) {
      if (
        channel !== DESKTOP_IPC.taskEvent
        && channel !== DESKTOP_IPC.workflowEvent
        && channel !== DESKTOP_IPC.liveSessionEvent
        && channel !== DESKTOP_IPC.deliveryCheckEvent
        && channel !== DESKTOP_IPC.terminalEvent
        && channel !== DESKTOP_IPC.speechStreamEvent
        && channel !== DESKTOP_IPC.usageEvent
        && channel !== DESKTOP_IPC.phoneBridgeEvent
        && channel !== DESKTOP_IPC.trayTaskOpened
      ) ipcMain.removeHandler(channel);
    }
  };
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url;
  if (!senderUrl || !isTrustedRendererUrl(senderUrl)) {
    throw new Error("Rejected IPC request from an untrusted renderer.");
  }
}

function preferredSystemLanguages(): string[] {
  // The renderer's navigator.languages is pinned to "en-US" in a packaged app
  // that ships no .lproj locale bundles, so the main process OS list is authoritative.
  const preferred = app.getPreferredSystemLanguages?.() ?? [];
  const locales = preferred.filter((locale): locale is string => typeof locale === "string" && locale.length > 0);
  return locales.length > 0 ? locales : [app.getLocale()].filter((locale): locale is string => locale.length > 0);
}

function assertString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must be a non-empty string.`);
  }
}

function assertAcceptDeliveryOptions(value: unknown): { skipCheck?: boolean; skipMerge?: boolean } {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null) {
    throw new Error("acceptDelivery options must be an object.");
  }
  const options = value as { skipCheck?: unknown; skipMerge?: unknown };
  if (options.skipCheck !== undefined && typeof options.skipCheck !== "boolean") {
    throw new Error("acceptDelivery skipCheck must be a boolean.");
  }
  if (options.skipMerge !== undefined && typeof options.skipMerge !== "boolean") {
    throw new Error("acceptDelivery skipMerge must be a boolean.");
  }
  return {
    ...(options.skipCheck === true ? { skipCheck: true } : {}),
    ...(options.skipMerge === true ? { skipMerge: true } : {}),
  };
}

function assertAppSettingsInput(value: unknown): AppSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("App settings must be an object.");
  }
  const settings = value as { deleteWorktreeOnAccept?: unknown; theme?: unknown };
  if (settings.deleteWorktreeOnAccept !== undefined && typeof settings.deleteWorktreeOnAccept !== "boolean") {
    throw new Error("deleteWorktreeOnAccept must be a boolean.");
  }
  if (settings.theme !== undefined && settings.theme !== "light" && settings.theme !== "dark") {
    throw new Error("theme must be light or dark.");
  }
  return {
    theme: settings.theme === "dark" ? settings.theme : "light",
    deleteWorktreeOnAccept: settings.deleteWorktreeOnAccept === true,
  };
}

function assertPossiblyEmptyString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string") {
    throw new Error(`${name} must be a string.`);
  }
}

function assertIntegerInRange(value: unknown, name: string, minimum: number, maximum: number): asserts value is number {
  if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
}

function assertCreateProjectInput(value: unknown): CreateProjectInput {
  const parsed = assertObject(value, "Create project", ["name", "parentPath", "initGit"]);
  assertString(parsed.name, "name");
  assertString(parsed.parentPath, "parentPath");
  if (parsed.initGit !== undefined && typeof parsed.initGit !== "boolean") {
    throw new Error("initGit must be a boolean when provided.");
  }
  return {
    name: parsed.name,
    parentPath: parsed.parentPath,
    ...(parsed.initGit !== undefined ? { initGit: parsed.initGit } : {}),
  };
}

function assertChooseDirectoryOptions(value: unknown): ChooseDirectoryOptions {
  if (value === undefined || value === null) return {};
  const parsed = assertObject(value, "Choose directory", ["title", "defaultPath"]);
  if (parsed.title !== undefined) assertString(parsed.title, "title");
  if (parsed.defaultPath !== undefined) assertString(parsed.defaultPath, "defaultPath");
  return {
    ...(parsed.title !== undefined ? { title: parsed.title as string } : {}),
    ...(parsed.defaultPath !== undefined ? { defaultPath: parsed.defaultPath as string } : {}),
  };
}

function assertInitGitRepositoryInput(value: unknown): InitGitRepositoryInput {
  const parsed = assertObject(value, "Init Git repository", ["directoryPath"]);
  assertString(parsed.directoryPath, "directoryPath");
  return { directoryPath: parsed.directoryPath };
}

function assertCreateInitialCommitInput(value: unknown): CreateInitialCommitInput {
  const parsed = assertObject(value, "Create initial commit", ["repoId"]);
  assertString(parsed.repoId, "repoId");
  return { repoId: parsed.repoId };
}

function assertCreateTaskInput(value: unknown): CreateTaskInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  assertString(input.title, "title");
  if (input.checkCommand !== undefined && typeof input.checkCommand !== "string") {
    throw new Error("checkCommand must be a string when provided.");
  }
  if (input.ownerAgentId !== undefined) assertString(input.ownerAgentId, "ownerAgentId");
  const owner = input.owner === undefined ? undefined : assertRosterOwner(input.owner);
  const placement = assertTaskPlacement(input.placement);
  const startMode = assertTaskStartMode(input.startMode);
  const scheduledAt = input.scheduledAt === undefined ? undefined : assertScheduledAt(input.scheduledAt);
  if (scheduledAt !== undefined && startMode !== "scheduled") {
    throw new Error("scheduledAt requires startMode scheduled.");
  }
  return {
    repoId: input.repoId,
    title: input.title,
    ...(typeof input.checkCommand === "string" ? { checkCommand: input.checkCommand } : {}),
    ...(input.runtimeTarget === undefined ? {} : { runtimeTarget: assertRuntimeTarget(input.runtimeTarget) }),
    accessMode: assertTaskAccessMode(input.accessMode),
    ...(typeof input.ownerAgentId === "string" ? { ownerAgentId: input.ownerAgentId } : {}),
    ...(owner ? { owner } : {}),
    ...(placement ? { placement } : {}),
    ...(startMode ? { startMode } : {}),
    ...(scheduledAt ? { scheduledAt } : {}),
  };
}

function assertTaskStartMode(value: unknown): TaskStartMode | undefined {
  if (value === undefined) return undefined;
  if (value !== "manual" && value !== "scheduled") {
    throw new Error("startMode must be manual or scheduled.");
  }
  return value;
}

function assertSetTaskPinnedInput(value: unknown): SetTaskPinnedInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task pin input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  if (typeof input.pinned !== "boolean") {
    throw new Error("pinned must be a boolean.");
  }
  return { taskId: input.taskId, pinned: input.pinned };
}

function assertSetTaskInitialMessageInput(value: unknown): SetTaskInitialMessageInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task initial message input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.initialMessage, "initialMessage");
  return { taskId: input.taskId, initialMessage: input.initialMessage };
}

function assertUpdateTaskScheduleInput(value: unknown): UpdateTaskScheduleInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task schedule input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  const startMode = assertTaskStartMode(input.startMode);
  if (!startMode) throw new Error("startMode is required.");
  const scheduledAt = input.scheduledAt === undefined ? undefined : assertScheduledAt(input.scheduledAt);
  if (startMode === "scheduled" && scheduledAt === undefined) {
    throw new Error("scheduledAt is required for scheduled tasks.");
  }
  if (startMode === "manual" && scheduledAt !== undefined) {
    throw new Error("scheduledAt requires startMode scheduled.");
  }
  return { taskId: input.taskId, startMode, ...(scheduledAt ? { scheduledAt } : {}) };
}

function assertScheduledAt(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || !Number.isFinite(Date.parse(value))) {
    throw new Error("scheduledAt must be a valid date-time.");
  }
  return value;
}

function assertRosterOwner(value: unknown): RosterOwner {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("owner must be an object.");
  const input = value as Record<string, unknown>;
  if (input.type !== "agent" && input.type !== "squad") throw new Error("owner type must be agent or squad.");
  assertString(input.id, "owner.id");
  return { type: input.type, id: input.id };
}

function assertCreateSquadInput(value: unknown): CreateSquadInput {
  return assertSquadFields(value, false) as CreateSquadInput;
}

function assertUpdateSquadInput(value: unknown): UpdateSquadInput {
  return assertSquadFields(value, true) as UpdateSquadInput;
}

function assertSquadFields(value: unknown, updating: boolean): CreateSquadInput & { id?: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Squad input must be an object.");
  }
  const input = value as Record<string, unknown>;
  const allowed = new Set([...(updating ? ["id"] : []), "name", "description", "icon", "color", "leaderAgentId", "memberAgentIds"]);
  const unknown = Object.keys(input).find((key) => !allowed.has(key));
  if (unknown) throw new Error(`Unknown Squad field: ${unknown}`);
  if (updating) assertString(input.id, "id");
  for (const field of ["name", "description", "icon", "color", "leaderAgentId"] as const) {
    if (typeof input[field] !== "string") throw new Error(`${field} must be a string.`);
  }
  if (!Array.isArray(input.memberAgentIds) || input.memberAgentIds.some((id) => typeof id !== "string" || !id.trim())) {
    throw new Error("memberAgentIds must be a list of Agent ids.");
  }
  return {
    ...(updating ? { id: String(input.id) } : {}),
    name: input.name as string,
    description: input.description as string,
    icon: input.icon as string,
    color: input.color as string,
    leaderAgentId: input.leaderAgentId as string,
    memberAgentIds: input.memberAgentIds as string[],
  };
}

function assertCreateAgentInput(value: unknown): CreateAgentInput {
  return assertAgentFields(value, false) as CreateAgentInput;
}

function assertSetAgentAvatarInput(value: unknown): SetAgentAvatarInput {
  const input = assertObject(value, "Agent avatar input", ["agentId", "mimeType", "data"]);
  assertString(input.agentId, "agentId");
  if (!AGENT_AVATAR_MIME_TYPES.includes(input.mimeType as ImageAttachmentMimeType)) {
    throw new Error("Agent avatar mime type is not supported.");
  }
  if (!(input.data instanceof Uint8Array) || input.data.byteLength === 0) {
    throw new Error("Agent avatar bytes are required.");
  }
  if (input.data.byteLength > MAX_AGENT_AVATAR_BYTES) {
    throw new Error("Agent avatar must be 1 MiB or smaller.");
  }
  return {
    agentId: input.agentId,
    mimeType: input.mimeType as ImageAttachmentMimeType,
    data: new Uint8Array(input.data),
  };
}

function assertUpdateAgentInput(value: unknown): UpdateAgentInput {
  const fields = assertAgentFields(value, true);
  return fields as UpdateAgentInput;
}

function assertAgentFields(value: unknown, updating: boolean): AgentEditableFields & { id?: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Agent input must be an object.");
  }
  const input = value as Record<string, unknown>;
  const allowed = new Set([
    ...(updating ? ["id"] : []),
    "name",
    "description",
    "instructions",
    "outputContract",
    "icon",
    "color",
    "workspaceMode",
    "accessCeiling",
    "runtimeDefaults",
    "continuityEnabled",
  ]);
  const unknown = Object.keys(input).find((key) => !allowed.has(key));
  if (unknown) throw new Error(`Unknown Agent field: ${unknown}`);
  if (updating) assertString(input.id, "id");
  for (const field of ["name", "description", "instructions", "outputContract", "icon", "color"] as const) {
    if (typeof input[field] !== "string") throw new Error(`${field} must be a string.`);
  }
  if (input.workspaceMode !== "read_only" && input.workspaceMode !== "read_write") {
    throw new Error("workspaceMode is invalid.");
  }
  if (input.continuityEnabled !== undefined && typeof input.continuityEnabled !== "boolean") {
    throw new Error("continuityEnabled must be a boolean.");
  }
  const accessCeiling = assertTaskAccessMode(input.accessCeiling);
  const runtimeDefaults = input.runtimeDefaults === null ? null : assertRuntimeTarget(input.runtimeDefaults);
  return {
    ...(updating ? { id: input.id as string } : {}),
    name: input.name as string,
    description: input.description as string,
    instructions: input.instructions as string,
    outputContract: input.outputContract as string,
    icon: input.icon as string,
    color: input.color as string,
    workspaceMode: input.workspaceMode,
    accessCeiling,
    runtimeDefaults,
    ...(input.continuityEnabled === undefined ? {} : { continuityEnabled: input.continuityEnabled }),
  };
}

function assertCreateAgentContinuityInput(value: unknown): CreateAgentContinuityInput {
  const input = assertObject(value, "Agent continuity input", ["agentId", "kind", "text"]);
  assertString(input.agentId, "agentId");
  assertString(input.kind, "continuityKind");
  if (!["collaboration_preference", "working_pattern", "role_lesson"].includes(input.kind)) {
    throw new Error("continuityKind is invalid.");
  }
  assertString(input.text, "continuityText");
  if (input.text.length > 600) throw new Error("continuityText is too long.");
  return {
    agentId: input.agentId,
    kind: input.kind as AgentContinuityKind,
    text: input.text,
  };
}

function assertUpdateAgentContinuityInput(value: unknown): UpdateAgentContinuityInput {
  const input = assertObject(value, "Agent continuity input", ["id", "text"]);
  assertString(input.id, "continuityId");
  assertString(input.text, "continuityText");
  if (input.text.length > 600) throw new Error("continuityText is too long.");
  return { id: input.id, text: input.text };
}

function assertStartPairWatchInput(value: unknown): StartPairWatchInput {
  const input = assertObject(value, "Pair watch input", ["taskId", "agentId", "message", "runtimeOverride"]);
  assertString(input.taskId, "taskId");
  assertString(input.agentId, "agentId");
  if (input.message !== undefined && (typeof input.message !== "string" || input.message.length > 4_000)) {
    throw new Error("message must be text no longer than 4,000 characters.");
  }
  return {
    taskId: input.taskId,
    agentId: input.agentId,
    ...(input.message !== undefined ? { message: input.message.trim() } : {}),
    ...(input.runtimeOverride === undefined ? {} : { runtimeOverride: assertRuntimeTarget(input.runtimeOverride) }),
  };
}

function assertStartSideChatInput(value: unknown): StartSideChatInput {
  const input = assertObject(value, "Side chat input", ["taskId", "agentId", "message", "runtimeOverride"]);
  assertString(input.taskId, "taskId");
  assertString(input.agentId, "agentId");
  if (typeof input.message !== "string" || input.message.length > 4_000) {
    throw new Error("message must be text no longer than 4,000 characters.");
  }
  return {
    taskId: input.taskId,
    agentId: input.agentId,
    message: input.message.trim(),
    ...(input.runtimeOverride === undefined ? {} : { runtimeOverride: assertRuntimeTarget(input.runtimeOverride) }),
  };
}

function assertResumeSideChatInput(value: unknown): ResumeSideChatInput {
  const input = assertObject(value, "Side chat resume input", ["runId", "message"]);
  assertString(input.runId, "runId");
  if (typeof input.message !== "string" || input.message.length > 4_000) {
    throw new Error("message must be text no longer than 4,000 characters.");
  }
  return { runId: input.runId, message: input.message.trim() };
}

function assertCreateHandoffTaskInput(value: unknown): CreateHandoffTaskInput {
  const input = assertObject(value, "Handoff input", ["taskId", "agentId", "note", "runtimeTarget"]);
  assertString(input.taskId, "taskId");
  assertString(input.agentId, "agentId");
  if (typeof input.note !== "string" || input.note.length > 4_000) {
    throw new Error("note must be text no longer than 4,000 characters.");
  }
  return {
    taskId: input.taskId,
    agentId: input.agentId,
    note: input.note.trim(),
    runtimeTarget: assertRuntimeTarget(input.runtimeTarget),
  };
}

function assertObject(value: unknown, label: string, allowedFields: string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  const input = value as Record<string, unknown>;
  assertOnlyFields(input, allowedFields, label);
  return input;
}

function assertOnlyFields(input: Record<string, unknown>, allowedFields: string[], label: string): void {
  const allowed = new Set(allowedFields);
  const unknown = Object.keys(input).find((field) => !allowed.has(field));
  if (unknown) throw new Error(`${label} contains an unknown field: ${unknown}`);
}

function assertTaskAccessMode(value: unknown): NonNullable<CreateTaskInput["accessMode"]> {
  if (value === undefined) return "ask";
  if (value !== "ask" && value !== "auto" && value !== "full") {
    throw new Error("accessMode must be ask, auto, or full.");
  }
  return value;
}

function assertTaskPlacement(value: unknown): CreateTaskInput["placement"] {
  if (value === undefined) return undefined;
  if (value !== "isolated" && value !== "primary") {
    throw new Error("placement must be isolated or primary.");
  }
  return value;
}

function assertRuntimeTarget(value: unknown): RuntimeTarget {
  if (value === undefined || value === null) {
    return { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null };
  }
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("runtimeTarget must be an object.");
  const target = value as Record<string, unknown>;
  if (target.runtimeId !== "opencode" && target.runtimeId !== "codex" && target.runtimeId !== "pi" && target.runtimeId !== "omp" && target.runtimeId !== "dsh" && target.runtimeId !== "agy") {
    throw new Error("runtimeTarget.runtimeId must be opencode, codex, pi, omp, dsh, or agy.");
  }
  if (target.profileId !== null && target.profileId !== undefined && typeof target.profileId !== "string") {
    throw new Error("runtimeTarget.profileId must be a string or null.");
  }
  if ((target.runtimeId === "opencode" || target.runtimeId === "pi" || target.runtimeId === "omp" || target.runtimeId === "dsh" || target.runtimeId === "agy") && target.profileId) {
    const label = target.runtimeId === "pi" ? "Pi" : target.runtimeId === "omp" ? "Oh My Pi" : target.runtimeId === "dsh" ? "DeepSeek Harness" : target.runtimeId === "agy" ? "Antigravity" : "OpenCode";
    throw new Error(`${label} does not support custom profiles.`);
  }
  let model: RuntimeTarget["model"] = null;
  if (target.model !== null && target.model !== undefined) {
    if (typeof target.model !== "object" || Array.isArray(target.model)) throw new Error("runtimeTarget.model must be an object or null.");
    const rawModel = target.model as Record<string, unknown>;
    assertString(rawModel.modelId, "runtimeTarget.model.modelId");
    if (rawModel.providerId !== null && rawModel.providerId !== undefined && typeof rawModel.providerId !== "string") {
      throw new Error("runtimeTarget.model.providerId must be a string or null.");
    }
    if ((target.runtimeId === "opencode" || target.runtimeId === "pi" || target.runtimeId === "omp") && typeof rawModel.providerId !== "string") {
      const label = target.runtimeId === "pi" ? "Pi" : target.runtimeId === "omp" ? "Oh My Pi" : "OpenCode";
      throw new Error(`${label} models require a provider id.`);
    }
    model = { providerId: typeof rawModel.providerId === "string" ? rawModel.providerId : null, modelId: rawModel.modelId };
  }
  if (target.reasoningEffort !== null && target.reasoningEffort !== undefined && typeof target.reasoningEffort !== "string") {
    throw new Error("runtimeTarget.reasoningEffort must be a string or null.");
  }
  return {
    runtimeId: target.runtimeId,
    profileId: typeof target.profileId === "string" && target.profileId.trim() ? target.profileId.trim() : null,
    model,
    reasoningEffort: typeof target.reasoningEffort === "string" && target.reasoningEffort.trim() ? target.reasoningEffort.trim() : null,
  };
}

function assertListRuntimeModelsInput(value: unknown): ListRuntimeModelsInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Runtime model input must be an object.");
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  return { repoId: input.repoId, target: assertRuntimeTarget(input.target) };
}

function assertInspectUsageInput(value: unknown): InspectUsageInput {
  const input = assertObject(value, "Usage input", ["includeExperimental"]);
  if (typeof input.includeExperimental !== "boolean") throw new Error("includeExperimental must be a boolean.");
  return { includeExperimental: input.includeExperimental };
}

function assertSetUsageCredentialInput(value: unknown): SetUsageCredentialInput {
  const input = assertObject(value, "Usage credential", ["providerId", "secret"]);
  if (
    input.providerId !== "grok"
    && input.providerId !== "kimi"
    && input.providerId !== "deepseek"
    && input.providerId !== "opencode"
    && input.providerId !== "gemini"
    && input.providerId !== "cursor"
  ) {
    throw new Error("providerId is not configurable.");
  }
  if (typeof input.secret !== "string") throw new Error("secret must be text.");
  const secret = input.secret.trim();
  if (!secret) throw new Error("secret is required.");
  if (secret.length > 8_192) throw new Error("secret is too long.");
  return { providerId: input.providerId, secret };
}

function assertTaskFollowupInput(value: unknown): TaskFollowupInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Follow-up input must be an object.");
  }
  const input = value as Record<string, unknown>;
  if (input.source === "manager-supervisor" || input.followupPolicy !== undefined) {
    throw new Error("Internal supervisor source cannot be sent from renderer.");
  }
  assertString(input.taskId, "taskId");
  if (typeof input.message !== "string") throw new Error("message must be text.");
  const attachments = assertImageAttachments(input.attachments);
  const messageId = input.messageId === undefined ? null : (assertString(input.messageId, "messageId"), input.messageId);
  const interrupt = input.interrupt === true;
  if (input.interrupt !== undefined && typeof input.interrupt !== "boolean") throw new Error("interrupt must be a boolean.");
  const discard = input.discard === true;
  if (input.discard !== undefined && typeof input.discard !== "boolean") throw new Error("discard must be a boolean.");
  if (interrupt && discard) throw new Error("A follow-up cannot be both interrupted and discarded.");
  const runId = input.runId === undefined ? null : (assertString(input.runId, "runId"), input.runId);
  const mentions = assertAgentMentions(input.mentions);
  if (runId && mentions.length > 0) throw new Error("A card follow-up cannot add new mentions.");
  if ((interrupt || discard) && (runId || mentions.length > 0)) throw new Error("An interrupted or discarded follow-up cannot target a direct conversation or add mentions.");
  if (!input.message.trim() && attachments.length === 0 && !((interrupt || discard) && messageId)) {
    throw new Error("A follow-up message or image attachment is required.");
  }
  const deliverAt = input.deliverAt === undefined ? null : (assertString(input.deliverAt, "deliverAt"), input.deliverAt);
  if (deliverAt && (interrupt || discard || runId || mentions.length > 0)) {
    throw new Error("A delayed send cannot interrupt, discard, target a direct conversation, or add mentions.");
  }
  return {
    taskId: input.taskId,
    message: input.message,
    ...(attachments.length ? { attachments } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...(runId ? { runId } : {}),
    ...(messageId ? { messageId } : {}),
    ...(interrupt ? { interrupt: true } : {}),
    ...(discard ? { discard: true } : {}),
    ...(deliverAt ? { deliverAt } : {}),
  };
}

/** Structured @mentions: at most 3 unique Agent ids, each with id and display name, and optional runtimeOverride. */
export function assertAgentMentions(value: unknown): AgentMention[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("mentions must be an array.");
  const mentions: AgentMention[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error("Each mention must be an object.");
    const record = entry as Record<string, unknown>;
    assertString(record.agentId, "mention agentId");
    assertString(record.name, "mention name");
    const runtimeOverride = record.runtimeOverride === undefined || record.runtimeOverride === null
      ? null
      : assertRuntimeTarget(record.runtimeOverride);
    if (seen.has(record.agentId)) continue;
    seen.add(record.agentId);
    if (seen.size > 3) throw new Error("Mention at most 3 Agents per message.");
    mentions.push({
      agentId: record.agentId,
      name: record.name,
      ...(runtimeOverride ? { runtimeOverride } : {}),
    });
  }
  return mentions;
}

function assertManagerDeskSendInput(value: unknown): ManagerDeskSendInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Desk input must be an object.");
  }
  const input = value as Record<string, unknown>;
  if (input.source === "manager-supervisor" || input.followupPolicy !== undefined) {
    throw new Error("Internal supervisor source cannot be sent from renderer.");
  }
  assertString(input.repoId, "repoId");
  if (typeof input.message !== "string") throw new Error("message must be text.");
  const attachments = assertImageAttachments(input.attachments);
  const messageId = input.messageId === undefined ? null : (assertString(input.messageId, "messageId"), input.messageId);
  const interrupt = input.interrupt === true;
  if (input.interrupt !== undefined && typeof input.interrupt !== "boolean") throw new Error("interrupt must be a boolean.");
  const discard = input.discard === true;
  if (input.discard !== undefined && typeof input.discard !== "boolean") throw new Error("discard must be a boolean.");
  const runId = input.runId === undefined ? null : (assertString(input.runId, "runId"), input.runId);
  const newSession = input.newSession === true;
  if (input.newSession !== undefined && typeof input.newSession !== "boolean") throw new Error("newSession must be a boolean.");
  if (newSession && runId) throw new Error("newSession cannot be combined with runId.");
  if (interrupt && discard) throw new Error("A follow-up cannot be both interrupted and discarded.");
  if (!input.message.trim() && attachments.length === 0 && !((interrupt || discard) && messageId)) {
    throw new Error("A follow-up message or image attachment is required.");
  }
  return {
    repoId: input.repoId,
    ...(input.entrustment !== undefined ? { entrustment: parseManagerEntrustmentScope(input.entrustment) } : {}),
    message: input.message,
    ...(attachments.length ? { attachments } : {}),
    ...(input.runtimeTarget !== undefined ? { runtimeTarget: assertRuntimeTarget(input.runtimeTarget) } : {}),
    ...(runId ? { runId } : {}),
    ...(newSession ? { newSession: true } : {}),
    ...(messageId ? { messageId } : {}),
    ...(interrupt ? { interrupt: true } : {}),
    ...(discard ? { discard: true } : {}),
  };
}

function assertTaskRunInput(value: unknown): TaskRunInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task run input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  const attachments = assertImageAttachments(input.attachments);
  return { taskId: input.taskId, ...(attachments.length ? { attachments } : {}) };
}

function assertAbortToolCallInput(value: unknown): AbortToolCallInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Abort tool call input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  const runId = typeof input.runId === "string" && input.runId.trim() ? input.runId.trim() : undefined;
  const callId = typeof input.callId === "string" && input.callId.trim() ? input.callId.trim() : undefined;
  const sessionId = typeof input.sessionId === "string" && input.sessionId.trim() ? input.sessionId.trim() : undefined;
  return {
    taskId: input.taskId.trim(),
    ...(runId !== undefined ? { runId } : {}),
    ...(callId !== undefined ? { callId } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
  };
}

function assertSetTaskPendingInitialAttachmentsInput(value: unknown): SetTaskPendingInitialAttachmentsInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task pending attachments input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  const attachments = assertImageAttachments(input.attachments);
  if (attachments.length === 0) throw new Error("At least one image attachment is required.");
  return { taskId: input.taskId, attachments };
}

function assertImageAttachments(value: unknown): ImageAttachmentInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("attachments must be an array.");
  if (value.length > 4) throw new Error("No more than 4 image attachments are allowed.");
  let totalBytes = 0;
  return value.map((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`attachments[${index}] must be an object.`);
    }
    const attachment = entry as Record<string, unknown>;
    if (typeof attachment.name !== "string" || !attachment.name.trim() || attachment.name.length > 160) {
      throw new Error(`attachments[${index}].name must be 1 to 160 characters.`);
    }
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(String(attachment.mimeType))) {
      throw new Error(`attachments[${index}].mimeType is not supported.`);
    }
    if (!(attachment.data instanceof Uint8Array) || attachment.data.byteLength === 0) {
      throw new Error(`attachments[${index}].data must contain image bytes.`);
    }
    if (attachment.data.byteLength > 10 * 1024 * 1024) {
      throw new Error(`attachments[${index}] is larger than 10 MB.`);
    }
    totalBytes += attachment.data.byteLength;
    if (totalBytes > 20 * 1024 * 1024) throw new Error("Image attachments exceed the 20 MB total limit.");
    return {
      name: attachment.name.trim(),
      mimeType: attachment.mimeType as ImageAttachmentInput["mimeType"],
      data: new Uint8Array(attachment.data),
    };
  });
}

function assertUpdateTaskRuntimeTargetInput(value: unknown): UpdateTaskRuntimeTargetInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task model input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  return { taskId: input.taskId, runtimeTarget: assertRuntimeTarget(input.runtimeTarget) };
}

function assertUpdateTaskRuntimeSelectionInput(value: unknown): UpdateTaskRuntimeSelectionInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task runtime selection input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  if (typeof input.runtimeSelection !== "object" || input.runtimeSelection === null || Array.isArray(input.runtimeSelection)) {
    throw new Error("runtimeSelection must be an object.");
  }
  const selection = input.runtimeSelection as Record<string, unknown>;
  if (selection.mode === "inherit") {
    if (selection.target !== null) throw new Error("Inherited runtime selection must have a null target.");
    return { taskId: input.taskId, runtimeSelection: { mode: "inherit", target: null } };
  }
  if (selection.mode !== "override") throw new Error("runtimeSelection.mode must be inherit or override.");
  return {
    taskId: input.taskId,
    runtimeSelection: { mode: "override", target: assertRuntimeTarget(selection.target) },
  };
}

function assertSetTaskTitleInput(value: unknown): SetTaskTitleInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task title input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.title, "title");
  if (input.label !== undefined) {
    if (typeof input.label !== "string" || !isTaskLabel(input.label)) {
      throw new Error(`label must be one of: ${TASK_LABELS.join(", ")}`);
    }
  }
  return {
    taskId: input.taskId,
    title: input.title,
    ...(input.label !== undefined ? { label: input.label as TaskLabel } : {}),
  };
}

function assertUpdateTaskOwnerInput(value: unknown): UpdateTaskOwnerInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task owner input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  return { taskId: input.taskId, owner: assertRosterOwner(input.owner) };
}

function assertUpdateTaskAccessModeInput(value: unknown): UpdateTaskAccessModeInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task access input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  return { taskId: input.taskId, accessMode: assertTaskAccessMode(input.accessMode) ?? "ask" };
}

function assertTranscribeSpeechInput(value: unknown): TranscribeSpeechInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Speech transcription input must be an object.");
  }
  const input = value as Record<string, unknown>;
  if (!(input.audio instanceof Uint8Array)) throw new Error("audio must be a byte array.");
  if (input.audio.byteLength < 44) throw new Error("audio must contain a WAV header and samples.");
  if (input.audio.byteLength > 16 * 1024 * 1024) throw new Error("audio exceeds the 16 MiB limit.");
  if (input.mimeType !== "audio/wav") throw new Error("Only 16 kHz WAV audio is accepted.");
  if (input.language !== undefined && typeof input.language !== "string") {
    throw new Error("language must be a string when provided.");
  }
  return {
    audio: input.audio,
    mimeType: input.mimeType,
    ...(typeof input.language === "string" ? { language: input.language.slice(0, 24) } : {}),
  };
}

function assertStartSpeechStreamInput(value: unknown): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Speech stream input must be an object.");
  }
  const input = value as Record<string, unknown>;
  if (input.language !== undefined && typeof input.language !== "string") {
    throw new Error("language must be a string when provided.");
  }
}

function assertSpeechStreamChunkInput(value: unknown): SpeechStreamChunkInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Speech stream chunk must be an object.");
  }
  const input = value as Record<string, unknown>;
  if (!(input.samples instanceof Uint8Array)) throw new Error("samples must be a byte array.");
  if (input.samples.byteLength === 0 || input.samples.byteLength % 2 !== 0) {
    throw new Error("samples must contain 16-bit PCM data.");
  }
  if (input.samples.byteLength > 1024 * 1024) throw new Error("samples exceed the 1 MiB chunk limit.");
  return { samples: input.samples };
}

function assertSynthesizeSpeechInput(value: unknown): SynthesizeSpeechInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Speech synthesis input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.text, "text");
  const text = input.text.trim();
  if (text.length > MAX_SPEECH_SYNTHESIS_CHARACTERS) throw new Error("Speech synthesis text exceeds the 1,200 character limit.");
  if (input.language !== undefined && typeof input.language !== "string") {
    throw new Error("language must be a string when provided.");
  }
  return {
    text,
    ...(typeof input.language === "string" ? { language: input.language.trim().slice(0, 24) } : {}),
  };
}

function assertGenerateCandidatesInput(value: unknown): GenerateCandidatesInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Candidate generation input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.inventoryHash, "inventoryHash");
  assertString(input.previewToken, "previewToken");
  return { taskId: input.taskId, inventoryHash: input.inventoryHash, previewToken: input.previewToken };
}

function assertStartMemoryInterviewInput(value: unknown): StartMemoryInterviewInput {
  const base = assertGenerateCandidatesInput(value);
  const input = value as Record<string, unknown>;
  if (input.locale !== undefined && typeof input.locale !== "string") throw new Error("locale must be a string when provided.");
  return {
    ...base,
    runtimeTarget: assertRuntimeTarget(input.runtimeTarget),
    ...(typeof input.locale === "string" ? { locale: input.locale.trim().slice(0, 32) } : {}),
  };
}

function assertCompleteMemoryInterviewInput(value: unknown): CompleteMemoryInterviewInput {
  return assertGenerateCandidatesInput(value);
}

function assertAnswerMemoryInterviewInput(value: unknown): AnswerMemoryInterviewInput {
  const base = assertGenerateCandidatesInput(value);
  const input = value as Record<string, unknown>;
  assertString(input.questionId, "questionId");
  if (typeof input.answer !== "string") throw new Error("answer must be a string.");
  if (input.answer.length > 4_000) throw new Error("answer is too long.");
  return { ...base, questionId: input.questionId, answer: input.answer };
}

function assertProjectMemoryInput(value: unknown): {
  repoId: string;
  inventoryHash: string;
  previewToken: string;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Project kickoff input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  assertString(input.inventoryHash, "inventoryHash");
  assertString(input.previewToken, "previewToken");
  return { repoId: input.repoId, inventoryHash: input.inventoryHash, previewToken: input.previewToken };
}

function assertStartProjectMemoryInterviewInput(value: unknown): StartProjectMemoryInterviewInput {
  const base = assertProjectMemoryInput(value);
  const input = value as Record<string, unknown>;
  if (input.locale !== undefined && typeof input.locale !== "string") throw new Error("locale must be a string when provided.");
  return {
    ...base,
    runtimeTarget: assertRuntimeTarget(input.runtimeTarget),
    ...(typeof input.locale === "string" ? { locale: input.locale.trim().slice(0, 32) } : {}),
  };
}

function assertAnswerProjectMemoryInterviewInput(value: unknown): AnswerProjectMemoryInterviewInput {
  const base = assertProjectMemoryInput(value);
  const input = value as Record<string, unknown>;
  assertString(input.questionId, "questionId");
  if (typeof input.answer !== "string") throw new Error("answer must be a string.");
  if (input.answer.length > 4_000) throw new Error("answer is too long.");
  return { ...base, questionId: input.questionId, answer: input.answer };
}

function assertCompleteProjectMemoryInterviewInput(value: unknown): CompleteProjectMemoryInterviewInput {
  return assertProjectMemoryInput(value);
}

function assertTaskPermissionResponseInput(value: unknown): TaskPermissionResponseInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Permission response input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.runId, "runId");
  assertString(input.sessionId, "sessionId");
  assertString(input.requestId, "requestId");
  if (input.reply !== "once" && input.reply !== "reject") {
    throw new Error("reply must be once or reject.");
  }
  return {
    taskId: input.taskId,
    runId: input.runId,
    sessionId: input.sessionId,
    requestId: input.requestId,
    reply: input.reply,
  };
}

function assertTaskQuestionResponseInput(value: unknown): TaskQuestionResponseInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Question response input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.runId, "runId");
  assertString(input.sessionId, "sessionId");
  assertString(input.requestId, "requestId");
  if (typeof input.answers !== "object" || input.answers === null || Array.isArray(input.answers)) {
    throw new Error("answers must be an object.");
  }
  const answers = Object.fromEntries(Object.entries(input.answers).map(([questionId, value]) => {
    if (!/^[a-zA-Z0-9._-]{1,120}$/.test(questionId)) throw new Error("answers contains an invalid question id.");
    if (!Array.isArray(value) || value.length > 20 || value.some((answer) => typeof answer !== "string" || answer.length > 2_000)) {
      throw new Error(`answers.${questionId} must be up to 20 text choices.`);
    }
    return [questionId, value.map((answer) => answer.trim())];
  }));
  if (input.reject !== undefined && typeof input.reject !== "boolean") throw new Error("reject must be a boolean.");
  return { taskId: input.taskId, runId: input.runId, sessionId: input.sessionId, requestId: input.requestId, answers, ...(input.reject === true ? { reject: true } : {}) };
}

function assertVerifyImpactedClaimInput(value: unknown): VerifyImpactedClaimInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Verify impacted claim input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.claimId, "claimId");
  return { taskId: input.taskId, claimId: input.claimId };
}

function assertVerifyProjectClaimInput(value: unknown): VerifyProjectClaimInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Verify project claim input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  assertString(input.claimId, "claimId");
  return { repoId: input.repoId, claimId: input.claimId };
}

function assertDeleteProjectClaimInput(value: unknown): DeleteProjectClaimInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Delete project claim input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  assertString(input.claimId, "claimId");
  assertString(input.expectedFileHash, "expectedFileHash");
  return { repoId: input.repoId, claimId: input.claimId, expectedFileHash: input.expectedFileHash };
}

function assertOptionalTaskId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error("taskId must be a string or null.");
  assertString(value, "taskId");
  return value;
}

function assertRemoveProjectWorktreeInput(value: unknown): RemoveProjectWorktreeInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Remove worktree input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  assertString(input.worktreePath, "worktreePath");
  if (!path.isAbsolute(input.worktreePath)) throw new Error("worktreePath must be an absolute path.");
  if (input.worktreePath.length > 1_024) throw new Error("worktreePath is too long.");
  if (input.force !== undefined && typeof input.force !== "boolean") throw new Error("force must be a boolean.");
  return {
    repoId: input.repoId,
    worktreePath: input.worktreePath,
    ...(input.force === true ? { force: true } : {}),
  };
}

function assertListProjectFileTreeInput(value: unknown): ListProjectFileTreeInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("File tree input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  const taskId = assertOptionalTaskId(input.taskId);
  const view = input.view === "changes" || input.view === "all" ? input.view : undefined;
  return { repoId: input.repoId, ...(taskId ? { taskId } : {}), ...(view ? { view } : {}) };
}

function assertListCommitHistoryInput(value: unknown): ListCommitHistoryInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Commit history input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  const taskId = assertOptionalTaskId(input.taskId);
  let limit: number | undefined;
  if (input.limit !== undefined && input.limit !== null) {
    if (typeof input.limit !== "number" || !Number.isFinite(input.limit) || input.limit <= 0) {
      throw new Error("limit must be a positive number.");
    }
    limit = Math.floor(input.limit);
  }
  return {
    repoId: input.repoId,
    ...(taskId ? { taskId } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

function assertMarkdownResourceInput(value: unknown): MarkdownResourceInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Markdown input must be an object.");
  const input = value as Record<string, unknown>;
  assertString(input.destination, "destination");
  if (input.destination.length > 16_384) throw new Error("Markdown destination is too long.");
  if (input.taskId !== null) assertString(input.taskId, "taskId");
  return { taskId: input.taskId as string | null, destination: input.destination };
}

function assertPreviewProjectFileInput(value: unknown): PreviewProjectFileInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("File preview input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  assertString(input.path, "path");
  const taskId = assertOptionalTaskId(input.taskId);
  return {
    repoId: input.repoId,
    path: parseWorkspaceRelativePath(input.path),
    ...(taskId ? { taskId } : {}),
  };
}

function assertStartProjectTerminalInput(value: unknown): StartProjectTerminalInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Terminal start input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  const taskId = assertOptionalTaskId(input.taskId);
  const cols = assertOptionalTerminalDimension(input.cols, "cols");
  const rows = assertOptionalTerminalDimension(input.rows, "rows");
  return {
    repoId: input.repoId,
    ...(taskId ? { taskId } : {}),
    ...(cols === undefined ? {} : { cols }),
    ...(rows === undefined ? {} : { rows }),
  };
}

function assertWriteProjectTerminalInput(value: unknown): WriteProjectTerminalInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Terminal write input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.sessionId, "sessionId");
  if (typeof input.data !== "string") throw new Error("data must be a string.");
  if (input.data.length === 0 || input.data.length > 8_192) {
    throw new Error("data must be between 1 and 8192 characters.");
  }
  return { sessionId: input.sessionId, data: input.data };
}

function assertResizeProjectTerminalInput(value: unknown): ResizeProjectTerminalInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Terminal resize input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.sessionId, "sessionId");
  assertIntegerInRange(input.cols, "cols", 1, 512);
  assertIntegerInRange(input.rows, "rows", 1, 512);
  return { sessionId: input.sessionId, cols: input.cols, rows: input.rows };
}

function assertOptionalTerminalDimension(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  assertIntegerInRange(value, name, 1, 512);
  return value;
}

function assertSaveProjectClaimInput(value: unknown): SaveProjectClaimInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Save project claim input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.repoId, "repoId");
  if (input.previousId !== null && typeof input.previousId !== "string") {
    throw new Error("previousId must be a string or null.");
  }
  if (input.expectedFileHash !== null && typeof input.expectedFileHash !== "string") {
    throw new Error("expectedFileHash must be a string or null.");
  }
  if (typeof input.claim !== "object" || input.claim === null || Array.isArray(input.claim)) {
    throw new Error("claim must be an object.");
  }
  const claim = input.claim as Record<string, unknown>;
  assertString(claim.id, "claim.id");
  assertString(claim.claim, "claim.claim");
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(claim.id)) throw new Error("claim.id has an invalid format.");
  if (claim.claim.length > 8_000) throw new Error("claim.claim is too long.");
  if (claim.type !== "decision" && claim.type !== "constraint" && claim.type !== "architecture_fact") {
    throw new Error("claim.type is invalid.");
  }
  if (claim.lifecycle !== "active" && claim.lifecycle !== "superseded" && claim.lifecycle !== "revoked") {
    throw new Error("claim.lifecycle is invalid.");
  }
  if (claim.policy !== "blocking" && claim.policy !== "advisory") throw new Error("claim.policy is invalid.");
  const optionalText = (field: string): string | null => {
    const raw = claim[field];
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== "string" || raw.length > 4_000) throw new Error(`claim.${field} is invalid.`);
    return raw;
  };
  if (!Array.isArray(claim.anchors) || claim.anchors.length > 100) throw new Error("claim.anchors is invalid.");
  const anchors = claim.anchors.map((raw, index) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`claim.anchors[${index}] is invalid.`);
    const anchor = raw as Record<string, unknown>;
    assertString(anchor.path, `claim.anchors[${index}].path`);
    if (anchor.watch !== "none" && anchor.watch !== "file" && anchor.watch !== "lines") throw new Error(`claim.anchors[${index}].watch is invalid.`);
    for (const field of ["lineStart", "lineEnd"] as const) {
      if (anchor[field] !== null && (!Number.isInteger(anchor[field]) || Number(anchor[field]) < 1)) {
        throw new Error(`claim.anchors[${index}].${field} is invalid.`);
      }
    }
    if (anchor.note !== null && typeof anchor.note !== "string") throw new Error(`claim.anchors[${index}].note is invalid.`);
    return {
      path: anchor.path,
      watch: anchor.watch as SaveProjectClaimInput["claim"]["anchors"][number]["watch"],
      lineStart: anchor.lineStart as number | null,
      lineEnd: anchor.lineEnd as number | null,
      note: anchor.note as string | null,
    };
  });
  if (!Array.isArray(claim.edges) || claim.edges.length > 100) throw new Error("claim.edges is invalid.");
  const edgeTypes = new Set(["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"]);
  const edges = claim.edges.map((raw, index) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`claim.edges[${index}] is invalid.`);
    const edge = raw as Record<string, unknown>;
    assertString(edge.target, `claim.edges[${index}].target`);
    if (typeof edge.type !== "string" || !edgeTypes.has(edge.type)) throw new Error(`claim.edges[${index}].type is invalid.`);
    if (edge.note !== null && typeof edge.note !== "string") throw new Error(`claim.edges[${index}].note is invalid.`);
    return { type: edge.type as SaveProjectClaimInput["claim"]["edges"][number]["type"], target: edge.target, note: edge.note as string | null };
  });
  if (!Array.isArray(claim.tags) || claim.tags.some((tag) => typeof tag !== "string") || claim.tags.length > 100) {
    throw new Error("claim.tags is invalid.");
  }
  return {
    repoId: input.repoId,
    previousId: input.previousId as string | null,
    expectedFileHash: input.expectedFileHash as string | null,
    claim: {
      id: claim.id,
      type: claim.type,
      lifecycle: claim.lifecycle,
      policy: claim.policy,
      claim: claim.claim,
      why: optionalText("why"),
      owner: optionalText("owner"),
      anchors,
      edges,
      tags: claim.tags as string[],
    },
  };
}

function isTrustedRendererUrl(senderUrl: string): boolean {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && developmentUrl) {
    try {
      return new URL(senderUrl).origin === new URL(developmentUrl).origin;
    } catch {
      return false;
    }
  }

  if (!senderUrl.startsWith("file:")) return false;
  try {
    const senderPath = path.resolve(fileURLToPath(senderUrl));
    const rendererDir = path.resolve(
      fileURLToPath(pathToFileURL(path.join(import.meta.dirname, "../renderer"))),
    );
    return senderPath === path.join(rendererDir, "index.html")
      || senderPath === path.join(rendererDir, "tray.html");
  } catch {
    return false;
  }
}
