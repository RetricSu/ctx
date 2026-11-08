import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const rendererRoot = path.join(process.cwd(), "desktop", "renderer", "src");
const appSource = readFileSync(path.join(rendererRoot, "App.tsx"), "utf8");
const composerSource = readFileSync(path.join(rendererRoot, "components", "Composer.tsx"), "utf8");
const composerControlsSource = readFileSync(path.join(rendererRoot, "components", "ComposerControls.tsx"), "utf8");
const composerIntentStoreSource = readFileSync(path.join(rendererRoot, "composer-intent-store.ts"), "utf8");
const composerAvailabilitySource = readFileSync(path.join(rendererRoot, "composer-availability.ts"), "utf8");
const composerModeSource = readFileSync(path.join(rendererRoot, "composer-mode.ts"), "utf8");
const projectHomeSource = readFileSync(path.join(rendererRoot, "components", "ProjectHome.tsx"), "utf8");
const taskThreadSource = readFileSync(path.join(rendererRoot, "components", "TaskThread.tsx"), "utf8");
const taskTitleMenuSource = readFileSync(path.join(rendererRoot, "components", "TaskTitleMenu.tsx"), "utf8");
const imagePreviewSource = readFileSync(path.join(rendererRoot, "components", "ImagePreview.tsx"), "utf8");
const runtimePickerSource = readFileSync(path.join(rendererRoot, "components", "RuntimeTargetPicker.tsx"), "utf8");
const sidebarSource = readFileSync(path.join(rendererRoot, "components", "Sidebar.tsx"), "utf8");
const acceptanceCheckSource = readFileSync(path.join(rendererRoot, "components", "AcceptanceCheckDialog.tsx"), "utf8");
const agentManagerSource = readFileSync(path.join(rendererRoot, "components", "AgentManager.tsx"), "utf8");
const workflowRailSource = readFileSync(path.join(rendererRoot, "components", "WorkflowRail.tsx"), "utf8");
const deliveryCheckSource = readFileSync(path.join(rendererRoot, "delivery-check.ts"), "utf8");
const sideChatDrawerSource = readFileSync(path.join(rendererRoot, "components", "SideChatDrawer.tsx"), "utf8");
const sideChatStateSource = readFileSync(path.join(rendererRoot, "side-chat-state.ts"), "utf8");
const usagePanelSource = readFileSync(path.join(rendererRoot, "components", "UsagePanel.tsx"), "utf8");
const contextSource = readFileSync(path.join(rendererRoot, "components", "ContextWorkspace.tsx"), "utf8");
const conversationSource = readFileSync(path.join(rendererRoot, "components", "Conversation.tsx"), "utf8");
const conversationMarkdownSource = readFileSync(path.join(rendererRoot, "components", "conversation-markdown.ts"), "utf8");
const conversationReconnectSource = readFileSync(path.join(rendererRoot, "components", "conversation-reconnect.ts"), "utf8");
const traySource = readFileSync(path.join(rendererRoot, "tray.tsx"), "utf8");
const trayCardSource = readFileSync(path.join(rendererRoot, "components", "TrayPreviewCard.tsx"), "utf8");
const sharedRemindersSource = readFileSync(path.join(process.cwd(), "desktop", "shared", "reminders.ts"), "utf8");
const threadAttachmentsSource = readFileSync(path.join(rendererRoot, "components", "thread-attachments.tsx"), "utf8");
const deskConversationSource = readFileSync(path.join(rendererRoot, "components", "DeskConversation.tsx"), "utf8");
const deskPanelSource = readFileSync(path.join(rendererRoot, "components", "DeskPanel.tsx"), "utf8");
const deskSessionsSource = readFileSync(path.join(rendererRoot, "components", "DeskSessions.tsx"), "utf8");
const deskStripSource = readFileSync(path.join(rendererRoot, "components", "DeskStrip.tsx"), "utf8");
const deskComposerSource = readFileSync(path.join(rendererRoot, "components", "DeskComposer.tsx"), "utf8");
const taskFloorComponentSource = readFileSync(path.join(rendererRoot, "components", "TaskFloor.tsx"), "utf8");
const taskFloorSource = readFileSync(path.join(rendererRoot, "task-floor.ts"), "utf8");
const taskSearchSource = readFileSync(path.join(rendererRoot, "components", "TaskSearchDialog.tsx"), "utf8");
const squadMemberCardSource = readFileSync(path.join(rendererRoot, "components", "SquadMemberCard.tsx"), "utf8");
const directForwardSource = readFileSync(path.join(rendererRoot, "direct-forward.ts"), "utf8");
const voiceSource = readFileSync(path.join(rendererRoot, "hooks", "useVoiceInput.ts"), "utf8");
const speechPlaybackSource = readFileSync(path.join(rendererRoot, "hooks", "useSpeechPlayback.ts"), "utf8");
const dismissibleDetailsSource = readFileSync(path.join(rendererRoot, "hooks", "useDismissibleDetails.ts"), "utf8");
const remindersSource = readFileSync(path.join(rendererRoot, "reminders.ts"), "utf8");

test("Codex-style shell is project-first and keeps one composer for tasks and follow-ups", () => {
  assert.match(appSource, /<Sidebar/);
  assert.match(appSource, /<ProjectHome/);
  assert.match(appSource, /<TaskThread/);
  assert.match(appSource, /<Composer/);
  assert.match(composerSource, /event\.key !== "Enter"/);
  assert.match(composerSource, /event\.shiftKey/);
  assert.match(composerSource, /onCompositionStart/);
  assert.match(composerSource, /composingRef\.current/);
  assert.match(appSource, /mergeSidebarProjects\(current, nextProjects\)/);
  assert.match(sidebarSource, /onNewPrimaryTask/);
  assert.match(sidebarSource, /onOpenProjectReview/);
  assert.match(appSource, /onOpenProjectReview=\{openProjectReview\}/);
  assert.match(appSource, /openProjectReview = useCallback/);
  assert.match(appSource, /api\.revealProject\(repoId\)/);
  assert.match(appSource, /api\.removeProject\(repoId\)/);
  assert.match(appSource, /placement: pendingPrimaryTask \? "primary" : "isolated"/);
});

test("workspace refreshes and run hydration are coalesced instead of running per event", () => {
  assert.match(appSource, /createSingleFlight\(\(\) => runWorkspaceRefreshRef\.current\(\)\)/);
  assert.match(appSource, /runHydration\.claim\(selectedTask\.id, runsToHydrate\)/);
  assert.match(appSource, /if \(cancelled\) \{[\s\S]{0,200}?claim\.release\(\);/, "a superseded hydration pass must release its claim");
  assert.match(appSource, /onlyPending\(mainRuns\)\.map\(/);
  assert.match(appSource, /onlyPending\(sideHydrate\)\.map\(/);
  assert.match(appSource, /onlyPending\(memberHydrate\)\.map\(/);
});

test("opening reminders marks the current reminders seen", () => {
  assert.match(sharedRemindersSource, /ctx-desktop:seen-reminders/);
  assert.match(sidebarSource, /markCurrentRemindersSeen/);
  assert.match(sidebarSource, /markTaskReminderSeen/);
  assert.match(sidebarSource, /props\.selectedTaskId/);
  assert.match(sidebarSource, /unseenCount > 0 \? <i aria-hidden="true" \/> : null/);
  assert.match(sidebarSource, /if \(event\.currentTarget\.open\) markCurrentRemindersSeen\(\)/);
});

test("saved projects and tasks drive the sidebar instead of a single transient project", () => {
  assert.match(appSource, /api\.listProjects\(\)/);
  assert.match(appSource, /api\.listTasks\(\)/);
  assert.match(appSource, /api\.listAgents\(\)/);
  assert.match(sidebarSource, /props\.projects\.map/);
  assert.match(sidebarSource, /props\.tasks\.filter\(\(task\) => task\.repoId === project\.repoId\)/);
  assert.match(appSource, /ctx-desktop:last-project/);
});

test("New task uses the default inbox instead of the selected project", () => {
  assert.match(appSource, /const startInboxTask = useCallback/);
  assert.doesNotMatch(sidebarSource, /onNewTask/);
  assert.match(projectHomeSource, /isInboxProject\(props\.project\)/);
  assert.match(sidebarSource, /isInboxProject\(project\)/);
  assert.match(sidebarSource, /isInboxProject\(project\) \? null : \(/);
});

test("Agent Dock separates the new-task default from task ownership and runtime health", () => {
  assert.match(appSource, /ownerAgentId: selectedDraftAgent\.id/);
  assert.match(appSource, /if \(!selectedTaskId\) \{\s*setSelectedAgentId\(agentId\);\s*setSelectedOwner\(\{ type: "agent", id: agentId \}\);/);
  assert.match(appSource, /owner: draftOwner/);
  assert.match(appSource, /api\.updateTaskRuntimeTarget/);
  assert.doesNotMatch(appSource, /updateTaskRuntimeTarget[\s\S]{0,160}setSelectedAgentId/);
});

test("Agent Dock exposes a provider-aware usage view with explicit unavailable states", () => {
  assert.match(sidebarSource, /agentDockPane === "usage"/);
  assert.match(sidebarSource, /onOpenUsage/);
  assert.match(appSource, /const inspectUsage = useCallback/);
  assert.match(appSource, /api\.inspectUsage\(\{/);
  assert.match(appSource, /api\.setUsageCredential\(\{ providerId, secret \}\)/);
  assert.match(appSource, /api\.onUsageEvent/);
  assert.match(appSource, /api\.refreshUsage/);
  assert.match(appSource, /api\.inspectUsage\(\{ includeExperimental: true \}\)/);
  assert.doesNotMatch(appSource, /experimentalUsageEnabled|loadExperimentalUsagePreference/);
  assert.match(appSource, /usage=\{usageSnapshot\}/);
  assert.match(usagePanelSource, /partitionUsageProviders/);
  assert.match(usagePanelSource, /schema-changed/);
  assert.match(usagePanelSource, /UsageProfileStrip/);
  assert.match(usagePanelSource, /profile\.scope === "api"/);
  assert.doesNotMatch(usagePanelSource, /api_key/);
});

test("Agent Dock settings show About/version and the accept-worktree policy toggle", () => {
  assert.match(sidebarSource, /aria-checked=\{props\.appSettings\.theme === "dark"\}/);
  assert.match(sidebarSource, /onUpdateAppSettings\?\.\(\{ \.\.\.appSettings, theme: appSettings\.theme === "dark" \? "light" : "dark" \}\);/);
  assert.match(sidebarSource, /appSettings\?: AppSettings \| null;/);
  assert.match(appSource, /onUpdateAppSettings=\{\(settings\) => void updateAppSettings\(settings\)\}/);
  assert.match(appSource, /saved\.deleteWorktreeOnAccept !== appSettings\.deleteWorktreeOnAccept/);
  assert.match(sidebarSource, /agentDockPane === "settings"/);
  assert.match(sidebarSource, /props\.appCommit \?/);
  assert.match(appSource, /api\.getAppInfo\(\)/);
  // The app-global worktree retention policy lives in the WorktreeManager modal,
  // opened from the Settings pane button.
  const worktreeSource = readFileSync(path.join(rendererRoot, "components", "WorktreeManager.tsx"), "utf8");
  assert.match(worktreeSource, /appSettings\.deleteWorktreeOnAccept/);
  assert.match(worktreeSource, /role="switch"/);
  assert.doesNotMatch(sidebarSource, /disabled=\{!props\.activeRepoId\}/);
  assert.match(appSource, /api\.getAppSettings\(\)/);
  assert.match(appSource, /api\.updateAppSettings\(settings\)/);
  const settingsPaneSource = sidebarSource.match(/agentDockPane === "settings"\s*\?\s*\([\s\S]*?\)\s*:\s*\(/)?.[0] ?? "";
  assert.ok(settingsPaneSource, "settings pane block must be found");
  assert.match(settingsPaneSource, /role="switch"/);
});

test("Agent Dock settings control the authenticated Manager phone line", () => {
  assert.match(sidebarSource, /props\.onUpdate\(\{ resetPin: true \}\)/);
  assert.match(sidebarSource, /navigator\.clipboard\.writeText\(props\.status\.localUrl\)/);
  assert.match(appSource, /api\.inspectPhoneBridge\(\)/);
  assert.match(appSource, /api\.updatePhoneBridge\(input\)/);
  assert.match(sidebarSource, /QRCode\.toDataURL\(installUrl/);
  assert.match(appSource, /api\.startPhoneTunnel\(\)/);
  assert.match(appSource, /api\.stopPhoneTunnel\(\)/);
  assert.match(appSource, /api\.onPhoneBridgeEvent\(setPhoneBridge\)/);
});

test("menu-like details dismiss on outside interaction and Escape", () => {
  assert.match(composerControlsSource, /useDismissibleDetails\(accessMenuRef, startNowMenuRef, agentMenuRef\)/);
  assert.match(runtimePickerSource, /useDismissibleDetails\(menuRef\)/);
  assert.match(sidebarSource, /useDismissibleDetails\(agentDockRef, remindersRef, projectMenuRef\)/);
  assert.match(contextSource, /useDismissibleDetails\(panelRef\)/);
  assert.match(dismissibleDetailsSource, /addEventListener\("pointerdown"/);
  assert.match(dismissibleDetailsSource, /addEventListener\("focusin"/);
  assert.match(dismissibleDetailsSource, /event\.key !== "Escape"/);
  assert.match(dismissibleDetailsSource, /details\.open = false/);
});

test("project creation and git initialization flows provide dedicated dialogs and auto-commit actions", () => {
  assert.match(appSource, /<CreateProjectDialog/);
  assert.match(appSource, /<GitInitConfirmDialog/);
  assert.match(appSource, /api\.createProject\(input\)/);
  assert.match(appSource, /api\.initGitRepository\(\{ directoryPath \}\)/);
  assert.match(appSource, /api\.createInitialCommit\(\{ repoId: activeProject\.repoId \}\)/);
});

test("Agent continuity requires an explicit retain or dismiss decision", () => {
  assert.match(agentManagerSource, /ctxDesktop[?!]\.listAgentContinuity/);
  assert.match(agentManagerSource, /ctxDesktop\?\.retainAgentContinuity/);
  assert.match(agentManagerSource, /ctxDesktop\?\.dismissAgentContinuity/);
  assert.match(agentManagerSource, /ctxDesktop\?\.updateAgentContinuity/);
});

test("task Agent actions choose the action before its Agent and runtime", () => {
  // Handing off starts a new task and gives up ownership, so it gates on an explicit confirm.
  assert.match(workflowRailSource, /if \(!handoffConfirming\) \{\s*setHandoffConfirming\(true\);\s*return;/);
  assert.match(workflowRailSource, /const actionUnavailable = props\.busy \|\| !mainInactive \|\| !actionAgent;/);
  assert.match(workflowRailSource, /disabled=\{sideChatUnavailable\}/);
  assert.match(workflowRailSource, /disabled=\{actionUnavailable \|\| sideChatActive\}/);
  assert.doesNotMatch(workflowRailSource, /tabs\.length > 1/);
  assert.match(workflowRailSource, /aria-expanded=\{actionForm === "side"\}/);
  assert.match(workflowRailSource, /\{actionForm === "side" \? actionConfiguration : null\}/);
  assert.match(workflowRailSource, /actionAgent\?\.runtimeDefaults/);
  assert.match(workflowRailSource, /summaryMode=\{isActionRuntimeOverridden \? "custom" : "default"\}/);
  assert.match(appSource, /api\.startSideChat/);
  assert.match(appSource, /api\.finishSideChat/);
  assert.match(appSource, /api\.createHandoffTask/);
  assert.match(appSource, /side-chat-summary/);
  assert.match(appSource, /event\.lane === "side"/);
  assert.match(appSource, /run\.lane === "side"/);
  assert.match(appSource, /const isLeaderEvent = !isSideEvent && !isMemberEvent && !isDirectEvent;/);
  assert.match(appSource, /if \(isLeaderEvent && event\.kind === "status"\)/);
  assert.match(appSource, /if \(isLeaderEvent && event\.kind === "permission"\)/);
  assert.match(appSource, /if \(isLeaderEvent && event\.kind === "delivery-review"\)/);
  assert.match(appSource, /if \(isLeaderEvent && \["status", "task-renamed", "task-deleted", "permission", "permission-replied", "question", "question-replied", "delivery-review", "error"\]\.includes\(event\.kind\)\)/);
  assert.match(appSource, /selectedTask\?\.status === "delivery_review" && !sideChatActive/);
  assert.match(appSource, /hasLiveSideSession\(liveSessions, selectedTask\.id\)/);
  assert.match(sideChatDrawerSource, /sideChatFooterHint\(props\.run\.status, ui\.canResume\)/);
  assert.match(sideChatDrawerSource, /onFollowup/);
  assert.doesNotMatch(workflowRailSource, /agent\.id !== props\.task\.ownerAgentId\);/);
});

test("a closed live side chat can be reopened without digging through Agent controls", () => {
  assert.match(appSource, /hiddenLiveSideRun/);
  assert.match(appSource, /openSideChat\(hiddenLiveSideRun\.id\)/);
});

test("direct @ cards expose an advisory forward action to the owner and show a source chip on main", () => {
  assert.match(directForwardSource, /DIRECT_FORWARD_MAX_CHARS = 2000/);
  assert.match(directForwardSource, /Treat this as advisory context and incorporate it where appropriate\./);

  // SquadMemberCard displays .button-quiet with Send/Sent to {owner}
  assert.match(squadMemberCardSource, /isDirect && props\.onSendToOwner/);
  assert.match(squadMemberCardSource, /const forwardDisabled = !isDirect \|\| !hasReply \|\| isWorking \|\| isSending \|\| Boolean\(props\.sentToOwner\);/);

  // TaskThread wires owner name, forward action, and derives sentToOwner
  assert.match(taskThreadSource, /const directReply = isDirect \? extractDirectLastReply\(cardTimeline\) : null;/);
  assert.match(taskThreadSource, /const sentToOwner = isDirect && directReply \? isDirectReplySent\(run\.agent\.name, directReply, props\.timeline\) : false;/);
  assert.match(taskThreadSource, /ownerName: props\.agentName/);
  assert.match(taskThreadSource, /onSendToOwner: \(\) => props\.onSendDirectToOwner!\(run\.id\)/);

  // Direct forward chip in main conversation scrolls to the card and never opens the side chat drawer
  assert.match(taskThreadSource, /directForwardTarget\(text, props\.directRuns\)/);
  assert.match(taskThreadSource, /document\.getElementById\(`squad-card-\$\{directTarget\.runId\}`\)/);
  assert.match(taskThreadSource, /scrollIntoView/);
  assert.doesNotMatch(taskThreadSource, /props\.onOpenSideChatRun\(directTarget\.runId\)/);

  // App.tsx uses send-direct-forward busy action, sends to owner without runId or mentions, and does not lock composer
  assert.match(appSource, /const sendDirectForwardToOwner = useCallback/);
  assert.match(appSource, /beginTaskAction\(taskId, "send-direct-forward"\)/);
  assert.match(appSource, /api\.sendTaskFollowup\(\{\s*taskId,\s*message,\s*\}\)/);
  assert.doesNotMatch(appSource, /api\.sendTaskFollowup\(\{\s*taskId,\s*message,\s*runId/);
  assert.match(appSource, /const DIRECT_FORWARD_BUSY_ACTIONS = new Set\(\["send-direct-forward"\]\);/);
  assert.match(appSource, /selectedTaskBusyAction !== null && !DIRECT_FORWARD_BUSY_ACTIONS\.has\(selectedTaskBusyAction\)/);
});

test("side chat follow-ups appear immediately and can be queued while the Agent replies", () => {
  assert.match(appSource, /setSideTimeline\(\(current\) => appendLocalMessage\(current, taskId, message, localId\)\)/);
  assert.match(sideChatStateSource, /LIVE_COMPOSE_STATUSES/);
  assert.match(sideChatStateSource, /status === "completed" \|\| \(canCompose && !working\)/);
  assert.match(sideChatDrawerSource, /event\.kind === "followup" && event\.status !== "cancelled"/);
  assert.doesNotMatch(sideChatDrawerSource, /event\.source !== "initial"/);
});

test("side chat lets an empty message through so the Agent acts on its own context", () => {
  // The composer submit no longer needs text; an empty send substitutes the shared default.
  assert.match(sideChatDrawerSource, /disabled=\{props\.busy \|\| sending\}/);
  assert.match(sideChatDrawerSource, /message\.trim\(\) \|\| SIDE_CHAT_DEFAULT_FOLLOWUP/);
  assert.doesNotMatch(sideChatDrawerSource, /disabled=\{props\.busy \|\| sending \|\| !message\.trim\(\)\}/);
  // The launch form opens a side chat without typing, sending the shared default opening.
  assert.match(workflowRailSource, /sideChatMessage\.trim\(\) \|\| SIDE_CHAT_DEFAULT_OPENING/);
  assert.doesNotMatch(workflowRailSource, /\(actionForm === "side" && !sideChatMessage\.trim\(\)\)/);
});

test("opening a side chat from history reloads that run's events", () => {
  assert.match(appSource, /const openSideChat = useCallback\(\(runId: string\) => \{[\s\S]*?api\.listRunEvents\(runId\)/);
});

test("side chat launch and transfer keep the main conversation responsive", () => {
  assert.match(appSource, /<SideChatLaunchingDrawer/);
  assert.match(appSource, /await yieldForPaint\(\);[\s\S]*?api\.startSideChat/);
  assert.match(appSource, /setSideChatByTask\(\(current\) => \(\{ \.\.\.current, \[taskId\]: null \}\)\);[\s\S]*?api\.finishSideChat/);
  assert.match(appSource, /if \(isSideEvent \|\| isMemberEvent \|\| isDirectEvent\) startTransition\(append\)/);
  assert.match(appSource, /if \(event\.agentRun\.lane === "side" \|\| event\.agentRun\.lane === "member" \|\| event\.agentRun\.lane === "direct" \|\| event\.agentRun\.lane === "pair"\) return/);
  assert.match(taskThreadSource, /export const TaskThread = memo\(/);
});

test("side chat transfer shows progress in the main conversation instead of a toast", () => {
  assert.match(appSource, /const \[sideChatTransfer, setSideChatTransfer\]/);
  assert.match(appSource, /phase: "summarizing"/);
  assert.match(appSource, /phase: "sending"/);
  assert.match(appSource, /sideChatTransfer=\{sideChatTransfer\?\.taskId === selectedTask\.id \? sideChatTransfer : null\}/);
  assert.match(conversationSource, /loading\?: boolean/);
});

test("a handoff task shows the compact deliverables in its first message", () => {
  assert.match(appSource, /api\.getTaskHandoff\(taskId\)/);
  assert.match(taskThreadSource, /handedOffFromTaskId/);
  assert.match(taskThreadSource, /<HandoffSummary handoff=\{props\.handoff\} \/>/);
});

test("handoff shows durable progress, timeout fallback, and a safe failure path", () => {
  assert.match(appSource, /phase: "preparing"/);
  assert.match(appSource, /setHandoffTransfer/);
  assert.match(workflowRailSource, /handoffProgress/);
});

test("handoff tasks stay distinguishable in the sidebar and runtime catalog can recover", () => {
  assert.match(sidebarSource, /taskHandoffLabel/);
  assert.match(runtimePickerSource, /retryKey/);
  assert.match(runtimePickerSource, /retry: \(\) =>/);
  assert.match(workflowRailSource, /onClick=\{actionCatalog\.retry\}/);
});

test("run controls expose conversation, retries, and stop without playbooks", () => {
  assert.doesNotMatch(sidebarSource, /Playbooks/);
  assert.doesNotMatch(appSource, /WorkflowManager|listWorkflows|startWorkflow|respondWorkflowGate/);
  assert.match(appSource, /data-run-id/);
});

test("run history keeps run selection compact and shows occupancy, model, and duration", () => {
  assert.match(workflowRailSource, /runModelLabel\(run\)/);
  assert.match(workflowRailSource, /api\.inspectAgentRunConversation/);
  assert.match(workflowRailSource, /revealAgentRunConversation/);
});

test("failed runs can be retried or the task can be abandoned", () => {
  assert.match(workflowRailSource, /selectedRun\.lane !== "direct"/);
  assert.match(composerModeSource, /latestRun\.status/);
  assert.match(appSource, /api\.abandonTask/);
  assert.match(appSource, /api\.deleteTask/);
  assert.match(workflowRailSource, /DeleteTaskControl/);
  assert.match(appSource, /task.status === "accepted" \|\| task.status === "abandoned"\) && event.status !== "accepted"/);
  assert.match(workflowRailSource, /terminalTask=\{\["accepted", "abandoned"\]\.includes\(props.task.status\)\}/);

  const runHistoryStart = workflowRailSource.indexOf("function RunHistory");
  const runHistoryEnd = workflowRailSource.indexOf("function runSectionHeading", runHistoryStart);
  assert.ok(runHistoryStart >= 0 && runHistoryEnd > runHistoryStart, "RunHistory should remain a distinct section");
  assert.doesNotMatch(workflowRailSource.slice(runHistoryStart, runHistoryEnd), /AbandonTaskControl|onAbandon/);
  const deliveryControlStart = workflowRailSource.indexOf("function DeliveryControl");
  const deliveryControlEnd = workflowRailSource.indexOf("function DeliveryCheckRecord", deliveryControlStart);
  assert.ok(deliveryControlStart >= 0 && deliveryControlEnd > deliveryControlStart, "DeliveryControl should remain a distinct section");
  assert.doesNotMatch(workflowRailSource.slice(deliveryControlStart, deliveryControlEnd), /AbandonTaskControl|onAbandon/);
  assert.match(workflowRailSource, /const showLeaveTask = canAbandonTask\(props\.task\.status\);/);
});

test("todo task deletion requires confirmation across all entry points, uses canDeleteTask, and awaits api before clearing state", () => {
  // App.tsx awaits api.deleteTask BEFORE clearing selectedTaskId and composer draft
  const start = appSource.indexOf("const deleteTask = useCallback");
  const deleteTaskBody = appSource.slice(start, appSource.indexOf("}, [activeRepoId", start));
  const apiCallIndex = deleteTaskBody.indexOf("await api.deleteTask(id)");
  const selectNullIndex = deleteTaskBody.indexOf("setSelectedTaskId(null)");
  const draftDeleteIndex = deleteTaskBody.indexOf("composerDraftsRef.current.delete");
  assert.ok(apiCallIndex >= 0 && selectNullIndex > apiCallIndex, "api.deleteTask must complete before clearing selectedTaskId");
  assert.ok(draftDeleteIndex > apiCallIndex, "api.deleteTask must complete before deleting composer draft");

  // TaskTitleMenu has confirmation step
  assert.match(taskTitleMenuSource, /confirmingDelete/);

  // WorkflowRail uses canDeleteTask and falls back to showLeaveTask / AbandonTaskControl
  assert.match(workflowRailSource, /const showDeleteTask = canDeleteTask\(props\.task\) && Boolean\(props\.onDelete\);/);
  assert.match(workflowRailSource, /showDeleteTask \? \([\s\S]*?<DeleteTaskControl[\s\S]*?: showLeaveTask \? \([\s\S]*?<AbandonTaskControl/);
});

test("normal task submission starts OpenCode immediately while project kickoff is independent", () => {
  assert.match(appSource, /const task = await api\.createTask\([\s\S]*?await startTask\(task, "", attachments, true\);/);
  assert.match(appSource, /api\.discoverProjectSources\(project\.repoId\)/);
  assert.doesNotMatch(appSource, /learnBeforeRun/);
});

test("creating a task keeps it in the sidebar if a stale workspace refresh fails", () => {
  assert.match(appSource, /workspaceRequestRef\.current \+= 1/);
  assert.match(appSource, /await refreshWorkspace\(\)\.catch\(\(\) => undefined\);\s*setTasks\(\(current\) => current\.some\(\(entry\) => entry\.id === task\.id\) \? current : \[task, \.\.\.current\]\);/);
});

test("new tasks can start while another Agent Run is still active", () => {
  assert.doesNotMatch(appSource, /Boolean\(!selectedTask && activeRunTask\)/);
  assert.match(sidebarSource, /SIDEBAR_TASK_PREVIEW_COUNT/);
});

test("delivery acceptance keeps other task composers and controls available", () => {
  assert.match(appSource, /const \[taskBusyActions, setTaskBusyActions\]/);
  assert.match(appSource, /const selectedTaskBusyAction = taskBusyAction\(taskBusyActions, selectedTask\?\.id \?\? null\)/);
  assert.match(appSource, /const taskId = selectedTask\.id;[\s\S]*?const taskTitle = selectedTask\.title;[\s\S]*?beginTaskAction\(taskId, "finish-task"\)/);
  assert.match(appSource, /busy=\{selectedTaskBusy\}/);
  assert.match(appSource, /liveDeliveryChecks\[selectedTask\.id\]/);
  assert.match(appSource, /\[event\.taskId\]: \{ taskId: event\.taskId, command: event\.command/);
  assert.match(appSource, /startedAt: Date\.now\(\)/);
});

test("delivery controls stay quiet while a squad member is live", () => {
  assert.match(appSource, /const memberLive = Boolean\(selectedTask && liveSessions\.some\(\(session\) => session\.taskId === selectedTask\.id && session\.lane === "member"\)\)/);
  assert.match(appSource, /selectedTask\?\.status === "delivery_review" && !sideChatActive && !memberLive/);
  assert.match(appSource, /deliveryReview\?\.taskId === selectedTask\.id \|\| memberLive/);
  assert.match(appSource, /not idle\|assigned squad member\|delivery inspection is not available/);
  assert.match(workflowRailSource, /id: "delivery" as const/);
  assert.doesNotMatch(workflowRailSource, /hasDelivery|memberLive/);
});

test("switching back to an accepting task keeps its in-progress state visible", () => {
  assert.match(appSource, /const deliveryAccepting = selectedTaskBusyAction === "finish-task"/);
  assert.match(appSource, /deliveryAccepting=\{deliveryAccepting\}/);
  assert.match(appSource, /disabled=\{composerDisabled \|\| deliveryAccepting\}/);
  assert.match(workflowRailSource, /deliveryAccepting: boolean/);
  assert.match(workflowRailSource, /review=\{props\.deliveryReview\}/);
  assert.match(workflowRailSource, /formatElapsedDuration/);
  assert.match(workflowRailSource, /onStopDeliveryCheck/);
  assert.match(appSource, /api\.stopDeliveryCheck\(selectedTask\.id\)/);
});

test("delivery panel offers a small skip-check-to-accept escape hatch", () => {
  assert.match(appSource, /onSkipCheck=\{\(\) => void finishTask\(\{ skipCheck: true \}\)\}/);
  assert.match(appSource, /onAcceptWithoutMerge=\{\(\) => void finishTask\(\{ skipMerge: true, skipCheck: true \}\)\}/);
  assert.match(appSource, /const finishTask = useCallback\(async \(options\?: \{ skipCheck\?: boolean; skipMerge\?: boolean \}\)/);
  assert.match(appSource, /await api\.acceptDelivery\(taskId, options\)/);
  assert.match(appSource, /setDeliverySkippingCheck\(options\?\.skipCheck === true\)/);
  assert.match(appSource, /deliverySkippingCheck=\{deliverySkippingCheck\}/);
  assert.match(workflowRailSource, /onSkipCheck\(\): void/);
  assert.match(workflowRailSource, /onAcceptWithoutMerge\?: \(\(\) => void\) \| undefined;/);
  assert.match(workflowRailSource, /deliverySkippingCheck: boolean/);
  assert.match(workflowRailSource, /props\.review\.check\.command\.trim\(\) && props\.review\.canAccept \?/);
  assert.match(workflowRailSource, /props\.skipping/);
});

test("acceptance failure on another task names the task and offers open or send-to-agent actions", () => {
  assert.match(appSource, /const \[acceptanceFailure, setAcceptanceFailure\]/);
  assert.match(appSource, /selectedTaskIdRef\.current === taskId/);
  assert.match(appSource, /setAcceptanceFailure\(acceptanceFailureNotice\(/);
  assert.match(appSource, /openAgentPanelAfterSelectRef\.current = task\.id/);
  assert.match(appSource, /openTaskFromNotice\(failed\.taskId, \{ openAgentPanel: true \}\)/);
  assert.match(appSource, /sendDeliveryFeedback\(failed\.taskId, failed\.feedback, failed\.taskTitle\)/);
  assert.match(appSource, /onSendDeliveryFeedback=\{\(message\) => void sendDeliveryFeedback\(selectedTask\.id, message\)\}/);
  assert.match(appSource, /<NotificationToast/);
  assert.match(appSource, /title=\{acceptanceFailure\.taskTitle\}/);
  assert.match(appSource, /setAcceptanceFailure\(\(current\) => current\?\.taskId === task\.id \? null : current\)/);
  assert.match(deliveryCheckSource, /read_check_log/);
  assert.match(workflowRailSource, /deliveryCheckFeedback/);
});

test("project kickoff is bounded, visible, adaptive, sequential, and skippable", () => {
  assert.match(appSource, /api\.startProjectMemoryInterview\(\{/);
  assert.match(appSource, /locale: navigator\.languages\.find\(Boolean\)/);
  assert.match(appSource, /api\.answerProjectMemoryInterview\(\{/);
  assert.match(appSource, /api\.completeProjectMemoryInterview\(\{/);
  assert.match(taskThreadSource, /onSkipQuestion/);
  assert.match(taskThreadSource, /onFinishInterview/);
  assert.match(appSource, /speakKickoffQuestion\(question\.question\)/);
  assert.match(speechPlaybackSource, /api\.synthesizeSpeech/);
  assert.match(speechPlaybackSource, /new Audio\(url\)/);
  assert.doesNotMatch(speechPlaybackSource, /speechSynthesis/);
});

test("candidate decisions remain explicit and immutable after the task starts", () => {
  assert.match(conversationSource, /"protect" \| "task" \| "ignore"/);
  assert.match(conversationSource, /disabled=\{props\.busy \|\| !props\.mutable\}/);
  assert.match(taskThreadSource, /mutable=\{props\.projectKickoff \|\| props\.canStartTask\}/);
});

test("composer plus attaches files and the card accepts file drops", () => {
  assert.match(composerSource, /type="file"/);
  assert.match(composerSource, /onDrop/);
  assert.match(composerSource, /onDragOver/);
  assert.doesNotMatch(composerSource, /onOpenProject/);
  assert.match(appSource, /addComposerFiles/);
  assert.match(appSource, /formatFileAttachmentsForMessage/);
  assert.match(appSource, /setComposerFileAttachments\(restored\.fileAttachments\)/);
  assert.match(appSource, /window.addEventListener\("drop"/);
});

test("message and composer image thumbnails open the shared accessible preview", () => {
  assert.match(taskThreadSource, /<MessageAttachmentList attachments=\{initialAttachments\} \/>/);
  assert.match(taskThreadSource, /<MarkdownMessage text=\{initialMessage\} \/>/);
  assert.match(taskThreadSource, /<MessageAttachmentList attachments=\{event\.attachments\} \/>[\s\S]{0,80}\{event\.message \? <MarkdownMessage/);
  assert.match(threadAttachmentsSource, /window\.ctxDesktop\.readImageAttachment/);
  assert.match(imagePreviewSource, /dialogRef\.current/);
  assert.match(imagePreviewSource, /showModal\(\)/);
  assert.match(appSource, /appendLocalMessage/);
  assert.match(appSource, /rememberAttachmentPreview/);
  assert.match(threadAttachmentsSource, /peekAttachmentPreview/);
  assert.match(appSource, /await yieldForPaint\(\)/);
  assert.match(appSource, /optimisticInitialAttachments/);
});

test("agent-shared images render inline in the task thread with a caption", () => {
  assert.match(taskThreadSource, /event\.kind === "image"/);
  assert.match(taskThreadSource, /<AgentSharedImage attachment=\{event\.attachment\} caption=\{event\.caption\} \/>/);
});

test("agent-shared text previews render inline in the task thread with a caption", () => {
  assert.match(taskThreadSource, /event\.kind === "text-preview"/);
  assert.match(taskThreadSource, /<AgentSharedText name=\{event\.name\} content=\{event\.content\} caption=\{event\.caption\} truncated=\{event\.truncated\} \/>/);
  assert.match(conversationSource, /truncated/);
  assert.match(conversationSource, /function AgentSharedText[\s\S]*?copyToClipboard\(props\.content\)/);
  assert.doesNotMatch(appSource, /event\.kind === "text-preview"[\s\S]*?copyText=/);
  assert.doesNotMatch(deskConversationSource, /event\.kind === "text-preview"[\s\S]*?copyText=/);
});

test("task title is read-only in the titlebar and can be renamed from its Codex-style menu", () => {
  assert.match(appSource, /<TaskTitleMenu/);
  assert.match(appSource, /api\.setTaskTitle/);
  assert.match(taskThreadSource, /const initialMessage = props\.task\.initialMessage/);
  assert.match(taskThreadSource, /initialEvents\[0\]\?\.message/);
  assert.doesNotMatch(appSource, /<TaskTitleField/);
});

test("composer access control is persisted per task and maps to three permission levels", () => {
  assert.match(appSource, /accessMode=\{composerTask\?\.accessMode \?\? selectedAccessMode\}/);
  assert.match(appSource, /api\.updateTaskAccessMode/);
  // The "may change by task status" rule lives in the shared availability selector.
  assert.match(composerAvailabilitySource, /canChangeTaskAccessMode\(input\.taskStatus\)/);
  assert.match(appSource, /canChangeTaskRuntime\(task\.status\)/);
  assert.match(appSource, /api\.updateTaskOwner/);
  assert.match(appSource, /canChangeTaskOwner\(task\.status\)/);
  // Picker lock state is now derived once from composerAvailability, not inline per picker.
  assert.match(appSource, /availability=\{composerAvailability\}/);
});

test("queued tasks can update their responsible Agent without changing the new-task default", () => {
  assert.match(appSource, /case "owner": \{\s*if \(!canChangeTaskOwner\(task\.status\)\) return;/);
  assert.match(appSource, /api\.updateTaskOwner\(\{ taskId, owner \}\)/);
  assert.match(appSource, /applyComposerPatch\(\{ kind: "owner", owner \}\)/);
});

test("new-task composer remembers runtime and access preferences per project", () => {
  assert.match(appSource, /readProjectComposerPrefs\(composerPrefsStorage\(\), repoId\)/);
  assert.match(appSource, /writeProjectComposerPrefs\(composerPrefsStorage\(\), repoId, patch\)/);
  // Per-project keying lives in the composer intent store module.
  assert.match(composerIntentStoreSource, /ctx-desktop:project-composer-prefs:/);
  assert.match(appSource, /loadProjectComposerPrefs\(activeRepoId\)/);
  assert.match(appSource, /setNewTaskRuntimeOverride\(prefs\.runtimeOverride\)/);
  assert.match(appSource, /setSelectedAccessMode\(prefs\.accessMode\)/);
  assert.match(appSource, /persistProjectComposerPrefs\(activeProject\.repoId/);
  assert.match(appSource, /persistProjectComposerPrefs\(activeRepoId, \{ runtimeOverride: true, runtimeTarget: target \}\)/);
  assert.match(appSource, /persistProjectComposerPrefs\(activeRepoId, \{ accessMode \}\)/);
  assert.doesNotMatch(appSource, /ctx-desktop:last-runtime-target/);
});

test("new-task composer offers Start now / Todo without a new task status", () => {
  assert.match(composerControlsSource, /todoStartMode === "scheduled" && !props\.startNow \? "Scheduled" : props\.startNow \? "Start now" : "Todo"/);
  assert.match(composerControlsSource, /props\.startNow !== undefined/);
  assert.match(composerControlsSource, /props\.onStartNowChange\?\.\(true\)/);
  assert.match(composerControlsSource, /props\.onStartNowChange\?\.\(false\)/);
  assert.match(appSource, /newTaskStartNow/);
  assert.match(appSource, /composerMode === "new-task" \? \{ startNow: newTaskStartNow, onStartNowChange: setNewTaskStartNow \} : \{\}/);
  // The lock is folded into the shared availability model, not a per-site boolean.
  assert.match(composerControlsSource, /props\.availability\.startNowLocked/);
  // The choice is one-shot: it resets after every submit and is never persisted.
  assert.match(appSource, /The Start now \/ Todo choice is one-shot/);
  assert.match(appSource, /setNewTaskStartNow\(true\)/);
  assert.doesNotMatch(appSource, /project-composer-prefs[^\n]*startNow/);
  assert.doesNotMatch(appSource, /taskStatus.*"todo"/);
});

test("Todo exposes manual and one-shot scheduled start modes", () => {
  assert.match(composerControlsSource, /type="datetime-local"/);
  assert.match(appSource, /newTaskTodoStartMode/);
  assert.match(appSource, /startMode: newTaskTodoStartMode/);
  assert.match(appSource, /scheduledAtFromLocalInput/);
  assert.match(appSource, /onTodoStartModeChange: setNewTaskTodoStartMode/);
  assert.match(appSource, /api\.updateTaskSchedule/);
  assert.match(taskThreadSource, /onUpdateSchedule=\{props\.onUpdateSchedule\}/);
  assert.match(conversationSource, /formatRelativeScheduledAt/);
});

test("loadTaskOrchestration guards against superseded tasks and race conditions", () => {
  assert.match(appSource, /if \(requestId !== taskOrchestrationRequestRef\.current \|\| selectedTaskIdRef\.current !== taskId\) return;/);
  assert.match(appSource, /taskOrchestrationRequestRef\.current \+= 1;/);
});

test("queued tasks get a human Start even without kickoff candidates", () => {
  // The never-started Start card is reserved for ready_to_run; needs_attention with history must not get it.
  assert.match(taskThreadSource, /props\.task\.status === "ready_to_run" && props\.canStartTask && props\.memoryStage === "idle" && props\.candidates\.length === 0 && !showHistoryLoading && !showAgentWorkingHint \?\s*\(\s*<TaskStartNotice/);
  assert.match(taskThreadSource, /startMode=\{props\.task\.startMode\}/);
  assert.match(taskThreadSource, /scheduledAt=\{props\.task\.scheduledAt\}/);
  assert.doesNotMatch(appSource, /\) : props\.canStartTask && props\.memoryStage/);
  assert.match(conversationSource, /Starts/);
  assert.match(conversationSource, /props\.busy \? "Starting…" : `Start \$\{props\.runtimeName\}`/);
  // Todo image attachments park in main so they survive a reload and reach the first Start.
  assert.match(appSource, /api\.setTaskPendingInitialAttachments/);
  assert.match(taskThreadSource, /task\.pendingInitialAttachments \?\? props\.optimisticInitialAttachments/);
  assert.doesNotMatch(appSource, /todoInitials/);
});

test("Agent runtime default uses the same picker as Composer and can be cleared", () => {
  assert.match(agentManagerSource, /<RuntimeTargetFields/);
  assert.match(agentManagerSource, /noneOption/);
  assert.match(appSource, /repoId=\{activeRepoId\}/);
});

test("unsent composer drafts and attachments are restored when returning to a project or chat", () => {
  assert.match(appSource, /composerDraftKey\(activeRepoId, floorOpen && activeRepoId \? deskTaskId\(activeRepoId\) : composerTask\?\.id \?\? null\)/);
  assert.match(appSource, /switchComposerDraft/);
  assert.match(appSource, /useLayoutEffect/);
  assert.match(appSource, /fromKey: previousKey/);
  assert.match(appSource, /toKey: nextKey/);
  assert.match(appSource, /setComposerImageAttachments\(restored\.imageAttachments\)/);
});

test("permission, stop, and follow-up remain part of the conversation loop", () => {
  assert.match(appSource, /api\.respondTaskPermission/);
  assert.match(appSource, /api\.stopTask/);
  assert.match(appSource, /api\.sendTaskFollowup/);
  assert.match(taskThreadSource, /<PermissionPrompt/);
  assert.match(composerSource, /showStop \? props\.onStop : props\.onSubmit/);
});

test("stop buttons follow live sessions instead of persisted idle or checking status", () => {
  assert.match(appSource, /hasLiveMainSession\(liveSessions, selectedTask\.id\)/);
  assert.match(appSource, /isAgentRunInProgress\(latestMainRun\.status\)/);
  assert.match(appSource, /api\.onLiveSessions/);
  assert.match(appSource, /api\.listLiveSessions/);
  assert.match(appSource, /liveSessions=\{liveSessions\}/);
  assert.match(workflowRailSource, /hasLiveRun\(props\.liveSessions, run\.id\) && isAgentRunInProgress\(run\.status\)/);
  assert.match(workflowRailSource, /selectedRunIsLive/);
  assert.match(workflowRailSource, /isAgentRunInProgress\(run\.status\)/);
  assert.match(workflowRailSource, /hasLiveSideSession\(props\.liveSessions, props\.task\.id\)/);
  assert.match(sideChatStateSource, /live && LIVE_COMPOSE_STATUSES\.has\(status\)/);
  assert.match(sideChatDrawerSource, /sideChatFooterHint, sideChatUiState \} from "\.\.\/side-chat-state\.js"/);
  assert.doesNotMatch(
    workflowRailSource,
    /\["pending", "starting", "running", "needs_permission", "needs_input", "idle", "checking"\]\.includes\(/,
  );
  assert.doesNotMatch(
    appSource,
    /\["pending", "starting", "running", "needs_permission", "needs_input", "idle", "checking"\]\.includes\(/,
  );
});

test("task thread renders Manager interventions as a distinct source, not a user message", () => {
  assert.match(taskThreadSource, /source === "manager-intervention"/);
  assert.match(taskThreadSource, /<ManagerInterventionNotice/);
  assert.doesNotMatch(taskThreadSource, /source === "manager-intervention"[\s\S]{0,240}role="user"/);
});

test("question cards, queued follow-up strip, and first-message attachments are part of the conversation", () => {
  assert.match(appSource, /api\.respondTaskQuestion/);
  assert.match(taskThreadSource, /<QuestionPrompt/);
  assert.match(taskThreadSource, /source === "initial"/);
  assert.match(taskThreadSource, /<MessageAttachmentList attachments=\{initialAttachments\} \/>/);
});

test("queued follow-ups swap the composer context bar for a Codex-style strip with steer, discard, and edit", () => {
  assert.match(appSource, /event\.status === "queued"[\s\S]{0,120}messageId: item\.event\.messageId/);
  assert.match(appSource, /queuedFollowups=\{deskQueuedFollowups\}/);
  assert.match(appSource, /queuedFollowups=\{composerMode === "follow-up" && !sideChatActive \? queuedFollowups : \[\]\}/);
  assert.match(appSource, /message: "", messageId, interrupt: true/);
  assert.match(appSource, /message: "", messageId, discard: true/);
  assert.match(appSource, /setComposerValue\(\(current\) => current\.trim\(\) \? `\$\{current\.trimEnd\(\)\}\\n\\n\$\{queued\.message\}` : queued\.message\)/);
  assert.match(composerSource, /props\.queuedFollowups\.length > 0/);
  assert.match(composerSource, /Steer/);
  assert.match(composerSource, /Trash2/);
});

test("restart-mode typed messages go through sendTaskFollowup, not runTask", () => {
  assert.match(appSource, /"ready_to_run", "needs_attention".*\.includes\(selectedTask\.status\)/);
  assert.match(appSource, /const sendFollowup = useCallback\(async \(\) => \{[\s\S]{0,260}if \(!canSendFollowup\) return;/);
  assert.doesNotMatch(appSource, /if \(canStartTask\) \{\s*await startTask\(selectedTask, text, attachments\);\s*return;\s*\}/);
});

test("switching runtime in an existing task chat shows a quiet pending hint and a brief viewer after send", () => {
  assert.match(appSource, /\$\{runtimeDisplayName\(conversationRuntimeId\)\} → \$\{runtimeDisplayName\(effectiveRuntimeTarget\.runtimeId\)\} on next send/);
  assert.match(appSource, /runtimeHandoffNotice=\{runtimeHandoffNotice\}/);
  assert.match(taskThreadSource, /isVisibleRuntimeSwitchStatus/);
  assert.match(taskThreadSource, /isCompletedRuntimeSwitchStatus/);
  assert.match(composerModeSource, /Send to continue on \$\{runtimeDisplayName\(taskRuntimeTarget\(task\)\?\.runtimeId\)\}/);
  assert.match(taskThreadSource, /<RuntimeSwitchNotice/);
  assert.match(taskThreadSource, /lastSwitchNoticeId/);
  assert.match(taskThreadSource, /runtimeSwitchBrief/);
  assert.match(composerSource, /runtimeHandoffNotice/);
  assert.doesNotMatch(composerSource, /ArrowRightLeft/);
});

test("provider reconnects surface a visible countdown notice instead of silent stops", () => {
  assert.match(taskThreadSource, /isReconnectStatus/);
  assert.match(taskThreadSource, /<ReconnectNotice/);
  assert.match(conversationSource, /const reconnecting = target \? `Reconnecting to \$\{target\}` : "Reconnecting";/);
  assert.match(conversationSource, /parseReconnectStatus/);
  assert.match(conversationSource, /reconnectTargetLabel/);
  assert.match(taskThreadSource, /runtimeTarget=\{reconnectRun\?\.runtimeTarget \?\? null\}/);
  assert.doesNotMatch(appSource, /<ThreadMessage role="system"[^>]*>\s*<ReconnectNotice/);
});

test("a restored provider connection drops the notice instead of lingering", () => {
  assert.match(conversationSource, /if \(parsed\.restored\) return null/);
  assert.doesNotMatch(conversationSource, /"Reconnected"/);
});

test("provider reconnect notices render only the latest reconnect state", () => {
  assert.match(taskThreadSource, /lastReconnectNoticeId/);
  assert.match(taskThreadSource, /item\.id !== lastReconnectNoticeId/);
  assert.match(taskThreadSource, /shouldShowReconnectNotice/);
  assert.match(conversationReconnectSource, /isAgentRunInProgress/);
});

test("task result exposes only change counts and actionable ctx impacts", () => {
  assert.match(workflowRailSource, /review\.changedFiles\.length/);
  assert.match(workflowRailSource, /review\.impacts\.length/);
  assert.doesNotMatch(appSource, /TaskCompletionEvent/);
  assert.match(workflowRailSource, /onRequestClaimUpdate/);
  assert.doesNotMatch(appSource, /deliveryReview\.diffText|deliveryReview\.diffStat|deliveryReview\.check\./);
});

test("impacted Context claims provide negative update-or-revoke feedback without core mutation", () => {
  assert.match(conversationSource, /onRequestUpdate/);
  assert.match(conversationSource, /disabled=\{props\.busy \|\| !props\.canResolve\}/);
  assert.match(appSource, /requestClaimUpdate/);
  assert.match(appSource, /impactedClaimFeedback/);
  assert.match(appSource, /if \(!api \|\| !selectedTask \|\| !canResolveDelivery \|\| selectedTaskBusy\) return;/);
});

test("completed assistant messages expose copy, quote, and run duration controls", () => {
  assert.match(conversationSource, /navigator\.clipboard\?\.writeText/);
  assert.match(conversationSource, /document\.execCommand\("copy"\)/);
  assert.match(taskThreadSource, /buildMessageTimings/);
  assert.match(taskThreadSource, /copyText=\{copyText\}/);
  assert.match(taskThreadSource, /splitsAssistantText/);
});

test("tool events parse known payloads and keep raw data secondary", () => {
  assert.match(conversationSource, /parseToolSections/);
  assert.match(conversationSource, /toolEventSubject/);
});

test("squad assignment results render parsed markdown deliveries", () => {
  assert.match(workflowRailSource, /lane === "member" \? "Returned to leader" : "Completed"/);
  assert.match(workflowRailSource, /props\.canAcceptDelivery && selectedRun\?\.lane !== "member"/);
  assert.match(workflowRailSource, /failedRunGuidance\(selectedRun\.issue, selectedRunCanAcceptDelivery\)/);
  assert.match(taskThreadSource, /<SquadAssignmentResult/);
  assert.match(appSource, /selectedTask\.squadSnapshot && currentAgent\?\.color/);
  // A known member Agent renders its own mark instead of the generic bot; fixtures carry a previewUrl.
  assert.match(conversationSource, /member\?: AgentMarkSource \| null/);
  assert.match(conversationSource, /props\.member \? <AgentAvatarMark agent=\{props\.member\}/);
  assert.match(taskThreadSource, /squadAssignmentMember\(props\.assignments, props\.agents, event\.message\)/);
  assert.match(taskThreadSource, /run\.agent\.agentId/);
});

test("runtime target remains project-scoped and runtime, profile, model stay switchable", () => {
  assert.match(appSource, /api\.listRuntimeModels\(\{ repoId: activeRepoId, target: effectiveRuntimeTarget \}\)/);
  assert.match(appSource, /runtimeTarget: selectedRuntimeTarget/);
  assert.match(appSource, /api\.updateTaskRuntimeTarget\(\{ taskId, runtimeTarget: target \}\)/);
  assert.match(composerSource, /<RuntimeTargetPicker/);
  assert.match(runtimePickerSource, /<optgroup key=\{providerName\} label=\{providerName\}>/);
});

test("squad-owned tasks do not expose runtime switching", () => {
  assert.match(composerControlsSource, /matchesOwnerFilter/);
  assert.match(composerControlsSource, /scrollIntoView\(\{ block: "nearest" \}\)/);
  assert.match(composerSource, /selectedOwner\?\.type === "squad" \? null : \(/);
  assert.match(appSource, /if \(owner\?\.type === "squad"\) return;/);
  assert.match(appSource, /newTaskRuntimeOverride && draftOwner\?\.type !== "squad"/);
  assert.match(appSource, /newTaskRuntimeOverride && composerOwner\?\.type !== "squad"/);
  // Choosing a squad as the new-task owner drops any explicit runtime override.
  assert.match(appSource, /if \(newTaskRuntimeOverride\) \{\s*setNewTaskRuntimeOverride\(false\);/);
});

test("project context opens from the project menu while keeping its list-first card", () => {
  assert.match(appSource, /<ContextWorkspace/);
  assert.match(appSource, /setContextPanelOpen\(true\)/);
  assert.match(appSource, /if \(open\) \{\s*setAgentPanelOpen\(false\);\s*setWorktreePanelOpen\(false\);/);
  assert.match(appSource, /showTrigger=\{false\}/);
  assert.match(sidebarSource, /props\.onOpenProjectContext/);
  assert.doesNotMatch(appSource, /projectView/);
  assert.match(appSource, /api\.saveProjectClaim/);
  assert.match(appSource, /api\.deleteProjectClaim/);
  assert.match(appSource, /api\.verifyProjectClaim/);
  assert.match(contextSource, /context-control-avatar"><Waypoints/);
  assert.doesNotMatch(contextSource, /Network|GitFork|FolderGit/);
  assert.match(contextSource, /ContextList/);
  assert.match(contextSource, /ClaimInspector/);
  assert.match(contextSource, /ClaimGraph/);
  assert.match(contextSource, /ctx-desktop:context-view/);
});

test("broken ctx evidence stays blocking but home and context point at repair", () => {
  assert.match(projectHomeSource, /node\.health === "invalid" \|\| node\.health === "impacted"/);
  assert.match(projectHomeSource, /props\.project\.ctxStatus === "needs_attention"/);
  assert.match(contextSource, /node\.health === "invalid"/);
  assert.match(contextSource, /diagnostic\.claimId === selected\.id/);
});

test("a wiped ctx checkout can start a new kickoff without committing the deletion first", () => {
  assert.match(projectHomeSource, /canStartProjectKickoff\(props\.project\) && props\.project\.ctxStatus === "uninitialized"/);
  assert.match(projectHomeSource, /disabled=\{!canStartProjectKickoff\(props\.project\) \|\| props\.kickoffDisabled\}/);
});

test("assistant copy renders markdown, runtime errors are parsed, and tool chains stack tightly", () => {
  assert.match(conversationSource, /copyToClipboard\(props\.value\)/);
  assert.match(taskThreadSource, /<MarkdownMessage text=\{copyText\}/);
  assert.match(taskThreadSource, /friendlyErrorMessage\(event\.message\)/);
  assert.match(conversationMarkdownSource, /type: "table"/);
});

test("voice input records locally, normalizes audio, and uses the speech IPC boundary", () => {
  assert.match(voiceSource, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(voiceSource, /new OfflineAudioContext\(1, frameCount, TARGET_SAMPLE_RATE\)/);
  assert.match(voiceSource, /api\.transcribeSpeech\(\{/);
  assert.match(voiceSource, /language: "auto"/);
  assert.match(appSource, /joinVoiceTranscript/);
});

test("voice input streams PCM chunks and renders live partial transcripts", () => {
  assert.match(voiceSource, /api\.startSpeechStream\(\{ language: "auto" \}\)/);
  assert.match(voiceSource, /api\.pushSpeechStreamChunk\(\{ samples: float32ToInt16Bytes\(samples\) \}\)/);
  assert.match(voiceSource, /api\.endSpeechStream\(\)/);
  assert.match(voiceSource, /api\.onSpeechStreamEvent/);
  assert.match(voiceSource, /cancelSpeechStream/);
  assert.match(voiceSource, /new AudioContext\(\{ sampleRate: TARGET_SAMPLE_RATE \}\)/);
  assert.match(voiceSource, /createScriptProcessor/);
  // The batch MediaRecorder path stays as the fallback for non-streaming providers.
  assert.match(voiceSource, /new MediaRecorder\(stream/);
  assert.match(composerSource, /voicePartial/);
  assert.match(appSource, /voicePartial=\{voiceInput\.partialText\}/);
});

test("composer context bar shows a worktree diff summary that opens the changes review", () => {
  const diffHookSource = readFileSync(path.join(rendererRoot, "hooks", "useWorktreeDiffSummary.ts"), "utf8");
  assert.match(composerSource, /WorktreeDiffBadge/);
  assert.match(composerSource, /useWorktreeDiffSummary/);
  assert.match(composerSource, /summary\.frozen/);
  assert.doesNotMatch(composerSource, /props\.onOpen && !summary\.frozen/);
  assert.match(composerSource, /summary\.dirty/);
  assert.match(diffHookSource, /api\.listWorktreeDiffSummary/);
  assert.doesNotMatch(diffHookSource, /setInterval|POLL_MS|setTimeout/);
  assert.match(appSource, /repoId=\{activeProject\?\.repoId \?\? null\}/);
  assert.match(appSource, /onOpenFileTree=\{openWorktreeReview\}/);
  assert.match(appSource, /setChangesReviewOpen\(true\)/);
  assert.match(appSource, /variant="review"/);
  assert.doesNotMatch(appSource, /setFileTreeAutoPreviewToken/);
  assert.doesNotMatch(appSource, /setFileTreeOpenedFromComposer/);
});

test("workspace tools connect file, worktree, and terminal actions", () => {
  const worktreeSource = readFileSync(path.join(rendererRoot, "components", "WorktreeManager.tsx"), "utf8");
  const fileTreeSource = readFileSync(path.join(rendererRoot, "components", "FileTree.tsx"), "utf8");
  const filePreviewSource = readFileSync(path.join(rendererRoot, "components", "FilePreview.tsx"), "utf8");
  const terminalSource = readFileSync(path.join(rendererRoot, "components", "ProjectTerminal.tsx"), "utf8");
  assert.match(appSource, /<WorktreeManager/);
  assert.match(appSource, /<ProjectTerminal/);
  assert.match(appSource, /<FileTree/);
  assert.match(appSource, /onManageWorktrees/);
  assert.match(appSource, /setWorktreePanelOpen\(true\)/);
  assert.match(worktreeSource, /role="dialog"/);
  assert.match(worktreeSource, /event\.key === "Escape"/);
  assert.match(worktreeSource, /api\.removeProjectWorktree/);
  assert.match(worktreeSource, /api\.removeStaleProjectWorktrees/);
  assert.match(fileTreeSource, /api\.listProjectFileTree/);
  assert.match(fileTreeSource, /api\.previewProjectFile/);
  assert.match(fileTreeSource, /<FilePreview/);
  assert.match(filePreviewSource, /from "diff"/);
  assert.match(filePreviewSource, /structuredPatch/);
  assert.match(filePreviewSource, /role="dialog"/);
  assert.match(filePreviewSource, /event\.key === "Escape"/);
  assert.match(filePreviewSource, /buildFileDiff\(sides\.original, sides\.content, fullDiffContext\(/);
  assert.match(filePreviewSource, /diff\?\.truncated \?/);
  assert.match(filePreviewSource, /shouldHighlightText\(/);
  assert.match(filePreviewSource, /const highlighted = useMemo/);
  assert.match(terminalSource, /api\.startProjectTerminal/);
  assert.match(terminalSource, /api\.writeProjectTerminal/);
  assert.match(terminalSource, /api\.pasteProjectTerminal/);
  assert.match(terminalSource, /api\.resizeProjectTerminal/);
  assert.match(terminalSource, /@xterm\/xterm/);
  assert.match(terminalSource, /FitAddon/);
  assert.match(terminalSource, /MAX_WRITE_CHARS/);
  assert.match(terminalSource, /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(terminalSource, /clipboard\.readText/);
  assert.match(terminalSource, /attachCustomKeyEventHandler/);
  assert.match(terminalSource, /const pasteOnce = \(\) =>/);
  assert.match(terminalSource, /getComputedStyle\(container\)/);
  assert.match(terminalSource, /container\.addEventListener\("pointerdown", focusTerminal\)/);
  assert.match(terminalSource, /container\.removeEventListener\("pointerdown", focusTerminal\)/);
  assert.match(terminalSource, /if \(pasteLocked\) return/);
  assert.match(terminalSource, /\(event\.metaKey \|\| event\.ctrlKey\) && key === "v"[\s\S]*pasteOnce\(\)/);
  assert.match(terminalSource, /stopPropagation[\s\S]*pasteOnce\(\)/);
  assert.match(terminalSource, /stopPropagation[\s\S]*addEventListener\("paste", onPaste, true\)/);
  assert.match(terminalSource, /pointercancel/);
  assert.match(terminalSource, /wasExited \|\| \(previousId !== null && previousId !== next\.sessionId\)/);
  assert.doesNotMatch(terminalSource, /identityChanged/);
  assert.doesNotMatch(terminalSource, /addon-web-links/);
  assert.match(terminalSource, /hardenTerminalTextarea/);
  assert.match(terminalSource, /xterm-helper-textarea/);
  assert.match(terminalSource, /writing-suggestions/);
  assert.match(terminalSource, /event\.isComposing/);
  assert.doesNotMatch(terminalSource, /writeChainRef/);
  assert.match(appSource, /Backquote/);
  assert.match(appSource, /\(event\.metaKey \|\| event\.ctrlKey\)/);
  assert.doesNotMatch(appSource, /event\.ctrlKey\s*&&\s*!event\.metaKey/);
  assert.match(appSource, /closest\("\.xterm"\)/);
  assert.match(appSource, /<TaskFloor/);
  assert.match(appSource, /setFloorOpen/);
});

test("file preview exposes a modal dialog and connects its sidebar", () => {
  const fileTreeSource = readFileSync(path.join(rendererRoot, "components", "FileTree.tsx"), "utf8");
  const filePreviewSource = readFileSync(path.join(rendererRoot, "components", "FilePreview.tsx"), "utf8");
  assert.doesNotMatch(appSource, /previewHost/);
  assert.doesNotMatch(fileTreeSource, /createPortal/);
  assert.match(filePreviewSource, /sidebar\?: ReactNode/);
  assert.match(filePreviewSource, /aria-modal="true"/);
  assert.match(fileTreeSource, /sidebar=\{sidebar\}/);
  assert.match(fileTreeSource, /variant === "review"/);
});

test("the floor keeps Manager sessions and composer preferences scoped to the project", () => {
  assert.match(appSource, /const composerTask = floorOpen \? null : selectedTask/);
  assert.match(appSource, /getComposerMode\(activeProject, composerTask, memoryStage, floorOpen\)/);
  assert.match(appSource, /composerMode === "desk"/);
  assert.match(appSource, /api\.sendManagerDesk/);
  assert.match(appSource, /if \(composerMode === "desk"\) void sendDeskMessage\(\);\s*if \(composerMode === "new-task"\) void createTask\(\);/);
  assert.match(appSource, /deskTaskId\(activeRepoId\)/);
  // The floor mounts its own composer, not the task composer with knobs hidden.
  assert.match(appSource, /<DeskComposer\s+key=\{deskId\}/);
  assert.doesNotMatch(appSource, /accessMode=\{floorOpen/);
  assert.doesNotMatch(appSource, /agentDisabled=\{floorOpen/);
  // An in-flight desk turn locks the runtime picker; an idle desk allows switching runtimes.
  assert.match(appSource, /const deskLive = Boolean\(deskId && hasLiveMainSession\(liveSessions, deskId\)\)/);
  assert.match(appSource, /deskLive: floorOpen && deskWorking/);
  assert.match(deskComposerSource, /RuntimeTargetPicker/);
  assert.match(deskComposerSource, /runtimeDisabled/);
  // A live desk session is only stoppable while running, and the strip only
  // claims the Manager is working while a turn is in flight or a message is sending.
  assert.match(appSource, /const canStopDesk = Boolean\(deskLive && deskLiveRun && isAgentRunInProgress\(deskLiveRun\.status\)\);/);
  assert.match(appSource, /const deskLiveRun = useMemo\(\(\) => \{[\s\S]*?liveSessions\.find\(\([\s\S]*?deskRuns\.find\(\([\s\S]*?\}, \[deskId, deskRuns, liveSessions\]\);/);
  assert.match(appSource, /const deskWorking = Boolean\(deskLiveRun && isAgentRunInProgress\(deskLiveRun\.status\)\)\s*\|\| taskBusyAction\(taskBusyActions, deskId\) === "desk-send"/);
  // The selected session key is the only cursor: a run id, the local key after
  // New conversation, or null to follow the latest run. No separate boolean.
  assert.match(appSource, /const deskTargetSessionKey = deskSessionKey \?\? deskRuns\.at\(-1\)\?\.id \?\? DESK_LOCAL_SESSION_KEY;/);
  assert.match(appSource, /const deskTargetRunId = deskTargetSessionKey === DESK_LOCAL_SESSION_KEY \? null : deskTargetSessionKey;/);
  assert.doesNotMatch(appSource, /deskNewConversation/);
  assert.doesNotMatch(appSource, /deskSelectedRunId/);
  assert.match(appSource, /api\.releaseManagerDesk\(activeRepoId\)/);
  assert.match(appSource, /setDeskSessionKey\(DESK_LOCAL_SESSION_KEY\)/);
  // A collapsed New conversation still reveals the armed empty state.
  assert.match(appSource, /setDeskSessionKey\(DESK_LOCAL_SESSION_KEY\);\s*\/\/ The armed empty state lives in the panel: reveal it so a collapsed[\s\S]*?setDeskPanelOpen\(true\);/);
  assert.match(appSource, /setDeskSessionKey\(run\.id\)/);
  assert.match(appSource, /selectedKey=\{deskTargetSessionKey\}/);
  assert.match(appSource, /onSelectSession=\{\(key\) => setDeskSessionKey\(key\)\}/);
  assert.match(appSource, /floorOpen \? deskTimeline\.length : 0/);
  // Floor writes desk prefs, not project composer prefs.
  assert.match(appSource, /persistProjectDeskPrefs\(activeRepoId, \{ runtimeOverride: true, runtimeTarget: target \}\)/);
  assert.match(appSource, /persistProjectDeskPrefs\(activeRepoId, \{ runtimeOverride: false, runtimeTarget: deskRuntimeTarget \}\)/);
  // Opening the floor does not load project prefs into selectedRuntimeTarget.
  assert.match(appSource, /useEffect\(\(\) => \{\s*if \(!activeRepoId \|\| selectedTaskId\) return;\s*const prefs = loadProjectComposerPrefs\(activeRepoId\);/);
  assert.doesNotMatch(appSource, /loadProjectComposerPrefs[\s\S]{0,250}floorOpen/);
  // Desk send uses the picker's resolved runtime, including follow-ups to an existing conversation.
  assert.match(appSource, /api\.sendManagerDesk\(\{[\s\S]*?runtimeTarget: effectiveRuntimeTarget/);
  assert.match(appSource, /<DeskComposer[\s\S]*?runtimeInherited=\{!deskRuntimeOverride\}/);
  assert.match(appSource, /<DeskComposer[\s\S]*?runtimeHandoffNotice=\{deskRuntimeHandoffNotice\}/);
  assert.match(appSource, /deskConversationRuntimeId && deskConversationRuntimeId !== effectiveRuntimeTarget\.runtimeId/);
  assert.match(appSource, /onToggleOpen=\{setDeskPanelOpen\}/);
  assert.match(appSource, /onNewConversation=\{\(\) => void newDeskConversation\(\)\}/);
  assert.match(appSource, /canStop=\{canStopDesk\}/);
  assert.match(appSource, /canStop=\{canStopTask\}/);
  assert.match(appSource, /runs=\{floorRuns\}/);
  assert.match(appSource, /api\.listTaskFloorRuns\(activeRepoId\)/);
  assert.match(appSource, /mergeFloorAgentRuns\(current, listed\)/);
  assert.match(appSource, /setFloorRuns\(\(current\) => upsertFloorRun\(current, event\.agentRun\)\)/);
  assert.match(appSource, /isDeskTaskId\(event\.taskId\)/);
  assert.doesNotMatch(appSource, /Promise\.allSettled\(taskIds\.map/);
  assert.match(appSource, /api\.listTaskAgentRuns\(taskId\)/);
  assert.match(appSource, /api\.listTaskAgentRuns\(expectedDeskId\)/);
  assert.match(appSource, /deskRunsLoading/);
});

test("the desk panel top edge drags to resize and remembers the height globally", () => {
  // The drag lives in a thin wrapper, not in App.tsx.
  assert.match(deskPanelSource, /const DESK_PANEL_HEIGHT_KEY = "ctx-desktop:desk-panel-height-pct";/);
  assert.match(deskPanelSource, /handle\.setPointerCapture\(event\.pointerId\)/);
  assert.match(deskPanelSource, /addEventListener\("pointermove", onMove\)/);
  assert.match(deskPanelSource, /addEventListener\("pointerup", onUp\)/);
  assert.match(deskPanelSource, /addEventListener\("pointercancel", onUp\)/);
  assert.match(deskPanelSource, /clampPct\(startPct \+ \(startY - move\.clientY\) \/ containerHeight \* 100, maxPct\)/);
  // The height is committed only when the drag ends, never on mousemove.
  assert.match(deskPanelSource, /localStorage\.setItem\(DESK_PANEL_HEIGHT_KEY, String\(final\)\)/);
  assert.equal((deskPanelSource.match(/localStorage\.setItem/g) ?? []).length, 1);
  assert.match(deskPanelSource, /const onUp = \(\) => \{[^}]*localStorage\.setItem/);
  assert.match(deskPanelSource, /role="separator"/);
  assert.match(deskPanelSource, /aria-orientation="horizontal"/);
});

test("the open desk picks conversations from one compact selector and renders only the selected thread", () => {
  assert.match(deskConversationSource, /groupDeskSessions\(props\.timeline, props\.runs\)/);
  assert.match(deskConversationSource, /sessions\.find\(\(candidate\) => candidate\.key === props\.sessionKey\)/);
  assert.match(deskConversationSource, /const items = session\?\.items \?\? \[\]/);
  // Armed New conversation and a first-ever conversation get quiet empty states.
  assert.match(deskConversationSource, /DESK_LOCAL_SESSION_KEY/);
  assert.match(deskConversationSource, /friendlyErrorMessage/);
  // A runtime-switch handoff must not look like a blank wait: the summarizing /
  // switched status events surface in the thread as a RuntimeSwitchNotice so the
  // desk shows what it is doing while the brief is captured.
  assert.match(deskConversationSource, /RuntimeSwitchNotice/);
  assert.match(deskConversationSource, /isVisibleRuntimeSwitchStatus/);
  assert.match(deskConversationSource, /isCompletedRuntimeSwitchStatus/);
  assert.match(deskConversationSource, /lastRuntimeSwitchNoticeId/);
  assert.doesNotMatch(deskConversationSource, /expandedSessions/);
  assert.doesNotMatch(deskConversationSource, /formatDeskSessionMeta/);
  // The session history lives in one compact details selector above the thread;
  // its menu retains the row-level status and time metadata.
  assert.match(deskSessionsSource, /useDismissibleDetails\(menuRef\)/);
  assert.match(deskSessionsSource, /session\.firstUserMessage/);
  assert.match(deskSessionsSource, /DESK_LOCAL_SESSION_KEY/);
  assert.match(deskSessionsSource, /\.\.\.props\.sessions\]\.reverse\(\)/);
  assert.match(deskSessionsSource, /deskRunStatusLabel/);
  // The strip is the collapsed affordance only; it no longer carries an open state.
  assert.match(deskStripSource, /aria-expanded=\{false\}/);
});

test("task floor supports view toggle between global floor and board", () => {
  // Key and storage functions
  assert.match(taskFloorSource, /FLOOR_VIEW_KEY = "ctx-desktop:task-floor-view"/);

  // Component interface and initialView
  assert.match(taskFloorComponentSource, /initialView\?: FloorView/);
  assert.match(taskFloorComponentSource, /props\.initialView \?\? readFloorView\(\)/);
  assert.match(taskFloorComponentSource, /writeFloorView\(nextView\)/);
  assert.match(taskFloorComponentSource, /role="group"/);

  assert.match(taskFloorComponentSource, /props\.onSelectTask\(brick\.task\)/);
  assert.match(taskFloorComponentSource, /brick\.live/);
  assert.match(taskFloorComponentSource, /props\.selectedTaskId === brick\.task\.id/);
});

test("task floor board supports dragging cards between columns to move tasks", () => {
  assert.match(taskFloorComponentSource, /onMoveTask\?:/);
  assert.match(taskFloorComponentSource, /canDragFloorTask\(brick\.task\)/);
  assert.match(taskFloorComponentSource, /canMoveTaskToSection\(draggedBrick\.task,\s*section\.id\)/);
  assert.match(taskFloorComponentSource, /props\.onMoveTask\?\.\(targetTask,\s*section\.id\)/);

  assert.match(appSource, /const handleMoveFloorTask = useCallback\(async \(task: TaskRecord,\s*targetSectionId: FloorSectionId\) => \{/);
  assert.match(appSource, /if \(source === "todo" && targetSectionId === "running"\) \{\s*await startTask\(task\);/);
  assert.match(appSource, /<TaskFloor[\s\S]*?onMoveTask=\{handleMoveFloorTask\}/);
});

test("task floor toolbar renders a new task button that triggers project task creation", () => {
  assert.match(taskFloorComponentSource, /onNewTask\?:\s*\(\(\)\s*=>\s*void\)\s*\|\s*undefined;/);
  assert.match(taskFloorComponentSource, /props\.onNewTask\?\.\(\)/);

  assert.match(appSource, /const startProjectTask = useCallback\(\(\) => \{/);
  assert.match(appSource, /setFloorOpen\(false\);/);
  assert.match(appSource, /setSelectedTaskId\(null\);/);
  assert.match(appSource, /<TaskFloor[\s\S]*?onNewTask=\{startProjectTask\}/);
});

test("the desk scroller, not main-scroll, follows new Manager messages", () => {
  assert.match(appSource, /const deskStickToBottomRef = useRef\(false\);/);
  assert.match(appSource, /if \(!floorOpen \|\| !deskPanelOpen\) return;[\s\S]{0,320}deskStickToBottomRef\.current = true;/);
  const deskScrollEffects = appSource.slice(
    appSource.indexOf("const scroller = deskThreadRef.current;"),
    appSource.indexOf("\n  }, [floorDeskTimelineLength, floorDeskTimelineTail]);"),
  );
  assert.match(deskScrollEffects, /deskStickToBottomRef\.current/);
  assert.match(deskScrollEffects, /distanceFromBottom < 180/);
  assert.match(deskScrollEffects, /scroller\.scrollTo\(\{ top: scroller\.scrollHeight, behavior: "smooth" \}\)/);
  // The task-thread effects no longer scroll on desk growth.
  const mainStickStart = appSource.indexOf("stickToBottomRef.current = true;");
  const mainStickEnd = appSource.indexOf("\n  }, [activeRepoId, selectedTaskId]);", mainStickStart);
  assert.ok(mainStickStart >= 0 && mainStickEnd > mainStickStart);
  assert.doesNotMatch(appSource.slice(mainStickStart, mainStickEnd), /floorDeskTimeline/);
  const mainFollowStart = appSource.indexOf("if (stickToBottomRef.current) {", mainStickEnd);
  const mainFollowEnd = mainFollowStart >= 0 ? appSource.indexOf("\n  }, [selectedTimeline.length", mainFollowStart) : -1;
  assert.ok(mainFollowStart >= 0 && mainFollowEnd > mainFollowStart);
  assert.doesNotMatch(appSource.slice(mainFollowStart, mainFollowEnd), /floorDeskTimeline/);
});

test("switching projects while the floor is open re-pins the desk and remounts the thread", () => {
  // The pin effect re-runs when the project desk changes, not only on floor open.
  const pinStart = appSource.indexOf("deskStickToBottomRef.current = true;\n");
  const pinEnd = appSource.indexOf("\n  }, [floorOpen, deskId, deskPanelOpen, deskTargetSessionKey]);", pinStart);
  assert.ok(pinStart >= 0 && pinEnd > pinStart);
  const pinEffect = appSource.slice(pinStart, pinEnd);
  assert.match(pinEffect, /scroller\.scrollTo\(\{ top: scroller\.scrollHeight \}\)/);
  assert.doesNotMatch(pinEffect, /floorDeskTimeline/);
  // A fresh key per desk keeps the previous desk's scroll offset from leaking.
  assert.match(appSource, /<DeskComposer\s+key=\{deskId\}\s+hasContent=\{deskHasContent\}/);
});

test("the floor chat panel expands on composer focus and collapses when clicking the task floor lanes", () => {
  // 1. When the chat panel is collapsed, focusing in the input box automatically expands it.
  assert.match(deskComposerSource, /onFocus=\{\(\) => \{\s*if \(!props\.open\) \{\s*props\.onToggleOpen\(true\);/);

  // 2. When the user clicks the task floor lanes in the background, the panel automatically collapses.
  assert.match(taskFloorComponentSource, /onFloorClick\?:\s*\(\(\)\s*=>\s*void\)\s*\|\s*undefined;/);
  assert.match(taskFloorComponentSource, /onClick=\{props\.onFloorClick\}/);
  assert.match(appSource, /<TaskFloor[\s\S]*?onFloorClick=\{\(\) => \{\s*if \(deskPanelOpen\) setDeskPanelOpen\(false\);\s*\}\}/);
  assert.match(appSource, /selectTask = useCallback[\s\S]*?setDeskPanelOpen\(false\);/);
});

test("project acceptance check opens in a standalone modal and is surfaced in the delivery panel", () => {
  assert.match(sidebarSource, /onUpdateAcceptCheck/);
  assert.match(sidebarSource, /AcceptanceCheckDialog/);
  assert.match(sidebarSource, /setAcceptCheckProject\(project\)/);
  assert.doesNotMatch(sidebarSource, /editingAcceptCheck/);
  assert.match(sidebarSource, /ShieldCheck/);
  assert.match(acceptanceCheckSource, /role="dialog"/);
  assert.match(acceptanceCheckSource, /aria-modal="true"/);
  assert.match(acceptanceCheckSource, /event\.key === "Escape"/);
  assert.match(appSource, /api\.updateProjectAcceptCheck\(\{ repoId, acceptCheck, acceptCheckTimeoutMs \}\)/);
  assert.match(appSource, /onUpdateAcceptCheck=\{/);
  assert.match(appSource, /acceptCheck: project\.acceptCheck/);
  assert.match(appSource, /acceptCheckTimeoutMs: project\.acceptCheckTimeoutMs/);
  assert.match(acceptanceCheckSource, /acceptCheckTimeoutSeconds/);
  assert.match(acceptanceCheckSource, /buildAcceptanceCommand/);
  assert.match(workflowRailSource, /DeliveryCheckBlock/);
  assert.match(appSource, /api\.onDeliveryCheckEvent/);
  assert.match(workflowRailSource, /DeliveryCheckRecord/);
  assert.match(appSource, /api\.getLatestDeliveryReview/);
  assert.match(appSource, /status !== "delivery_review" && status !== "accepted"/);
});

test("sidebar search button and Cmd+K trigger task search across projects", () => {
  assert.match(sidebarSource, /onOpenTaskSearch/);
  assert.match(appSource, /<TaskSearchDialog/);
  assert.match(appSource, /onOpenTaskSearch=\{/);
  assert.match(appSource, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(appSource, /setTaskSearchOpen/);
  assert.doesNotMatch(appSource, /filteredCommands/);
  assert.match(taskSearchSource, /searchOpenTasks/);
  assert.match(taskSearchSource, /isFinishedTask/);
});

test("in-app notifications are specific and task-jumpable without OS notifications", () => {
  assert.doesNotMatch(appSource, /Notification\.requestPermission/);

  // Jump helpers in App.tsx. Reminders and question toasts select the task
  // without opening Agent controls over the conversation.
  assert.match(appSource, /const openTaskFromNotice = useCallback/);
  assert.match(appSource, /selectTask\(task\)/);
  assert.match(appSource, /if \(options\?\.openAgentPanel\) openAgentPanelAfterSelectRef\.current = task\.id/);
  assert.doesNotMatch(appSource, /openTaskFromNotice\(target\.taskId, /);

  // Context jump helper avoids clobbering contextPanelOpen in selection effect
  assert.match(appSource, /const openContextAfterSelectRef = useRef/);
  assert.match(appSource, /openContextAfterSelectRef\.current = repoId/);
  assert.match(appSource, /openContextAfterSelectRef\.current === activeRepoId/);

  // Question on non-selected task creates jumpable toast with preview and Open task
  assert.match(appSource, /questionNotice \? \(/);
  assert.match(appSource, /openTaskFromNotice\(target\.taskId\)/);
  assert.match(appSource, /setQuestionNotice\(\(current\) => current\?\.taskId === task\.id \? null : current\)/);
  assert.match(appSource, /setAcceptanceFailure\(\(current\) => current\?\.taskId === taskId \? null : current\)/);
  assert.match(remindersSource, /kind: "task"/);
  assert.match(remindersSource, /kind: "runtime"/);
  assert.match(remindersSource, /kind: "context"/);
  assert.match(sidebarSource, /buildReminders/);
  assert.match(sidebarSource, /openAgentDock\(\)/);
  assert.match(sidebarSource, /props\.onOpenTaskFromNotice/);
});

test("opening a task from the tray preview selects it in the main window", () => {
  assert.match(appSource, /api\.onTrayTaskOpened/);
  assert.match(appSource, /listed\.find\(\(item\) => item\.id === taskId\)/);
  assert.match(appSource, /if \(task\) selectTask\(task\)/);
  assert.match(trayCardSource, /<ThreadMessage/);
  assert.match(trayCardSource, /<MarkdownMessage/);
  assert.match(traySource, /onOpenTask={openTask}/);
  assert.match(traySource, /api\.setTrayHeight/);
  assert.doesNotMatch(traySource, /window\.close\(\)/);
});

test("running tool cards wire cancellation and preserve abort scope", () => {
  // ToolEvent stays expandable on running and names the actual cancellation scope.
  assert.match(conversationSource, /const isRunning = props\.status === "running";/);
  assert.match(conversationSource, /const hasDetails = sections\.length > 0 \|\| detail\.length > 0 \|\| isRunning;/);
  assert.match(conversationSource, /isRunning && props\.onAbort \?/);

  // App, DeskConversation, SideChatDrawer, SquadMemberCard wire onAbort
  assert.match(appSource, /const abortToolCall = useCallback/);
  assert.match(appSource, /api\.abortToolCall\(input\)/);
  assert.match(appSource, /onAbortToolCall=\{abortToolCall\}/);
  assert.match(deskConversationSource, /onAbortToolCall[\s\S]*?AbortToolCallInput/);
  assert.match(sideChatDrawerSource, /onAbortToolCall[\s\S]*?AbortToolCallInput/);
  assert.match(squadMemberCardSource, /onAbortToolCall[\s\S]*?AbortToolCallInput/);
  assert.match(taskThreadSource, /abortScope=\{event\.abortScope\}/);
  assert.match(deskConversationSource, /abortScope=\{event\.abortScope\}/);
  assert.match(sideChatDrawerSource, /abortScope=\{event\.abortScope\}/);
  assert.match(squadMemberCardSource, /abortScope=\{event\.abortScope\}/);
});

test("pair cards keep the watcher's own notes visible", () => {
  assert.match(squadMemberCardSource, /renderPairNotes\(props\)/);
});

test("pair run updates do not trigger full workspace refresh", () => {
  assert.match(appSource, /if \(event\.agentRun\.lane === "pair"\) pairRunIdsRef\.current\.add\(event\.agentRun\.id\);/);
  assert.match(appSource, /if \(event\.agentRun\.lane === "side" \|\| event\.agentRun\.lane === "member" \|\| event\.agentRun\.lane === "direct" \|\| event\.agentRun\.lane === "pair"\) return;/);
});

test("supervisor switch has clear client toggles, validated IPC, and live status feedback", () => {
  // App always wires the current project's mode into both toggle surfaces and
  // writes through the validated IPC, which reports failures via the notice.
  assert.match(appSource, /supervisorMode=\{activeProject\?\.managerSupervisorMode \?\? "off"\}/);
  assert.match(appSource, /supervisorTargetRunId=\{activeProject\?\.managerSupervisorTargetRunId \?\? null\}/);
  assert.match(appSource, /onToggleSupervisor=\{handleToggleSupervisor\}/);
  assert.match(appSource, /api\.updateProjectSupervisorMode\(\{/);
  assert.match(appSource, /setNotice\(errorMessage\(error\)\)/);
  assert.match(taskFloorComponentSource, /aria-pressed=\{props\.supervisorMode === "review_and_continue"\}/);
  assert.match(taskFloorComponentSource, /event\.stopPropagation\(\);/);
  assert.match(deskComposerSource, /aria-pressed=\{props\.supervisorMode === "review_and_continue" && props\.supervisorTargetRunId === props\.selectedKey\}/);

  // Desk status events (e.g. the Manager's set_supervisor_mode tool) refresh
  // the workspace so the toggles never stay stale.
  assert.doesNotMatch(appSource, /isLeaderEvent && !isDeskTaskId\(event\.taskId\) && \["status"/);
});
