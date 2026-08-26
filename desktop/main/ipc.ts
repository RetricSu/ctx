import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  DESKTOP_IPC,
  type AnswerProjectMemoryInterviewInput,
  type AnswerMemoryInterviewInput,
  type AgentEditableFields,
  type CreateAgentInput,
  type CreateTaskInput,
  type CompleteMemoryInterviewInput,
  type CompleteProjectMemoryInterviewInput,
  type GenerateCandidatesInput,
  type ListRuntimeModelsInput,
  type RuntimeTarget,
  type SaveProjectClaimInput,
  type StartMemoryInterviewInput,
  type StartProjectMemoryInterviewInput,
  type SynthesizeSpeechInput,
  type TaskFollowupInput,
  type TaskPermissionResponseInput,
  type TranscribeSpeechInput,
  type UpdateTaskRuntimeTargetInput,
  type UpdateTaskRuntimeSelectionInput,
  type UpdateAgentInput,
  type UpdateTaskAccessModeInput,
  type VerifyImpactedClaimInput,
  type VerifyProjectClaimInput,
} from "../shared/ipc.js";
import { ProjectService } from "./project-service.js";
import { AgentService } from "./agent-service.js";
import { TaskRunService } from "./run-service.js";
import { LocalSpeechService } from "./speech-service.js";

export function registerDesktopIpc(
  projectService: ProjectService,
  agentService: AgentService,
  runService: TaskRunService,
  speechService: LocalSpeechService,
): () => void {
  const unsubscribeRunEvents = runService.subscribe((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.taskEvent, event);
    }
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

  ipcMain.handle(DESKTOP_IPC.chooseProject, async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "Select a Git repository",
    });
    if (result.canceled || !result.filePaths[0]) {
      return { cancelled: true, project: null };
    }
    return {
      cancelled: false,
      project: await projectService.selectRepository(result.filePaths[0]),
    };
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

  ipcMain.handle(DESKTOP_IPC.listTasks, async (event) => {
    assertTrustedSender(event);
    return projectService.listTasks();
  });

  ipcMain.handle(DESKTOP_IPC.createTask, async (event, input: unknown) => {
    assertTrustedSender(event);
    return projectService.createTask(assertCreateTaskInput(input));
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
    assertString(taskId, "taskId");
    return runService.runTask(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.sendTaskFollowup, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.sendFollowup(assertTaskFollowupInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.stopTask, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.stopTask(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.respondTaskPermission, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.respondPermission(assertTaskPermissionResponseInput(input));
  });

  ipcMain.handle(DESKTOP_IPC.runDeliveryReview, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.runDeliveryReview(taskId);
  });

  ipcMain.handle(DESKTOP_IPC.verifyImpactedClaim, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertVerifyImpactedClaimInput(input);
    return runService.verifyImpactedClaim(parsed.taskId, parsed.claimId);
  });

  ipcMain.handle(DESKTOP_IPC.acceptDelivery, async (event, taskId: unknown) => {
    assertTrustedSender(event);
    assertString(taskId, "taskId");
    return runService.acceptDelivery(taskId);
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

  ipcMain.handle(DESKTOP_IPC.verifyProjectClaim, async (event, input: unknown) => {
    assertTrustedSender(event);
    const parsed = assertVerifyProjectClaimInput(input);
    return projectService.verifyProjectClaim(parsed.repoId, parsed.claimId);
  });

  return () => {
    unsubscribeRunEvents();
    for (const channel of Object.values(DESKTOP_IPC)) {
      if (channel !== DESKTOP_IPC.taskEvent) ipcMain.removeHandler(channel);
    }
  };
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url;
  if (!senderUrl || !isTrustedRendererUrl(senderUrl)) {
    throw new Error("Rejected IPC request from an untrusted renderer.");
  }
}

function assertString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must be a non-empty string.`);
  }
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
  return {
    repoId: input.repoId,
    title: input.title,
    ...(typeof input.checkCommand === "string" ? { checkCommand: input.checkCommand } : {}),
    ...(input.runtimeTarget === undefined ? {} : { runtimeTarget: assertRuntimeTarget(input.runtimeTarget) }),
    accessMode: assertTaskAccessMode(input.accessMode),
    ...(typeof input.ownerAgentId === "string" ? { ownerAgentId: input.ownerAgentId } : {}),
  };
}

function assertCreateAgentInput(value: unknown): CreateAgentInput {
  return assertAgentFields(value, false) as CreateAgentInput;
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
    "role",
    "instructions",
    "outputContract",
    "icon",
    "color",
    "workspaceMode",
    "accessCeiling",
    "runtimeDefaults",
  ]);
  const unknown = Object.keys(input).find((key) => !allowed.has(key));
  if (unknown) throw new Error(`Unknown Agent field: ${unknown}`);
  if (updating) assertString(input.id, "id");
  for (const field of ["name", "description", "instructions", "outputContract", "icon", "color"] as const) {
    if (typeof input[field] !== "string") throw new Error(`${field} must be a string.`);
  }
  if (!["generalist", "builder", "reviewer", "qa", "custom"].includes(String(input.role))) {
    throw new Error("role is invalid.");
  }
  if (input.workspaceMode !== "read_only" && input.workspaceMode !== "read_write") {
    throw new Error("workspaceMode is invalid.");
  }
  const accessCeiling = assertTaskAccessMode(input.accessCeiling);
  const runtimeDefaults = input.runtimeDefaults === null ? null : assertRuntimeTarget(input.runtimeDefaults);
  return {
    ...(updating ? { id: input.id as string } : {}),
    name: input.name as string,
    description: input.description as string,
    role: input.role as AgentEditableFields["role"],
    instructions: input.instructions as string,
    outputContract: input.outputContract as string,
    icon: input.icon as string,
    color: input.color as string,
    workspaceMode: input.workspaceMode,
    accessCeiling,
    runtimeDefaults,
  };
}

function assertTaskAccessMode(value: unknown): NonNullable<CreateTaskInput["accessMode"]> {
  if (value === undefined) return "ask";
  if (value !== "ask" && value !== "auto" && value !== "full") {
    throw new Error("accessMode must be ask, auto, or full.");
  }
  return value;
}

function assertRuntimeTarget(value: unknown): RuntimeTarget {
  if (value === undefined || value === null) {
    return { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null };
  }
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("runtimeTarget must be an object.");
  const target = value as Record<string, unknown>;
  if (target.runtimeId !== "opencode" && target.runtimeId !== "codex") {
    throw new Error("runtimeTarget.runtimeId must be opencode or codex.");
  }
  if (target.profileId !== null && target.profileId !== undefined && typeof target.profileId !== "string") {
    throw new Error("runtimeTarget.profileId must be a string or null.");
  }
  if (target.runtimeId === "opencode" && target.profileId) {
    throw new Error("OpenCode does not support Codex CLI profiles.");
  }
  let model: RuntimeTarget["model"] = null;
  if (target.model !== null && target.model !== undefined) {
    if (typeof target.model !== "object" || Array.isArray(target.model)) throw new Error("runtimeTarget.model must be an object or null.");
    const rawModel = target.model as Record<string, unknown>;
    assertString(rawModel.modelId, "runtimeTarget.model.modelId");
    if (rawModel.providerId !== null && rawModel.providerId !== undefined && typeof rawModel.providerId !== "string") {
      throw new Error("runtimeTarget.model.providerId must be a string or null.");
    }
    if (target.runtimeId === "opencode" && typeof rawModel.providerId !== "string") {
      throw new Error("OpenCode models require a provider id.");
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

function assertTaskFollowupInput(value: unknown): TaskFollowupInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Follow-up input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  assertString(input.message, "message");
  return { taskId: input.taskId, message: input.message };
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

function assertSynthesizeSpeechInput(value: unknown): SynthesizeSpeechInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Speech synthesis input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.text, "text");
  const text = input.text.trim();
  if (text.length > 1_200) throw new Error("Speech synthesis text exceeds the 1,200 character limit.");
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
  assertString(input.sessionId, "sessionId");
  assertString(input.requestId, "requestId");
  if (input.reply !== "once" && input.reply !== "reject") {
    throw new Error("reply must be once or reject.");
  }
  return {
    taskId: input.taskId,
    sessionId: input.sessionId,
    requestId: input.requestId,
    reply: input.reply,
  };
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
    const expectedPath = path.resolve(
      fileURLToPath(pathToFileURL(path.join(__dirname, "../renderer/index.html"))),
    );
    return senderPath === expectedPath;
  } catch {
    return false;
  }
}
