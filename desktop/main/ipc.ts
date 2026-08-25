import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  DESKTOP_IPC,
  type AnswerMemoryInterviewInput,
  type CreateTaskInput,
  type CompleteMemoryInterviewInput,
  type GenerateCandidatesInput,
  type StartMemoryInterviewInput,
  type TaskFollowupInput,
  type TaskPermissionResponseInput,
  type TranscribeSpeechInput,
  type UpdateTaskModelInput,
  type VerifyImpactedClaimInput,
} from "../shared/ipc.js";
import { inspectOpenCodeInstallation } from "./opencode-service.js";
import { ProjectService } from "./project-service.js";
import { TaskRunService } from "./run-service.js";
import { LocalSpeechService } from "./speech-service.js";

export function registerDesktopIpc(
  projectService: ProjectService,
  runService: TaskRunService,
  speechService: LocalSpeechService,
): () => void {
  const unsubscribeRunEvents = runService.subscribe((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.taskEvent, event);
    }
  });

  ipcMain.handle(DESKTOP_IPC.inspectRuntime, async (event) => {
    assertTrustedSender(event);
    return inspectOpenCodeInstallation();
  });

  ipcMain.handle(DESKTOP_IPC.listRuntimeModels, async (event, repoId: unknown) => {
    assertTrustedSender(event);
    assertString(repoId, "repoId");
    return runService.listModels(repoId);
  });

  ipcMain.handle(DESKTOP_IPC.inspectSpeech, async (event) => {
    assertTrustedSender(event);
    return speechService.inspect();
  });

  ipcMain.handle(DESKTOP_IPC.transcribeSpeech, async (event, input: unknown) => {
    assertTrustedSender(event);
    return speechService.transcribe(assertTranscribeSpeechInput(input));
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

  ipcMain.handle(DESKTOP_IPC.updateTaskModel, async (event, input: unknown) => {
    assertTrustedSender(event);
    return runService.updateTaskModel(assertUpdateTaskModelInput(input));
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
      parsed.model ?? null,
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
  return {
    repoId: input.repoId,
    title: input.title,
    model: assertOptionalModelRef(input.model),
  };
}

function assertOptionalModelRef(value: unknown): NonNullable<CreateTaskInput["model"]> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("model must be an object or null.");
  }
  const model = value as Record<string, unknown>;
  assertString(model.providerId, "model.providerId");
  assertString(model.modelId, "model.modelId");
  return { providerId: model.providerId, modelId: model.modelId };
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

function assertUpdateTaskModelInput(value: unknown): UpdateTaskModelInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Task model input must be an object.");
  }
  const input = value as Record<string, unknown>;
  assertString(input.taskId, "taskId");
  return { taskId: input.taskId, model: assertOptionalModelRef(input.model) };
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
    model: assertOptionalModelRef(input.model),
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
