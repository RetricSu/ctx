import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { MAX_SPEECH_SYNTHESIS_CHARACTERS } from "../shared/ipc.js";

const ipcSource = readFileSync(path.join(process.cwd(), "desktop", "main", "ipc.ts"), "utf8");
const preloadSource = readFileSync(path.join(process.cwd(), "desktop", "preload", "index.ts"), "utf8");

test("Markdown resource IPC validates the sender and input before scoped file access or opening links", () => {
  for (const endpoint of ["readMarkdownImage", "openMarkdownLink"]) {
    const handler = ipcSource.slice(ipcSource.indexOf(`ipcMain.handle(DESKTOP_IPC.${endpoint},`));
    assert.match(handler, /input: unknown\) => \{\s*assertTrustedSender\(event\);\s*const parsed = assertMarkdownResourceInput\(input\);/);
    assert.match(preloadSource, new RegExp(`ipcRenderer\\.invoke\\(DESKTOP_IPC\\.${endpoint}, input\\)`));
  }
  assert.match(ipcSource, /readMarkdownImage\(await markdownWorkspace\(parsed\.taskId\), parsed\.destination\)/);
  assert.match(ipcSource, /showItemInFolder\(await resolveMarkdownFile\(await markdownWorkspace\(parsed\.taskId\), target\.value\)\)/);
});

test("task text stream activation validates the sender and history waits for its live subscription", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.subscribeTaskEvents,[\s\S]*?assertTrustedSender\(event\);\s*assertString\(subscriptionId, "subscriptionId"\)/);
  assert.match(ipcSource, /subscriptionId\.length > 128/);
  assert.match(preloadSource, /listRunEvents: async[\s\S]*?await taskEventSubscriptionReady;[\s\S]*?ipcRenderer\.invoke\(DESKTOP_IPC\.listRunEvents/);
});

test("candidate generation IPC requires a preview inventory hash", () => {
  assert.match(ipcSource, /const parsed = assertGenerateCandidatesInput\(input\);/);
  assert.match(ipcSource, /projectService\.generateCandidates\(parsed\.taskId, parsed\.inventoryHash, parsed\.previewToken\)/);
  assert.match(ipcSource, /assertString\(input\.previewToken, "previewToken"\);/);
});

test("project memory interview keeps preview and answer validation in main", () => {
  assert.match(ipcSource, /projectService\.startMemoryInterview\(/);
  assert.match(ipcSource, /function assertStartMemoryInterviewInput/);
  assert.match(ipcSource, /input\.locale\.trim\(\)\.slice\(0, 32\)/);
  assert.match(ipcSource, /const parsed = assertAnswerMemoryInterviewInput\(input\);/);
  assert.match(ipcSource, /projectService\.answerMemoryInterview\(/);
  assert.match(ipcSource, /const parsed = assertCompleteMemoryInterviewInput\(input\);/);
  assert.match(ipcSource, /projectService\.completeMemoryInterview\(/);
  assert.match(ipcSource, /assertString\(input\.questionId, "questionId"\)/);
  assert.match(ipcSource, /input\.answer\.length > 4_000/);
});

test("Manager desk send and stop stay behind validated IPC", () => {
  assert.match(ipcSource, /return runService\.sendManagerDesk\(assertManagerDeskSendInput\(input\)\)/);
  assert.match(ipcSource, /return runService\.stopManagerDesk\(repoId\)/);
  assert.match(ipcSource, /function assertManagerDeskSendInput/);
  assert.match(ipcSource, /assertString\(input\.repoId, "repoId"\)/);
  assert.doesNotMatch(ipcSource, /runService\.sendFollowup\(assertManagerDeskSendInput/);
});

test("task result IPC transitions are owned by TaskRunService", () => {
  assert.match(ipcSource, /return runService\.runDeliveryReview\(taskId\);/);
  assert.match(ipcSource, /return runService\.verifyImpactedClaim\(parsed\.taskId, parsed\.claimId\);/);
  assert.match(ipcSource, /return runService\.acceptDelivery\(taskId, \{/);
  assert.match(ipcSource, /return runService\.stopDeliveryCheck\(taskId\)/);
  assert.match(ipcSource, /return runService\.deleteTask\(taskId\)/);
  assert.match(ipcSource, /return runService\.abandonTask\(taskId\)/);
  assert.doesNotMatch(ipcSource, /return projectService\.(runDeliveryReview|verifyImpactedClaim|acceptDelivery|setTaskStatus)/);
  assert.doesNotMatch(ipcSource, /recordProvisionalDecision/);
});

test("runtime catalog and selected target stay behind validated IPC", () => {
  assert.match(ipcSource, /const parsed = assertListRuntimeModelsInput\(input\);/);
  assert.match(ipcSource, /return runService\.listModels\(parsed\.repoId, parsed\.target\);/);
  assert.match(ipcSource, /return runService\.updateTaskRuntimeTarget\(assertUpdateTaskRuntimeTargetInput\(input\)\);/);
  assert.match(ipcSource, /runtimeTarget: assertRuntimeTarget\(input\.runtimeTarget\)/);
  assert.match(ipcSource, /runtimeTarget\.model\.modelId/);
  assert.match(ipcSource, /target\.runtimeId !== "opencode" && target\.runtimeId !== "codex" && target\.runtimeId !== "pi" && target\.runtimeId !== "omp" && target\.runtimeId !== "dsh"/);
});

test("queued task owner changes stay behind validated IPC", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.updateTaskOwner/);
  assert.match(ipcSource, /const parsed = assertUpdateTaskOwnerInput\(input\);/);
  assert.match(ipcSource, /return projectService\.setTaskOwner\(parsed\.taskId, parsed\.owner\);/);
  assert.match(ipcSource, /function assertUpdateTaskOwnerInput/);
  assert.match(ipcSource, /owner: assertRosterOwner\(input\.owner\)/);
});

test("queued task schedule changes stay behind validated IPC", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.updateTaskSchedule/);
  assert.match(ipcSource, /runService\.updateTaskSchedule\(assertUpdateTaskScheduleInput\(input\)\)/);
  assert.match(ipcSource, /scheduledAt is required for scheduled tasks/);
  assert.match(preloadSource, /updateTaskSchedule: \(input: UpdateTaskScheduleInput\) => ipcRenderer\.invoke\(DESKTOP_IPC\.updateTaskSchedule, input\)/);
});

test("first-message edits require a trusted sender and validated text before the queued-task guard", () => {
  const handler = ipcSource.slice(ipcSource.indexOf("ipcMain.handle(DESKTOP_IPC.setTaskInitialMessage"));
  assert.match(handler, /^ipcMain\.handle\(DESKTOP_IPC\.setTaskInitialMessage, async \(event, input: unknown\) => \{\s*assertTrustedSender\(event\);\s*const parsed = assertSetTaskInitialMessageInput\(input\);\s*await runService\.pauseTaskFollowups\(parsed\.taskId\);\s*return projectService\.setTaskInitialMessage\(parsed\.taskId, parsed\.initialMessage\);/);
  assert.match(ipcSource, /function assertSetTaskInitialMessageInput[\s\S]*?assertString\(input\.taskId, "taskId"\);\s*assertString\(input\.initialMessage, "initialMessage"\);/);
  assert.match(preloadSource, /setTaskInitialMessage: \(input: SetTaskInitialMessageInput\) => ipcRenderer\.invoke\(DESKTOP_IPC\.setTaskInitialMessage, input\)/);
});

test("usage reads stay behind the trusted main-process boundary", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.inspectUsage/);
  assert.match(ipcSource, /const snapshot = usageService\.snapshot\(parsed\);/);
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.refreshUsage/);
  assert.match(ipcSource, /return usageService\.refresh\(\);/);
  assert.match(ipcSource, /includeExperimental must be a boolean/);
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.setUsageCredential/);
  assert.match(ipcSource, /usageService\.setConfiguredSecret\(parsed\.providerId, parsed\.secret\)/);
  assert.match(ipcSource, /usageService\.onEvent/);
  assert.match(ipcSource, /DESKTOP_IPC\.usageEvent, payload/);
  assert.match(ipcSource, /channel !== DESKTOP_IPC\.usageEvent/);
  assert.match(ipcSource, /import \{ UsageService \} from "\.\/usage-service\.js";/);
  assert.match(preloadSource, /refreshUsage: \(\) => ipcRenderer\.invoke\(DESKTOP_IPC\.refreshUsage\)/);
  assert.match(preloadSource, /onUsageEvent: \(listener: \(payload: UsageEventPayload\) => void\)/);
});

test("the renderer receives the running Electron app version and source commit through read-only IPC", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.getAppInfo/);
  assert.match(ipcSource, /return \{ version: app\.getVersion\(\), commit: __APP_COMMIT__ \|\| null \};/);
  assert.match(preloadSource, /getAppInfo: \(\) => ipcRenderer\.invoke\(DESKTOP_IPC\.getAppInfo\)/);
});

test("global app settings are read and written through the project service", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.getAppSettings/);
  assert.match(ipcSource, /return projectService\.getAppSettings\(\);/);
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.updateAppSettings/);
  assert.match(ipcSource, /projectService\.updateAppSettings\(assertAppSettingsInput\(input\)\)/);
  assert.match(ipcSource, /function assertAppSettingsInput/);
  assert.match(ipcSource, /deleteWorktreeOnAccept must be a boolean/);
  assert.match(preloadSource, /getAppSettings: \(\) => ipcRenderer\.invoke\(DESKTOP_IPC\.getAppSettings\)/);
  assert.match(preloadSource, /updateAppSettings: \(settings: AppSettings\) => ipcRenderer\.invoke\(DESKTOP_IPC\.updateAppSettings, settings\)/);
});

test("Phone Bridge control stays behind trusted, validated IPC", () => {
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.inspectPhoneBridge/);
  assert.match(ipcSource, /return phoneBridge\.status\(\)/);
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.updatePhoneBridge/);
  assert.match(ipcSource, /enabled must be boolean/);
  assert.match(ipcSource, /port must be a number/);
  assert.match(preloadSource, /inspectPhoneBridge: \(\) => ipcRenderer\.invoke\(DESKTOP_IPC\.inspectPhoneBridge\)/);
  assert.match(preloadSource, /updatePhoneBridge: \(input: UpdatePhoneBridgeInput\) => ipcRenderer\.invoke\(DESKTOP_IPC\.updatePhoneBridge, input\)/);
  assert.match(ipcSource, /return phoneBridge\.startTunnel\(\)/);
  assert.match(ipcSource, /return phoneBridge\.stopTunnel\(\)/);
  assert.match(ipcSource, /phoneBridge\.subscribe/);
  assert.match(ipcSource, /DESKTOP_IPC\.phoneBridgeEvent, status/);
  assert.match(preloadSource, /onPhoneBridgeEvent: \(listener: \(status: PhoneBridgeStatus\) => void\)/);
});

test("context writes validate claim shape and keep project service as the mutation boundary", () => {
  assert.match(ipcSource, /const parsed = assertSaveProjectClaimInput\(input\);/);
  assert.match(ipcSource, /return projectService\.saveProjectClaim\(/);
  assert.match(ipcSource, /claim\.id has an invalid format/);
  assert.match(ipcSource, /const parsed = assertDeleteProjectClaimInput\(input\);/);
  assert.match(ipcSource, /return projectService\.deleteProjectClaim\(parsed\.repoId, parsed\.claimId, parsed\.expectedFileHash\);/);
  assert.match(ipcSource, /return projectService\.verifyProjectClaim\(parsed\.repoId, parsed\.claimId\);/);
});

test("local speech audio stays behind validated size, type, and sender checks", () => {
  assert.match(ipcSource, /return speechService\.transcribe\(assertTranscribeSpeechInput\(input\)\);/);
  assert.match(ipcSource, /input\.audio\.byteLength > 16 \* 1024 \* 1024/);
  assert.match(ipcSource, /input\.mimeType !== "audio\/wav"/);
  assert.match(ipcSource, /speechService\.synthesize\(parsed\.text, parsed\.language\)/);
  assert.match(ipcSource, /text\.length > MAX_SPEECH_SYNTHESIS_CHARACTERS/);
  assert.equal(MAX_SPEECH_SYNTHESIS_CHARACTERS, 1_200);
  assert.match(ipcSource, /ipcMain\.handle\(DESKTOP_IPC\.prepareSpeechSynthesis, async \(event\) => \{\s*assertTrustedSender\(event\);\s*return speechService\.prepareSynthesis\(\);/);
});

test("streaming speech channels validate chunks and broadcast partial events", () => {
  assert.match(ipcSource, /speechService\.startStream\(\)/);
  assert.match(ipcSource, /speechService\.pushStreamChunk\(assertSpeechStreamChunkInput\(input\)\.samples\)/);
  assert.match(ipcSource, /speechService\.endStream\(\)/);
  assert.match(ipcSource, /speechService\.cancelStream\(\)/);
  assert.match(ipcSource, /samples exceed the 1 MiB chunk limit/);
  assert.match(ipcSource, /samples must contain 16-bit PCM data/);
  assert.match(ipcSource, /speechService\.onStreamEvent/);
  assert.match(ipcSource, /DESKTOP_IPC\.speechStreamEvent, event/);
  assert.match(ipcSource, /channel !== DESKTOP_IPC\.speechStreamEvent/);
});

test("live session snapshots are broadcast separately from persisted run events", () => {
  assert.match(ipcSource, /runService\.subscribeLiveSessions/);
  assert.match(ipcSource, /DESKTOP_IPC\.liveSessionEvent, snapshot/);
  assert.match(ipcSource, /return runService\.listLiveSessions\(\);/);
  assert.match(ipcSource, /channel !== DESKTOP_IPC\.liveSessionEvent/);
});

test("speech language preference comes from the OS list in main, not the renderer locale", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.getPreferredSystemLanguages/);
  assert.match(ipcSource, /app\.getPreferredSystemLanguages/);
  assert.match(ipcSource, /preferredSystemLanguages\(\)/);
});

test("saved project navigation is exposed through a narrow read-only IPC", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.listProjects/);
  assert.match(ipcSource, /return projectService\.listProjects\(\);/);
});

test("project row actions reveal and remove through validated IPC", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.revealProject/);
  assert.match(ipcSource, /shell\.openPath\(await projectService\.getRepositoryRoot\(repoId\)\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.removeProject/);
  assert.match(ipcSource, /projectService\.removeProject\(repoId\)/);
});

test("project creation and git initialization use validated IPC", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.createProject/);
  assert.match(ipcSource, /projectService\.createProject\(parsed\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.chooseDirectory/);
  assert.match(ipcSource, /DESKTOP_IPC\.initGitRepository/);
  assert.match(ipcSource, /projectService\.initGitRepository\(parsed\.directoryPath\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.createInitialCommit/);
  assert.match(ipcSource, /projectService\.createInitialCommit\(parsed\.repoId\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.getDefaultProjectParent/);
});

test("task placement is validated in main", () => {
  assert.match(ipcSource, /function assertTaskPlacement/);
  assert.match(ipcSource, /placement must be isolated or primary/);
  assert.match(ipcSource, /const placement = assertTaskPlacement\(input\.placement\)/);
});

test("Squad roster writes use explicit validated IPC", () => {
  assert.match(ipcSource, /return agentService\.createSquad\(assertCreateSquadInput\(input\)\)/);
  assert.match(ipcSource, /return agentService\.updateSquad\(assertUpdateSquadInput\(input\)\)/);
  assert.match(ipcSource, /return agentService\.archiveSquad\(squadId\)/);
  assert.match(ipcSource, /return agentService\.setDefaultOwner\(assertRosterOwner\(owner\)\)/);
  assert.match(ipcSource, /Unknown Squad field/);
  assert.match(ipcSource, /owner type must be agent or squad/);
});

test("Agent roster writes use explicit validated IPC without renderer authority fields", () => {
  assert.match(ipcSource, /return agentService\.createAgent\(assertCreateAgentInput\(input\)\)/);
  assert.match(ipcSource, /return agentService\.updateAgent\(assertUpdateAgentInput\(input\)\)/);
  assert.match(ipcSource, /return agentService\.archiveAgent\(agentId\)/);
  assert.match(ipcSource, /return agentService\.setDefaultAgent\(agentId\)/);
  assert.match(ipcSource, /Unknown Agent field/);
  assert.match(ipcSource, /workspaceMode !== "read_only"/);
  assert.doesNotMatch(ipcSource, /input\.(repoRoot|serverUrl|command)/);
});

test("Agent avatars travel only through dedicated avatar IPC channels, not agent create/update", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.setAgentAvatar/);
  assert.match(ipcSource, /return agentService\.setAgentAvatar\(assertSetAgentAvatarInput\(input\)\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.clearAgentAvatar/);
  assert.match(ipcSource, /return agentService\.clearAgentAvatar\(agentId\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.readAgentAvatar/);
  assert.match(ipcSource, /return agentService\.readAgentAvatar\(storageId\)/);
  assert.match(ipcSource, /MAX_AGENT_AVATAR_BYTES/);
  assert.match(ipcSource, /function assertSetAgentAvatarInput/);
  assert.match(ipcSource, /Agent avatar mime type is not supported/);
  const agentFieldsStart = ipcSource.indexOf("function assertAgentFields");
  const agentFieldsEnd = ipcSource.indexOf("function assertUpdateAgentContinuityInput", agentFieldsStart);
  assert.ok(agentFieldsStart >= 0 && agentFieldsEnd > agentFieldsStart);
  assert.doesNotMatch(ipcSource.slice(agentFieldsStart, agentFieldsEnd), /avatar/i);
});

test("preload exposes the Agent avatar channels with the same typed surface", () => {
  assert.match(preloadSource, /setAgentAvatar: \(input: SetAgentAvatarInput\) => ipcRenderer\.invoke\(DESKTOP_IPC\.setAgentAvatar, input\)/);
  assert.match(preloadSource, /clearAgentAvatar: \(agentId: string\) => ipcRenderer\.invoke\(DESKTOP_IPC\.clearAgentAvatar, agentId\)/);
  assert.match(preloadSource, /readAgentAvatar: \(storageId: string\) => ipcRenderer\.invoke\(DESKTOP_IPC\.readAgentAvatar, storageId\)/);
});

test("Agent continuity stays explicit, bounded, and behind main-process validation", () => {
  assert.match(ipcSource, /return agentService\.listContinuity\(agentId\)/);
  assert.match(ipcSource, /return agentService\.createContinuity\(assertCreateAgentContinuityInput\(input\)\)/);
  assert.match(ipcSource, /return agentService\.retainContinuity\(id\)/);
  assert.match(ipcSource, /return agentService\.dismissContinuity\(id\)/);
  assert.match(ipcSource, /return agentService\.dismissContinuityCandidates\(agentId\)/);
  assert.match(ipcSource, /return agentService\.updateContinuity\(assertUpdateAgentContinuityInput\(input\)\)/);
  assert.match(ipcSource, /input\.text\.length > 600/);
});

test("side chat and handoff use narrow validated IPC", () => {
  assert.match(ipcSource, /return runService\.startSideChat\(assertStartSideChatInput\(input\)\)/);
  assert.match(ipcSource, /return runService\.finishSideChat\(runId\)/);
  assert.match(ipcSource, /return runService\.createHandoffTask\(assertCreateHandoffTaskInput\(input\)\)/);
  assert.doesNotMatch(ipcSource, /startWorkflow|respondWorkflowGate|listWorkflows|saveWorkflow/);
  assert.match(ipcSource, /message must be text no longer than 4,000 characters/);
  assert.match(ipcSource, /note must be text no longer than 4,000 characters/);
});

test("run conversation inspection and reveal stay behind validated IPC", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.inspectAgentRunConversation/);
  assert.match(ipcSource, /return runService\.inspectAgentRunConversation\(runId\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.revealAgentRunConversation/);
  assert.match(ipcSource, /runService\.revealAgentRunConversationPath\(runId\)/);
  assert.match(ipcSource, /shell\.showItemInFolder\(revealPath\)/);
  assert.doesNotMatch(ipcSource, /revealAgentRunConversation[\s\S]*openPath\(runId\)/);
});

test("handoff summary read stays behind a narrow validated IPC channel", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.getTaskHandoff/);
  assert.match(ipcSource, /return runService\.getTaskHandoff\(taskId\)/);
  assert.doesNotMatch(ipcSource, /return projectService\.(getTaskHandoff|latestHandoff)/);
});

test("stored image previews stay behind a narrow validated IPC channel", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.readImageAttachment/);
  assert.match(ipcSource, /assertString\(storageId, "storageId"\)/);
  assert.match(ipcSource, /return runService\.readImageAttachment\(storageId\)/);
});

test("worktree, file tree, and terminal stay behind validated IPC without renderer cwd or command authority", () => {
  assert.match(ipcSource, /return projectService\.listProjectWorktrees\(repoId\)/);
  assert.match(ipcSource, /return projectService\.removeProjectWorktree\(parsed\.repoId, parsed\.worktreePath, parsed\.force === true\)/);
  assert.match(ipcSource, /worktreePath must be an absolute path/);
  assert.match(ipcSource, /return projectService\.listProjectFileTree\(parsed\.repoId, parsed\.taskId \?\? null, parsed\.view\)/);
  assert.match(ipcSource, /return projectService\.listWorktreeDiffSummary\(parsed\.repoId, parsed\.taskId \?\? null\)/);
  assert.match(ipcSource, /return projectService\.listCommitHistory\(parsed\.repoId, parsed\.taskId \?\? null, parsed\.limit\)/);
  assert.match(ipcSource, /return projectService\.previewProjectFile\(parsed\.repoId, parsed\.taskId \?\? null, parsed\.path\)/);
  assert.match(ipcSource, /path: parseWorkspaceRelativePath\(input\.path\)/);
  assert.match(ipcSource, /projectService\.resolveWorkspacePath\(parsed\.repoId, parsed\.taskId \?\? null\)/);
  assert.match(ipcSource, /terminalService\.start\(\{/);
  assert.match(ipcSource, /taskId: parsed\.taskId \?\? null/);
  assert.match(ipcSource, /terminalService\.write\(parsed\.sessionId, parsed\.data, event\.sender\.id\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.pasteProjectTerminal/);
  assert.match(ipcSource, /assertTrustedSender\(event\);\s*assertString\(sessionId, "sessionId"\);\s*terminalService\.paste\(sessionId, event\.sender\.id, clipboard\.readText\(\)\)/);
  assert.match(ipcSource, /terminalService\.resize\(parsed\.sessionId, parsed\.cols, parsed\.rows, event\.sender\.id\)/);
  assert.match(ipcSource, /terminalService\.stop\(sessionId, event\.sender\.id\)/);
  assert.doesNotMatch(ipcSource, /input\.(cwd|command|shell|repoRoot)/);
  assert.match(ipcSource, /channel !== DESKTOP_IPC\.terminalEvent/);
  assert.doesNotMatch(ipcSource, /clipboard-read/);
  assert.match(ipcSource, /from "electron"/);
  assert.match(ipcSource, /clipboard/);
  assert.match(ipcSource, /clipboard\.readText\(\)/);

});

test("project acceptance check updates stay behind validated IPC", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.updateProjectAcceptCheck/);
  assert.match(ipcSource, /assertString\(parsed\.repoId, "repoId"\)/);
  // Clearing the gate sends an empty string, which must pass validation.
  assert.match(ipcSource, /assertPossiblyEmptyString\(parsed\.acceptCheck, "acceptCheck"\)/);
  assert.doesNotMatch(ipcSource, /assertString\(parsed\.acceptCheck/);
  assert.match(ipcSource, /assertIntegerInRange\(parsed\.acceptCheckTimeoutMs/);
  assert.match(ipcSource, /projectService\.updateProjectAcceptCheck\(parsed\.repoId, parsed\.acceptCheck, parsed\.acceptCheckTimeoutMs\)/);
  assert.match(ipcSource, /event\.sender\.send\(DESKTOP_IPC\.deliveryCheckEvent, payload\)/);
  assert.match(ipcSource, /return runService\.getLatestDeliveryReview\(taskId\)/);
});

test("supervisor mode updates stay behind validated IPC and reject renderer spoofing", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.updateProjectSupervisorMode/);
  assert.match(ipcSource, /assertString\(parsed\.repoId, "repoId"\)/);
  assert.match(ipcSource, /isManagerSupervisorMode\(parsed\.mode\)/);
  assert.match(ipcSource, /projectService\.updateProjectSupervisorMode/);
  assert.match(ipcSource, /runService\.notifyRepoChanged\(parsed\.repoId\)/);
  assert.match(ipcSource, /input\.source === "manager-supervisor"/);
});

test("todo image attachments park through dedicated validated IPC and clear on first run", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.setTaskPendingInitialAttachments/);
  assert.match(ipcSource, /return runService\.setTaskPendingInitialAttachments\(assertSetTaskPendingInitialAttachmentsInput\(input\)\)/);
  assert.match(ipcSource, /function assertSetTaskPendingInitialAttachmentsInput/);
  assert.match(ipcSource, /At least one image attachment is required/);
  assert.match(ipcSource, /runService\.runTask\(input\.taskId, input\.attachments\)/);
  assert.match(preloadSource, /setTaskPendingInitialAttachments: \(input: SetTaskPendingInitialAttachmentsInput\) => ipcRenderer\.invoke\(DESKTOP_IPC\.setTaskPendingInitialAttachments, input\)/);
});

test("tray preview stays behind a bounded inspect/open IPC and trusts tray.html", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.inspectTrayPreview/);
  assert.match(ipcSource, /await inspectTrayPreview\(\{/);
  assert.match(ipcSource, /assertString\(selectedTaskId, "selectedTaskId"\)/);
  assert.match(ipcSource, /DESKTOP_IPC\.openTaskFromTray/);
  assert.match(ipcSource, /The tray can only open a project task/);
  assert.match(ipcSource, /channel !== DESKTOP_IPC\.trayTaskOpened/);
  assert.match(ipcSource, /senderPath === path\.join\(rendererDir, "tray.html"\)/);
  assert.match(preloadSource, /inspectTrayPreview: \(selectedTaskId\?: string \| null, history\?: TrayHistoryWindow\): Promise<TrayPreview> => ipcRenderer\.invoke\(DESKTOP_IPC\.inspectTrayPreview, selectedTaskId \?\? null, history\)/);
  assert.match(preloadSource, /openTaskFromTray: \(taskId\?: string \| null\) => ipcRenderer\.invoke\(DESKTOP_IPC\.openTaskFromTray, taskId \?\? null\)/);
  assert.match(preloadSource, /setTrayHeight: \(height: number\): Promise<number> => ipcRenderer\.invoke\(DESKTOP_IPC\.setTrayHeight, height\)/);
  assert.match(preloadSource, /onTrayTaskOpened/);
  assert.match(ipcSource, /DESKTOP_IPC\.setTrayHeight/);
  assert.match(ipcSource, /assertIntegerInRange\(heightInput, "tray height", 200, 4000\)/);
});

test("tool call abort stays behind validated IPC and calls runService.abortToolCall", () => {
  assert.match(ipcSource, /DESKTOP_IPC\.abortToolCall/);
  assert.match(ipcSource, /const parsed = assertAbortToolCallInput\(input\);/);
  assert.match(ipcSource, /return runService\.abortToolCall\(parsed\);/);
  assert.match(ipcSource, /function assertAbortToolCallInput/);
  assert.match(preloadSource, /abortToolCall: \(input: AbortToolCallInput\) => ipcRenderer\.invoke\(DESKTOP_IPC\.abortToolCall, input\)/);
});

test("follow-up mention IPC preserves runtimeOverride and validates through assertRuntimeTarget", () => {
  assert.match(ipcSource, /function assertAgentMentions/);
  assert.match(ipcSource, /record\.runtimeOverride === undefined \|\| record\.runtimeOverride === null/);
  assert.match(ipcSource, /assertRuntimeTarget\(record\.runtimeOverride\)/);
  assert.match(ipcSource, /\.\.\.\(runtimeOverride \? \{ runtimeOverride \} : \{\}\)/);
});
