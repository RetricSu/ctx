import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const rendererRoot = path.join(process.cwd(), "desktop", "renderer", "src");
const appSource = readFileSync(path.join(rendererRoot, "App.tsx"), "utf8");
const appStyles = readFileSync(path.join(rendererRoot, "app.css"), "utf8");
const primitiveStyles = readFileSync(path.join(rendererRoot, "primitives.css"), "utf8");
const composerSource = readFileSync(path.join(rendererRoot, "components", "Composer.tsx"), "utf8");
const composerControlsSource = readFileSync(path.join(rendererRoot, "components", "ComposerControls.tsx"), "utf8");
const composerInputSource = readFileSync(path.join(rendererRoot, "components", "composer-input.ts"), "utf8");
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
const fixturesSource = readFileSync(path.join(rendererRoot, "fixtures.tsx"), "utf8");
const workflowRailSource = readFileSync(path.join(rendererRoot, "components", "WorkflowRail.tsx"), "utf8");
const notificationSource = readFileSync(path.join(rendererRoot, "components", "Notification.tsx"), "utf8");
const fixturesStyles = readFileSync(path.join(rendererRoot, "fixtures.css"), "utf8");
const deliveryCheckSource = readFileSync(path.join(rendererRoot, "delivery-check.ts"), "utf8");
const deliveryImpactSource = readFileSync(path.join(rendererRoot, "delivery-impact.ts"), "utf8");
const sideChatDrawerSource = readFileSync(path.join(rendererRoot, "components", "SideChatDrawer.tsx"), "utf8");
const sideChatStateSource = readFileSync(path.join(rendererRoot, "side-chat-state.ts"), "utf8");
const usagePanelSource = readFileSync(path.join(rendererRoot, "components", "UsagePanel.tsx"), "utf8");
const contextSource = readFileSync(path.join(rendererRoot, "components", "ContextWorkspace.tsx"), "utf8");
const conversationSource = readFileSync(path.join(rendererRoot, "components", "Conversation.tsx"), "utf8");
const conversationMarkdownSource = readFileSync(path.join(rendererRoot, "components", "conversation-markdown.ts"), "utf8");
const conversationReconnectSource = readFileSync(path.join(rendererRoot, "components", "conversation-reconnect.ts"), "utf8");
const conversationHandoffSource = readFileSync(path.join(rendererRoot, "components", "conversation-handoff.tsx"), "utf8");
const traySource = readFileSync(path.join(rendererRoot, "tray.tsx"), "utf8");
const trayCardSource = readFileSync(path.join(rendererRoot, "components", "TrayPreviewCard.tsx"), "utf8");
const ipcSource = readFileSync(path.join(process.cwd(), "desktop", "shared", "ipc.ts"), "utf8");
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
  assert.match(projectHomeSource, /What should we build in/);
  assert.match(composerSource, /event\.key !== "Enter"/);
  assert.match(composerSource, /event\.shiftKey/);
  assert.match(composerSource, /onCompositionStart/);
  assert.match(composerSource, /composingRef\.current/);
  assert.match(appSource, /mergeSidebarProjects\(current, nextProjects\)/);
  assert.match(sidebarSource, /New task/);
  assert.match(sidebarSource, /Projects/);
  assert.match(sidebarSource, /Open \$\{project\.name\} in Finder/);
  assert.match(sidebarSource, /Remove from sidebar/);
  assert.match(sidebarSource, /New task from default branch/);
  assert.match(sidebarSource, /Review changes/);
  assert.match(sidebarSource, /onNewPrimaryTask/);
  assert.match(sidebarSource, /onOpenProjectReview/);
  assert.match(appSource, /onOpenProjectReview=\{openProjectReview\}/);
  assert.match(appSource, /openProjectReview = useCallback/);
  assert.match(appSource, /api\.revealProject\(repoId\)/);
  assert.match(appSource, /api\.removeProject\(repoId\)/);
  assert.match(appSource, /placement: pendingPrimaryTask \? "primary" : "isolated"/);
  assert.match(appSource, /New task in project/);
});

test("workspace refreshes and run hydration are coalesced instead of running per event", () => {
  assert.match(appSource, /createSingleFlight\(\(\) => runWorkspaceRefreshRef\.current\(\)\)/);
  assert.match(appSource, /runHydration\.claim\(selectedTask\.id, runsToHydrate\)/);
  assert.match(appSource, /if \(cancelled\) \{[\s\S]{0,200}?claim\.release\(\);/, "a superseded hydration pass must release its claim");
  assert.match(appSource, /onlyPending\(mainRuns\)\.map\(/);
  assert.match(appSource, /onlyPending\(sideHydrate\)\.map\(/);
  assert.match(appSource, /onlyPending\(memberHydrate\)\.map\(/);
});

test("the ctx brand mark replaces the generic brain icon throughout the shell", () => {
  assert.match(projectHomeSource, /ctx-logo\.png/);
  assert.match(sidebarSource, /ctx-logo\.png/);
  assert.match(projectHomeSource, /className="ctx-mark"/);
  assert.match(sidebarSource, /className="brand-logo"/);
  assert.doesNotMatch(appSource, /BrainCircuit/);
});

test("the sidebar brand uses the horizontal logo without a dummy dropdown, and reminders are live", () => {
  assert.match(sidebarSource, /ctx-horizontal-logo\.png/);
  assert.match(sidebarSource, /className="brand-logo"/);
  assert.doesNotMatch(sidebarSource, />CTX</);
  assert.doesNotMatch(sidebarSource, /className="brand-button"/);
  assert.match(sidebarSource, /className="reminders-control"/);
  assert.match(sidebarSource, /Nothing needs you right now/);
  assert.match(sidebarSource, /<Search size=\{15\}/);
  assert.match(sidebarSource, /<Bell size=\{15\}/);
  assert.match(sharedRemindersSource, /ctx-desktop:seen-reminders/);
  assert.match(sidebarSource, /markCurrentRemindersSeen/);
  assert.match(sidebarSource, /unseenCount > 0 \? <i aria-hidden="true" \/> : null/);
  assert.match(sidebarSource, /if \(event\.currentTarget\.open\) markCurrentRemindersSeen\(\)/);
  assert.match(appStyles, /\.sidebar-brand-actions \.icon-button \{[^}]*width: 26px;/);
  assert.match(appStyles, /\.reminders-panel \{[^}]*grid-template-rows: auto minmax\(0, 1fr\);/);
  assert.match(appStyles, /\.reminders-list \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
});

test("sidebar toggle stays on one shell titlebar baseline across visibility states", () => {
  assert.match(appSource, /className="icon-button sidebar-toggle global-sidebar-toggle"/);
  assert.match(appSource, /setSidebarCollapsed\(\(current\) => !current\)/);
  assert.match(appSource, /aria-expanded=\{!sidebarCollapsed\}/);
  assert.match(appSource, /className="sidebar-toggle-slot"/);
  assert.doesNotMatch(sidebarSource, /PanelLeft/);
  assert.match(sidebarSource, /className="sidebar-toggle-slot"/);
  assert.match(appStyles, /\.desktop-shell \{[^}]*--titlebar-height: 42px;[^}]*--sidebar-toggle-slot-width: 112px;/);
  assert.match(appStyles, /\.sidebar-titlebar \{[^}]*height: var\(--titlebar-height\);[^}]*flex: 0 0 var\(--titlebar-height\);/);
  assert.match(appStyles, /\.main-titlebar \{[^}]*height: var\(--titlebar-height\);[^}]*flex: 0 0 var\(--titlebar-height\);/);
  assert.match(appStyles, /\.global-sidebar-toggle \{[^}]*position: absolute;[^}]*top: calc\(\(var\(--titlebar-height\) - 28px\) \/ 2\);/);
  assert.match(appStyles, /\.sidebar-titlebar > \.sidebar-toggle-slot,\s*\.main-titlebar > \.sidebar-toggle-slot \{[^}]*width: var\(--sidebar-toggle-slot-width\);[^}]*-webkit-app-region: no-drag;/);
  assert.match(appStyles, /\.desktop-shell:not\(\.sidebar-hidden\) \.main-titlebar > \.sidebar-toggle-slot \{[^}]*width: 0;/);
  assert.match(appStyles, /\.sidebar\.is-collapsed \.sidebar-titlebar \{[^}]*-webkit-app-region: no-drag;/);
  assert.doesNotMatch(appStyles, /\.main-titlebar > span:first-child/);
  assert.match(appStyles, /\.sidebar-brand-row \{[^}]*height: 32px;[^}]*flex: 0 0 32px;/);
  assert.match(appStyles, /\.sidebar-scroll \{[^}]*padding: var\(--space-1\) var\(--space-3\) var\(--space-7\);/);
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
  assert.match(appSource, /Start in Inbox/);
  assert.match(projectHomeSource, /What should we do\?/);
  assert.match(projectHomeSource, /isInboxProject\(props\.project\)/);
  assert.match(sidebarSource, /isInboxProject\(project\)/);
  assert.match(sidebarSource, /<Inbox size=\{16\}/);
  assert.match(sidebarSource, /isInboxProject\(project\) \? null : \(/);
});

test("Agent Dock separates the new-task default from task ownership and runtime health", () => {
  assert.match(sidebarSource, /Agent team/);
  assert.match(sidebarSource, /Default for new tasks/);
  assert.match(sidebarSource, /Runtime needs attention/);
  assert.match(appSource, /ownerAgentId: selectedDraftAgent\.id/);
  assert.match(appSource, /if \(!selectedTaskId\) \{\s*setSelectedAgentId\(agentId\);\s*setSelectedOwner\(\{ type: "agent", id: agentId \}\);/);
  assert.match(appSource, /owner: draftOwner/);
  assert.match(agentManagerSource, /New Squad/);
  assert.match(composerControlsSource, /Responsible Agent/);
  assert.match(agentManagerSource, /Create Agent/);
  assert.match(agentManagerSource, /Archive size=\{15\}/);
  assert.match(appSource, /api\.updateTaskRuntimeTarget/);
  assert.doesNotMatch(appSource, /updateTaskRuntimeTarget[\s\S]{0,160}setSelectedAgentId/);
});

test("Agent Dock popover stays inside the sidebar and keeps its controls visible", () => {
  assert.match(appStyles, /\.agent-dock-panel \{[^}]*right: 0;[^}]*left: 0;/);
  assert.doesNotMatch(appStyles, /\.agent-dock-panel \{[^}]*width: 272px;/);
  assert.doesNotMatch(sidebarSource, /Read only|Read\/write/);
  assert.doesNotMatch(sidebarSource, /agent-dock-avatar|agent-default-action|agentGlyph/);
  assert.doesNotMatch(sidebarSource, /agent-default-select|Default agent or squad/);
  assert.match(sidebarSource, /className="agent-dock-tools"/);
  assert.match(sidebarSource, /className="menu-item agent-dock-tool"/);
  assert.doesNotMatch(sidebarSource, /providers live|No providers connected/);
  assert.doesNotMatch(appStyles, /\.agent-default-select/);
  assert.match(sidebarSource, /aria-label="Manage Agents"/);
  assert.match(sidebarSource, /<span>Agents<\/span>/);
  assert.match(sidebarSource, /closeAgentDock\(\); props\.onManageAgents\(\)/);
  assert.doesNotMatch(sidebarSource, /className="runtime-status-list"/);
  assert.doesNotMatch(sidebarSource, /className="runtime-status-dot"/);
  assert.doesNotMatch(sidebarSource, /className="agent-dock-runtime"/);
  assert.doesNotMatch(sidebarSource, /readyRuntimeCount/);
  assert.doesNotMatch(appStyles, /\.agent-dock-footer|\.agent-dock-runtime|\.agent-dock-version/);
  assert.doesNotMatch(sidebarSource, /availableRuntimes\.map/);
  assert.doesNotMatch(sidebarSource, /join\(" \+ "\)/);
  assert.doesNotMatch(sidebarSource, /<Star/);
  assert.match(sidebarSource, /<ChevronRight size=\{15\}/);
  assert.doesNotMatch(sidebarSource, /Set default/);
});

test("Agent Dock exposes a provider-aware usage view with explicit unavailable states", () => {
  assert.match(sidebarSource, /View agent usage/);
  assert.match(sidebarSource, /agentDockPane === "usage"/);
  assert.match(sidebarSource, /onOpenUsage/);
  assert.match(appSource, /const inspectUsage = useCallback/);
  assert.match(appSource, /api\.inspectUsage\(\{/);
  assert.match(appSource, /api\.setUsageCredential\(\{ providerId, secret \}\)/);
  assert.match(appSource, /api\.onUsageEvent/);
  assert.match(appSource, /api\.refreshUsage/);
  assert.match(usagePanelSource, /Grok token/);
  assert.match(usagePanelSource, /OpenCode Go API key/);
  assert.match(usagePanelSource, /Antigravity Tools/);
  assert.match(appSource, /api\.inspectUsage\(\{ includeExperimental: true \}\)/);
  assert.doesNotMatch(appSource, /experimentalUsageEnabled|loadExperimentalUsagePreference/);
  assert.match(appSource, /usage=\{usageSnapshot\}/);
  assert.doesNotMatch(usagePanelSource, /Experimental sources|Checked |usage-panel-footer/);
  assert.match(usagePanelSource, /partitionUsageProviders/);
  assert.match(usagePanelSource, /schema-changed/);
  assert.match(usagePanelSource, /Codex profiles/);
  assert.match(usagePanelSource, /UsageProfileStrip/);
  assert.match(usagePanelSource, /profile\.scope === "api"/);
  assert.match(usagePanelSource, /API key · limits unavailable/);
  assert.doesNotMatch(usagePanelSource, /usage-profile-message/);
  assert.doesNotMatch(usagePanelSource, /api_key/);
  assert.doesNotMatch(usagePanelSource, /usage-provider-mark/);
  assert.doesNotMatch(usagePanelSource, /Read-only compatibility source/);
  assert.match(appStyles, /\.usage-provider \{/);
  assert.doesNotMatch(appStyles, /\.usage-experimental-toggle|\.usage-panel-footer/);
  assert.match(appStyles, /\.usage-progress \{/);
  assert.match(appStyles, /\.usage-profile-strip \{/);
  assert.doesNotMatch(appStyles, /\.usage-profiles \{/);
  assert.doesNotMatch(appStyles, /\.usage-profile-message \{/);
  assert.match(appStyles, /\.usage-provider-list \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
  assert.doesNotMatch(appStyles, /\.usage-provider-mark/);
});

test("Agent Dock settings show About/version and the accept-worktree policy toggle", () => {
  assert.doesNotMatch(sidebarSource, /className="agent-dock-runtime"/);
  assert.match(sidebarSource, /aria-label="Open settings"/);
  assert.match(sidebarSource, /aria-label="Manage worktrees"/);
  assert.match(sidebarSource, /aria-label="Dark theme"/);
  assert.match(sidebarSource, /aria-checked=\{props\.appSettings\.theme === "dark"\}/);
  assert.match(sidebarSource, /onUpdateAppSettings\?\.\(\{ \.\.\.appSettings, theme: appSettings\.theme === "dark" \? "light" : "dark" \}\);/);
  assert.match(sidebarSource, /appSettings\?: AppSettings \| null;/);
  assert.match(appSource, /onUpdateAppSettings=\{\(settings\) => void updateAppSettings\(settings\)\}/);
  assert.match(appSource, /saved\.deleteWorktreeOnAccept !== appSettings\.deleteWorktreeOnAccept/);
  assert.match(fixturesSource, /id: "settings-dark"/);
  assert.match(sidebarSource, /agentDockPane === "settings"/);
  assert.match(sidebarSource, /Version \{props\.appVersion \?\? "…"\}/);
  assert.match(sidebarSource, /props\.appCommit \?/);
  assert.match(sidebarSource, /agent-version-commit/);
  assert.doesNotMatch(sidebarSource, /className="runtime-status-line"/);
  assert.match(appSource, /api\.getAppInfo\(\)/);
  assert.match(fixturesSource, /id: "settings"/);
  // The app-global worktree retention policy lives in the WorktreeManager modal,
  // opened from the Settings pane button.
  const worktreeSource = readFileSync(path.join(rendererRoot, "components", "WorktreeManager.tsx"), "utf8");
  assert.match(worktreeSource, /appSettings\.deleteWorktreeOnAccept/);
  assert.match(worktreeSource, /settings-switch/);
  assert.match(worktreeSource, /role="switch"/);
  assert.match(worktreeSource, /worktree-project-select/);
  assert.doesNotMatch(sidebarSource, /disabled=\{!props\.activeRepoId\}/);
  assert.match(appSource, /api\.getAppSettings\(\)/);
  assert.match(appSource, /api\.updateAppSettings\(settings\)/);
  assert.match(fixturesSource, /id: "settings-worktree-on"/);
  const settingsPaneSource = sidebarSource.match(/agentDockPane === "settings"\s*\?\s*\([\s\S]*?\)\s*:\s*\(/)?.[0] ?? "";
  assert.ok(settingsPaneSource, "settings pane block must be found");
  assert.match(settingsPaneSource, /Dark theme/);
  assert.match(settingsPaneSource, /role="switch"/);
  assert.match(settingsPaneSource, /settings-switch/);
  assert.match(settingsPaneSource, /Manage worktrees/);
  assert.doesNotMatch(settingsPaneSource, /Manage Agents/);
  assert.doesNotMatch(settingsPaneSource, /Agent Usage/);
  assert.doesNotMatch(appStyles, /\.agent-settings-list-title|\.agent-settings-copy|\.agent-settings-row/);
});

test("Agent Dock settings control the authenticated Manager phone line", () => {
  assert.match(sidebarSource, /Phone Call line/);
  assert.match(sidebarSource, /aria-label="Manager phone line"/);
  assert.match(sidebarSource, /props\.onUpdate\(\{ resetPin: true \}\)/);
  assert.match(sidebarSource, /navigator\.clipboard\.writeText\(props\.status\.localUrl\)/);
  assert.match(appSource, /api\.inspectPhoneBridge\(\)/);
  assert.match(appSource, /api\.updatePhoneBridge\(input\)/);
  assert.match(fixturesSource, /id: "settings-phone"/);
  assert.match(appStyles, /\.phone-settings-details \{/);
  assert.match(sidebarSource, /QRCode\.toDataURL\(installUrl/);
  assert.match(sidebarSource, /Scan to install/);
  assert.match(sidebarSource, /Create secure phone address/);
  assert.match(sidebarSource, /Install Cloudflare Tunnel first/);
  assert.match(appSource, /api\.startPhoneTunnel\(\)/);
  assert.match(appSource, /api\.stopPhoneTunnel\(\)/);
  assert.match(appSource, /api\.onPhoneBridgeEvent\(setPhoneBridge\)/);
  assert.match(fixturesSource, /id: "settings-phone-install"/);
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
  const createProjectSource = readFileSync(path.join(rendererRoot, "components", "CreateProjectDialog.tsx"), "utf8");
  const gitInitSource = readFileSync(path.join(rendererRoot, "components", "GitInitConfirmDialog.tsx"), "utf8");

  assert.match(createProjectSource, /Project name/);
  assert.match(createProjectSource, /Location/);
  assert.match(createProjectSource, /Git repository and baseline commit will be configured automatically/);
  assert.match(createProjectSource, /Create project/);

  assert.match(gitInitSource, /Initialize Git repository/);
  assert.match(gitInitSource, /is not a Git repository yet/);
  assert.match(gitInitSource, /Initialize Git & Open/);

  assert.match(projectHomeSource, /Create initial commit/);
  assert.match(projectHomeSource, /Repository needs an initial commit before creating tasks/);

  assert.match(sidebarSource, /New project…/);
  assert.match(sidebarSource, /Open existing project…/);

  assert.match(appSource, /<CreateProjectDialog/);
  assert.match(appSource, /<GitInitConfirmDialog/);
  assert.match(appSource, /api\.createProject\(input\)/);
  assert.match(appSource, /api\.initGitRepository\(\{ directoryPath \}\)/);
  assert.match(appSource, /api\.createInitialCommit\(\{ repoId: activeProject\.repoId \}\)/);
});

test("custom Agent avatars render through one shared mark with glyph fallback", () => {
  const glyphSource = readFileSync(path.join(rendererRoot, "components", "agent-glyphs.tsx"), "utf8");
  assert.match(glyphSource, /readAgentAvatar/);
  assert.match(glyphSource, /onError/);
  assert.match(glyphSource, /agentGlyph\(props\.agent\.icon\)/);
  assert.match(composerControlsSource, /<AgentAvatarMark agent=\{agent\}/);
  assert.doesNotMatch(composerControlsSource, /<AgentAvatarMark agent=\{squad\}/);
  assert.match(conversationSource, /<AgentAvatarMark agent=\{props\.agent\}/);
  assert.match(conversationSource, /agent\?: AgentMarkSource \| null/);
  assert.match(agentManagerSource, /<AgentAvatarMark/);
  assert.doesNotMatch(appSource, /agent-large-avatar|agent-dock-avatar/);
  assert.doesNotMatch(sidebarSource, /agent-large-avatar|agent-dock-avatar/);
  assert.match(appStyles, /\.message-avatar img\.agent-avatar-img/);
  // Shared marks scale with their tiles: chat ~44px, manager roster ~40px, editor preview ~44px.
  assert.match(appStyles, /\.message-avatar \{[^}]*width: 44px;[^}]*height: 44px;/);
  assert.match(appStyles, /\.agent-roster-item \.agent-avatar-tile \{[^}]*width: 40px;[^}]*height: 40px;/);
  assert.match(appStyles, /\.agent-avatar-controls \.agent-avatar-tile \{[^}]*width: 44px;[^}]*height: 44px;/);
  assert.match(conversationSource, /<AgentAvatarMark agent=\{props\.agent\} glyphSize=\{22\}/);
  assert.match(conversationSource, /<AgentAvatarMark agent=\{props\.member\} glyphSize=\{15\}/);
  assert.match(agentManagerSource, /glyphSize=\{20\}/);
  // The squad member card mark matches the member photo tile.
  assert.match(appStyles, /\.squad-member-card-mark \{[^}]*width: 28px;[^}]*height: 28px;/);
  // Side-chat user bubbles align with the 44px avatar + 8px gap used by tool stacks.
  assert.match(appStyles, /\.side-chat-thread \.thread-message\.role-user \{[^}]*padding-left: 52px;/);
  assert.match(appStyles, /\.side-chat-thread \.tool-event-stack \{[^}]*margin-left: 52px;/);
});

test("history avatars expose the model recorded on their Agent Run", () => {
  assert.match(conversationSource, /modelAttributionTitle/);
  assert.match(conversationSource, /title=\{avatarTitle\}/);
  assert.match(taskThreadSource, /model=\{speakingModel\(props\.agentRuns, runId\)\}/);
  assert.match(deskConversationSource, /model=\{modelForRun\(props\.runs, runId\)\}/);
  assert.match(sideChatDrawerSource, /model=\{props\.run\.runtimeTarget\.model\?\.modelId \?\? null\}/);
  assert.match(squadMemberCardSource, /title=\{memberAvatarTitle\}/);
  assert.match(taskThreadSource, /squadAssignmentModel\(props\.assignments, props\.agents, props\.memberRuns, event\.message\)/);
  assert.match(fixturesSource, /hover the assistant avatar for its model/);
});

test("Agent continuity requires an explicit retain or dismiss decision", () => {
  assert.match(agentManagerSource, /Agent continuity/);
  assert.match(agentManagerSource, /ctxDesktop[?!]\.listAgentContinuity/);
  assert.match(agentManagerSource, /ctxDesktop\?\.retainAgentContinuity/);
  assert.match(agentManagerSource, /ctxDesktop\?\.dismissAgentContinuity/);
  assert.match(agentManagerSource, /ctxDesktop\?\.updateAgentContinuity/);
});

test("task Agent actions choose the action before its Agent and runtime", () => {
  assert.match(workflowRailSource, />Side chat</);
  assert.match(workflowRailSource, />Hand off</);
  // Handing off starts a new task and gives up ownership, so it gates on an explicit confirm.
  assert.match(workflowRailSource, /if \(!handoffConfirming\) \{\s*setHandoffConfirming\(true\);\s*return;/);
  assert.match(workflowRailSource, /Hand off to \$\{actionAgent\.name\}\?/);
  assert.match(workflowRailSource, /agent-action-confirm/);
  assert.match(workflowRailSource, /const actionUnavailable = props\.busy \|\| !mainInactive \|\| !actionAgent;/);
  assert.match(workflowRailSource, /disabled=\{sideChatUnavailable\}/);
  assert.match(workflowRailSource, /disabled=\{actionUnavailable \|\| sideChatActive\}/);
  assert.doesNotMatch(workflowRailSource, /\{mainInactive \? \(\s*<section className="agent-control-section">/);
  assert.doesNotMatch(workflowRailSource, /tabs\.length > 1/);
  assert.match(workflowRailSource, /className="agent-action-config-grid"[\s\S]*?<small>Chat with<\/small>[\s\S]*?<small>Run with<\/small>/);
  assert.match(workflowRailSource, /aria-expanded=\{actionForm === "side"\}/);
  assert.match(workflowRailSource, /\{actionForm === "side" \? actionConfiguration : null\}/);
  assert.match(workflowRailSource, /actionAgent\?\.runtimeDefaults/);
  assert.match(workflowRailSource, /summaryMode=\{isActionRuntimeOverridden \? "custom" : "default"\}/);
  assert.match(workflowRailSource, /Use \$\{actionAgent\.name\}'s default/);
  assert.match(workflowRailSource, /Customize for this side chat/);
  assert.match(workflowRailSource, /Customize for this handoff/);
  assert.doesNotMatch(workflowRailSource, /<header><strong>Agent actions<\/strong><\/header>/);
  assert.match(appStyles, /\.agent-control-actions \{[^}]*gap: 0;/);
  assert.match(appStyles, /\.agent-action-option \+ \.agent-action-option \{[^}]*border-top: 1px solid var\(--border-subtle\);/);
  assert.match(appStyles, /\.agent-action \{[\s\S]*?border: 0;[\s\S]*?background: transparent;/);
  assert.match(appStyles, /\.agent-action-icon \{[\s\S]*?width: 24px;[\s\S]*?height: 24px;[\s\S]*?place-items: center;/);
  assert.doesNotMatch(workflowRailSource, /Agent to involve/);
  assert.doesNotMatch(workflowRailSource, /Choose an action, then set the Agent and model|This task is complete\. Start a new task|Optional playbook|Runs a repeatable sequence/);
  assert.match(appSource, /api\.startSideChat/);
  assert.match(appSource, /api\.finishSideChat/);
  assert.match(appSource, /api\.createHandoffTask/);
  assert.match(sideChatStateSource, /Side chat from/);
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
  assert.match(appSource, /Finish or send the side chat before continuing with the main Agent/);
  assert.match(sideChatDrawerSource, /Shared summary/);
  assert.match(sideChatStateSource, /The main Agent sees only the summary you send/);
  assert.match(sideChatDrawerSource, /sideChatFooterHint\(props\.run\.status, ui\.canResume\)/);
  assert.match(sideChatDrawerSource, /onFollowup/);
  assert.match(workflowRailSource, /agent\.id === props\.task\.ownerAgentId \? " \(responsible\)"/);
  assert.doesNotMatch(workflowRailSource, /agent\.id !== props\.task\.ownerAgentId\);/);
});

test("a closed live side chat can be reopened without digging through Agent controls", () => {
  assert.match(appSource, /hiddenLiveSideRun/);
  assert.match(appSource, /Side chat with \{hiddenLiveSideRun\.agent\.name\} is still open/);
  assert.match(appSource, /The main Agent waits until you finish or send it/);
  assert.match(appSource, /openSideChat\(hiddenLiveSideRun\.id\)/);
  assert.match(appStyles, /\.side-chat-reopen \{/);
});

test("forwarded side chats keep a compact source chip on the main-thread message", () => {
  assert.match(taskThreadSource, /className="chip is-live side-chat-source"/);
  assert.match(taskThreadSource, /From \{target\.agentName\}/);
  assert.match(appStyles, /\.side-chat-source \{[^}]*width: fit-content;/);
  assert.match(appStyles, /\.side-chat-source \{[^}]*justify-self: end;/);
});

test("direct @ cards expose an advisory forward action to the owner and show a source chip on main", () => {
  // direct-forward module exports
  assert.match(directForwardSource, /export function directForwardMessage/);
  assert.match(directForwardSource, /export function truncateDirectReply/);
  assert.match(directForwardSource, /export function extractDirectLastReply/);
  assert.match(directForwardSource, /export function directForwardTarget/);
  assert.match(directForwardSource, /export function isDirectReplySent/);
  assert.match(directForwardSource, /DIRECT_FORWARD_MAX_CHARS = 2000/);
  assert.match(directForwardSource, /Treat this as advisory context and incorporate it where appropriate\./);

  // SquadMemberCard displays .button-quiet with Send/Sent to {owner}
  assert.match(squadMemberCardSource, /isDirect && props\.onSendToOwner/);
  assert.match(squadMemberCardSource, /className="button-quiet squad-member-forward-button"/);
  assert.match(squadMemberCardSource, /props\.sentToOwner \? `Sent to \$\{ownerDisplay\}` : `Send to \$\{ownerDisplay\}`/);
  assert.match(squadMemberCardSource, /const forwardDisabled = !isDirect \|\| !hasReply \|\| isWorking \|\| isSending \|\| Boolean\(props\.sentToOwner\);/);

  // TaskThread wires owner name, forward action, and derives sentToOwner
  assert.match(taskThreadSource, /const directReply = isDirect \? extractDirectLastReply\(cardTimeline\) : null;/);
  assert.match(taskThreadSource, /const sentToOwner = isDirect && directReply \? isDirectReplySent\(run\.agent\.name, directReply, props\.timeline\) : false;/);
  assert.match(taskThreadSource, /ownerName: props\.agentName/);
  assert.match(taskThreadSource, /onSendToOwner: \(\) => props\.onSendDirectToOwner!\(run\.id\)/);

  // Direct forward chip in main conversation scrolls to the card and never opens the side chat drawer
  assert.match(taskThreadSource, /directForwardTarget\(text, props\.directRuns\)/);
  assert.match(taskThreadSource, /className="chip is-live side-chat-source direct-forward-source"/);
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
  assert.match(sideChatDrawerSource, /Queue a follow-up for/);
  assert.match(sideChatDrawerSource, /className="composer-submit"/);
  assert.match(appStyles, /\.side-chat-composer \{[^}]*border-radius: var\(--radius-xl\);/);
  assert.doesNotMatch(appStyles, /\.side-chat-composer \{[^}]*border-radius: var\(--radius-lg\);/);
  assert.match(sideChatDrawerSource, /Queued until this reply finishes|className="side-chat-queued"/);
  assert.match(sideChatStateSource, /status === "completed" \|\| \(canCompose && !working\)/);
  assert.match(sideChatDrawerSource, /event\.kind === "followup" && event\.status !== "cancelled"/);
  assert.doesNotMatch(sideChatDrawerSource, /event\.source !== "initial"/);
  assert.match(sideChatDrawerSource, /className="side-chat-header-status"/);
  assert.doesNotMatch(sideChatDrawerSource, /run-status-pill/);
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
  assert.match(appSource, /if \(event\.agentRun\.lane === "side" \|\| event\.agentRun\.lane === "member" \|\| event\.agentRun\.lane === "direct"\) return/);
  assert.match(taskThreadSource, /export const TaskThread = memo\(/);
  assert.match(appStyles, /\.workspace-body \{[^}]*display: flex;/);
  assert.match(appStyles, /\.side-chat-drawer \{[^}]*position: relative;[^}]*flex: 0 0 clamp\(340px, 30vw, 460px\);/);
  assert.doesNotMatch(appStyles, /\.side-chat-drawer \{[^}]*position: absolute;/);
});

test("side chat transfer shows progress in the main conversation instead of a toast", () => {
  assert.match(appSource, /const \[sideChatTransfer, setSideChatTransfer\]/);
  assert.match(appSource, /phase: "summarizing"/);
  assert.match(appSource, /phase: "sending"/);
  assert.match(appSource, /sideChatTransfer=\{sideChatTransfer\?\.taskId === selectedTask\.id \? sideChatTransfer : null\}/);
  assert.match(taskThreadSource, /Summarizing the side chat for the main Agent…/);
  assert.match(taskThreadSource, /Sending the side chat summary to the main Agent…/);
  assert.doesNotMatch(appSource, /setNotice\("Preparing the side chat summary…"\)/);
  assert.doesNotMatch(appSource, /setNotice\("Sending the side chat summary to the main Agent…"\)/);
  assert.match(conversationSource, /loading\?: boolean/);
  assert.match(conversationSource, /className="run-status-spin"/);
  assert.match(appStyles, /\.runtime-switch-notice\.is-loading/);
});

test("a handoff task shows the compact deliverables in its first message", () => {
  assert.match(appSource, /api\.getTaskHandoff\(taskId\)/);
  assert.match(taskThreadSource, /handedOffFromTaskId/);
  assert.match(taskThreadSource, /<HandoffSummary handoff=\{props\.handoff\} \/>/);
  assert.match(conversationHandoffSource, /export function HandoffSummary/);
  assert.match(conversationSource, /Changed files/);
  assert.match(conversationHandoffSource, /handoff-finding-list/);
  assert.match(conversationHandoffSource, /Discussion brief from the previous Agent/);
  assert.doesNotMatch(conversationSource, /Response transcript|pasted.*conversation/i);
});

test("handoff shows durable progress, timeout fallback, and a safe failure path", () => {
  assert.match(appSource, /handoff-progress/);
  assert.match(appSource, /phase: "preparing"/);
  assert.match(appSource, /setHandoffTransfer/);
  assert.match(appSource, /task list could not refresh/);
  assert.match(conversationHandoffSource, /export interface HandoffProgressState/);
  assert.match(conversationHandoffSource, /Handoff stopped/);
  assert.match(conversationHandoffSource, /Open Agent controls/);
  assert.match(conversationHandoffSource, /Handoff progress/);
  assert.match(workflowRailSource, /agent-handoff-status/);
  assert.match(workflowRailSource, /handoffProgress/);
  assert.match(appStyles, /\.handoff-progress \{/);
  assert.match(appStyles, /\.handoff-progress-steps/);
  assert.match(appStyles, /\.agent-handoff-status/);
});

test("handoff tasks stay distinguishable in the sidebar and runtime catalog can recover", () => {
  assert.match(sidebarSource, /taskHandoffLabel/);
  assert.match(sidebarSource, /className="task-link-handoff"/);
  assert.match(sidebarSource, /aria-label=\{`\$\{task\.title\}/);
  assert.match(appStyles, /grid-template-columns: minmax\(0, 1fr\) auto 8px/);
  assert.match(runtimePickerSource, /retryKey/);
  assert.match(runtimePickerSource, /retry: \(\) =>/);
  assert.match(workflowRailSource, /Couldn&apos;t load models for this runtime/);
  assert.match(workflowRailSource, /onClick=\{actionCatalog\.retry\}/);
});

test("sidebar shows structured label chips for labeled tasks and preserves unlabeled rows", () => {
  assert.match(sidebarSource, /task\.label \?/);
  assert.match(sidebarSource, /className="task-link-main"/);
  assert.match(sidebarSource, /className="chip task-label-chip"/);
  assert.match(sidebarSource, /<span title=\{task\.title\}>\{task\.title\}<\/span>/);
  assert.match(appStyles, /\.task-link-main \{/);
  assert.match(appStyles, /\.task-label-chip \{/);
  assert.match(appSource, /if \(isLeaderEvent && event\.kind === "task-renamed"\)/);
  assert.match(appSource, /\.\.\.\(event\.label !== undefined \? \{ label: event\.label \} : \{\}\)/);
});

test("run controls expose conversation, retries, and stop without playbooks", () => {
  assert.doesNotMatch(sidebarSource, /Playbooks/);
  assert.doesNotMatch(appSource, /WorkflowManager|listWorkflows|startWorkflow|respondWorkflowGate/);
  assert.doesNotMatch(workflowRailSource, /Playbook runs|aria-label="Playbook"|onStartWorkflow|onGate/);
  assert.match(workflowRailSource, /View in conversation/);
  assert.match(workflowRailSource, /Run needs attention/);
  assert.match(appSource, /data-run-id/);
  assert.match(workflowRailSource, /Retry run/);
  assert.match(workflowRailSource, /Stop run/);
  assert.match(workflowRailSource, /run-stop-button/);
  assert.match(appStyles, /\.run-inspector-actions \.run-stop-button \{[^}]*width: 100%;/);
  assert.match(appStyles, /\.run-inspector-actions \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(workflowRailSource, /Accept delivery/);
});

test("run history keeps run selection compact and shows occupancy, model, and duration", () => {
  assert.doesNotMatch(workflowRailSource, /select one to inspect/);
  assert.doesNotMatch(workflowRailSource, /Attempt \{run\.attempt\}|Attempts \(/);
  assert.match(workflowRailSource, /runModelLabel\(run\)/);
  assert.match(workflowRailSource, /Open conversation data/);
  assert.doesNotMatch(workflowRailSource, /Context now/);
  assert.match(workflowRailSource, /run-context-ring/);
  assert.match(workflowRailSource, /strokeDashoffset/);
  assert.match(workflowRailSource, /api\.inspectAgentRunConversation/);
  assert.match(workflowRailSource, /revealAgentRunConversation/);
  assert.match(appStyles, /\.agent-run-tabs button \{[^}]*border: 0;/);
  assert.match(appStyles, /\.agent-run-tabs button\.is-selected \{ background: var\(--surface-subtle\); \}/);
  assert.match(appStyles, /\.run-context-meter/);
  assert.match(appStyles, /\.run-inspector-facts \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
});

test("failed runs can be retried or the task can be abandoned", () => {
  assert.match(workflowRailSource, /Retry run/);
  assert.match(workflowRailSource, /selectedRun\.lane !== "direct"/);

  assert.match(workflowRailSource, /Abandon task/);
  assert.match(workflowRailSource, /Confirm abandon/);
  assert.match(workflowRailSource, /Keep task/);
  assert.match(workflowRailSource, /provider or channel failure/);
  assert.match(workflowRailSource, /still accept delivery if the work is done/);
  assert.match(workflowRailSource, /Send a follow-up, retry, or abandon the task/);
  assert.match(composerModeSource, /latestRun\.status/);
  assert.match(appSource, /api\.abandonTask/);
  assert.match(appSource, /api\.deleteTask/);
  assert.match(workflowRailSource, /DeleteTaskControl/);
  assert.match(composerModeSource, /Switch the model if the channel is down, then send to retry/);
  assert.match(composerModeSource, /Send a follow-up to retry — or abandon this task from Agent actions/);
  assert.match(appSource, /task.status === "accepted" \|\| task.status === "abandoned"\) && event.status !== "accepted"/);
  assert.match(workflowRailSource, /terminalTask=\{\["accepted", "abandoned"\]\.includes\(props.task.status\)\}/);
  assert.match(conversationSource, /export function isTransportFailure/);

  const runHistoryStart = workflowRailSource.indexOf("function RunHistory");
  const runHistoryEnd = workflowRailSource.indexOf("function runSectionHeading", runHistoryStart);
  assert.ok(runHistoryStart >= 0 && runHistoryEnd > runHistoryStart, "RunHistory should remain a distinct section");
  assert.doesNotMatch(workflowRailSource.slice(runHistoryStart, runHistoryEnd), /AbandonTaskControl|onAbandon/);
  const deliveryControlStart = workflowRailSource.indexOf("function DeliveryControl");
  const deliveryControlEnd = workflowRailSource.indexOf("function DeliveryCheckRecord", deliveryControlStart);
  assert.ok(deliveryControlStart >= 0 && deliveryControlEnd > deliveryControlStart, "DeliveryControl should remain a distinct section");
  assert.doesNotMatch(workflowRailSource.slice(deliveryControlStart, deliveryControlEnd), /AbandonTaskControl|onAbandon/);
  assert.match(workflowRailSource, /const showLeaveTask = canAbandonTask\(props\.task\.status\);/);
  assert.match(appStyles, /\.agent-control-finish \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(appStyles, /\.abandon-control \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto;/);
  assert.doesNotMatch(workflowRailSource, /agent-control-heading/);
  assert.match(appStyles, /\.agent-control-panel > \.agent-control-section:first-child/);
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
  assert.match(taskTitleMenuSource, /Confirm delete/);

  // WorkflowRail uses canDeleteTask and falls back to showLeaveTask / AbandonTaskControl
  assert.match(workflowRailSource, /const showDeleteTask = canDeleteTask\(props\.task\) && Boolean\(props\.onDelete\);/);
  assert.match(workflowRailSource, /showDeleteTask \? \([\s\S]*?<DeleteTaskControl[\s\S]*?: showLeaveTask \? \([\s\S]*?<AbandonTaskControl/);

  // TaskStartNotice in Conversation has Confirm delete and Cancel
  assert.match(conversationSource, /Confirm delete/);
  assert.match(conversationSource, /Trash2/);

  // canDeleteTask predicate is exported from shared/ipc
  assert.match(ipcSource, /export function canDeleteTask/);
});

test("new project language uses Context rather than project memory", () => {
  assert.doesNotMatch(appSource, /project memory|durable memory|protected project memory|invalid memory/i);
  assert.doesNotMatch(conversationSource, /ctx memory|Remembered across tasks/i);
  for (const source of [appSource, composerSource, sidebarSource, agentManagerSource, conversationSource]) {
    assert.doesNotMatch(source, /project[- ]memory|durable memory|protected project memory|invalid memory|ctx memory/i);
  }
});

test("normal task submission starts OpenCode immediately while project kickoff is independent", () => {
  assert.match(appSource, /const task = await api\.createTask\([\s\S]*?await startTask\(task, "", attachments, true\);/);
  assert.match(projectHomeSource, /Start a project kickoff to initialize ctx/);
  assert.match(appSource, /api\.discoverProjectSources\(project\.repoId\)/);
  assert.doesNotMatch(appSource, /learnBeforeRun/);
  assert.doesNotMatch(appSource, /Setup required|Initialize ctx in worktree/);
});

test("creating a task keeps it in the sidebar if a stale workspace refresh fails", () => {
  assert.match(appSource, /workspaceRequestRef\.current \+= 1/);
  assert.match(appSource, /await refreshWorkspace\(\)\.catch\(\(\) => undefined\);\s*setTasks\(\(current\) => current\.some\(\(entry\) => entry\.id === task\.id\) \? current : \[task, \.\.\.current\]\);/);
});

test("new tasks can start while another Agent Run is still active", () => {
  assert.doesNotMatch(appSource, /Finish or stop/);
  assert.doesNotMatch(appSource, /Boolean\(!selectedTask && activeRunTask\)/);
  assert.doesNotMatch(appSource, /Go to active task/);
  assert.match(sidebarSource, /Show more/);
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
  // The placeholder is deliveryAccepting-first, never inverted: while accepting
  // delivery the user sees the accepting copy, not the normal draft prompt.
  assert.match(appSource, /placeholder=\{deliveryAccepting\s*\? "Accepting delivery… You can chat again when it finishes"/);
  assert.doesNotMatch(appSource, /placeholder=\{!deliveryAccepting\s*\? "Accepting delivery/);
  assert.match(workflowRailSource, /deliveryAccepting: boolean/);
  assert.match(workflowRailSource, /review=\{props\.deliveryReview\}/);
  assert.match(workflowRailSource, /if \(running\) \{[\s\S]*?No check configured · finalizing delivery/);
  assert.match(workflowRailSource, /hasMerge \? "Accept & merge" : "Accept delivery"/);
  assert.match(workflowRailSource, /Running for/);
  assert.match(workflowRailSource, /formatElapsedDuration/);
  assert.match(workflowRailSource, /Delivery gate/);
  assert.match(workflowRailSource, /Stop acceptance check/);
  assert.match(workflowRailSource, /onStopDeliveryCheck/);
  assert.match(appSource, /api\.stopDeliveryCheck\(selectedTask\.id\)/);
  assert.match(appStyles, /\.delivery-check-elapsed/);
  assert.match(appStyles, /\.delivery-check-progress/);
  assert.match(appStyles, /\.delivery-check-stop/);
  assert.match(appStyles, /\.delivery-check-ci-meta/);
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
  assert.match(workflowRailSource, /Skip check &amp; accept/);
  assert.match(workflowRailSource, /Skip check &amp; merge/);
  assert.match(workflowRailSource, /Accept without merging/);
  assert.match(workflowRailSource, /Accept without the check/);
  assert.match(workflowRailSource, /props\.review\.check\.command\.trim\(\) && props\.review\.canAccept \?/);
  assert.match(workflowRailSource, /check\.skipped \? "Check skipped"/);
  assert.match(workflowRailSource, /Accepting without running the acceptance check/);
  assert.match(workflowRailSource, /check\.skipped \? "Not run"/);
  assert.match(workflowRailSource, /props\.skipping/);
  assert.match(appStyles, /\.delivery-skip-link/);
  assert.match(appStyles, /\.delivery-check-skipping/);
  assert.match(appStyles, /\.delivery-escape-menu/);
  assert.match(appStyles, /\.delivery-escape-panel/);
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
  assert.match(appSource, /Open task/);
  assert.match(appSource, /Send to Agent/);
  assert.match(appSource, /title=\{acceptanceFailure\.taskTitle\}/);
  assert.match(notificationSource, /notification-toast/);
  assert.match(deliveryCheckSource, /Acceptance check failed/);
  assert.match(deliveryCheckSource, /read_check_log/);
  assert.match(remindersSource, /Ready for delivery review/);
  assert.match(sharedRemindersSource, /Acceptance check failed/);
  assert.match(primitiveStyles, /\.notification-toast \{/);
  assert.match(workflowRailSource, /deliveryCheckFeedback/);
  assert.doesNotMatch(workflowRailSource, /function deliveryCheckFeedback/);
});

test("sidebar keeps the full task title available when the preview is truncated", () => {
  assert.match(sidebarSource, /<span title=\{task\.title\}>\{task\.title\}<\/span>/);
});

test("project kickoff is bounded, visible, adaptive, sequential, and skippable", () => {
  assert.match(appSource, /api\.startProjectMemoryInterview\(\{/);
  assert.match(appSource, /locale: navigator\.languages\.find\(Boolean\)/);
  assert.match(appSource, /api\.answerProjectMemoryInterview\(\{/);
  assert.match(appSource, /api\.completeProjectMemoryInterview\(\{/);
  assert.match(taskThreadSource, /Review exactly what will be sent/);
  assert.match(taskThreadSource, /selected manifests and key entrypoints/);
  assert.match(taskThreadSource, /Kickoff outline/);
  assert.match(taskThreadSource, /one at a time/);
  assert.match(taskThreadSource, /Follow-up/);
  assert.match(taskThreadSource, /onSkipQuestion/);
  assert.match(taskThreadSource, /onFinishInterview/);
  assert.match(taskThreadSource, /Read questions aloud/);
  assert.match(appSource, /speakKickoffQuestion\(question\.question\)/);
  assert.match(speechPlaybackSource, /api\.synthesizeSpeech/);
  assert.match(speechPlaybackSource, /new Audio\(url\)/);
  assert.doesNotMatch(speechPlaybackSource, /speechSynthesis/);
});

test("candidate decisions remain explicit and immutable after the task starts", () => {
  assert.match(conversationSource, /"protect" \| "task" \| "ignore"/);
  assert.match(conversationSource, />Protect claim</);
  assert.match(conversationSource, />This task only</);
  assert.match(conversationSource, />Ignore</);
  assert.match(conversationSource, /disabled=\{props\.busy \|\| !props\.mutable\}/);
  assert.match(taskThreadSource, /mutable=\{props\.projectKickoff \|\| props\.canStartTask\}/);
});

test("composer textarea grows with the draft instead of clipping extra lines", () => {
  assert.match(composerSource, /syncTextareaHeight/);
  assert.match(composerInputSource, /syncTextareaHeight/);
  assert.match(composerInputSource, /node\.style\.height = "0px"/);
  assert.match(composerInputSource, /scrollHeight/);
  assert.match(composerSource, /rows=\{1\}/);
  assert.match(appStyles, /\.composer-card textarea \{[^}]*min-height: 56px;/);
  assert.match(appStyles, /\.composer-card textarea \{[^}]*max-height: 160px;/);
  assert.match(appStyles, /\.composer-card textarea \{[^}]*overflow-y: auto;/);
});

test("composer image attachments sit above the textarea so the toolbar stays next to the input", () => {
  const attachmentsIndex = composerSource.indexOf("className=\"composer-attachments\"");
  const textareaIndex = composerSource.indexOf("<textarea");
  assert.ok(attachmentsIndex > 0 && textareaIndex > attachmentsIndex);
  assert.match(appStyles, /\.composer-card:has\(\.composer-attachments\) textarea/);
});

test("composer plus attaches files and the card accepts file drops", () => {
  assert.match(composerSource, /aria-label="Attach files"/);
  assert.match(composerSource, /type="file"/);
  assert.match(composerSource, /onDrop/);
  assert.match(composerSource, /onDragOver/);
  assert.match(composerSource, /Drop files to attach/);
  assert.match(composerSource, /composer-attachment-fallback/);
  assert.match(composerSource, /FileText size=\{17\}/);
  assert.doesNotMatch(composerSource, /Open another project/);
  assert.doesNotMatch(composerSource, /onOpenProject/);
  assert.match(appSource, /addComposerFiles/);
  assert.match(appSource, /formatFileAttachmentsForMessage/);
  assert.match(appSource, /setComposerFileAttachments\(restored\.fileAttachments\)/);
  assert.match(appSource, /window.addEventListener\("drop"/);
  assert.match(appStyles, /\.composer-attachment \{[^}]*width: 58px;[^}]*height: 58px;/);
  assert.match(appStyles, /\.composer-card\.is-drop-target/);
});

test("message and composer image thumbnails open the shared accessible preview", () => {
  assert.match(taskThreadSource, /<MessageAttachmentList attachments=\{initialAttachments\} \/>[\s\S]{0,80}<MarkdownMessage text=\{initialMessage\} \/>/);
  assert.match(taskThreadSource, /<MessageAttachmentList attachments=\{event\.attachments\} \/>[\s\S]{0,80}\{event\.message \? <MarkdownMessage/);
  assert.match(threadAttachmentsSource, /window\.ctxDesktop\.readImageAttachment/);
  assert.match(composerSource, /className="composer-attachment-preview"/);
  assert.match(imagePreviewSource, /dialogRef\.current/);
  assert.match(imagePreviewSource, /showModal\(\)/);
  assert.match(imagePreviewSource, /Close image preview/);
  assert.match(appStyles, /\.image-lightbox::backdrop/);
  assert.match(appStyles, /\.message-attachment-preview \{[^}]*width: 48px;[^}]*height: 32px;/);
  assert.match(appSource, /appendLocalMessage/);
  assert.match(appSource, /rememberAttachmentPreview/);
  assert.match(threadAttachmentsSource, /peekAttachmentPreview/);
  assert.match(appSource, /await yieldForPaint\(\)/);
  assert.match(appSource, /optimisticInitialAttachments/);
});

test("agent-shared images render inline in the task thread with a caption", () => {
  assert.match(taskThreadSource, /event\.kind === "image"/);
  assert.match(taskThreadSource, /<AgentSharedImage attachment=\{event\.attachment\} caption=\{event\.caption\} \/>/);
  assert.match(threadAttachmentsSource, /function AgentSharedImage/);
  assert.match(threadAttachmentsSource, /function useImageAttachmentUrl/);
  assert.match(appStyles, /\.agent-image-frame/);
  assert.match(appStyles, /\.agent-image-caption/);
});

test("agent-shared text previews render inline in the task thread with a caption", () => {
  assert.match(taskThreadSource, /event\.kind === "text-preview"/);
  assert.match(taskThreadSource, /<AgentSharedText name=\{event\.name\} content=\{event\.content\} caption=\{event\.caption\} truncated=\{event\.truncated\} \/>/);
  assert.match(conversationSource, /export function AgentSharedText/);
  assert.match(conversationSource, /truncated/);
  assert.match(conversationSource, /function AgentSharedText[\s\S]*?copyToClipboard\(props\.content\)/);
  assert.match(conversationSource, /function AgentSharedText[\s\S]*?className="icon-button compact agent-text-copy"/);
  assert.match(conversationSource, /function AgentSharedText[\s\S]*?aria-label=\{copied \? "Copied" : "Copy"\}/);
  assert.match(appStyles, /\.agent-text-frame/);
  assert.match(appStyles, /\.agent-text-preview \{[^}]*font-family: var\(--font-mono\)/);
  assert.match(appStyles, /\.agent-text-caption/);
  assert.match(appStyles, /\.agent-text-truncated/);
  assert.match(appStyles, /\.agent-text-copy \{[^}]*margin-left: auto;/);
  assert.doesNotMatch(appSource, /event\.kind === "text-preview"[\s\S]*?copyText=/);
  assert.doesNotMatch(deskConversationSource, /event\.kind === "text-preview"[\s\S]*?copyText=/);
});

test("task title is read-only in the titlebar and can be renamed from its Codex-style menu", () => {
  assert.match(appSource, /<TaskTitleMenu/);
  assert.match(taskTitleMenuSource, /<Ellipsis size=\{16\}/);
  assert.match(appSource, /<Folder size=\{16\}/);
  assert.match(appSource, /<Inbox size=\{16\}/);
  assert.match(taskTitleMenuSource, /Rename task/);
  assert.match(appSource, /api\.setTaskTitle/);
  assert.match(taskThreadSource, /const initialMessage = props\.task\.initialMessage/);
  assert.match(taskThreadSource, /initialEvents\[0\]\?\.message/);
  assert.match(appStyles, /\.main-titlebar-title/);
  assert.match(appStyles, /\.main-titlebar-task/);
  assert.match(appStyles, /\.main-titlebar \{[^}]*border-bottom: 1px solid var\(--border-subtle\);/);
  assert.match(appStyles, /\.task-title-menu-panel/);
  assert.doesNotMatch(appSource, /<TaskTitleField/);
});

test("composer access control is persisted per task and maps to three permission levels", () => {
  assert.match(composerControlsSource, /Ask for approval/);
  assert.match(composerControlsSource, /Approve for me/);
  assert.match(composerControlsSource, /Full access/);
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
  assert.match(composerControlsSource, /Start now/);
  assert.match(composerControlsSource, /todoStartMode === "scheduled" && !props\.startNow \? "Scheduled" : props\.startNow \? "Start now" : "Todo"/);
  assert.match(composerControlsSource, /start-now-picker/);
  assert.match(composerControlsSource, /props\.startNow !== undefined/);
  assert.match(composerControlsSource, /props\.onStartNowChange\?\.\(true\)/);
  assert.match(composerControlsSource, /props\.onStartNowChange\?\.\(false\)/);
  assert.match(composerControlsSource, /className="todo-entry"/);
  assert.match(appSource, /newTaskStartNow/);
  assert.match(appSource, /composerMode === "new-task" \? \{ startNow: newTaskStartNow, onStartNowChange: setNewTaskStartNow \} : \{\}/);
  // The lock is folded into the shared availability model, not a per-site boolean.
  assert.match(composerControlsSource, /props\.availability\.startNowLocked/);
  // The choice is one-shot: it resets after every submit and is never persisted.
  assert.match(appSource, /The Start now \/ Todo choice is one-shot/);
  assert.match(appSource, /setNewTaskStartNow\(true\)/);
  assert.doesNotMatch(appSource, /project-composer-prefs[^\n]*startNow/);
  assert.doesNotMatch(appSource, /taskStatus.*"todo"/);
  assert.match(appStyles, /\.start-now-picker/);
  assert.match(appStyles, /\.start-now-menu/);
  assert.match(composerControlsSource, /className="start-now-picker-label"/);
  assert.match(appStyles, /\.runtime-picker > summary > \.runtime-picker-compact-label \{\s*display: none;/);
  assert.match(appStyles, /@container composer \(max-width: 560px\) \{[\s\S]*?\.composer-toolbar-right > \.runtime-picker > summary > \.runtime-picker-compact-label \{\s*display: block;/);
  assert.doesNotMatch(appStyles, /@container composer \(max-width: 520px\)/);
  assert.match(fixturesSource, /id: "todo-scheduled-narrow"/);
});

test("Todo exposes manual and one-shot scheduled start modes", () => {
  assert.match(composerControlsSource, /Run when I start it/);
  assert.match(composerControlsSource, /Run at a scheduled time/);
  assert.match(composerControlsSource, /type="datetime-local"/);
  assert.match(appSource, /newTaskTodoStartMode/);
  assert.match(appSource, /startMode: newTaskTodoStartMode/);
  assert.match(appSource, /scheduledAtFromLocalInput/);
  assert.match(appSource, /onTodoStartModeChange: setNewTaskTodoStartMode/);
  assert.match(fixturesSource, /id: "todo-scheduled"/);
  assert.match(appStyles, /\.todo-schedule-field/);
  assert.match(appSource, /api\.updateTaskSchedule/);
  assert.match(taskThreadSource, /onUpdateSchedule=\{props\.onUpdateSchedule\}/);
  assert.match(conversationSource, /formatRelativeScheduledAt/);
  assert.match(conversationSource, /Make Todo/);
  assert.match(conversationSource, /Edit time/);
  assert.match(fixturesSource, /id: "idle-start-schedule-edit"/);
  assert.match(appStyles, /\.task-schedule-editor/);
});

test("queued tasks get a human Start even without kickoff candidates", () => {
  // The never-started Start card is reserved for ready_to_run; needs_attention with history must not get it.
  assert.match(taskThreadSource, /props\.task\.status === "ready_to_run" && props\.canStartTask && props\.memoryStage === "idle" && props\.candidates\.length === 0 && !showAgentWorkingHint \?\s*\(\s*<TaskStartNotice/);
  assert.match(taskThreadSource, /startMode=\{props\.task\.startMode\}/);
  assert.match(taskThreadSource, /scheduledAt=\{props\.task\.scheduledAt\}/);
  assert.doesNotMatch(appSource, /\) : props\.canStartTask && props\.memoryStage/);
  assert.doesNotMatch(appSource, /No agent is running on this task yet\. Start it when you're ready\./);
  assert.match(conversationSource, /export function TaskStartNotice/);
  assert.match(conversationSource, /status-dot is-idle/);
  assert.match(conversationSource, /status-dot is-todo/);
  assert.match(conversationSource, /Not started yet/);
  assert.match(conversationSource, /Starts/);
  assert.match(conversationSource, /Start now/);
  assert.match(conversationSource, /props\.busy \? "Starting…" : `Start \$\{props\.runtimeName\}`/);
  assert.match(appStyles, /\.task-start-notice/);
  assert.match(appStyles, /\.task-start-notice \.button-primary/);
  assert.match(appStyles, /\.task-start-notice \.button-secondary/);
  assert.match(fixturesSource, /id: "idle-start"/);
  assert.match(fixturesSource, /id: "idle-start-scheduled"/);
  // Todo image attachments park in main so they survive a reload and reach the first Start.
  assert.match(appSource, /api\.setTaskPendingInitialAttachments/);
  assert.match(appSource, /park the images in main so they survive a reload/);
  assert.match(taskThreadSource, /task\.pendingInitialAttachments \?\? props\.optimisticInitialAttachments/);
  assert.doesNotMatch(appSource, /todoInitials/);
});

test("composer fixtures include the queued Todo state", () => {
  assert.match(fixturesSource, /id: "todo"/);
  assert.match(fixturesSource, /Queued as Todo/);
  assert.match(fixturesSource, /<ComposerPanel startNow=\{false\} \/>/);
  assert.match(fixturesSource, /startNow: props\.startNow/);
});

test("Agent runtime default uses the same picker as Composer and can be cleared", () => {
  assert.match(agentManagerSource, /<RuntimeTargetFields/);
  assert.match(agentManagerSource, /noneOption/);
  assert.match(runtimePickerSource, /export function RuntimeTargetFields/);
  assert.match(runtimePickerSource, /No preference/);
  assert.doesNotMatch(agentManagerSource, /Set default/);
  assert.match(appSource, /repoId=\{activeRepoId\}/);
  assert.doesNotMatch(agentManagerSource, /Workspace default/);
  assert.match(appStyles, /\.agent-runtime-default \{[^}]*grid-column: 1 \/ -1;/);
});

test("Agent manager is typographic, grouped, and keeps identity data off-canvas", () => {
  assert.doesNotMatch(agentManagerSource, /agent-large-avatar/);
  assert.match(agentManagerSource, /<AgentAvatarMark agent=\{selected \?\? draft\}/);
  assert.match(agentManagerSource, /type="file"/);
  assert.match(agentManagerSource, /accept="image\/png,image\/jpeg,image\/webp,image\/gif"/);
  assert.match(agentManagerSource, /onSetAvatar/);
  assert.match(agentManagerSource, /onClearAvatar/);
  assert.match(agentManagerSource, /MAX_AGENT_AVATAR_BYTES/);
  assert.doesNotMatch(agentManagerSource, /type="color"/);
  assert.doesNotMatch(agentManagerSource, /agent-add-button/);
  assert.match(agentManagerSource, /type="search"/);
  assert.match(agentManagerSource, /className="agent-roster-search"/);
  assert.match(agentManagerSource, /<Search size=\{15\} \/>/);
  assert.match(agentManagerSource, /placeholder="Search"/);
  assert.match(agentManagerSource, /matchesRosterQuery\(query, agent\.name, agent\.description, agent\.workspaceMode\)/);
  assert.match(agentManagerSource, /matchesRosterQuery\(query, squad\.name, squad\.description\)/);
  assert.match(agentManagerSource, /setQuery\(""\)/);
  assert.match(agentManagerSource, /No matches/);
  assert.doesNotMatch(agentManagerSource, /filter-chip|role-filter/);
  assert.match(agentManagerSource, /aria-label="New Agent"/);
  assert.match(agentManagerSource, /aria-label="New Squad"/);
  assert.match(agentManagerSource, />Agents</);
  assert.match(agentManagerSource, />Squads</);
  assert.match(agentManagerSource, /sortArchivedLast/);
  assert.match(agentManagerSource, /icon: selected\.icon, color: selected\.color/);
  assert.match(agentManagerSource, /icon: selectedSquad\.icon, color: selectedSquad\.color/);
  const instructions = agentManagerSource.indexOf(">Instructions<");
  const output = agentManagerSource.indexOf("Output contract");
  const description = agentManagerSource.indexOf("Description <small>optional</small>");
  const permissions = agentManagerSource.indexOf(">Permissions<");
  const workspace = agentManagerSource.indexOf(">Workspace<");
  const access = agentManagerSource.indexOf("Access ceiling");
  const runtime = agentManagerSource.indexOf("<AgentRuntimeDefaultField");
  const continuity = agentManagerSource.indexOf("Agent continuity");
  assert.ok(instructions > 0 && instructions < output && output < description && description < permissions && permissions < workspace && workspace < access && access < runtime && runtime < continuity);
  const managerCss = appStyles.slice(appStyles.indexOf(".agent-manager-backdrop"), appStyles.indexOf(".squad-member-card {"));
  assert.match(managerCss, /border-radius: var\(--radius-xl\)/);
  assert.match(managerCss, /box-shadow: var\(--shadow-popover\)/);
  assert.match(managerCss, /background: var\(--surface-selected\)/);
  assert.doesNotMatch(managerCss, /dashed/);
  assert.doesNotMatch(managerCss, /rgba\(91,110,225/);
  assert.doesNotMatch(managerCss, /agent-add-button|agent-large-avatar|agent-editor-heading/);
  assert.match(agentManagerSource, /className="agent-editor-fields"/);
  assert.match(agentManagerSource, /Instructions<\/span><textarea rows=\{5\}/);
  assert.match(agentManagerSource, /No agents yet/);
  assert.doesNotMatch(agentManagerSource, /Role instructions|formatRole|AgentRole/);
  assert.match(agentManagerSource, /creatingAgent \? " is-selected"/);
  assert.match(agentManagerSource, /creatingSquad \? " is-selected"/);
  assert.doesNotMatch(agentManagerSource, /Squad ·/);
  const fields = agentManagerSource.indexOf("agent-editor-fields");
  const issue = agentManagerSource.indexOf("agent-form-issue");
  const footer = agentManagerSource.indexOf("<footer>");
  assert.ok(fields > 0 && fields < issue && issue < footer);
  assert.match(managerCss, /\.agent-editor \{[^}]*overflow: hidden;/);
  assert.match(managerCss, /\.agent-editor-fields \{[^}]*overflow: auto;/);
  assert.match(managerCss, /\.agent-editor-fields \{[^}]*padding-bottom:/);
  assert.doesNotMatch(managerCss, /\.agent-editor \{[^}]*overflow: auto;/);
  assert.match(managerCss, /\.agent-field-hero textarea \{[^}]*min-height: 100px;/);
  assert.match(appStyles, /\.agent-editor > footer \{[^}]*border-top: 1px solid var\(--border-subtle\)/);
  assert.match(appStyles, /\.agent-editor > footer \{[^}]*background: var\(--surface-main\)/);
  assert.match(fixturesSource, /Work as a pragmatic generalist/);
  assert.match(fixturesSource, /Return a concise summary of the work/);
  const generalistBlock = fixturesSource.slice(fixturesSource.indexOf("const generalist"), fixturesSource.indexOf("const reviewer"));
  assert.doesNotMatch(generalistBlock, /instructions: ""/);
  assert.doesNotMatch(generalistBlock, /outputContract: ""/);
  assert.match(fixturesSource, /id: "long-roster"/);
  assert.match(fixturesSource, /agents=\{composerRosterAgents\}/);
  assert.match(fixturesSource, /id: "squad-editor"/);
  assert.match(agentManagerSource, /availableSquadAgents/);
  assert.match(agentManagerSource, /aria-label="Add agent"/);
  assert.match(agentManagerSource, /squad-member-chips/);
  assert.match(agentManagerSource, /squad-member-chip/);
  assert.doesNotMatch(agentManagerSource, /type="checkbox"/);
  assert.doesNotMatch(agentManagerSource, /squad-member-option|squad-member-list|squad-member-row/);
  assert.doesNotMatch(agentManagerSource, /Pick at least two active Agents/);
  assert.match(appStyles, /\.squad-member-chips \{[^}]*flex-wrap: wrap;/);
  const managerCssSearch = managerCss.slice(managerCss.indexOf(".agent-roster-search"));
  assert.match(managerCssSearch, /\.agent-roster-search input \{[^}]*border: 0;/);
  assert.match(managerCssSearch, /\.agent-roster-search input \{[^}]*background: transparent;/);
});

test("Agent roster rows keep the name+badge two-column layout unless a mark is present", () => {
  const agentRosterBlock = agentManagerSource.slice(agentManagerSource.indexOf("rosterAgents.map"), agentManagerSource.indexOf("rosterSquads.map"));
  assert.match(agentRosterBlock, /agent=\{agent\}/);
  const squadRosterBlock = agentManagerSource.slice(agentManagerSource.indexOf("rosterSquads.map"), agentManagerSource.indexOf("noMatches ?"));
  assert.doesNotMatch(squadRosterBlock, /agent=\{/);
  const rosterCss = appStyles.slice(appStyles.indexOf(".agent-roster-item"), appStyles.indexOf(".agent-roster-item span"));
  assert.match(rosterCss, /\.agent-roster-item \{[^}]*grid-template-columns: minmax\(0,1fr\) auto;/);
  assert.match(rosterCss, /\.agent-roster-item\.has-mark \{[^}]*grid-template-columns: auto minmax\(0,1fr\) auto;/);
});

test("unsent composer drafts and attachments are restored when returning to a project or chat", () => {
  assert.match(appSource, /composerDraftKey\(activeRepoId, floorOpen && activeRepoId \? deskTaskId\(activeRepoId\) : composerTask\?\.id \?\? null\)/);
  assert.match(appSource, /switchComposerDraft/);
  assert.match(appSource, /useLayoutEffect/);
  assert.match(appSource, /fromKey: previousKey/);
  assert.match(appSource, /toKey: nextKey/);
  assert.match(appSource, /setComposerImageAttachments\(restored\.imageAttachments\)/);
  assert.match(appSource, /setComposerFileAttachments\(restored\.fileAttachments\)/);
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
  assert.match(sideChatStateSource, /LIVE_COMPOSE_STATUSES/);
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
  assert.match(conversationSource, /export function ManagerInterventionNotice/);
  assert.match(conversationSource, /aria-label="Manager intervention"/);
  assert.match(appStyles, /\.manager-intervention \{/);
  assert.match(fixturesSource, /id: "manager-intervention"/);
  assert.doesNotMatch(taskThreadSource, /source === "manager-intervention"[\s\S]{0,240}role="user"/);
});

test("question cards, queued follow-up strip, and first-message attachments are part of the conversation", () => {
  assert.match(appSource, /api\.respondTaskQuestion/);
  assert.match(taskThreadSource, /<QuestionPrompt/);
  assert.match(taskThreadSource, /source === "initial"/);
  assert.match(taskThreadSource, /<MessageAttachmentList attachments=\{initialAttachments\} \/>/);
  assert.match(conversationSource, /Agent has a question/);
});

test("queued follow-ups swap the composer context bar for a Codex-style strip with steer, discard, and edit", () => {
  assert.match(appSource, /event\.status === "queued"[\s\S]{0,120}messageId: item\.event\.messageId/);
  assert.match(appSource, /queuedFollowups=\{deskQueuedFollowups\}/);
  assert.match(appSource, /queuedFollowups=\{composerMode === "follow-up" && !sideChatActive \? queuedFollowups : \[\]\}/);
  assert.match(appSource, /message: "", messageId, interrupt: true/);
  assert.match(appSource, /message: "", messageId, discard: true/);
  assert.match(appSource, /setComposerValue\(\(current\) => current\.trim\(\) \? `\$\{current\.trimEnd\(\)\}\\n\\n\$\{queued\.message\}` : queued\.message\)/);
  assert.match(composerSource, /props\.queuedFollowups\.length > 0/);
  assert.match(composerSource, /composer-queued/);
  assert.match(composerSource, /composer-queued-actions/);
  assert.match(composerSource, /Steer/);
  assert.match(composerSource, /Edit message/);
  assert.match(composerSource, /Trash2/);
  assert.match(appStyles, /\.composer-queued \{[\s\S]*?minmax\(0, 1fr\)/);
  assert.match(appStyles, /\.composer-queued-row \{[\s\S]*?min-width: 0/);
  assert.match(appStyles, /\.composer-queued-text \{[\s\S]*?flex: 1 1 0%/);
  assert.match(appStyles, /\.composer-queued-actions/);
  assert.match(appStyles, /\.composer-queued-menu-list/);
  assert.doesNotMatch(appSource, /Send now/);
});

test("restart-mode typed messages go through sendTaskFollowup, not runTask", () => {
  assert.match(appSource, /"ready_to_run", "needs_attention".*\.includes\(selectedTask\.status\)/);
  assert.match(appSource, /const sendFollowup = useCallback\(async \(\) => \{[\s\S]{0,260}if \(!canSendFollowup\) return;/);
  assert.doesNotMatch(appSource, /if \(canStartTask\) \{\s*await startTask\(selectedTask, text, attachments\);\s*return;\s*\}/);
});

test("restart composer placeholder reflects whether the conversation can resume", () => {
  assert.match(composerModeSource, /Continue the conversation — your message goes to the same Agent session/);
  assert.match(composerModeSource, /Start a new run — the task contract will be rebuilt with a context brief from the previous conversation/);
  assert.match(composerModeSource, /const effectiveRuntime = taskRuntimeTarget\(task\)\?\.runtimeId/);
  assert.match(composerModeSource, /supportsConversationResume/);
  assert.match(composerSource, /runtimeSwitchHint/);
  assert.match(runtimePickerSource, /switchHint/);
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
  assert.match(taskThreadSource, /Continue this task after switching Agent runtimes/);
  assert.match(conversationSource, /View brief/);
  assert.match(composerSource, /runtimeHandoffNotice/);
  assert.match(composerSource, /composer-handoff-notice/);
  assert.doesNotMatch(composerSource, /ArrowRightLeft/);
  assert.match(appStyles, /\.composer-handoff-notice/);
  assert.match(appStyles, /\.runtime-switch-notice/);
  assert.doesNotMatch(appSource, /The next message starts a new session with a handoff brief/);
});

test("provider reconnects surface a visible countdown notice instead of silent stops", () => {
  assert.match(taskThreadSource, /isReconnectStatus/);
  assert.match(taskThreadSource, /<ReconnectNotice/);
  assert.match(conversationSource, /const reconnecting = target \? `Reconnecting to \$\{target\}` : "Reconnecting";/);
  assert.match(conversationReconnectSource, /Provider connection lost/);
  assert.match(conversationReconnectSource, /Provider connection restored/);
  assert.match(conversationSource, /parseReconnectStatus/);
  assert.match(conversationSource, /reconnectTargetLabel/);
  assert.match(conversationSource, /reconnect-notice-label/);
  assert.match(taskThreadSource, /runtimeTarget=\{reconnectRun\?\.runtimeTarget \?\? null\}/);
  assert.match(appStyles, /\.reconnect-notice-attempt/);
  assert.doesNotMatch(appSource, /<ThreadMessage role="system"[^>]*>\s*<ReconnectNotice/);
});

test("a restored provider connection drops the notice instead of lingering", () => {
  assert.match(conversationSource, /if \(parsed\.restored\) return null/);
  assert.doesNotMatch(conversationSource, /"Reconnected"/);
  assert.doesNotMatch(conversationSource, /is-restored/);
  assert.doesNotMatch(appStyles, /reconnect-notice\.is-restored/);
});

test("provider reconnect notices render only the latest reconnect state", () => {
  assert.match(taskThreadSource, /lastReconnectNoticeId/);
  assert.match(taskThreadSource, /item\.id !== lastReconnectNoticeId/);
  assert.match(taskThreadSource, /shouldShowReconnectNotice/);
  assert.match(conversationReconnectSource, /export function shouldShowReconnectNotice/);
  assert.match(conversationReconnectSource, /isAgentRunInProgress/);
});

test("in-progress messages animate the text without a separate dot indicator", () => {
  assert.doesNotMatch(appSource, /className="thinking-line"><i/);
  assert.match(appStyles, /\.thinking-line[\s\S]*?background-clip: text/);
  assert.match(appStyles, /animation: thinking-text/);
  assert.match(appStyles, /prefers-reduced-motion[\s\S]*?\.thinking-line[\s\S]*?-webkit-text-fill-color: currentColor/);
});

test("a new task keeps a stable working hint until the agent produces visible work", () => {
  assert.match(taskThreadSource, /shouldShowAgentWorkingHint/);
  assert.match(taskThreadSource, /\{props\.agentName\} is working/);
  assert.doesNotMatch(appSource, /Starting \{runtimeName\} and connecting this task/);
});

test("task result exposes only change counts and actionable ctx impacts", () => {
  assert.match(workflowRailSource, /review\.changedFiles\.length/);
  assert.match(workflowRailSource, /review\.impacts\.length/);
  assert.match(workflowRailSource, /No project changes/);
  assert.match(workflowRailSource, /Accept delivery/);
  assert.doesNotMatch(appSource, /TaskCompletionEvent/);
  assert.doesNotMatch(appSource, /className="result-summary"/);
  assert.match(conversationSource, /Confirm still true/);
  assert.match(conversationSource, /Disagree · send to Agent/);
  assert.match(workflowRailSource, /onRequestClaimUpdate/);
  assert.doesNotMatch(appSource, /deliveryReview\.diffText|deliveryReview\.diffStat|deliveryReview\.check\./);
  assert.match(workflowRailSource, /Accept delivery/);
});

test("impacted Context claims provide negative update-or-revoke feedback without core mutation", () => {
  assert.match(conversationSource, /onRequestUpdate/);
  assert.match(conversationSource, /Disagree · send to Agent/);
  assert.match(conversationSource, /disabled=\{props\.busy \|\| !props\.canResolve\}/);
  assert.match(conversationSource, /Ask Agent to review, update, or revoke this claim/);
  assert.match(workflowRailSource, /onRequestClaimUpdate/);
  assert.match(appSource, /requestClaimUpdate/);
  assert.match(appSource, /impactedClaimFeedback/);
  assert.match(appSource, /if \(!api \|\| !selectedTask \|\| !canResolveDelivery \|\| selectedTaskBusy\) return;/);
  assert.match(appSource, /selectedTask\?\.status === "delivery_review" && !sideChatActive && !memberLive/);
  assert.match(deliveryImpactSource, /export function impactedClaimFeedback/);
  assert.doesNotMatch(workflowRailSource, /function impactedClaimFeedback/);
  assert.doesNotMatch(appSource, /function impactedClaimFeedback/);
});

test("Agent controls stay in the titlebar while the transcript remains conversational", () => {
  assert.match(appSource, /<AgentControlPanel/);
  assert.match(appSource, /api\.listRunEvents\(run\.id\)/);
  assert.match(appSource, /appendRunEventRecords/);
  assert.match(workflowRailSource, /className="agent-control"/);
  assert.match(workflowRailSource, /<Bot size=\{18\}/);
  assert.doesNotMatch(workflowRailSource, /Response transcript|run-response|No retained response text/);
  assert.doesNotMatch(appSource, /className="task-agent-actions"/);
  assert.doesNotMatch(appSource, /<WorkflowRail/);
  assert.doesNotMatch(composerSource, /<Bot size=\{17\}/);
});

test("completed assistant messages expose copy, quote, and run duration controls", () => {
  assert.match(conversationSource, /Copy response/);
  assert.match(conversationSource, /Quote in follow-up/);
  assert.match(conversationSource, /Worked for/);
  assert.match(conversationSource, /navigator\.clipboard\?\.writeText/);
  assert.match(conversationSource, /document\.execCommand\("copy"\)/);
  assert.match(taskThreadSource, /buildMessageTimings/);
  assert.match(taskThreadSource, /copyText=\{copyText\}/);
  assert.match(taskThreadSource, /splitsAssistantText/);
});

test("tool events parse known payloads and keep raw data secondary", () => {
  assert.match(conversationSource, /parseToolSections/);
  assert.match(conversationSource, /toolEventSubject/);
  assert.match(conversationSource, /Updated plan/);
  assert.match(conversationSource, /Assign squad member/);
  assert.match(conversationSource, /tool-key-values/);
  assert.match(conversationSource, /View raw input/);
});

test("squad member cards keep the assignment goal out of the header wall", () => {
  assert.match(squadMemberCardSource, /squad-member-card-goal/);
  assert.match(squadMemberCardSource, /squad-member-card-brief/);
  assert.match(squadMemberCardSource, /squad-member-card-meta/);
  assert.doesNotMatch(squadMemberCardSource, /role\} · \{label\}\{props\.goal/);
  // The member's own mark replaces the status icon when its live Agent definition is known.
  assert.match(squadMemberCardSource, /memberMark\?: AgentMarkSource \| null/);
  assert.match(squadMemberCardSource, /<AgentAvatarMark agent=\{props\.memberMark\}/);
  assert.match(appStyles, /\.squad-member-card-mark img\.agent-avatar-img/);
  assert.match(appStyles, /\.squad-member-card-header \{[^}]*align-items: flex-start;/);
  assert.match(appStyles, /\.squad-member-card-goal \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  assert.match(appStyles, /\.squad-member-card-meta \{[^}]*text-transform: capitalize;/);
  assert.doesNotMatch(appStyles, /\.squad-member-card-copy small \{[^}]*text-transform: capitalize;/);
  assert.match(squadMemberCardSource, /\? "Returned to leader"/);
});

test("squad assignment results render markdown deliveries and the leader bot takes color", () => {
  assert.match(conversationSource, /export function SquadAssignmentResult/);
  assert.match(conversationSource, /export function parseSquadAssignmentResult/);
  assert.match(conversationSource, /squad-member-card-meta.*Returned to leader/);
  assert.match(conversationSource, /squad-member-card-body/);
  assert.match(workflowRailSource, /lane === "member" \? "Returned to leader" : "Completed"/);
  assert.match(workflowRailSource, /props\.canAcceptDelivery && selectedRun\?\.lane !== "member"/);
  assert.match(workflowRailSource, /failedRunGuidance\(selectedRun\.issue, selectedRunCanAcceptDelivery\)/);
  assert.match(taskThreadSource, /<SquadAssignmentResult/);
  assert.match(taskThreadSource, /has-leader-accent/);
  assert.match(appSource, /selectedTask\.squadSnapshot && currentAgent\?\.color/);
  assert.match(appStyles, /\.squad-member-card/);
  assert.match(appStyles, /\.thread\.has-leader-accent \.thread-message\.role-assistant \.message-avatar\.avatar-ctx/);
  assert.doesNotMatch(appStyles, /\.thread\.has-leader-accent \.thread-message\.role-assistant \.message-avatar\.avatar-ctx \{[^}]*border-color:/);
  assert.doesNotMatch(appSource, /<p className="squad-assignment-result">/);
  // A known member Agent renders its own mark instead of the generic bot; fixtures carry a previewUrl.
  assert.match(conversationSource, /member\?: AgentMarkSource \| null/);
  assert.match(conversationSource, /props\.member \? <AgentAvatarMark agent=\{props\.member\}/);
  assert.match(taskThreadSource, /squadAssignmentMember\(props\.assignments, props\.agents, event\.message\)/);
  assert.match(taskThreadSource, /run\.agent\.agentId/);
  assert.match(fixturesSource, /<SquadAssignmentResult message=\{squadAssignmentResultMessage\} member=\{forge\}/);
  assert.match(fixturesSource, /memberMark=\{forge\}/);
  assert.match(appStyles, /\.squad-member-card-mark img\.agent-avatar-img/);
});

test("runtime target remains project-scoped and runtime, profile, model stay switchable", () => {
  assert.match(appSource, /api\.listRuntimeModels\(\{ repoId: activeRepoId, target: effectiveRuntimeTarget \}\)/);
  assert.match(appSource, /runtimeTarget: selectedRuntimeTarget/);
  assert.match(appSource, /api\.updateTaskRuntimeTarget\(\{ taskId, runtimeTarget: target \}\)/);
  assert.match(composerSource, /<RuntimeTargetPicker/);
  assert.match(composerSource, /Customize for this task/);
  assert.match(composerSource, /Use Agent default/);
  assert.match(deskComposerSource, /Customize for this desk/);
  assert.match(deskComposerSource, /Use Manager default/);
  assert.match(runtimePickerSource, /aria-label="Runtime, profile, and model"/);
  assert.match(runtimePickerSource, />Profile</);
  assert.doesNotMatch(runtimePickerSource, /selected-model/);
  assert.match(runtimePickerSource, /<optgroup key=\{providerName\} label=\{providerName\}>/);
  assert.match(appStyles, /\.runtime-inherited-header \{ display: flex; flex-direction: column; gap: 8px; \}/);
  assert.match(appStyles, /\.agent-control-panel \.runtime-picker \.runtime-menu \{[^}]*top: calc\(100% \+ 10px\);[^}]*bottom: auto;[^}]*z-index: 80;/);
});

test("composer owner menu scrolls a long roster and hides runtime switching for squads", () => {
  assert.match(appStyles, /\.agent-picker-menu-scroller \{[^}]*max-height: min\(340px, calc\(100vh - 180px\)\);[^}]*overflow-y: auto;/);
  assert.match(appStyles, /\.agent-picker-search \{[^}]*background: var\(--surface-subtle\);/);
  assert.match(composerControlsSource, /agent-picker-menu-scroller/);
  assert.match(composerControlsSource, /className="agent-picker-search"/);
  assert.match(composerControlsSource, /aria-label="Filter agents and squads"/);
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
  assert.match(sidebarSource, /<Waypoints size=\{16\} aria-hidden="true" \/>/);
  assert.match(sidebarSource, /props\.onOpenProjectContext/);
  assert.match(sidebarSource, />Context<\/span>/);
  assert.match(fixturesSource, /id: "project-context"/);
  assert.match(fixturesSource, /title: "Opened from project menu"/);
  assert.doesNotMatch(appSource, /projectView/);
  assert.doesNotMatch(appSource, /titlebar-context-button/);
  assert.doesNotMatch(appSource, /aria-label="Refresh project"/);
  assert.doesNotMatch(appSource, /aria-label="Find action"/);
  assert.match(appSource, /api\.saveProjectClaim/);
  assert.match(appSource, /api\.deleteProjectClaim/);
  assert.match(appSource, /api\.verifyProjectClaim/);
  assert.match(contextSource, /Delete claim/);
  assert.match(contextSource, /className=\{`context-control/);
  assert.match(projectHomeSource, /<Waypoints size=\{17\} \/>/);
  assert.match(contextSource, /<Waypoints size=\{16\} \/>/);
  assert.match(contextSource, /context-control-avatar"><Waypoints/);
  assert.doesNotMatch(contextSource, /Network|GitFork|FolderGit/);
  assert.match(contextSource, /Needs review/);
  assert.match(contextSource, /ContextList/);
  assert.match(contextSource, /ClaimInspector/);
  assert.match(contextSource, /ClaimGraph/);
  assert.match(contextSource, /segmented compact/);
  assert.match(contextSource, /ctx-desktop:context-view/);
  assert.match(appStyles, /\.claim-graph-node \.node-card/);
  assert.doesNotMatch(contextSource, /function ContextGraph/);
  assert.doesNotMatch(contextSource, /Claims and evidence/);
});

test("broken ctx evidence stays blocking but home and context point at repair", () => {
  assert.match(projectHomeSource, /function projectHomeClaimLabel/);
  assert.match(projectHomeSource, /node\.health === "invalid" \|\| node\.health === "impacted"/);
  assert.match(projectHomeSource, /Open Context to repair/);
  assert.match(projectHomeSource, /home-warning is-action/);
  assert.match(projectHomeSource, /props\.project\.ctxStatus === "needs_attention"/);
  assert.match(contextSource, /have missing or invalid evidence/);
  assert.match(contextSource, /node\.health === "invalid"/);
  assert.match(contextSource, /diagnostic\.claimId === selected\.id/);
  assert.match(appStyles, /button\.home-warning/);
});

test("a wiped ctx checkout can start a new kickoff without committing the deletion first", () => {
  assert.match(projectHomeSource, /function canStartProjectKickoff/);
  assert.match(projectHomeSource, /Start a new kickoff/);
  assert.match(projectHomeSource, /canStartProjectKickoff\(props\.project\) && props\.project\.ctxStatus === "uninitialized"/);
  assert.match(projectHomeSource, /disabled=\{!canStartProjectKickoff\(props\.project\) \|\| props\.kickoffDisabled\}/);
});

test("assistant copy renders markdown, runtime errors are parsed, and tool chains stack tightly", () => {
  assert.match(conversationSource, /export function MarkdownMessage/);
  assert.match(conversationSource, /copyToClipboard\(props\.value\)/);
  assert.match(conversationSource, /export function friendlyErrorMessage/);
  assert.match(taskThreadSource, /<MarkdownMessage text=\{copyText\}/);
  assert.match(taskThreadSource, /friendlyErrorMessage\(event\.message\)/);
  assert.match(taskThreadSource, /className="tool-event-stack"/);
  assert.match(conversationMarkdownSource, /type: "table"/);
  assert.match(appStyles, /\.tool-event-stack \{[^}]*gap: 2px;/);
  assert.match(appStyles, /\.markdown-body/);
  assert.match(appStyles, /\.markdown-code-block/);
  assert.match(appStyles, /\.markdown-code-copy/);
  assert.match(appStyles, /\.markdown-table-wrap/);
});

test("voice input records locally, normalizes audio, and uses the speech IPC boundary", () => {
  assert.match(composerSource, /Dictate with local speech recognition/);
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
  assert.match(composerSource, /className="composer-voice-partial"/);
  assert.match(appSource, /voicePartial=\{voiceInput\.partialText\}/);
  assert.match(appStyles, /\.composer-voice-partial/);
});

test("composer context bar shows a worktree diff summary that opens the changes review", () => {
  const diffHookSource = readFileSync(path.join(rendererRoot, "hooks", "useWorktreeDiffSummary.ts"), "utf8");
  assert.match(composerSource, /WorktreeDiffBadge/);
  assert.match(composerSource, /useWorktreeDiffSummary/);
  assert.match(composerSource, /untracked file/);
  assert.doesNotMatch(composerSource, />Clean</);
  assert.match(composerSource, /summary\.frozen/);
  assert.match(composerSource, /Recorded task changes/);
  assert.doesNotMatch(composerSource, /props\.onOpen && !summary\.frozen/);
  assert.match(composerSource, /summary\.dirty/);
  assert.match(composerSource, /composer-diff-committed/);
  assert.match(composerSource, /composer-diff-dirty/);
  assert.match(composerSource, /uncommitted changes/);
  assert.match(diffHookSource, /api\.listWorktreeDiffSummary/);
  assert.doesNotMatch(diffHookSource, /setInterval|POLL_MS|setTimeout/);
  assert.match(appSource, /repoId=\{activeProject\?\.repoId \?\? null\}/);
  assert.match(appSource, /onOpenFileTree=\{openWorktreeReview\}/);
  assert.match(appSource, /setChangesReviewOpen\(true\)/);
  assert.match(appSource, /variant="review"/);
  assert.doesNotMatch(appSource, /setFileTreeAutoPreviewToken/);
  assert.doesNotMatch(appSource, /setFileTreeOpenedFromComposer/);
  assert.match(composerSource, /Review changes/);
  assert.match(appStyles, /\.composer-diff/);
  assert.match(appStyles, /composer-diff-untracked/);
  assert.match(appStyles, /\.composer-diff-committed/);
  assert.match(appStyles, /\.composer-diff-dirty/);
});

test("workspace tools keep terminal and file tree in the titlebar while worktrees use Settings", () => {
  const worktreeSource = readFileSync(path.join(rendererRoot, "components", "WorktreeManager.tsx"), "utf8");
  const fileTreeSource = readFileSync(path.join(rendererRoot, "components", "FileTree.tsx"), "utf8");
  const filePreviewSource = readFileSync(path.join(rendererRoot, "components", "FilePreview.tsx"), "utf8");
  const terminalSource = readFileSync(path.join(rendererRoot, "components", "ProjectTerminal.tsx"), "utf8");
  assert.match(appSource, /<WorktreeManager/);
  assert.match(appSource, /<ProjectTerminal/);
  assert.match(appSource, /<FileTree/);
  assert.match(appSource, /aria-label="Floor"/);
  assert.match(appSource, /aria-label="Terminal"/);
  assert.match(appSource, /aria-label="File tree"/);
  assert.match(appSource, /onManageWorktrees/);
  assert.match(appSource, /setWorktreePanelOpen\(true\)/);
  assert.match(worktreeSource, /worktree-modal-backdrop/);
  assert.match(worktreeSource, /role="dialog"/);
  assert.match(worktreeSource, /event\.key === "Escape"/);
  assert.match(worktreeSource, /Close worktree manager/);
  assert.match(worktreeSource, /<FolderGit2 size=\{17\}/);
  assert.match(worktreeSource, /Remove stale/);
  assert.match(worktreeSource, /api\.removeProjectWorktree/);
  assert.match(worktreeSource, /api\.removeStaleProjectWorktrees/);
  assert.match(fileTreeSource, /api\.listProjectFileTree/);
  assert.match(fileTreeSource, /api\.previewProjectFile/);
  assert.match(fileTreeSource, /<FilePreview/);
  assert.match(fileTreeSource, /Preview \$\{props\.node\.name\}/);
  assert.match(fileTreeSource, /diff-add/);
  assert.match(fileTreeSource, /file-tree-view-toggle/);
  assert.match(fileTreeSource, /All files/);
  assert.match(fileTreeSource, /Changes/);
  assert.match(fileTreeSource, /No changes since this task started\./);
  assert.match(fileTreeSource, /file-tree-state/);
  assert.match(fileTreeSource, /file-tree-note/);
  assert.match(fileTreeSource, /file-tree-empty/);
  assert.match(appStyles, /\.file-tree-state/);
  assert.match(appStyles, /\.file-tree-view-toggle/);
  assert.match(appStyles, /\.file-tree-note/);
  assert.match(appStyles, /\.file-tree-empty/);
  assert.match(filePreviewSource, /from "diff"/);
  assert.match(filePreviewSource, /structuredPatch/);
  assert.match(filePreviewSource, /role="dialog"/);
  assert.match(filePreviewSource, /event\.key === "Escape"/);
  assert.match(filePreviewSource, /buildFileDiff\(sides\.original, sides\.content, fullDiffContext\(/);
  assert.match(filePreviewSource, /diff\?\.truncated \?/);
  assert.match(filePreviewSource, /too large to lay out line by line/);
  assert.match(filePreviewSource, /shouldHighlightText\(/);
  assert.match(filePreviewSource, /file-preview-gap/);
  assert.doesNotMatch(filePreviewSource, /file-preview-tabs/);
  assert.match(filePreviewSource, /const highlighted = useMemo/);
  assert.match(
    appStyles,
    /\.file-preview-code\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*grid-template-columns:\s*52px max-content;/,
  );
  assert.match(terminalSource, /api\.startProjectTerminal/);
  assert.match(terminalSource, /api\.writeProjectTerminal/);
  assert.match(terminalSource, /api\.pasteProjectTerminal/);
  assert.match(terminalSource, /api\.resizeProjectTerminal/);
  assert.match(terminalSource, /@xterm\/xterm/);
  assert.match(terminalSource, /FitAddon/);
  assert.match(terminalSource, /Restart terminal/);
  assert.match(terminalSource, /MAX_WRITE_CHARS/);
  assert.match(terminalSource, /Press Enter to restart/);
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
  assert.doesNotMatch(terminalSource, /terminal-input-row/);
  assert.doesNotMatch(terminalSource, /addon-web-links/);
  assert.doesNotMatch(terminalSource, /Split|split-pane|new tab/i);
  assert.match(terminalSource, /cursorStyle:\s*"bar"/);
  assert.match(terminalSource, /cursorInactiveStyle:\s*"bar"/);
  assert.match(terminalSource, /drawBoldTextInBrightColors:\s*false/);
  assert.match(terminalSource, /rescaleOverlappingGlyphs:\s*true/);
  assert.match(terminalSource, /minimumContrastRatio:\s*1/);
  assert.match(terminalSource, /TERMINAL_FONT_FAMILY/);
  assert.match(terminalSource, /hardenTerminalTextarea/);
  assert.match(terminalSource, /xterm-helper-textarea/);
  assert.match(terminalSource, /writing-suggestions/);
  assert.match(terminalSource, /event\.isComposing/);
  assert.doesNotMatch(terminalSource, /writeChainRef/);
  assert.doesNotMatch(terminalSource, /SFMono-Regular, Menlo, "Meslo LG S for Powerline"/);
  assert.doesNotMatch(terminalSource, /lineHeight/);
  assert.match(appStyles, /writing-suggestions:\s*disabled/);
  assert.match(appStyles, /\.terminal-xterm \.composition-view/);
  const terminalFontSource = readFileSync(path.join(rendererRoot, "terminal-font.ts"), "utf8");
  assert.match(terminalFontSource, /Meslo LG S for Powerline/);
  assert.ok(
    terminalFontSource.indexOf("Meslo LG S for Powerline") < terminalFontSource.indexOf("SFMono-Regular"),
    "Powerline fonts must precede SF Mono so PUA glyphs are not tofu",
  );
  assert.match(appSource, /Backquote/);
  assert.match(appSource, /\(event\.metaKey \|\| event\.ctrlKey\)/);
  assert.doesNotMatch(appSource, /event\.ctrlKey\s*&&\s*!event\.metaKey/);
  assert.match(appSource, /closest\("\.xterm"\)/);
  assert.match(fixturesSource, /id: "terminal"/);
  assert.match(fixturesSource, /id: "worktree-manager"/);
  assert.match(fixturesSource, /<WorktreeManager open/);
  assert.match(fixturesSource, /id: "open"/);
  assert.match(fixturesSource, /id: "closed"/);
  assert.match(fixturesSource, /<ProjectTerminal/);

  assert.match(appStyles, /\.terminal-resize/);
  assert.match(appStyles, /\.terminal-heading/);
  assert.match(appStyles, /\.terminal-xterm/);
  assert.match(appStyles, /\.terminal-panel \{[^}]*background: var\(--surface-main\)/);
  assert.match(appStyles, /\.terminal-xterm \{[^}]*background: var\(--terminal-background\)/);

  const toolOrder = [
    appSource.indexOf("<AgentControlPanel"),
    appSource.indexOf('aria-label="Floor"'),
    appSource.indexOf('aria-label="Terminal"'),
    appSource.indexOf('aria-label="File tree"'),
  ];
  assert.ok(toolOrder.every((index) => index >= 0), "titlebar tools must all be present");
  assert.deepEqual([...toolOrder].sort((a, b) => a - b), toolOrder, "titlebar tools order: agent, floor, terminal, file tree");
  const titlebarStart = appSource.indexOf('className="main-titlebar-actions"');
  const titlebarEnd = appSource.indexOf("</header>", titlebarStart);
  assert.ok(titlebarStart >= 0 && titlebarEnd > titlebarStart, "main titlebar action region must be present");
  assert.doesNotMatch(appSource.slice(titlebarStart, titlebarEnd), /WorktreeManager|Manage worktrees/);
  assert.match(appSource, /<TaskFloor/);
  assert.match(appSource, /<LayoutGrid size=\{16\} \/>/);
  assert.match(appSource, /setFloorOpen/);
  assert.match(appStyles, /\.task-floor/);
  assert.match(appStyles, /\.floor-brick/);
  assert.match(appStyles, /\.file-tree-panel/);
  assert.match(appStyles, /\.file-preview-dialog/);
  assert.match(appStyles, /\.file-preview-line\.is-add/);
  assert.match(appStyles, /\.file-preview-gap/);
  assert.doesNotMatch(appStyles, /\.file-preview-tabs \{/);
  assert.match(appStyles, /\.file-tree-row\.is-previewing/);
  assert.match(appStyles, /\.terminal-panel/);
  assert.match(appStyles, /\.workspace-tool/);
});

test("file preview opens as a wide modal with the file tree embedded on its left", () => {
  const fileTreeSource = readFileSync(path.join(rendererRoot, "components", "FileTree.tsx"), "utf8");
  const filePreviewSource = readFileSync(path.join(rendererRoot, "components", "FilePreview.tsx"), "utf8");
  assert.doesNotMatch(appSource, /previewHost/);
  assert.doesNotMatch(fileTreeSource, /createPortal/);
  assert.match(filePreviewSource, /sidebar\?: ReactNode/);
  assert.match(filePreviewSource, /file-preview-dialog\$\{props\.sidebar \? " has-sidebar" : ""\}/);
  assert.match(filePreviewSource, /<div className="file-preview-sidebar">\{props\.sidebar\}<\/div>/);
  assert.match(filePreviewSource, /aria-modal="true"/);
  assert.match(fileTreeSource, /sidebar=\{sidebar\}/);
  assert.match(fileTreeSource, /variant === "review"/);
  assert.match(fileTreeSource, /className="file-preview-tree-scroll"/);
  assert.match(fileTreeSource, /file-preview-tree-tab/);
  assert.match(appStyles, /\.file-preview-tree-tabs/);
  assert.match(appStyles, /\.file-preview-tree-tab/);
  assert.match(appStyles, /\.file-preview-dialog\.has-sidebar \{[^}]*flex-direction: row;/);
  assert.match(appStyles, /\.file-preview-sidebar \{[^}]*border-right: 1px solid var\(--border-subtle\);/);
  assert.match(appStyles, /\.file-preview-tree-scroll \{[^}]*overflow-y: auto;/);
  assert.match(appStyles, /\.workspace-main \{\s*container: workspace \/ size;\s*position: relative;/);
});

test("the floor keeps a Manager desk composer and duration-packed bricks", () => {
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
  assert.match(composerModeSource, /Talk to the project Manager/);
  assert.match(composerModeSource, /Ask the Manager for a change or send a follow-up/);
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
  assert.match(deskComposerSource, /composer-handoff-notice/);
  assert.match(appSource, /deskConversationRuntimeId && deskConversationRuntimeId !== effectiveRuntimeTarget\.runtimeId/);
  // The floor is a workspace-main sibling of main-scroll, never its child.
  assert.match(appSource, /<div className="floor-workspace">/);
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
  assert.doesNotMatch(appStyles, /--floor-heat/);
  assert.doesNotMatch(appStyles, /flex: var\(--floor-heat\) 1 40px/);
  assert.match(appStyles, /width: var\(--floor-width\)/);
  assert.match(appStyles, /\.floor-brick\s*\{[^}]*max-width: 100%/);
  assert.match(appStyles, /\.floor-brick\s*\{[^}]*height: 6px/);
  assert.match(appStyles, /\.floor-brick\s*\{[^}]*min-width: 6px/);
  assert.match(appStyles, /\.floor-section \{[^}]*min-width: 0/);
  assert.match(appStyles, /\.floor-workspace/);
  assert.match(appStyles, /\.floor-desk-thread/);
  assert.doesNotMatch(appStyles, /\.floor-section \{[^}]*border:/);
  assert.doesNotMatch(appStyles, /floor-section-empty/);
  assert.doesNotMatch(appStyles, /\.floor-brick\.is-current \{[^}]*box-shadow/);
  assert.doesNotMatch(appStyles, /#d46a24|#2a8f6f|#e0943f|#c45c38/);
  assert.doesNotMatch(appStyles, /floor-band-delivery/);
  assert.match(appStyles, /var\(--success\)/);
  assert.match(appStyles, /\.floor-brick\.is-success/);
  assert.match(fixturesSource, /id: "dispatch"/);
  assert.match(fixturesSource, /含已完成 \+ 不同时长/);
  assert.match(fixturesSource, /<FloorPanel tasks=\{\[\]\} \/>/);
  assert.match(fixturesSource, /id: "desk"/);
  assert.match(fixturesSource, /Talk to the project Manager/);
  assert.match(sidebarSource, /New task/);
});

test("the floor and the Manager desk are mutually exclusive regions inside workspace-main", () => {
  const workspaceMain = appSource.slice(
    appSource.indexOf('<div className="workspace-main">'),
    appSource.indexOf('<div className="composer-dock"'),
  );
  // floorOpen swaps main-scroll out for floor-workspace at workspace-main level.
  assert.match(
    workspaceMain,
    /\{!activeProject \? \(\s*<div className="main-scroll" ref=\{scrollRef\}>[\s\S]*?\) : floorOpen \? \(\s*<div className="floor-workspace">/,
  );
  assert.match(workspaceMain, /<div className="main-scroll" ref=\{scrollRef\}>[\s\S]*?<TaskThread/);
  assert.match(workspaceMain, /floorOpen \? [\s\S]*?<TaskFloor/);
  // The floor owns the whole region: the desk composer lives in the dock, not here.
  assert.doesNotMatch(workspaceMain, /desk-panel|DeskConversation|DeskComposer/);
  // The dock mounts the floor composer in the floor branch; the task composer in the other.
  const composerDock = appSource.slice(
    appSource.indexOf('<div className="composer-dock">'),
    appSource.indexOf('{activeProject ? (', appSource.indexOf('<div className="composer-dock">')),
  );
  assert.match(composerDock, /\{floorOpen \? \(\s*<DeskComposer/);
  assert.match(composerDock, /<DeskComposer[\s\S]*selectedKey=\{deskTargetSessionKey\}/);
  assert.match(composerDock, /\) : \(\s*<>[\s\S]*?<Composer/);
  // No desk content: the floor fills the workspace with no empty chat box.
  assert.match(appSource, /const deskHasContent = floorOpen && \(deskTimeline\.length > 0 \|\| deskLive \|\| deskRunsLoading\);/);
});

test("the floor keeps the workspace and the desk hinges on the strip", () => {
  const floorCss = appStyles.slice(appStyles.indexOf(".floor-workspace {"));
  assert.match(floorCss, /\.floor-workspace \{\s*display: flex;\s*min-width: 0;\s*min-height: 0;\s*flex: 1;\s*flex-direction: column;/);
  // The floor always fills the column; there is no split mode that can shrink it away.
  assert.match(floorCss, /\.floor-workspace \.task-floor \{\s*min-height: 0;\s*flex: 1 1 auto;\s*overflow-y: auto;/);
  assert.doesNotMatch(floorCss, /floor-workspace\.is-split/);
  // The strip is the collapsed hinge: the open panel grows straight up from the
  // anchor's top edge, same width, sized by the named workspace container —
  // never the dock's own 45%.
  assert.match(floorCss, /\.desk-anchor \{\s*position: relative;\s*display: flex;\s*flex-direction: column;/);
  assert.match(floorCss, /\.desk-panel \{\s*position: absolute;\s*z-index: 2;\s*inset-inline: 0;\s*bottom: 100%;\s*display: flex;\s*height: 45cqh;/);
  assert.match(floorCss, /\.desk-panel \{[^}]*border-radius: var\(--radius-xl\) var\(--radius-xl\) 0 0;/);
  assert.match(floorCss, /\.desk-panel \{[^}]*box-shadow: var\(--shadow-popover\);/);
  assert.match(floorCss, /\.desk-panel \{[^}]*overflow: hidden;/);
  assert.doesNotMatch(floorCss, /desk-panel[^}]*backdrop-filter/);
  assert.doesNotMatch(floorCss, /\.desk-panel \{[^}]*height: 45%;/);
  // The workspace region is the size container the panel measures against.
  assert.match(appStyles, /\.workspace-main \{\s*container: workspace \/ size;/);
  // The desk thread is a flex column: messages scroll, and a quiet divider
  // stays visible above the composer even when the thread is long.
  assert.match(floorCss, /\.floor-desk-thread \{\s*display: flex;\s*min-height: 0;\s*flex: 1 1 auto;\s*flex-direction: column;\s*overflow: hidden;/);
  assert.match(floorCss, /\.floor-desk-scroll \{\s*display: grid;\s*align-content: start;\s*min-height: 0;\s*flex: 1 1 auto;\s*overflow-y: auto;/);
  // Inside the panel the conversation drops the full-page gutter and 54px tail.
  assert.match(floorCss, /\.desk-panel \.floor-desk-thread \{\s*flex: 1 1 auto;\s*padding: 10px 12px 12px;/);
  assert.match(floorCss, /@media \(max-height: 640px\) \{\s*\.desk-panel \{\s*height: 38cqh;/);
  // The panel fades in place: no big slide, no backdrop.
  assert.match(floorCss, /@keyframes desk-panel-in \{\s*from \{\s*opacity: 0;\s*\}\s*to \{\s*opacity: 1;\s*\}\s*\}/);
  assert.doesNotMatch(floorCss, /translateY\(10px\)/);
  // Panel + composer are one fused card while open: the input drops its own
  // top border, radius, shadow, and surface so the seam disappears.
  assert.match(appStyles, /\.desk-anchor\.is-open \.desk-composer-card \{\s*border-top: 0;\s*border-radius: 0 0 var\(--radius-xl\) var\(--radius-xl\);/);
  assert.match(appStyles, /\.desk-anchor\.is-open \.desk-composer-card \{[^}]*background: var\(--surface-main\);/);
  assert.match(appStyles, /\.desk-anchor\.is-open \.desk-composer-card \{[^}]*box-shadow: none;/);
  // The runtime menu lives inside the composer card, so the open card must
  // paint above the floating desk panel's local stacking context.
  assert.match(appStyles, /\.desk-anchor\.is-open \.desk-composer-card \{[^}]*box-shadow: none;[^}]*z-index: 3;/);
  assert.match(appStyles, /\.desk-anchor\.is-open \.composer-wrap \{\s*position: relative;\s*z-index: 3;/);
  assert.match(appStyles, /\.desk-anchor\.is-open \.composer-handoff-notice \{\s*margin: 0;\s*padding: var\(--space-3\) var\(--space-7\) 0;/);
  // Collapsed, the desk is one quiet strip fused as the top of the composer card,
  // matching the task composer context tab.
  assert.match(appStyles, /\.desk-strip \{/);
  assert.match(appStyles, /\.desk-strip \{[^}]*border-bottom: 0;/);
  assert.match(appStyles, /\.desk-strip \{[^}]*border-radius: var\(--radius-lg\) var\(--radius-lg\) 0 0;/);
  assert.match(appStyles, /\.desk-strip \{[^}]*margin: 0 var\(--space-6\);/);
  assert.doesNotMatch(appStyles, /\.desk-strip\.is-open/);
  assert.match(appStyles, /\.desk-strip:hover \{\s*border-color: var\(--border-strong\);/);
  assert.match(appStyles, /\.desk-strip-dot\.is-live \{\s*background: var\(--accent\);/);
  // Open: the panel owns the chrome — head with the conversation state and
  // New conversation, one history selector, then the thread. Queued rows fuse below.
  assert.match(appStyles, /\.desk-card-head \{/);
  assert.match(appStyles, /\.desk-card-close \{/);
  assert.match(appStyles, /\.desk-new-conversation \{/);
  assert.match(appStyles, /\.desk-session-list \{/);
  assert.match(appStyles, /\.desk-session-row\.is-selected \{/);
  assert.match(appStyles, /\.desk-session-row\.is-failed \.desk-session-dot \{\s*background: var\(--warning\);/);
  assert.match(appStyles, /\.desk-anchor \.desk-queued \{[^}]*border-top: 0;[^}]*border-radius: 0;/);
  // The floor stays above the desk; there is no swap and no new palette.
  assert.doesNotMatch(floorCss, /color-mix[^;]*desk/);
  assert.doesNotMatch(floorCss, /--desk|floor-desk-heading|desk-shell/);
});

test("the desk panel top edge drags to resize and remembers the height globally", () => {
  // The drag lives in a thin wrapper, not in App.tsx.
  assert.match(deskPanelSource, /const DESK_PANEL_HEIGHT_KEY = "ctx-desktop:desk-panel-height-pct";/);
  assert.match(deskPanelSource, /handle\.setPointerCapture\(event\.pointerId\)/);
  assert.match(deskPanelSource, /addEventListener\("pointermove", onMove\)/);
  assert.match(deskPanelSource, /addEventListener\("pointerup", onUp\)/);
  assert.match(deskPanelSource, /addEventListener\("pointercancel", onUp\)/);
  // Live preview uses cqh inline; the untouched default stays CSS 45cqh / 38cqh.
  assert.match(deskPanelSource, /height: `\$\{heightPct\}cqh`/);
  assert.match(deskPanelSource, /const MIN_PCT = 24;/);
  assert.match(deskPanelSource, /const MAX_PCT = 70;/);
  // The upper bound is dynamic: the panel may rise to the anchor but keeps a floor margin visible.
  assert.match(deskPanelSource, /const FLOOR_MARGIN_PCT = 12;/);
  assert.match(deskPanelSource, /const maxPct = Math\.max\(MIN_PCT \+ 1, Math\.min\(MAX_PCT, \(anchorTop - containerRect\.top\) \/ containerHeight \* 100 - FLOOR_MARGIN_PCT\)\);/);
  assert.match(deskPanelSource, /clampPct\(startPct \+ \(startY - move\.clientY\) \/ containerHeight \* 100, maxPct\)/);
  // The height is committed only when the drag ends, never on mousemove.
  assert.match(deskPanelSource, /localStorage\.setItem\(DESK_PANEL_HEIGHT_KEY, String\(final\)\)/);
  assert.equal((deskPanelSource.match(/localStorage\.setItem/g) ?? []).length, 1);
  assert.match(deskPanelSource, /const onUp = \(\) => \{[^}]*localStorage\.setItem/);
  assert.match(deskPanelSource, /role="separator"/);
  assert.match(deskPanelSource, /aria-orientation="horizontal"/);
  // The handle is a quiet 6px strip, not a grab bar; token tint only.
  assert.match(appStyles, /\.desk-panel-resize \{\s*position: absolute;\s*top: 0;\s*right: 0;\s*left: 0;\s*z-index: 2;\s*height: 6px;\s*cursor: ns-resize;\s*touch-action: none;/);
  assert.match(appStyles, /\.desk-panel-resize:hover,\s*\.desk-panel\.is-resizing \.desk-panel-resize \{\s*background: var\(--accent-soft\);/);
  assert.doesNotMatch(appStyles, /\.desk-panel-resize \{[^}]*#[0-9a-fA-F]{3,6}/);
  assert.doesNotMatch(appStyles, /\.desk-panel-resize \{[^}]*border-radius/);
  // The mount point and hinge are untouched: panel still sits on the anchor.
  assert.match(appStyles, /\.desk-panel \{\s*position: absolute;\s*z-index: 2;\s*inset-inline: 0;\s*bottom: 100%;/);
});

test("the open desk picks conversations from one compact selector and renders only the selected thread", () => {
  assert.match(deskConversationSource, /groupDeskSessions\(props\.timeline, props\.runs\)/);
  assert.match(deskConversationSource, /sessions\.find\(\(candidate\) => candidate\.key === props\.sessionKey\)/);
  assert.match(deskConversationSource, /const items = session\?\.items \?\? \[\]/);
  assert.doesNotMatch(deskConversationSource, /desk-session-card/);
  // Armed New conversation and a first-ever conversation get quiet empty states.
  assert.match(deskConversationSource, /DESK_LOCAL_SESSION_KEY/);
  assert.match(deskConversationSource, /desk-empty-state/);
  assert.match(deskConversationSource, /New conversation/);
  assert.match(deskConversationSource, /No conversations yet/);
  // Running / stopped / failed / completed states read in the panel head, and
  // the thread ends with a quiet divider instead of a second card.
  assert.match(deskConversationSource, /desk-run-state-divider/);
  assert.doesNotMatch(deskConversationSource, /className=\{`desk-run-state/);
  assert.doesNotMatch(deskComposerSource, /desk-card-state-detail/);
  // The conversation state moved onto the session selector in the head row:
  // the generic "Waiting for your next message" copy is replaced by the real
  // first-message preview, status word, and last activity (see DeskSessions).
  assert.match(deskComposerSource, /<div className="desk-card-head">[\s\S]*<DeskSessions/);
  assert.match(deskConversationSource, /className="floor-desk-scroll"/);
  assert.match(deskConversationSource, /<div className="floor-desk-scroll" ref=\{props\.threadRef\}>/);
  assert.match(deskConversationSource, /Stopped/);
  assert.match(deskConversationSource, /Failed/);
  assert.match(deskConversationSource, /friendlyErrorMessage/);
  assert.match(deskConversationSource, /Loading the Manager conversations/);
  // Completed/idle copy never tells the user to start a new conversation: an
  // ordinary send still resumes the selected conversation as a follow-up.
  assert.match(deskConversationSource, /label: "Completed", detail: "This conversation is finished\. Your next message continues it here\."/);
  assert.doesNotMatch(deskConversationSource, /Start a new one to ask something fresh/);
  // A runtime-switch handoff must not look like a blank wait: the summarizing /
  // switched status events surface in the thread as a RuntimeSwitchNotice so the
  // desk shows what it is doing while the brief is captured.
  assert.match(deskConversationSource, /RuntimeSwitchNotice/);
  assert.match(deskConversationSource, /isVisibleRuntimeSwitchStatus/);
  assert.match(deskConversationSource, /isCompletedRuntimeSwitchStatus/);
  assert.match(deskConversationSource, /lastRuntimeSwitchNoticeId/);
  assert.match(appStyles, /\.desk-empty-state \{/);
  assert.match(appStyles, /\.desk-run-state-divider \{/);
  assert.doesNotMatch(appStyles, /\.desk-card-state-detail \{/);
  // The selector is the head's flexible middle element and carries the state dot.
  assert.match(appStyles, /\.desk-session-picker \{[^}]*flex: 1 1 auto;/);
  assert.match(deskSessionsSource, /status-dot/);
  assert.match(appStyles, /\.desk-loading-line \{/);
  assert.doesNotMatch(deskConversationSource, /expandedSessions/);
  assert.doesNotMatch(deskConversationSource, /formatDeskSessionMeta/);
  // The session history lives in one compact details selector above the thread;
  // its menu retains the row-level status and time metadata.
  assert.match(deskSessionsSource, /useDismissibleDetails\(menuRef\)/);
  assert.match(deskSessionsSource, /className="desk-session-picker"/);
  assert.match(deskSessionsSource, /className="desk-session-picker-label"/);
  assert.match(deskSessionsSource, /desk-session-row/);
  assert.match(deskSessionsSource, /session\.firstUserMessage/);
  assert.match(deskSessionsSource, /DESK_LOCAL_SESSION_KEY/);
  assert.match(deskSessionsSource, /\.\.\.props\.sessions\]\.reverse\(\)/);
  assert.match(deskSessionsSource, /deskRunStatusLabel/);
  assert.match(appStyles, /\.desk-session-row \{/);
  assert.match(appStyles, /\.desk-session-row\.is-selected \{/);
  assert.match(appStyles, /\.desk-session-picker \{/);
  assert.match(appStyles, /\.desk-session-picker > summary \{/);
  assert.match(appStyles, /\.desk-session-list \{[^}]*position: absolute;[^}]*z-index: var\(--z-popover\);/);
  assert.doesNotMatch(appStyles, /\.desk-session-chip/);
  // The strip is the collapsed affordance only; it no longer carries an open state.
  assert.match(deskStripSource, /aria-expanded=\{false\}/);
  assert.doesNotMatch(deskStripSource, /ChevronDown/);
  assert.doesNotMatch(appStyles, /\.desk-session-card/);
  assert.doesNotMatch(appStyles, /\.desk-session\.is-expanded/);
});

test("the desk New conversation control is one labeled button in the composer toolbar", () => {
  // The floor composer owns its own New conversation entry; the task composer no longer does.
  assert.match(deskComposerSource, /New conversation/);
  assert.match(deskComposerSource, /className="desk-new-conversation"/);
  assert.match(deskComposerSource, /disabled=\{armedNew\}/);
  assert.match(deskComposerSource, /<MessageSquarePlus size=\{15\} \/>/);
  // Exactly one control: it lives in the always-visible composer toolbar (so a
  // collapsed desk still offers it), never in the panel head.
  const composerToolbar = deskComposerSource.slice(
    deskComposerSource.indexOf('className="composer-toolbar-left"'),
    deskComposerSource.indexOf('className="composer-toolbar-right"'),
  );
  assert.match(composerToolbar, /desk-new-conversation/);
  const deskPanelHead = deskComposerSource.slice(
    deskComposerSource.indexOf('className="desk-card-head"'),
    deskComposerSource.indexOf('className="desk-session-list"'),
  );
  assert.doesNotMatch(deskPanelHead, /desk-new-conversation/);
  assert.doesNotMatch(composerSource, /onNewConversation/);
  assert.doesNotMatch(composerSource, /MessageSquarePlus/);
  assert.doesNotMatch(appStyles, /\.composer-new-conversation/);
});

test("empty floor sections collapse into chips and the headline reports completed tasks", () => {
  assert.match(taskFloorComponentSource, /emptySections\.length > 0/);
  assert.match(taskFloorComponentSource, /chip floor-empty-chip is-\$\{section\.id\}/);
  assert.match(appStyles, /\.floor-empty-sections \{/);
  assert.match(taskFloorComponentSource, /status-dot is-\$\{floorSectionDotTone\(section\.id\)\}/);
  assert.match(taskFloorSource, /completed \+= 1/);
  assert.match(taskFloorSource, /counts\.todo > 0 \? `\$\{counts\.todo\} todo`/);
  assert.match(taskFloorSource, /counts\.abandoned > 0 \? `\$\{counts\.abandoned\} abandoned`/);
});

test("task floor supports view toggle between global floor and board", () => {
  // Key and storage functions
  assert.match(taskFloorSource, /FLOOR_VIEW_KEY = "ctx-desktop:task-floor-view"/);
  assert.match(taskFloorSource, /function readFloorView/);
  assert.match(taskFloorSource, /function writeFloorView/);

  // Component interface and initialView
  assert.match(taskFloorComponentSource, /initialView\?: FloorView/);
  assert.match(taskFloorComponentSource, /props\.initialView \?\? readFloorView\(\)/);
  assert.match(taskFloorComponentSource, /writeFloorView\(nextView\)/);

  // View toggle in component
  assert.match(taskFloorComponentSource, /className="floor-view-toggle segmented compact"/);
  assert.match(taskFloorComponentSource, /role="group"/);
  assert.match(taskFloorComponentSource, /aria-label="Floor view"/);
  assert.match(taskFloorComponentSource, />\s*Floor\s*</);
  assert.match(taskFloorComponentSource, />\s*Board\s*</);
  assert.doesNotMatch(taskFloorComponentSource, /context-view-toggle/);

  // Empty project keeps copy AND renders the toggle
  const emptyBranch = taskFloorComponentSource.slice(
    taskFloorComponentSource.indexOf("if (props.tasks.length === 0) {"),
    taskFloorComponentSource.indexOf("return (\n    <div className={`task-floor is-${view}`"),
  );
  assert.match(emptyBranch, /No tasks in this project/);
  assert.match(emptyBranch, /renderToolbar\(\)|floor-view-toggle/);

  // Board view structure: columns and cards
  assert.match(taskFloorComponentSource, /floor-board/);
  assert.match(taskFloorComponentSource, /floor-board-column/);
  assert.match(taskFloorComponentSource, /floor-board-card/);
  assert.match(taskFloorComponentSource, /props\.onSelectTask\(brick\.task\)/);
  assert.match(taskFloorComponentSource, /floor-board-card-title/);
  assert.match(taskFloorComponentSource, /floor-board-card-owner/);
  assert.match(taskFloorComponentSource, /floor-board-card-status/);
  assert.match(taskFloorComponentSource, /floor-board-card-duration/);
  assert.match(taskFloorComponentSource, /brick\.live/);
  assert.match(taskFloorComponentSource, /props\.selectedTaskId === brick\.task\.id/);

  // CSS rules: tokens only, no rgba shadow on toggle
  assert.match(appStyles, /\.floor-view-toggle\s*\{/);
  const toggleCssStart = appStyles.indexOf(".floor-view-toggle {");
  const toggleCssEnd = appStyles.indexOf(".floor-board {", toggleCssStart);
  assert.ok(toggleCssStart >= 0 && toggleCssEnd > toggleCssStart);
  const toggleCss = appStyles.slice(toggleCssStart, toggleCssEnd);
  assert.doesNotMatch(toggleCss, /rgba\(/);
  assert.match(appStyles, /\.floor-board\s*\{/);
  assert.match(appStyles, /\.floor-board-column\s*\{/);
  assert.match(appStyles, /\.floor-board-card\s*\{/);

  // Fixtures include board-empty, board-healthy, board-bottleneck
  assert.match(fixturesSource, /id: "board-empty"/);
  assert.match(fixturesSource, /id: "board-healthy"/);
  assert.match(fixturesSource, /id: "board-bottleneck"/);
  assert.match(fixturesSource, /initialView="board"/);
});

test("task floor toolbar renders a new task button that triggers project task creation", () => {
  assert.match(taskFloorComponentSource, /onNewTask\?:\s*\(\(\)\s*=>\s*void\)\s*\|\s*undefined;/);
  assert.match(taskFloorComponentSource, /className="floor-new-task-button"/);
  assert.match(taskFloorComponentSource, /props\.onNewTask\?\.\(\)/);
  assert.match(taskFloorComponentSource, />\s*New task\s*</);

  assert.match(appSource, /const startProjectTask = useCallback\(\(\) => \{/);
  assert.match(appSource, /setFloorOpen\(false\);/);
  assert.match(appSource, /setSelectedTaskId\(null\);/);
  assert.match(appSource, /<TaskFloor[\s\S]*?onNewTask=\{startProjectTask\}/);

  assert.match(appStyles, /\.floor-new-task-button\s*\{/);
  assert.match(appStyles, /\.floor-toolbar\s*\{[^}]*justify-content:\s*space-between/);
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
  assert.match(deskComposerSource, /className=\{`composer-card desk-composer-card[\s\S]*?textareaRef\.current\?\.focus\(\)/);

  // 2. When the user clicks the task floor lanes in the background, the panel automatically collapses.
  assert.match(taskFloorComponentSource, /onFloorClick\?:\s*\(\(\)\s*=>\s*void\)\s*\|\s*undefined;/);
  assert.match(taskFloorComponentSource, /className=\{`task-floor is-\$\{view\}`\}/);
  assert.match(taskFloorComponentSource, /className=\{`task-floor is-empty is-\$\{view\}`\}/);
  assert.match(taskFloorComponentSource, /onClick=\{props\.onFloorClick\}/);
  // Empty toolbar space is floor background and must not swallow the click.
  assert.doesNotMatch(taskFloorComponentSource, /className="floor-toolbar"[^>]*onClick=/);
  // New task and Floor/Board keep the panel open.
  assert.match(taskFloorComponentSource, /floor-new-task-button"[\s\S]*?event\.stopPropagation\(\);/);
  assert.match(taskFloorComponentSource, /floor-view-toggle segmented compact"[\s\S]*?onClick=\{\(event\) => event\.stopPropagation\(\)\}/);
  assert.match(appSource, /<TaskFloor[\s\S]*?onFloorClick=\{\(\) => \{\s*if \(deskPanelOpen\) setDeskPanelOpen\(false\);\s*\}\}/);
  assert.match(appSource, /selectTask = useCallback[\s\S]*?setDeskPanelOpen\(false\);/);
});

test("floor fixtures mirror the desk card and prove bricks keep the floor", () => {
  assert.match(fixturesSource, /const hasContent = timeline\.length > 0 \|\| deskRunning;/);
  assert.match(fixturesSource, /<DeskComposer/);
  assert.match(fixturesSource, /hasContent=\{hasContent \|\| props\.forcePanel === true\}/);
  // Empty and loading are distinct states: forcePanel shows the panel, loading
  // alone decides the loading line vs the "No conversations yet" empty copy.
  assert.match(fixturesSource, /loading=\{props\.loading === true\}/);
  assert.match(fixturesSource, /selectedKey=\{selectedKey\}/);
  assert.match(fixturesSource, /newConversation/);
  assert.match(fixturesSource, /id: "desk"/);
  assert.match(fixturesSource, /id: "desk-long"/);
  assert.match(fixturesSource, /id: "desk-open"/);
  assert.match(fixturesSource, /id: "desk-switch"/);
  assert.match(fixturesSource, /id: "desk-new"/);
  assert.match(fixturesSource, /id: "desk-stopped"/);
  assert.match(fixturesSource, /id: "desk-failed"/);
  assert.match(fixturesSource, /id: "desk-empty"/);
  assert.match(fixturesSource, /id: "desk-loading"/);
  assert.match(fixturesSource, /one-line history selector above the thread; selecting one shows only that conversation/);
  assert.match(fixturesSource, /panel and composer are one fused card: state up top, history selector, thread, then input/);
  // The fixture frame is the same column as workspace-main: named container, pinned dock, full-height floor.
  assert.match(fixturesStyles, /\.floor-dispatch \{\s*container: workspace \/ size;\s*--main-content-gutter: 16px;\s*display: flex;\s*height: 520px;/);
  assert.match(fixturesStyles, /\.floor-dispatch \.floor-workspace \{\s*min-height: 0;\s*flex: 1;/);
  assert.doesNotMatch(fixturesStyles, /\.floor-dispatch \.floor-workspace \{[^}]*overflow: auto;/);
});

test("project acceptance check opens in a standalone modal and is surfaced in the delivery panel", () => {
  assert.match(sidebarSource, /Acceptance check/);
  assert.match(sidebarSource, /onUpdateAcceptCheck/);
  assert.match(sidebarSource, /AcceptanceCheckDialog/);
  assert.match(sidebarSource, /setAcceptCheckProject\(project\)/);
  assert.doesNotMatch(sidebarSource, /editingAcceptCheck/);
  assert.match(sidebarSource, /ShieldCheck/);
  assert.match(acceptanceCheckSource, /role="dialog"/);
  assert.match(acceptanceCheckSource, /aria-modal="true"/);
  assert.match(acceptanceCheckSource, /event\.key === "Escape"/);
  assert.match(acceptanceCheckSource, /After checks pass/);
  assert.match(acceptanceCheckSource, /Merge commit/);
  assert.match(acceptanceCheckSource, /Squash merge/);
  assert.match(appStyles, /\.accept-check-modal-backdrop \{[^}]*position: fixed;[^}]*z-index: var\(--z-modal\);[^}]*inset: 0;/);
  assert.match(appStyles, /\.accept-check-modal \{[^}]*width: min\(560px, calc\(100vw - 48px\)\);[^}]*max-height: min\(720px, calc\(100vh - 48px\)\);/);
  assert.match(appStyles, /\.accept-check-modal-form \{[^}]*gap: var\(--space-6\);[^}]*padding: var\(--space-7\) var\(--space-7\) var\(--space-7\);/);
  assert.match(appSource, /api\.updateProjectAcceptCheck\(\{ repoId, acceptCheck, acceptCheckTimeoutMs \}\)/);
  assert.match(appSource, /onUpdateAcceptCheck=\{/);
  assert.match(appSource, /acceptCheck: project\.acceptCheck/);
  assert.match(appSource, /acceptCheckTimeoutMs: project\.acceptCheckTimeoutMs/);
  assert.match(acceptanceCheckSource, /acceptCheckTimeoutSeconds/);
  assert.match(acceptanceCheckSource, /buildAcceptanceCommand/);
  assert.match(workflowRailSource, /DeliveryCheckBlock/);
  assert.match(workflowRailSource, /Live output/);
  assert.match(appSource, /api\.onDeliveryCheckEvent/);
  assert.match(workflowRailSource, /Check passed/);
  assert.match(workflowRailSource, /Check failed/);
  assert.match(workflowRailSource, /DeliveryCheckRecord/);
  assert.match(acceptanceCheckSource, /land the task in the primary checkout/);
  assert.match(workflowRailSource, /Delivery blocked/);
  assert.match(workflowRailSource, /delivery-blockers/);
  assert.match(appSource, /api\.getLatestDeliveryReview/);
  assert.match(appSource, /status !== "delivery_review" && status !== "accepted"/);
  assert.doesNotMatch(appStyles, /\.accept-check-form/);
  assert.match(appStyles, /\.delivery-check/);
  assert.match(appStyles, /\.delivery-blockers/);
});

test("sidebar search button and Cmd+K trigger task search across projects", () => {
  assert.match(sidebarSource, /aria-label="Search tasks"/);
  assert.match(sidebarSource, /title="Search tasks \(Cmd\+K\)"/);
  assert.match(sidebarSource, /onOpenTaskSearch/);
  assert.doesNotMatch(sidebarSource, /aria-label="Search actions"/);
  assert.match(appSource, /<TaskSearchDialog/);
  assert.match(appSource, /onOpenTaskSearch=\{/);
  assert.match(appSource, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(appSource, /setTaskSearchOpen/);
  assert.doesNotMatch(appSource, /Search actions/);
  assert.doesNotMatch(appSource, /filteredCommands/);
  assert.match(taskSearchSource, /placeholder="Search tasks…"/);
  assert.match(taskSearchSource, /searchOpenTasks/);
  assert.match(taskSearchSource, /isFinishedTask/);
  assert.match(taskSearchSource, /No open tasks/);
  assert.match(taskSearchSource, /No matching tasks/);
  assert.match(taskSearchSource, /task-search-dialog/);
  assert.match(appStyles, /\.task-search-dialog/);
  assert.match(appStyles, /\.task-search-panel/);
  assert.match(appStyles, /\.task-search-item/);
  assert.match(appStyles, /\.task-search-input:focus-visible/);
  assert.match(taskSearchSource, /No tasks match/);
  assert.match(taskSearchSource, /matching task/);
  assert.match(fixturesSource, /id: "task-search"/);
});

test("in-app notifications are specific and task-jumpable without OS notifications", () => {
  // No OS Notification APIs or permission flows
  assert.doesNotMatch(appSource, /new Notification/);
  assert.doesNotMatch(appSource, /Notification\.requestPermission/);
  assert.doesNotMatch(sidebarSource, /new Notification/);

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
  assert.match(appSource, />Open task</);

  // Reminders extraction and destination tagging
  assert.match(remindersSource, /export function buildReminders/);
  assert.match(remindersSource, /kind: "task"/);
  assert.match(remindersSource, /kind: "runtime"/);
  assert.match(remindersSource, /kind: "context"/);
  assert.match(remindersSource, /Waiting for an answer/);
  assert.match(sidebarSource, /buildReminders/);
  assert.match(sidebarSource, /openAgentDock\(\)/);
  assert.match(sidebarSource, /props\.onOpenTaskFromNotice/);
});

test("opening a task from the tray preview selects it in the main window", () => {
  assert.match(appSource, /api\.onTrayTaskOpened/);
  assert.match(appSource, /listed\.find\(\(item\) => item\.id === taskId\)/);
  assert.match(appSource, /if \(task\) selectTask\(task\)/);
  assert.match(appStyles, /html\.is-tray/);
  assert.match(appStyles, /\.tray-card \{/);
  assert.match(appStyles, /\.tray-resize \{/);
  assert.match(fixturesSource, /id: "tray-preview"/);
  assert.match(fixturesSource, /id: "empty"/);
  assert.match(fixturesSource, /id: "chatting"/);
  assert.match(fixturesSource, /id: "live"/);
  assert.match(fixturesSource, /id: "notifications"/);
  assert.match(trayCardSource, /<ThreadMessage/);
  assert.match(trayCardSource, /<MarkdownMessage/);
  assert.match(trayCardSource, /tray-notifications-toggle/);
  assert.match(trayCardSource, /className="tray-resize"/);
  assert.doesNotMatch(trayCardSource, /tray-msg/);
  assert.match(traySource, /onOpenTask={openTask}/);
  assert.match(traySource, /api\.setTrayHeight/);
  assert.doesNotMatch(traySource, /window\.close\(\)/);
});

test("running tool cards explain whether cancellation stops a tool or interrupts the turn", () => {
  // ToolEvent stays expandable on running and names the actual cancellation scope.
  assert.match(conversationSource, /const isRunning = props\.status === "running";/);
  assert.match(conversationSource, /const hasDetails = sections\.length > 0 \|\| detail\.length > 0 \|\| isRunning;/);
  assert.match(conversationSource, /isRunning && props\.onAbort \?/);
  assert.match(conversationSource, /className="button-quiet is-danger"/);
  assert.match(conversationSource, /Stops only this tool\. The Agent keeps working on the current response\./);
  assert.match(conversationSource, /Also stops the Agent’s current response, then resumes work in the same conversation\./);
  assert.match(conversationSource, /"Stop tool"/);
  assert.match(conversationSource, /"Interrupt response & continue"/);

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

  // Fixture thread/tool-running-force-end exists
  assert.match(fixturesSource, /id:\s*"tool-running-force-end"/);
  assert.match(fixturesSource, /ToolRunningForceEndFixture/);
});

test("pair cards stay Watching while idle with a live session", () => {
  assert.match(squadMemberCardSource, /PAIR_DOCKED_STATUSES/);
  assert.match(squadMemberCardSource, /isPair\s*\?\s*hasLiveRun\(props\.liveSessions, props\.run\.id\) && !PAIR_DOCKED_STATUSES\.has\(props\.run\.status\)/);
  assert.match(squadMemberCardSource, /End pairing/);
  assert.match(fixturesSource, /id: "pair-card-watching"/);
  assert.match(fixturesSource, /PairCardPanel status="idle" live nails=\{\[\]\}/);
});

test("pair cards keep the watcher's own notes visible", () => {
  assert.match(squadMemberCardSource, /renderPairNotes\(props\)/);
  assert.match(squadMemberCardSource, /className="pair-notes"/);
  assert.match(fixturesSource, /id: "pair-card-notes"/);
  assert.match(fixturesSource, /PairCardPanel status="idle" live nails=\{\[\]\} notes=/);
});

test("supervisor switch has clear client toggles, validated IPC, and live status feedback", () => {
  // App always wires the current project's mode into both toggle surfaces and
  // writes through the validated IPC, which reports failures via the notice.
  assert.match(appSource, /supervisorMode=\{activeProject\?\.managerSupervisorMode \?\? "off"\}/);
  assert.match(appSource, /supervisorTargetRunId=\{activeProject\?\.managerSupervisorTargetRunId \?\? null\}/);
  assert.match(appSource, /onToggleSupervisor=\{handleToggleSupervisor\}/);
  assert.match(appSource, /api\.updateProjectSupervisorMode\(\{/);
  assert.match(appSource, /setNotice\(errorMessage\(error\)\)/);

  // Floor toggle: status dot, pressed state, and non-propagating click.
  assert.match(taskFloorComponentSource, /floor-supervisor-toggle\$\{props\.supervisorMode === "review_and_continue" \? " is-active" : ""\}/);
  assert.match(taskFloorComponentSource, /aria-pressed=\{props\.supervisorMode === "review_and_continue"\}/);
  assert.match(taskFloorComponentSource, /<span className="floor-supervisor-dot" \/>/);
  assert.match(taskFloorComponentSource, /event\.stopPropagation\(\);/);

  // Desk toggle: dot, pressed state bound to the selected conversation, and a
  // title that distinguishes attach/detach from "active elsewhere".
  assert.match(deskComposerSource, /desk-supervisor-toggle/);
  assert.match(deskComposerSource, /<span className="desk-supervisor-dot" \/>/);
  assert.match(deskComposerSource, /aria-pressed=\{props\.supervisorMode === "review_and_continue" && props\.supervisorTargetRunId === props\.selectedKey\}/);
  assert.match(deskComposerSource, /Supervisor is active on another conversation/);

  // The bound conversation is badged in the session list.
  assert.match(deskSessionsSource, /desk-session-supervisor-badge/);

  // Desk status events (e.g. the Manager's set_supervisor_mode tool) refresh
  // the workspace so the toggles never stay stale.
  assert.doesNotMatch(appSource, /isLeaderEvent && !isDeskTaskId\(event\.taskId\) && \["status"/);

  // Active-state styling exists for both toggles.
  assert.match(appStyles, /\.floor-supervisor-toggle\.is-active/);
  assert.match(appStyles, /\.desk-supervisor-toggle\.is-active/);
});
