import { managerVoiceMessage } from "./manager-voice.js";
import { AcceptanceCheckDialog } from "./components/AcceptanceCheckDialog.js";
import { AcceptanceMergeSetupNotice } from "./components/AcceptanceMergeSetupNotice.js";
import { projectsNeedingMergeSetup } from "./acceptance-merge-setup.js";
import type { ManagerEntrustmentScope, ManagerFollowup } from "../../shared/manager-followups.js";
import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  ArrowRight,
  Folder,
  Inbox,
  LayoutGrid,
  LoaderCircle,
  MessagesSquare,
  PanelBottom,
  PanelLeft,
  PanelRight,
  X,
} from "lucide-react";
import type {
  AgentDefinition,
  AgentMention,
  AgentRun,
  AgentEditableFields,
  FloorRun,
  AgentPreferences,
  AgentSquad,
  CreateSquadInput,
  RosterOwner,
  SquadAssignment,
  UpdateSquadInput,
  CandidateRecord,
  CreateProjectInput,
  DeliveryImpactCard,
  DeliveryReview,
  HandoffArtifact,
  ImageAttachmentInput,
  ImageAttachmentMetadata,
  ImageAttachmentMimeType,
  LiveAgentSession,
  LiveSessionSnapshot,
  MemoryInterview,
  ProjectContextSnapshot,
  RuntimeId,
  RuntimeInventory,
  RuntimeModelCatalog,
  UsageSnapshot,
  RuntimeTarget,
  SaveProjectClaimInput,
  DeleteProjectClaimInput,
  SavedProject,
  SourceInventory,
  TaskAccessMode,
  TaskStartMode,
  TaskRecord,
  EntrustmentStatus,
  TaskRunEvent,
  AbortToolCallInput,
  AppSettings,
  PhoneBridgeStatus,
  UpdatePhoneBridgeInput,
} from "../../shared/ipc.js";
import {
  MANAGER_AGENT_ID,
  DEFAULT_APP_SETTINGS,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENTS,
  MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES,
  canChangeTaskAccessMode,
  canChangeTaskOwner,
  canChangeTaskRuntime,
  canDeleteTask,
  deskTaskId,
  hasLiveMainSession,
  hasLiveRun,
  hasLiveSideSession,
  hasTaskStarted,
  isAgentRunInProgress,
  isDeskTaskId,
  isInboxProject,
  taskOccupiesPrimaryCheckout,
  taskQuestionText,
  taskRosterOwner,
} from "../../shared/ipc.js";
import { Composer } from "./components/Composer.js";
import { CreateProjectDialog } from "./components/CreateProjectDialog.js";
import { GitInitConfirmDialog } from "./components/GitInitConfirmDialog.js";
import { EmptyProject, ProjectHome } from "./components/ProjectHome.js";
import { TaskThread } from "./components/TaskThread.js";
import { TaskTitleMenu } from "./components/TaskTitleMenu.js";
import { ContextWorkspace } from "./components/ContextWorkspace.js";
import { FileTree } from "./components/FileTree.js";
import { CommitHistoryDialog } from "./components/CommitHistoryDialog.js";
import { ProjectTerminal } from "./components/ProjectTerminal.js";
import { WorktreeManager } from "./components/WorktreeManager.js";
import { ImagePreview } from "./components/ImagePreview.js";
import { type HandoffProgressState } from "./components/Conversation.js";
import { runtimeDisplayName } from "../../shared/runtime-labels.js";
import { createSingleFlight } from "../../shared/single-flight.js";
import { createRunHydration } from "./run-hydration.js";
import {
  composerPlaceholder,
  currentMemoryQuestion,
  getComposerMode,
  taskRuntimeTarget,
  type MemoryStage,
} from "./composer-mode.js";
import { Sidebar } from "./components/Sidebar.js";
import { TaskSearchDialog } from "./components/TaskSearchDialog.js";
import { AgentManager } from "./components/AgentManager.js";
import { NotificationToast } from "./components/Notification.js";
import { AgentControlPanel } from "./components/WorkflowRail.js";
import { SideChatDrawer, SideChatLaunchingDrawer } from "./components/SideChatDrawer.js";
import { TaskFloor } from "./components/TaskFloor.js";
import { DeskComposer } from "./components/DeskComposer.js";
import {
  forgetAttachmentPreview,
  releasePreviewUrl,
  releaseRetainedPreviews,
  rememberAttachmentPreview,
  retainComposerPreviews,
} from "./components/thread-attachments.js";
import {
  sideChatForwardMessage,
  sideChatUiState,
  type SideChatTransfer,
} from "./side-chat-state.js";
import {
  directForwardMessage,
  extractDirectLastReply,
} from "./direct-forward.js";
import { useVoiceInput } from "./hooks/useVoiceInput.js";
import { useSpeechPlayback, type SpeechPlaybackStatus } from "./hooks/useSpeechPlayback.js";
import {
  appendLocalMessage,
  appendRunEventRecords,
  appendRunEvent,
  type TaskTimelineItem,
} from "./task-timeline.js";
import { acceptanceFailureNotice, type AcceptanceFailureNotice } from "./delivery-check.js";
import { impactedClaimFeedback } from "./delivery-impact.js";
import { mergeSidebarProjects } from "./project-list.js";
import {
  canMoveTaskToSection,
  countFloorTasks,
  floorSectionId,
  formatFloorHeadline,
  mergeFloorAgentRuns,
  upsertFloorRun,
  type FloorSectionId,
} from "./task-floor.js";
import { latestDeskExchange } from "./desk-sessions.js";
import { clearTaskBusy, markTaskBusy, taskBusyAction } from "./task-busy.js";
import {
  composerDraftKey,
  disposeComposerDrafts,
  switchComposerDraft,
  type ComposerDraft,
} from "./composer-drafts.js";
import {
  DEFAULT_RUNTIME_TARGET,
  readProjectComposerPrefs,
  readProjectDeskPrefs,
  writeProjectComposerPrefs,
  writeProjectDeskPrefs,
  type ComposerPrefsStorage,
  type ProjectComposerPrefs,
  type ProjectDeskPrefs,
} from "./composer-intent-store.js";
import { resolveComposerAvailability } from "./composer-availability.js";
import {
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_FILE_ATTACHMENTS,
  MAX_FILE_ATTACHMENTS_TOTAL_BYTES,
  composerTaskTitle,
  formatFileAttachmentsForMessage,
  imageMimeTypeForFile,
  looksLikeTextFile,
  readTextFileAttachment,
  type ComposerFileAttachment,
} from "./composer-files.js";

function scheduledAtFromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString();
}

type RuntimeState =
  | { status: "checking"; inspection: null; message: string }
  | { status: "ready"; inspection: RuntimeInventory; message: string }
  | { status: "blocked"; inspection: RuntimeInventory | null; message: string };

interface LiveDeliveryCheck {
  taskId: string;
  command: string;
  timeoutMs: number;
  output: string;
  startedAt: number;
}

interface ComposerImageAttachment extends ImageAttachmentInput {
  id: string;
  previewUrl: string;
}

interface StartingSideChat {
  taskId: string;
  agentId?: string;
  agentName: string;
  message: string;
}

type HandoffTransfer = HandoffProgressState;

/** A single intent-level change the human makes in the composer. The write path
 * routes this to draft state (new task) or the task API (existing task) in ONE
 * place, instead of each picker owning its own draft-vs-task branch. */
type ComposerPatch =
  | { kind: "access"; accessMode: TaskAccessMode }
  | { kind: "owner"; owner: RosterOwner }
  | { kind: "runtime"; runtimeTarget: RuntimeTarget }
  | { kind: "runtime-inherit" };

const LAST_PROJECT_KEY = "ctx-desktop:last-project";
const EMPTY_IMAGE_ATTACHMENTS: ImageAttachmentMetadata[] = [];
const EMPTY_QUEUED_FOLLOWUPS: Array<{ messageId: string; message: string; attachments: ImageAttachmentMetadata[] }> = [];
const SIDE_CHAT_BUSY_ACTIONS = new Set(["side-chat", "side-chat-message", "send-side-chat"]);
const DIRECT_FORWARD_BUSY_ACTIONS = new Set(["send-direct-forward"]);


interface TaskQuestionNotice {
  taskId: string;
  taskTitle: string;
  preview: string;
}

export function App(): ReactElement {
  const [runtime, setRuntime] = useState<RuntimeState>({
    status: "checking",
    inspection: null,
    message: "Checking agent runtimes…",
  });
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [appCommit, setAppCommit] = useState<string | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [phoneBridge, setPhoneBridge] = useState<PhoneBridgeStatus | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = appSettings.theme;
    root.style.colorScheme = appSettings.theme ?? "light";
  }, [appSettings.theme]);
  const [usageSnapshot, setUsageSnapshot] = useState<UsageSnapshot | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [managerFollowups, setManagerFollowups] = useState<ManagerFollowup[]>([]);
  const [entrustmentStatus, setEntrustmentStatus] = useState<EntrustmentStatus | null>(null);
  const [followupsLoading, setFollowupsLoading] = useState(false);
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [gitInitTarget, setGitInitTarget] = useState<string | null>(null);
  const [defaultParentPath, setDefaultParentPath] = useState<string>("");
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [squads, setSquads] = useState<AgentSquad[]>([]);
  const [agentPreferences, setAgentPreferences] = useState<AgentPreferences | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedOwner, setSelectedOwner] = useState<RosterOwner | null>(null);
  const [agentManagerOpen, setAgentManagerOpen] = useState(false);
  const [agentRuns, setAgentRuns] = useState<AgentRun[]>([]);
  const [taskRunsLoading, setTaskRunsLoading] = useState(false);
  const [taskHistoryLoading, setTaskHistoryLoading] = useState(false);
  const [liveSessions, setLiveSessions] = useState<LiveAgentSession[]>([]);
  const liveSessionsRevisionRef = useRef(-1);
  const [taskHandoff, setTaskHandoff] = useState<HandoffArtifact | null>(null);
  const [assignments, setAssignments] = useState<SquadAssignment[]>([]);
  const [handoffTransfer, setHandoffTransfer] = useState<HandoffTransfer | null>(null);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [editingInitialMessageTaskId, setEditingInitialMessageTaskId] = useState<string | null>(null);
  const [pendingPrimaryTask, setPendingPrimaryTask] = useState(false);
  const [modelCatalog, setModelCatalog] = useState<RuntimeModelCatalog | null>(null);
  const [modelCatalogState, setModelCatalogState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [selectedRuntimeTarget, setSelectedRuntimeTarget] = useState<RuntimeTarget>(() => lastProjectComposerPrefs().runtimeTarget);
  const [newTaskRuntimeOverride, setNewTaskRuntimeOverride] = useState(() => lastProjectComposerPrefs().runtimeOverride);
  const [deskRuntimeTarget, setDeskRuntimeTarget] = useState<RuntimeTarget>(() => lastProjectDeskPrefs().runtimeTarget);
  const [deskRuntimeOverride, setDeskRuntimeOverride] = useState(() => lastProjectDeskPrefs().runtimeOverride);
  const [contextPanelOpen, setContextPanelOpen] = useState(false);
  const [worktreePanelOpen, setWorktreePanelOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [fileTreeOpen, setFileTreeOpen] = useState(false);
  const [changesReviewOpen, setChangesReviewOpen] = useState(false);
  const [commitHistoryOpen, setCommitHistoryOpen] = useState(false);
  const [floorOpen, setFloorOpen] = useState(false);
  const [deskPanel, setDeskPanel] = useState<"activity" | "followups" | null>(null);
  const deskPanelOpen = deskPanel === "activity";
  const setDeskPanelOpen = useCallback((open: boolean) => setDeskPanel(open ? "activity" : null), []);
  const [deskRunsLoading, setDeskRunsLoading] = useState(false);
  const [deskHistoryLoading, setDeskHistoryLoading] = useState(false);
  const [floorNowMs, setFloorNowMs] = useState(() => Date.now());
  const [floorRuns, setFloorRuns] = useState<FloorRun[]>([]);
  const [deskRuns, setDeskRuns] = useState<AgentRun[]>([]);
  const [deskNewSessionArmed, setDeskNewSessionArmed] = useState(false);
  const [projectContext, setProjectContext] = useState<ProjectContextSnapshot | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [composerValue, setComposerValue] = useState("");
  const [composerMentions, setComposerMentions] = useState<AgentMention[]>([]);
  const [composerImageAttachments, setComposerImageAttachments] = useState<ComposerImageAttachment[]>([]);
  const [composerFileAttachments, setComposerFileAttachments] = useState<ComposerFileAttachment[]>([]);
  const [optimisticInitial, setOptimisticInitial] = useState<{ taskId: string; attachments: ImageAttachmentMetadata[] } | null>(null);
  // New-task composer only: true starts immediately; false queues a todo. The
  // todo mode and local schedule are converted into the persisted task contract.
  const [newTaskStartNow, setNewTaskStartNow] = useState(true);
  const [newTaskTodoStartMode, setNewTaskTodoStartMode] = useState<TaskStartMode>("manual");
  const [newTaskScheduledAt, setNewTaskScheduledAt] = useState("");
  const [selectedAccessMode, setSelectedAccessMode] = useState<TaskAccessMode>(() => lastProjectComposerPrefs().accessMode);
  const [diffRefreshSeq, setDiffRefreshSeq] = useState(0);
  const [sourceInventory, setSourceInventory] = useState<SourceInventory | null>(null);
  const [memoryInterview, setMemoryInterview] = useState<MemoryInterview | null>(null);
  const [memoryStage, setMemoryStage] = useState<MemoryStage>("idle");
  const [kickoffVoiceEnabled, setKickoffVoiceEnabled] = useState(false);
  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [taskTimeline, setTaskTimeline] = useState<TaskTimelineItem[]>([]);
  const [sideTimeline, setSideTimeline] = useState<TaskTimelineItem[]>([]);
  const [memberTimeline, setMemberTimeline] = useState<TaskTimelineItem[]>([]);
  // Per-task side chat selection: runId when the drawer is open, null when the
  // user closed it. Keyed by task so switching chats and back restores the panel.
  const [sideChatByTask, setSideChatByTask] = useState<Record<string, string | null>>({});
  const [startingSideChat, setStartingSideChat] = useState<StartingSideChat | null>(null);
  const [sideChatDraftByTask, setSideChatDraftByTask] = useState<Record<string, string>>({});
  const [sideChatTransfer, setSideChatTransfer] = useState<SideChatTransfer | null>(null);
  const [deliveryReview, setDeliveryReview] = useState<DeliveryReview | null>(null);
  const [liveDeliveryChecks, setLiveDeliveryChecks] = useState<Record<string, LiveDeliveryCheck>>({});
  const [deliverySkippingCheck, setDeliverySkippingCheck] = useState(false);
  // App-wide work uses busyAction; task work must not lock another task's chat.
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [taskBusyActions, setTaskBusyActions] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [questionNotice, setQuestionNotice] = useState<TaskQuestionNotice | null>(null);
  const [acceptanceFailure, setAcceptanceFailure] = useState<AcceptanceFailureNotice | null>(null);
  const [mergeSetupRepoIds, setMergeSetupRepoIds] = useState<string[]>([]);
  const [mergeSetupSettingsRepoId, setMergeSetupSettingsRepoId] = useState<string | null>(null);
  const lastWorkspaceTasksRef = useRef<TaskRecord[] | null>(null);
  const [verifyBlocker, setVerifyBlocker] = useState<{ dependencyId: string; claimId: string } | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [taskSearchOpen, setTaskSearchOpen] = useState(false);
  const [agentPanelOpen, setAgentPanelOpen] = useState(false);
  const [focusedAgentRunId, setFocusedAgentRunId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const memoryRequestRef = useRef(0);
  const usageRequestRef = useRef(0);
  const workspaceRequestRef = useRef(0);
  const taskOrchestrationRequestRef = useRef(0);
  const timelineIdRef = useRef(0);
  const stickToBottomRef = useRef(false);
  const deskThreadRef = useRef<HTMLDivElement>(null);
  const deskStickToBottomRef = useRef(false);
  const sideRunIdsRef = useRef(new Set<string>());
  const memberRunIdsRef = useRef(new Set<string>());
  const directRunIdsRef = useRef(new Set<string>());
  const pairRunIdsRef = useRef(new Set<string>());
  const hiddenSideChatLaunchTaskRef = useRef<string | null>(null);
  const memoryTargetRepoRef = useRef<string | null>(null);
  const activeRepoRef = useRef<string | null>(null);
  const selectedTaskIdRef = useRef<string | null>(null);
  const tasksRef = useRef<TaskRecord[]>(tasks);
  const floorOpenRef = useRef(false);
  const openAgentPanelAfterSelectRef = useRef<string | null>(null);
  const openContextAfterSelectRef = useRef<string | null>(null);
  const spokenKickoffQuestionRef = useRef<string | null>(null);
  const composerValueRef = useRef("");
  const composerImageAttachmentsRef = useRef<ComposerImageAttachment[]>([]);
  const composerFileAttachmentsRef = useRef<ComposerFileAttachment[]>([]);
  const composerDraftsRef = useRef(new Map<string, ComposerDraft<ComposerImageAttachment>>());
  const composerSessionKeyRef = useRef<string | null>(null);

  const beginTaskAction = useCallback((taskId: string, action: string) => {
    setTaskBusyActions((current) => markTaskBusy(current, taskId, action));
  }, []);
  const endTaskAction = useCallback((taskId: string, action: string) => {
    setTaskBusyActions((current) => clearTaskBusy(current, taskId, action));
  }, []);

  const handleEditingInitialMessageChange = useCallback((editing: boolean) => {
    setEditingInitialMessageTaskId((current) => (
      editing ? selectedTaskId : current === selectedTaskId ? null : current
    ));
  }, [selectedTaskId]);

  const clearComposerImageAttachments = useCallback(() => {
    setComposerImageAttachments((current) => {
      for (const attachment of current) releasePreviewUrl(attachment.previewUrl);
      return [];
    });
  }, []);

  const removeComposerImageAttachment = useCallback((id: string) => {
    setComposerImageAttachments((current) => current.filter((attachment) => {
      if (attachment.id !== id) return true;
      releasePreviewUrl(attachment.previewUrl);
      return false;
    }));
  }, []);

  const clearComposerFileAttachments = useCallback(() => {
    setComposerFileAttachments([]);
  }, []);

  const removeComposerFileAttachment = useCallback((id: string) => {
    setComposerFileAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }, []);

  const addComposerFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    const currentImages = composerImageAttachmentsRef.current;
    const currentFiles = composerFileAttachmentsRef.current;
    const imageFiles: File[] = [];
    const textFiles: File[] = [];
    let skippedUnsupported = 0;
    for (const file of files) {
      if (file.size === 0) {
        skippedUnsupported += 1;
        continue;
      }
      if (imageMimeTypeForFile(file)) imageFiles.push(file);
      else if (looksLikeTextFile(file) || file.type === "" || file.type === "application/octet-stream") textFiles.push(file);
      else skippedUnsupported += 1;
    }

    const availableImageSlots = Math.max(0, MAX_IMAGE_ATTACHMENTS - currentImages.length);
    const imagesWithinLimit = imageFiles.filter((file) => file.size <= MAX_IMAGE_ATTACHMENT_BYTES);
    const currentImageBytes = currentImages.reduce((total, attachment) => total + attachment.data.byteLength, 0);
    let acceptedImageBytes = 0;
    const acceptedImages = imagesWithinLimit.slice(0, availableImageSlots).filter((file) => {
      if (currentImageBytes + acceptedImageBytes + file.size > MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES) return false;
      acceptedImageBytes += file.size;
      return true;
    });

    const availableFileSlots = Math.max(0, MAX_FILE_ATTACHMENTS - currentFiles.length);
    const filesWithinLimit = textFiles.filter((file) => file.size <= MAX_FILE_ATTACHMENT_BYTES);
    const currentFileBytes = currentFiles.reduce((total, attachment) => total + new TextEncoder().encode(attachment.text).byteLength, 0);
    let acceptedFileBytes = 0;
    const sizedTextFiles = filesWithinLimit.slice(0, availableFileSlots).filter((file) => {
      if (currentFileBytes + acceptedFileBytes + file.size > MAX_FILE_ATTACHMENTS_TOTAL_BYTES) return false;
      acceptedFileBytes += file.size;
      return true;
    });

    try {
      const imageAdditions = await Promise.all(acceptedImages.map(async (file, index) => {
        const mimeType = imageMimeTypeForFile(file);
        if (!mimeType) throw new Error("Unsupported image type.");
        return {
          id: `image_${Date.now()}_${index}`,
          name: clipboardImageName(file, index),
          mimeType,
          data: new Uint8Array(await file.arrayBuffer()),
          previewUrl: URL.createObjectURL(file),
        };
      }));
      const fileAdditions: ComposerFileAttachment[] = [];
      let skippedBinary = 0;
      for (const [index, file] of sizedTextFiles.entries()) {
        const text = await readTextFileAttachment(file);
        if (text === null) {
          skippedBinary += 1;
          continue;
        }
        fileAdditions.push({
          id: `file_${Date.now()}_${index}`,
          name: file.name.trim().slice(0, 160) || `attachment-${index + 1}.txt`,
          text,
        });
      }

      if (imageAdditions.length === 0 && fileAdditions.length === 0) {
        if (imageFiles.length > 0 && availableImageSlots === 0) setNotice(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} images.`);
        else if (textFiles.length > 0 && availableFileSlots === 0) setNotice(`You can attach up to ${MAX_FILE_ATTACHMENTS} files.`);
        else if (imageFiles.length > 0 && imagesWithinLimit.length === 0) setNotice("Each image must be 10 MB or smaller.");
        else if (textFiles.length > 0 && filesWithinLimit.length === 0) setNotice("Each file must be 256 KB or smaller.");
        else if (imageFiles.length > 0 && acceptedImages.length === 0) setNotice("Image attachments must be 20 MB or smaller in total.");
        else if (textFiles.length > 0 && sizedTextFiles.length === 0) setNotice("File attachments must be 1 MB or smaller in total.");
        else setNotice("Attach images, markdown, or text files.");
        return;
      }

      for (const attachment of imageAdditions) {
        rememberAttachmentPreview({ name: attachment.name, mimeType: attachment.mimeType, size: attachment.data.byteLength }, attachment.previewUrl);
      }
      if (imageAdditions.length > 0) {
        setComposerImageAttachments((latest) => [...latest, ...imageAdditions].slice(0, MAX_IMAGE_ATTACHMENTS));
      }
      if (fileAdditions.length > 0) {
        setComposerFileAttachments((latest) => [...latest, ...fileAdditions].slice(0, MAX_FILE_ATTACHMENTS));
      }
      const skipped = skippedUnsupported + skippedBinary
        + (imageFiles.length - acceptedImages.length)
        + (textFiles.length - fileAdditions.length - skippedBinary);
      setNotice(skipped > 0 ? `Attached ${imageAdditions.length + fileAdditions.length} file${imageAdditions.length + fileAdditions.length === 1 ? "" : "s"}. Skipped ${skipped} unsupported or too-large file${skipped === 1 ? "" : "s"}.` : null);
    } catch (error) {
      setNotice(`Could not read the attached file: ${errorMessage(error)}`);
    }
  }, []);

  const appendVoiceTranscript = useCallback((text: string) => {
    setComposerValue((current) => joinVoiceTranscript(current, text));
  }, []);
  const quoteMessage = useCallback((text: string) => {
    const quoted = text.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
    setComposerValue((current) => current.trim() ? `${current.trimEnd()}\n\n${quoted}\n\n` : `${quoted}\n\n`);
  }, []);
  const reportVoiceError = useCallback((message: string) => setNotice(message), []);
  const voiceInput = useVoiceInput({ onTranscript: appendVoiceTranscript, onError: reportVoiceError });
  const {
    status: speechPlaybackStatus,
    speak: speakKickoffQuestion,
    stop: stopSpeechPlayback,
  } = useSpeechPlayback(reportVoiceError);

  const activeProject = projects.find((project) => project.repoId === activeRepoId) ?? null;
  const mergeSetupProject = projects.find((project) => mergeSetupRepoIds.includes(project.repoId)) ?? null;
  const inboxProject = projects.find((project) => isInboxProject(project)) ?? null;
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
  useEffect(() => {
    setEditingInitialMessageTaskId(null);
  }, [selectedTaskId, selectedTask?.status, selectedTask?.agentSnapshot]);
  const composerTask = floorOpen ? null : selectedTask;
  const managerAgent = agents.find((agent) => agent.id === MANAGER_AGENT_ID && agent.status === "active") ?? null;
  const draftOwner = selectedOwner
    ?? agentPreferences?.defaultOwner
    ?? (selectedAgentId ? { type: "agent" as const, id: selectedAgentId } : null)
    ?? (agentPreferences ? { type: "agent" as const, id: agentPreferences.defaultAgentId } : null);
  const selectedDraftSquad = draftOwner?.type === "squad"
    ? squads.find((squad) => squad.id === draftOwner.id && squad.status === "active") ?? null
    : null;
  const selectedDraftAgent = selectedDraftSquad
    ? agents.find((agent) => agent.id === selectedDraftSquad.leaderAgentId && agent.status === "active") ?? null
    : agents.find((agent) => agent.id === draftOwner?.id && agent.status === "active")
      ?? agents.find((agent) => agent.id === selectedAgentId && agent.status === "active")
      ?? agents.find((agent) => agent.id === agentPreferences?.defaultAgentId && agent.status === "active")
      ?? agents.find((agent) => agent.status === "active")
      ?? null;
  const composerOwner = floorOpen
    ? { type: "agent" as const, id: MANAGER_AGENT_ID }
    : composerTask ? taskRosterOwner(composerTask) : draftOwner;
  const taskAgent = selectedTask ? agents.find((agent) => agent.id === selectedTask.ownerAgentId) ?? null : null;
  const currentAgent = floorOpen ? managerAgent : (taskAgent ?? selectedDraftAgent);
  const inheritedRuntimeTarget = selectedDraftAgent?.runtimeDefaults ?? DEFAULT_RUNTIME_TARGET;
  const effectiveRuntimeTarget = floorOpen
    ? (deskRuntimeOverride ? deskRuntimeTarget : managerAgent?.runtimeDefaults ?? DEFAULT_RUNTIME_TARGET)
    : (taskRuntimeTarget(composerTask)
      ?? (newTaskRuntimeOverride && composerOwner?.type !== "squad" ? selectedRuntimeTarget : inheritedRuntimeTarget));
  const conversationRuntimeId = composerTask?.conversation?.runtimeId;
  const runtimeHandoffNotice = conversationRuntimeId && conversationRuntimeId !== effectiveRuntimeTarget.runtimeId
    ? `${runtimeDisplayName(conversationRuntimeId)} → ${runtimeDisplayName(effectiveRuntimeTarget.runtimeId)} on next send`
    : null;
  const projectTasks = useMemo(
    () => activeProject ? tasks.filter((task) => task.repoId === activeProject.repoId) : [],
    [activeProject?.repoId, tasks],
  );
  const floorHeadline = formatFloorHeadline(countFloorTasks(projectTasks));
  const hasActiveRun = tasks.some((task) => ["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status));
  const primaryCheckoutReady = Boolean(activeProject && canComposePrimaryTask(activeProject, tasks));
  const effectiveRuntimeReady = runtime.inspection?.runtimes.some((candidate) => candidate.id === effectiveRuntimeTarget.runtimeId && candidate.compatible) ?? false;
  const sideRuns = useMemo(() => agentRuns.filter((run) => run.lane === "side"), [agentRuns]);
  const memberRuns = useMemo(() => agentRuns.filter((run) => run.lane === "member"), [agentRuns]);
  const directRuns = useMemo(() => agentRuns.filter((run) => run.lane === "direct"), [agentRuns]);
  const pairRuns = useMemo(() => agentRuns.filter((run) => run.lane === "pair"), [agentRuns]);
  const sideRunIdKey = sideRuns.map((run) => run.id).join("\0");
  const sideRunIds = useMemo(() => new Set(sideRuns.map((run) => run.id)), [sideRunIdKey]);
  const memberRunIds = useMemo(() => new Set(memberRuns.map((run) => run.id)), [memberRuns.map((run) => run.id).join("\0")]);
  const directRunIdKey = directRuns.map((run) => run.id).join("\0");
  const directRunIds = useMemo(() => new Set(directRuns.map((run) => run.id)), [directRunIdKey]);
  const pairRunIdKey = pairRuns.map((run) => run.id).join("\0");
  const pairRunIds = useMemo(() => new Set(pairRuns.map((run) => run.id)), [pairRunIdKey]);
  const mainRunVersion = agentRuns
    .filter((run) => run.lane === "main")
    .map((run) => `${run.id}:${run.updatedAt}`)
    .join("\0");
  const mainRuns = useMemo(() => agentRuns.filter((run) => run.lane === "main"), [mainRunVersion]);
  const latestMainRun = mainRuns.at(-1) ?? null;
  const selectedTimeline = useMemo(() => selectedTask
    ? taskTimeline.filter((item) => item.taskId === selectedTask.id
      && !(item.kind === "run" && item.event.runId != null && (sideRunIds.has(item.event.runId) || memberRunIds.has(item.event.runId) || directRunIds.has(item.event.runId) || pairRunIds.has(item.event.runId))))
    : [], [selectedTask?.id, sideRunIds, memberRunIds, directRunIds, pairRunIds, taskTimeline]);
  const sideChatRun = useMemo(() => {
    if (!selectedTask) return null;
    const runId = sideChatByTask[selectedTask.id];
    if (!runId) return null;
    return sideRuns.find((run) => run.id === runId && run.taskId === selectedTask.id) ?? null;
  }, [selectedTask, sideChatByTask, sideRuns]);
  const selectedSideTimeline = useMemo(() => sideChatRun
    ? sideTimeline.filter((item) => item.kind === "local"
      ? item.taskId === sideChatRun.taskId
      : item.event.runId === sideChatRun.id)
    : [], [sideChatRun, sideTimeline]);
  const sideRepliedPermissionIds = useMemo(() => new Set(selectedSideTimeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "permission-replied" ? [item.event.requestId] : []
  ))), [selectedSideTimeline]);
  const sideRepliedQuestionIds = useMemo(() => new Set(selectedSideTimeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "question-replied" ? [item.event.requestId] : []
  ))), [selectedSideTimeline]);
  const hiddenLiveSideRun = useMemo(() => {
    if (!selectedTask || startingSideChat?.taskId === selectedTask.id) return null;
    const session = liveSessions.find((item) => item.taskId === selectedTask.id && item.lane === "side");
    if (!session || session.runId === sideChatRun?.id) return null;
    return sideRuns.find((run) => run.id === session.runId) ?? null;
  }, [liveSessions, selectedTask, sideChatRun?.id, sideRuns, startingSideChat?.taskId]);
  // First user question per side run of the selected task, shown in Side chats rows.
  const sideChatSnippets = useMemo(() => {
    const snippets: Record<string, string | null> = {};
    if (!selectedTask) return snippets;
    for (const item of sideTimeline) {
      if (item.kind !== "run") continue;
      const event = item.event;
      if (event.taskId !== selectedTask.id || event.runId == null || event.kind !== "followup") continue;
      const message = event.message?.trim();
      if (snippets[event.runId] === undefined && message) snippets[event.runId] = message;
    }
    return snippets;
  }, [selectedTask, sideTimeline]);
  // Recorded "sent to main" summaries per side run, used to attach a source
  // marker to the matching user message in the main thread.
  const sideChatForwards = useMemo(() => {
    if (!selectedTask) return [];
    const nameById = new Map(sideRuns.map((run) => [run.id, run.agent.name]));
    const forwards: Array<{ runId: string; agentName: string; summary: string }> = [];
    for (const item of sideTimeline) {
      if (item.kind !== "run") continue;
      const event = item.event;
      const runId = event.runId;
      if (event.taskId !== selectedTask.id || runId == null) continue;
      if (event.kind === "side-chat-summary" && event.summary.trim()) {
        forwards.push({ runId, agentName: nameById.get(runId) ?? "", summary: event.summary.trim() });
      }
    }
    return forwards;
  }, [selectedTask, sideTimeline, sideRuns]);
  const selectedTimelineTail = selectedTimeline.at(-1) ?? null;
  const scheduledFollowupPreviews = useMemo(() => {
    const parked = composerTask?.scheduledFollowups ?? [];
    return [...parked]
      .sort((a, b) => Date.parse(a.deliverAt) - Date.parse(b.deliverAt))
      .map((entry) => ({ messageId: entry.id, message: entry.message, deliverAt: entry.deliverAt, attachments: entry.attachments ?? [] }));
  }, [composerTask]);
  const queuedFollowups = useMemo(() => {
    const queued: typeof EMPTY_QUEUED_FOLLOWUPS = [];
    for (const item of selectedTimeline) {
      if (item.kind === "local" && item.queued) {
        queued.push({ messageId: item.id, message: item.text, attachments: item.attachments ?? [] });
      } else if (item.kind === "run" && item.event.kind === "followup" && item.event.status === "queued"
        && (item.event.source === "followup" || item.event.source == null)) {
        queued.push({ messageId: item.event.messageId, message: item.event.message, attachments: item.event.attachments ?? [] });
      }
    }
    return queued.length > 0 ? queued : EMPTY_QUEUED_FOLLOWUPS;
  }, [selectedTimeline]);
  const selectedRunIds = useMemo(() => agentRuns.map((run) => run.id).join("\0"), [agentRuns]);
  const canStartTask = selectedTask ? ["ready_to_run", "needs_attention"].includes(selectedTask.status) : false;
  const deskId = activeRepoId ? deskTaskId(activeRepoId) : null;
  const deskTimeline = useMemo(() => deskId
    ? taskTimeline.filter((item) => item.taskId === deskId)
    : [], [deskId, taskTimeline]);
  const floorDeskTimelineLength = floorOpen ? deskTimeline.length : 0;
  const floorDeskTimelineTail = floorOpen ? deskTimeline.at(-1) ?? null : null;
  useEffect(() => {
    setDeskNewSessionArmed(false);
  }, [activeRepoId]);
  // Every instruction continues the same project assistant unless a fresh session is armed.
  const deskTargetRunId = deskNewSessionArmed ? null : (deskRuns.at(-1)?.id ?? null);
  const deskConversationRuntimeId = deskTargetRunId
    ? deskRuns.find((run) => run.id === deskTargetRunId)?.runtimeTarget.runtimeId
    : undefined;
  const deskRuntimeHandoffNotice = deskConversationRuntimeId && deskConversationRuntimeId !== effectiveRuntimeTarget.runtimeId
    ? `${runtimeDisplayName(deskConversationRuntimeId)} → ${runtimeDisplayName(effectiveRuntimeTarget.runtimeId)} on next send`
    : null;
  // A live desk session — running or idle — still owns the conversation: the
  // desk content is kept until it is gone (stop, crash, release, or restart).
  // Mid-turn work locks the runtime picker; an idle desk allows switching models.
  const deskLive = Boolean(deskId && hasLiveMainSession(liveSessions, deskId));
  const deskLiveRun = useMemo(() => {
    if (!deskId) return null;
    const live = liveSessions.find((session) => session.taskId === deskId && session.lane === "main");
    return live ? deskRuns.find((run) => run.id === live.runId) ?? null : null;
  }, [deskId, deskRuns, liveSessions]);
  const canStopDesk = Boolean(deskLive && deskLiveRun && isAgentRunInProgress(deskLiveRun.status));
  const deskRepliedPermissionIds = useMemo(() => new Set(deskTimeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "permission-replied" ? [item.event.requestId] : []
  ))), [deskTimeline]);
  const deskRepliedQuestionIds = useMemo(() => new Set(deskTimeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "question-replied" ? [item.event.requestId] : []
  ))), [deskTimeline]);
  const deskExchange = useMemo(
    () => (deskNewSessionArmed ? null : latestDeskExchange(deskTimeline, deskRuns)),
    [deskNewSessionArmed, deskTimeline, deskRuns],
  );
  // "Manager is working" only while a turn is in flight or a desk message is
  // being sent — an idle live desk is waiting for the next message, not working.
  const deskWorking = Boolean(deskLiveRun && isAgentRunInProgress(deskLiveRun.status))
    || taskBusyAction(taskBusyActions, deskId) === "desk-send";
  const deskQueuedFollowups = useMemo(() => {
    const queued: typeof EMPTY_QUEUED_FOLLOWUPS = [];
    for (const item of deskTimeline) {
      if (item.kind === "local" && item.queued) {
        queued.push({ messageId: item.id, message: item.text, attachments: item.attachments ?? [] });
      } else if (item.kind === "run" && item.event.kind === "followup" && item.event.status === "queued"
        && (item.event.source === "followup" || item.event.source == null)) {
        queued.push({ messageId: item.event.messageId, message: item.event.message, attachments: item.event.attachments ?? [] });
      }
    }
    return queued.length > 0 ? queued : EMPTY_QUEUED_FOLLOWUPS;
  }, [deskTimeline]);
  const canStopTask = Boolean(selectedTask
    && latestMainRun
    && isAgentRunInProgress(latestMainRun.status)
    && hasLiveMainSession(liveSessions, selectedTask.id));
  const sideChatActive = Boolean(selectedTask && hasLiveSideSession(liveSessions, selectedTask.id));
  const memberLive = Boolean(selectedTask && liveSessions.some((session) => session.taskId === selectedTask.id && session.lane === "member"));
  const canResolveDelivery = selectedTask?.status === "delivery_review" && !sideChatActive && !memberLive;
  const canSendFollowup = selectedTask && !sideChatActive
    ? ["running", "needs_permission", "needs_input", "checking", "delivery_review", "ready_to_run", "needs_attention"].includes(selectedTask.status)
    : false;
  const selectedTaskBusyAction = taskBusyAction(taskBusyActions, selectedTask?.id ?? null) ?? busyAction;
  const selectedTaskBusy = selectedTaskBusyAction !== null && !DIRECT_FORWARD_BUSY_ACTIONS.has(selectedTaskBusyAction);
  const hiddenSideUi = hiddenLiveSideRun ? sideChatUiState(hiddenLiveSideRun.status, true) : null;
  const hiddenSideSendBusy = Boolean(selectedTask && selectedTaskBusyAction === "send-side-chat");
  const deliveryAccepting = selectedTaskBusyAction === "finish-task";
  const mainThreadBusyAction = selectedTaskBusyAction && SIDE_CHAT_BUSY_ACTIONS.has(selectedTaskBusyAction) ? null : selectedTaskBusyAction;
  const repliedPermissionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of [...selectedTimeline, ...memberTimeline]) {
      if (item.kind === "run" && item.event.kind === "permission-replied") ids.add(item.event.requestId);
    }
    return ids;
  }, [selectedTimeline, memberTimeline]);
  const repliedQuestionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of [...selectedTimeline, ...memberTimeline]) {
      if (item.kind === "run" && item.event.kind === "question-replied") ids.add(item.event.requestId);
    }
    return ids;
  }, [selectedTimeline, memberTimeline]);

  activeRepoRef.current = activeRepoId;
  selectedTaskIdRef.current = selectedTaskId;
  tasksRef.current = tasks;
  floorOpenRef.current = floorOpen;
  composerValueRef.current = composerValue;
  composerImageAttachmentsRef.current = composerImageAttachments;
  composerFileAttachmentsRef.current = composerFileAttachments;

  const runWorkspaceRefresh = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    const requestId = ++workspaceRequestRef.current;
    const [nextProjects, nextTasks, nextAgents, nextSquads, nextAgentPreferences] = await Promise.all([
      api.listProjects(),
      api.listTasks(),
      api.listAgents(),
      api.listSquads(),
      api.getAgentPreferences(),
    ]);
    if (requestId !== workspaceRequestRef.current) return;
    const mergeSetup = projectsNeedingMergeSetup(lastWorkspaceTasksRef.current, nextTasks, nextProjects);
    lastWorkspaceTasksRef.current = nextTasks;
    setMergeSetupRepoIds((current) => [...new Set([...current, ...mergeSetup])]);
    setProjects((current) => mergeSidebarProjects(current, nextProjects));
    setTasks(nextTasks);
    setAgents(nextAgents);
    setSquads(nextSquads);
    setAgentPreferences(nextAgentPreferences);
    setSelectedAgentId((current) => current && nextAgents.some((agent) => agent.id === current && agent.status === "active")
      ? current
      : nextAgentPreferences.defaultAgentId);
    setSelectedOwner((current) => {
      const fallback = nextAgentPreferences.defaultOwner ?? { type: "agent" as const, id: nextAgentPreferences.defaultAgentId };
      if (current?.type === "agent" && nextAgents.some((agent) => agent.id === current.id && agent.status === "active")) return current;
      if (current?.type === "squad" && nextSquads.some((squad) => squad.id === current.id && squad.status === "active")) return current;
      return fallback;
    });
    setActiveRepoId((current) => {
      if (current && nextProjects.some((project) => project.repoId === current)) return current;
      const remembered = window.localStorage.getItem(LAST_PROJECT_KEY);
      if (remembered && nextProjects.some((project) => project.repoId === remembered)) return remembered;
      return nextProjects[0]?.repoId ?? null;
    });
    setSelectedTaskId((current) => current && nextTasks.some((task) => task.id === current) ? current : null);
  }, []);

  // A burst of task or workflow events must not start one full workspace read per
  // event: keep one refresh in flight and at most one queued behind it. Callers
  // still wait for a read that started after their own call.
  const runWorkspaceRefreshRef = useRef(runWorkspaceRefresh);
  runWorkspaceRefreshRef.current = runWorkspaceRefresh;
  const workspaceRefreshRef = useRef<(() => Promise<void>) | null>(null);
  if (!workspaceRefreshRef.current) {
    workspaceRefreshRef.current = createSingleFlight(() => runWorkspaceRefreshRef.current());
  }
  const refreshWorkspace = workspaceRefreshRef.current;

  const loadAppInfo = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const info = await api.getAppInfo();
      setAppVersion(info.version);
      setAppCommit(info.commit);
    } catch {
      setAppVersion(null);
      setAppCommit(null);
    }
  }, []);

  const loadAppSettings = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      setAppSettings(await api.getAppSettings());
    } catch {
      setAppSettings(DEFAULT_APP_SETTINGS);
    }
  }, []);

  const updateAppSettings = useCallback(async (settings: AppSettings) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const saved = await api.updateAppSettings(settings);
      if (saved.deleteWorktreeOnAccept !== appSettings.deleteWorktreeOnAccept) {
        setNotice(saved.deleteWorktreeOnAccept
          ? "Worktrees will be removed when a delivery is accepted."
          : "Accepted task worktrees will be kept.");
      }
      setAppSettings(saved);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, [appSettings.deleteWorktreeOnAccept]);

  const loadPhoneBridge = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    try { setPhoneBridge(await api.inspectPhoneBridge()); }
    catch (error) { setNotice(errorMessage(error)); }
  }, []);

  const updatePhoneBridge = useCallback(async (input: UpdatePhoneBridgeInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const next = await api.updatePhoneBridge(input);
      setPhoneBridge(next);
      setNotice(next.enabled ? "Manager phone line is ready." : "Manager phone line is off.");
    } catch (error) { setNotice(errorMessage(error)); }
  }, []);

  const startPhoneTunnel = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    try { setPhoneBridge(await api.startPhoneTunnel()); }
    catch (error) { setNotice(errorMessage(error)); }
  }, []);

  const stopPhoneTunnel = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    try { setPhoneBridge(await api.stopPhoneTunnel()); }
    catch (error) { setNotice(errorMessage(error)); }
  }, []);

  const inspectRuntime = useCallback(async () => {
    setRuntime({ status: "checking", inspection: null, message: "Checking agent runtimes…" });
    try {
      const api = window.ctxDesktop;
      if (!api) throw new Error("Desktop preload API is unavailable.");
      const inspection = await api.inspectRuntimes();
      const compatible = inspection.runtimes.filter((candidate) => candidate.compatible);
      setRuntime({
        status: compatible.length > 0 ? "ready" : "blocked",
        inspection,
        message: compatible.length > 0
          ? `${compatible.map((candidate) => candidate.label).join(" and ")} ready.`
          : inspection.runtimes.map((candidate) => candidate.issue).filter(Boolean).join(" ") || "No compatible agent runtime was found.",
      });
      setSelectedRuntimeTarget((current) => {
        if (inspection.runtimes.some((candidate) => candidate.id === current.runtimeId && candidate.compatible)) return current;
        const fallback = compatible[0];
        return fallback ? { runtimeId: fallback.id, profileId: null, model: null, reasoningEffort: null } : current;
      });
      setDeskRuntimeTarget((current) => {
        if (inspection.runtimes.some((candidate) => candidate.id === current.runtimeId && candidate.compatible)) return current;
        const fallback = compatible[0];
        return fallback ? { runtimeId: fallback.id, profileId: null, model: null, reasoningEffort: null } : current;
      });
    } catch (error) {
      setRuntime({ status: "blocked", inspection: null, message: errorMessage(error) });
    }
  }, []);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api?.onUsageEvent) return;
    return api.onUsageEvent((payload) => {
      setUsageSnapshot(payload.snapshot);
      setUsageLoading(payload.refreshing);
    });
  }, []);

  const inspectUsage = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    const requestId = ++usageRequestRef.current;
    try {
      const snapshot = await api.inspectUsage({ includeExperimental: true });
      if (requestId === usageRequestRef.current) setUsageSnapshot(snapshot);
    } catch (error) {
      if (requestId === usageRequestRef.current) setNotice(errorMessage(error));
    }
  }, []);

  const refreshUsage = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      setUsageLoading(true);
      await api.refreshUsage();
    } catch (error) {
      setNotice(errorMessage(error));
      setUsageLoading(false);
    }
  }, []);

  const connectUsage = useCallback(async (providerId: UsageSnapshot["providers"][number]["id"], secret: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      await api.setUsageCredential({ providerId, secret });
      await inspectUsage();
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, [inspectUsage]);

  const chooseProject = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("choose-project");
    setNotice(null);
    try {
      const result = await api.chooseProject();
      if (!result.cancelled) {
        if (result.project) {
          setActiveRepoId(result.project.repoId);
          setSelectedTaskId(null);
          setPendingPrimaryTask(false);
          setContextPanelOpen(false);
          window.localStorage.setItem(LAST_PROJECT_KEY, result.project.repoId);
          await refreshWorkspace();
          setActiveRepoId(result.project.repoId);
        } else if (result.needsGitInit && result.directoryPath) {
          setGitInitTarget(result.directoryPath);
        }
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace]);

  const openNewProjectDialog = useCallback(async () => {
    const api = window.ctxDesktop;
    if (api) {
      try {
        const parent = await api.getDefaultProjectParent();
        if (parent) setDefaultParentPath(parent);
      } catch {
        // keep fallback
      }
    }
    setCreateProjectOpen(true);
  }, []);

  const createProject = useCallback(async (input: CreateProjectInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("create-project");
    setNotice(null);
    try {
      const preflight = await api.createProject(input);
      setActiveRepoId(preflight.repoId);
      setSelectedTaskId(null);
      setPendingPrimaryTask(false);
      setContextPanelOpen(false);
      window.localStorage.setItem(LAST_PROJECT_KEY, preflight.repoId);
      await refreshWorkspace();
      setActiveRepoId(preflight.repoId);
      setCreateProjectOpen(false);
    } catch (error) {
      setNotice(errorMessage(error));
      throw error;
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace]);

  const chooseDirectoryForNewProject = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return null;
    try {
      const result = await api.chooseDirectory({ defaultPath: defaultParentPath });
      return result.directoryPath;
    } catch (error) {
      setNotice(errorMessage(error));
      return null;
    }
  }, [defaultParentPath]);

  const initGitAndOpen = useCallback(async (directoryPath: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("init-git");
    setNotice(null);
    try {
      const preflight = await api.initGitRepository({ directoryPath });
      setActiveRepoId(preflight.repoId);
      setSelectedTaskId(null);
      setPendingPrimaryTask(false);
      setContextPanelOpen(false);
      window.localStorage.setItem(LAST_PROJECT_KEY, preflight.repoId);
      await refreshWorkspace();
      setActiveRepoId(preflight.repoId);
      setGitInitTarget(null);
    } catch (error) {
      setNotice(errorMessage(error));
      throw error;
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace]);

  const createInitialCommit = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !activeProject) return;
    setBusyAction("create-initial-commit");
    setNotice(null);
    try {
      const updated = await api.createInitialCommit({ repoId: activeProject.repoId });
      setProjects((current) => current.map((project) => project.repoId === activeProject.repoId ? { ...project, ...updated } : project));
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [activeProject, refreshWorkspace]);

  const refreshProjectById = useCallback(async (repoId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const refreshed = await api.refreshProject(repoId);
      setProjects((current) => current.map((project) => project.repoId === repoId
        ? {
            ...refreshed,
            kind: refreshed.kind ?? project.kind,
            updatedAt: project.updatedAt,
            acceptCheck: project.acceptCheck,
            acceptCheckTimeoutMs: project.acceptCheckTimeoutMs,
            ...(project.managerSupervisorMode ? { managerSupervisorMode: project.managerSupervisorMode } : {}),
            ...(project.managerSupervisorMaxConcurrent !== undefined ? { managerSupervisorMaxConcurrent: project.managerSupervisorMaxConcurrent } : {}),
            ...(project.managerSupervisorTargetRunId ? { managerSupervisorTargetRunId: project.managerSupervisorTargetRunId } : {}),
          }
        : project));
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const selectProject = useCallback((repoId: string) => {
    setActiveRepoId(repoId);
    setSelectedTaskId(null);
    setPendingPrimaryTask(false);
    setContextPanelOpen(false);
    setFloorOpen(false);
    setDeskPanelOpen(false);
    window.localStorage.setItem(LAST_PROJECT_KEY, repoId);
    setNotice(null);
  }, []);

  const revealProject = useCallback(async (repoId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      await api.revealProject(repoId);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const updateAcceptCheck = useCallback(async (repoId: string, acceptCheck: string, acceptCheckTimeoutMs: number) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const updated = await api.updateProjectAcceptCheck({ repoId, acceptCheck, acceptCheckTimeoutMs });
      setProjects((current) => current.map((project) => project.repoId === repoId ? updated : project));
      setMergeSetupRepoIds((current) => current.filter((id) => id !== repoId));
      setNotice(acceptCheck.trim() ? "Acceptance check saved. It runs when you accept delivery." : "Acceptance check disabled.");
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const removeProject = useCallback(async (repoId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      await api.removeProject(repoId);
      if (window.localStorage.getItem(LAST_PROJECT_KEY) === repoId) window.localStorage.removeItem(LAST_PROJECT_KEY);
      setSelectedTaskId((current) => tasks.find((task) => task.id === current)?.repoId === repoId ? null : current);
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, [refreshWorkspace, tasks]);

  const reorderProjects = useCallback(async (repoIds: string[]) => {
    const api = window.ctxDesktop;
    if (!api) return;
    // Apply the new order optimistically so the sidebar does not snap back mid-drag.
    setProjects((current) => {
      const rank = new Map(repoIds.map((id, index) => [id, index]));
      return [...current].sort((left, right) => {
        const leftInbox = isInboxProject(left);
        const rightInbox = isInboxProject(right);
        if (leftInbox !== rightInbox) return leftInbox ? -1 : 1;
        return (rank.get(left.repoId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(right.repoId) ?? Number.MAX_SAFE_INTEGER);
      });
    });
    try {
      await api.reorderProjects(repoIds);
    } catch (error) {
      setNotice(errorMessage(error));
      await refreshWorkspace();
    }
  }, [refreshWorkspace]);

  const selectTask = useCallback((task: TaskRecord) => {
    setActiveRepoId(task.repoId);
    setSelectedTaskId(task.id);
    setPendingPrimaryTask(false);
    setContextPanelOpen(false);
    setFloorOpen(false);
    setDeskPanelOpen(false);
    setQuestionNotice((current) => current?.taskId === task.id ? null : current);
    setAcceptanceFailure((current) => current?.taskId === task.id ? null : current);
    window.localStorage.setItem(LAST_PROJECT_KEY, task.repoId);
  }, []);
  const openTaskSearch = useCallback(() => setTaskSearchOpen(true), []);
  const openAgentManager = useCallback(() => setAgentManagerOpen(true), []);
  const openWorktreeManager = useCallback(() => {
    setContextPanelOpen(false);
    setAgentPanelOpen(false);
    setWorktreePanelOpen(true);
  }, []);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onTrayTaskOpened((taskId) => {
      void (async () => {
        await refreshWorkspace();
        const listed = await api.listTasks();
        const task = listed.find((item) => item.id === taskId);
        if (task) selectTask(task);
      })();
    });
  }, [refreshWorkspace, selectTask]);

  /** Start in Inbox: new tasks target the default inbox repository. */
  const startInboxTask = useCallback(() => {
    if (inboxProject) {
      setActiveRepoId(inboxProject.repoId);
      window.localStorage.setItem(LAST_PROJECT_KEY, inboxProject.repoId);
    }
    setSelectedAgentId(agentPreferences?.defaultAgentId ?? null);
    setSelectedOwner(agentPreferences?.defaultOwner ?? (agentPreferences ? { type: "agent", id: agentPreferences.defaultAgentId } : null));
    setSelectedTaskId(null);
    setPendingPrimaryTask(false);
    setContextPanelOpen(false);
    setFloorOpen(false);
    setNotice(null);
  }, [agentPreferences, inboxProject]);

  const startProjectTask = useCallback(() => {
    if (!activeProject) return;
    setSelectedAgentId(agentPreferences?.defaultAgentId ?? null);
    setSelectedOwner(agentPreferences?.defaultOwner ?? (agentPreferences ? { type: "agent", id: agentPreferences.defaultAgentId } : null));
    setSelectedTaskId(null);
    setPendingPrimaryTask(false);
    setContextPanelOpen(false);
    setFloorOpen(false);
    setDeskPanelOpen(false);
    setNotice(null);
  }, [activeProject, agentPreferences]);

  const startPrimaryTask = useCallback((repoId: string) => {
    setActiveRepoId(repoId);
    setSelectedTaskId(null);
    setPendingPrimaryTask(true);
    setContextPanelOpen(false);
    setFloorOpen(false);
    window.localStorage.setItem(LAST_PROJECT_KEY, repoId);
    setNotice(null);
  }, []);

  const setDefaultAgent = useCallback(async (agentId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("set-default-agent");
    setNotice(null);
    try {
      const preferences = await api.setDefaultAgent(agentId);
      setAgentPreferences(preferences);
      if (!selectedTaskId) {
        setSelectedAgentId(agentId);
        setSelectedOwner({ type: "agent", id: agentId });
      }
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace, selectedTaskId]);

  const createAgent = useCallback(async (input: AgentEditableFields) => {
    const api = window.ctxDesktop;
    if (!api) return;
    const created = await api.createAgent(input);
    await refreshWorkspace();
    setSelectedAgentId(created.id);
    setSelectedOwner({ type: "agent", id: created.id });
  }, [refreshWorkspace]);

  const updateAgent = useCallback(async (input: AgentDefinition) => {
    const api = window.ctxDesktop;
    if (!api) return;
    const { id, name, description, instructions, outputContract, icon, color, workspaceMode, accessCeiling, runtimeDefaults, continuityEnabled } = input;
    await api.updateAgent({
      id,
      name,
      description,
      instructions,
      outputContract,
      icon,
      color,
      workspaceMode,
      accessCeiling,
      runtimeDefaults,
      ...(continuityEnabled === undefined ? {} : { continuityEnabled }),
    });
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const archiveAgent = useCallback(async (agentId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    await api.archiveAgent(agentId);
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const setAgentAvatar = useCallback(async (agentId: string, input: { mimeType: ImageAttachmentMimeType; data: Uint8Array }) => {
    const api = window.ctxDesktop;
    if (!api) return;
    await api.setAgentAvatar({ agentId, mimeType: input.mimeType, data: input.data });
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const clearAgentAvatar = useCallback(async (agentId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    await api.clearAgentAvatar(agentId);
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const setDefaultOwner = useCallback(async (owner: RosterOwner) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("set-default-agent");
    setNotice(null);
    try {
      const preferences = await api.setDefaultOwner(owner);
      setAgentPreferences(preferences);
      if (!selectedTaskId) {
        setSelectedOwner(owner);
        setSelectedAgentId(preferences.defaultAgentId);
      }
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace, selectedTaskId]);

  const createSquad = useCallback(async (input: CreateSquadInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    const created = await api.createSquad(input);
    await refreshWorkspace();
    setSelectedOwner({ type: "squad", id: created.id });
    setSelectedAgentId(created.leaderAgentId);
  }, [refreshWorkspace]);

  const updateSquad = useCallback(async (input: UpdateSquadInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    await api.updateSquad(input);
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const archiveSquad = useCallback(async (squadId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    await api.archiveSquad(squadId);
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const loadTaskOrchestration = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    const requestId = ++taskOrchestrationRequestRef.current;
    setTaskRunsLoading(true);
    setTaskHandoff(null);
    try {
      const [runs, handoff, nextAssignments] = await Promise.all([
        api.listTaskAgentRuns(taskId),
        api.getTaskHandoff(taskId),
        api.listTaskAssignments(taskId),
      ]);
      if (requestId !== taskOrchestrationRequestRef.current || selectedTaskIdRef.current !== taskId) return;
      setAgentRuns(runs);
      setTaskHandoff(handoff);
      setAssignments(nextAssignments);
    } catch (error) {
      if (requestId === taskOrchestrationRequestRef.current && selectedTaskIdRef.current === taskId) {
        setNotice(errorMessage(error));
      }
    } finally {
      if (requestId === taskOrchestrationRequestRef.current) setTaskRunsLoading(false);
    }
  }, []);

  const openContext = useCallback(() => {
    setAgentPanelOpen(false);
    setContextPanelOpen(true);
    setNotice(null);
  }, []);

  const loadProjectContext = useCallback(async (repoId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setContextLoading(true);
    try {
      setProjectContext(await api.getProjectContext(repoId));
    } catch (error) {
      setProjectContext(null);
      setNotice(errorMessage(error));
    } finally {
      setContextLoading(false);
    }
  }, []);

  const saveProjectClaim = useCallback(async (input: SaveProjectClaimInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("save-context-claim");
    setNotice(null);
    try {
      setProjectContext(await api.saveProjectClaim(input));
      await refreshWorkspace();
      setNotice(`Saved ${input.claim.id}.`);
    } catch (error) {
      setNotice(errorMessage(error));
      throw error;
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace]);

  const deleteProjectClaim = useCallback(async (input: DeleteProjectClaimInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("delete-context-claim");
    setNotice(null);
    try {
      setProjectContext(await api.deleteProjectClaim(input));
      await refreshWorkspace();
      setNotice(`Deleted ${input.claimId}.`);
    } catch (error) {
      setNotice(errorMessage(error));
      throw error;
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace]);

  const verifyProjectClaim = useCallback(async (claimId: string) => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId) return;
    setBusyAction(`verify-context-${claimId}`);
    setNotice(null);
    try {
      setProjectContext(await api.verifyProjectClaim({ repoId: activeRepoId, claimId }));
      await refreshWorkspace();
      setVerifyBlocker(null);
      setNotice(`Verified ${claimId} against current evidence.`);
    } catch (error) {
      const message = errorMessage(error);
      const blockedBy = /^Verify dependency (\S+) before (\S+)\.$/.exec(message);
      if (blockedBy?.[1] && blockedBy[2]) {
        setVerifyBlocker({ dependencyId: blockedBy[1], claimId: blockedBy[2] });
      } else {
        setNotice(message);
      }
      throw error;
    } finally {
      setBusyAction(null);
    }
  }, [activeRepoId, refreshWorkspace]);

  const loadCandidates = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      setCandidates(await api.listCandidates(taskId));
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const loadProjectCandidates = useCallback(async (repoId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      setCandidates(await api.listProjectCandidates(repoId));
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const beginMemoryLearning = useCallback(async (project: SavedProject) => {
    const api = window.ctxDesktop;
    if (!api) return;
    const requestId = ++memoryRequestRef.current;
    memoryTargetRepoRef.current = project.repoId;
    setSelectedTaskId(null);
    setContextPanelOpen(false);
    setMemoryStage("discovering");
    setSourceInventory(null);
    setMemoryInterview(null);
    setKickoffVoiceEnabled(false);
    spokenKickoffQuestionRef.current = null;
    stopSpeechPlayback();
    setBusyAction("discover-sources");
    setNotice(null);
    try {
      const inventory = await api.discoverProjectSources(project.repoId);
      if (requestId !== memoryRequestRef.current || activeRepoRef.current !== project.repoId) return;
      setSourceInventory(inventory);
      setMemoryStage("preview");
    } catch (error) {
      if (requestId === memoryRequestRef.current) {
        setMemoryStage("idle");
        setNotice(errorMessage(error));
      }
    } finally {
      if (requestId === memoryRequestRef.current) setBusyAction(null);
    }
  }, [stopSpeechPlayback]);

  const completeMemoryInterview = useCallback(async (
    interview: MemoryInterview,
  ) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setMemoryStage("synthesizing");
    setBusyAction("complete-memory");
    try {
      const result = await api.completeProjectMemoryInterview({
        repoId: interview.repoId,
        inventoryHash: interview.inventoryHash,
        previewToken: interview.previewToken,
      });
      setCandidates(result.candidates);
      setMemoryStage("candidates");
      await refreshProjectById(interview.repoId);
      setNotice(result.candidates.length > 0
        ? `${result.candidates.length} Context suggestion${result.candidates.length === 1 ? "" : "s"} ready.`
        : "No durable Context claim was suggested. You can start normally.");
    } catch (error) {
      setMemoryStage("preview");
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshProjectById]);

  const startMemoryInterview = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !activeProject || !sourceInventory) return;
    setMemoryStage("planning");
    setBusyAction("start-memory");
    setNotice(null);
    try {
      const interview = await api.startProjectMemoryInterview({
        repoId: activeProject.repoId,
        inventoryHash: sourceInventory.inventoryHash,
        previewToken: sourceInventory.previewToken,
        runtimeTarget: selectedRuntimeTarget,
        locale: navigator.languages.find(Boolean) ?? navigator.language ?? "en-US",
      });
      setMemoryInterview(interview);
      if (interview.status === "ready_to_synthesize") {
        await completeMemoryInterview(interview);
      } else {
        setMemoryStage("asking");
      }
    } catch (error) {
      setMemoryStage("preview");
      setNotice(errorMessage(error));
    } finally {
      setBusyAction((current) => current === "start-memory" ? null : current);
    }
  }, [activeProject, completeMemoryInterview, selectedRuntimeTarget, sourceInventory]);

  const submitMemoryAnswer = useCallback(async (answer: string) => {
    const api = window.ctxDesktop;
    if (!api || !memoryInterview) return;
    const question = currentMemoryQuestion(memoryInterview);
    if (!question) return;
    stopSpeechPlayback();
    const submittedAnswer = answer.trim();
    const optimistic: MemoryInterview = {
      ...memoryInterview,
      turns: memoryInterview.turns.map((turn) => turn.id === question.id ? { ...turn, answer: submittedAnswer } : turn),
      status: "ready_to_synthesize",
    };
    setMemoryInterview(optimistic);
    setComposerValue("");
    setMemoryStage("thinking");
    setBusyAction("memory-answer");
    setNotice(null);
    try {
      const updated = await api.answerProjectMemoryInterview({
        repoId: memoryInterview.repoId,
        inventoryHash: memoryInterview.inventoryHash,
        previewToken: memoryInterview.previewToken,
        questionId: question.id,
        answer: submittedAnswer,
      });
      setMemoryInterview(updated);
      if (updated.status === "ready_to_synthesize") {
        setBusyAction(null);
        await completeMemoryInterview(updated);
      } else {
        setMemoryStage("asking");
      }
    } catch (error) {
      setMemoryInterview(memoryInterview);
      setComposerValue(submittedAnswer);
      setMemoryStage("asking");
      setNotice(errorMessage(error));
    } finally {
      setBusyAction((current) => current === "memory-answer" ? null : current);
    }
  }, [completeMemoryInterview, memoryInterview, stopSpeechPlayback]);

  const finishMemoryInterview = useCallback(async () => {
    if (!memoryInterview) return;
    stopSpeechPlayback();
    setComposerValue("");
    await completeMemoryInterview(memoryInterview);
  }, [completeMemoryInterview, memoryInterview, stopSpeechPlayback]);

  const toggleKickoffVoice = useCallback(() => {
    if (speechPlaybackStatus === "unavailable") {
      setNotice("Local speech playback is unavailable on this system.");
      return;
    }
    setKickoffVoiceEnabled((enabled) => {
      if (enabled) {
        stopSpeechPlayback();
      } else {
        spokenKickoffQuestionRef.current = null;
      }
      return !enabled;
    });
  }, [speechPlaybackStatus, stopSpeechPlayback]);

  const cancelMemoryLearning = useCallback(() => {
    memoryRequestRef.current += 1;
    memoryTargetRepoRef.current = null;
    setMemoryStage("idle");
    setSourceInventory(null);
    setMemoryInterview(null);
    setCandidates([]);
    setComposerValue("");
    stopSpeechPlayback();
  }, [stopSpeechPlayback]);

  const decideCandidate = useCallback(async (candidateId: string, decision: "protect" | "task" | "ignore") => {
    const api = window.ctxDesktop;
    if (!api || !activeProject) return;
    setBusyAction(candidateId);
    setNotice(null);
    try {
      if (decision === "protect") await api.protectCandidate(candidateId);
      if (decision === "task") throw new Error("A project kickoff Context candidate cannot be limited to one task.");
      if (decision === "ignore") await api.ignoreCandidate(candidateId);
      await Promise.all([
        loadProjectCandidates(activeProject.repoId),
        refreshWorkspace(),
        refreshProjectById(activeProject.repoId),
      ]);
      if (decision === "protect") {
        setNotice("Remembered in .ctx. Review and commit the kickoff changes before starting a task.");
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [activeProject, loadProjectCandidates, refreshProjectById, refreshWorkspace]);

  useEffect(() => {
    const api = window.ctxDesktop;
    const repoId = activeProject?.repoId;
    setManagerFollowups([]);
    setEntrustmentStatus(null);
    if (!api || !repoId) return;
    let disposed = false;
    let received = false;
    setFollowupsLoading(true);
    const refreshStatus = () => { void api.entrustmentStatus(repoId).then((status) => { if (!disposed) setEntrustmentStatus(status); }).catch(() => undefined); };
    const unsubscribe = api.onManagerFollowupsEvent((items) => { received = true; setManagerFollowups(items.filter((r) => r.repoId === repoId)); setFollowupsLoading(false); refreshStatus(); });
    refreshStatus();
    void api.listManagerFollowups(repoId).then((items) => { if (!disposed && !received) setManagerFollowups(items); }).catch((e) => { if (!disposed) setNotice(errorMessage(e)); }).finally(() => { if (!disposed) setFollowupsLoading(false); });
    return () => { disposed = true; unsubscribe(); };
  }, [activeProject?.repoId]);

  const startTask = useCallback(async (
    task: TaskRecord,
    extraInstruction = "",
    attachments: ImageAttachmentInput[] = [],
    attachToInitialPrompt = false,
  ): Promise<boolean> => {
    const api = window.ctxDesktop;
    if (!api) return false;
    const taskId = task.id;
    beginTaskAction(taskId, "run-task");
    setNotice(null);
    try {
      await api.runTask({
        taskId: task.id,
        ...(attachToInitialPrompt && attachments.length ? { attachments } : {}),
      });
      if (extraInstruction.trim() || (!attachToInitialPrompt && attachments.length > 0)) {
        const text = extraInstruction.trim();
        await api.sendTaskFollowup({
          taskId: task.id,
          message: text,
          ...(!attachToInitialPrompt && attachments.length ? { attachments } : {}),
        });
      }
      setComposerValue("");
      clearComposerImageAttachments();
      clearComposerFileAttachments();
      await refreshWorkspace();
      return true;
    } catch (error) {
      setNotice(errorMessage(error));
      return false;
    } finally {
      endTaskAction(taskId, "run-task");
    }
  }, [beginTaskAction, clearComposerFileAttachments, clearComposerImageAttachments, endTaskAction, refreshWorkspace]);

  const createTask = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !activeProject || (!composerValue.trim() && composerImageAttachments.length === 0 && composerFileAttachments.length === 0) || !selectedDraftAgent) return;
    const prompt = composerValue.trim();
    const pendingAttachments = composerImageAttachments;
    const pendingFiles = composerFileAttachments;
    const attachments = imageAttachmentInputs(pendingAttachments);
    const pendingMetadata = imageAttachmentMetadata(pendingAttachments);
    const title = formatFileAttachmentsForMessage(prompt, pendingFiles) || composerTaskTitle(prompt, pendingFiles, pendingAttachments.length);
    const scheduledAt = !newTaskStartNow && newTaskTodoStartMode === "scheduled"
      ? scheduledAtFromLocalInput(newTaskScheduledAt)
      : null;
    if (!newTaskStartNow && newTaskTodoStartMode === "scheduled") {
      if (!scheduledAt) {
        setNotice("Choose a time for the scheduled task.");
        return;
      }
      if (Date.parse(scheduledAt) <= Date.now()) {
        setNotice("The scheduled start time must be in the future.");
        return;
      }
    }
    setBusyAction("create-task");
    setNotice(null);
    // Clear the composer right away so sending feels instant, then restore the draft if the send fails.
    setComposerValue("");
    setComposerImageAttachments([]);
    setComposerFileAttachments([]);
    try {
      persistProjectComposerPrefs(activeProject.repoId, {
        accessMode: selectedAccessMode,
        runtimeOverride: draftOwner?.type === "squad" ? false : newTaskRuntimeOverride,
        runtimeTarget: selectedRuntimeTarget,
      });
      const task = await api.createTask({
        repoId: activeProject.repoId,
        title,
        ...(newTaskRuntimeOverride && draftOwner?.type !== "squad" ? { runtimeTarget: selectedRuntimeTarget } : {}),
        accessMode: selectedAccessMode,
        ownerAgentId: selectedDraftAgent.id,
        owner: draftOwner ?? { type: "agent", id: selectedDraftAgent.id },
        placement: pendingPrimaryTask ? "primary" : "isolated",
        ...(!newTaskStartNow ? {
          startMode: newTaskTodoStartMode,
          ...(scheduledAt ? { scheduledAt } : {}),
        } : {}),
      });
      setPendingPrimaryTask(false);
      composerSessionKeyRef.current = composerDraftKey(activeProject.repoId, task.id);
      retainComposerPreviews(pendingAttachments);
      // Drop in-flight listTasks so a stale workspace refresh cannot hide this task.
      workspaceRequestRef.current += 1;
      setSelectedTaskId(task.id);
      setTasks((current) => current.some((entry) => entry.id === task.id)
        ? current.map((entry) => entry.id === task.id ? task : entry)
        : [task, ...current]);
      // The Start now / Todo choice is one-shot: it resets after every submit.
      setNewTaskStartNow(true);
      setNewTaskTodoStartMode("manual");
      setNewTaskScheduledAt("");
      if (pendingMetadata.length > 0) setOptimisticInitial({ taskId: task.id, attachments: pendingMetadata });
      if (newTaskStartNow) {
        if (attachments.length > 0) await yieldForPaint();
        const started = await startTask(task, "", attachments, true);
        if (started) {
          for (const attachment of pendingAttachments) releasePreviewUrl(attachment.previewUrl);
        } else {
          releaseRetainedPreviews(pendingAttachments);
          setOptimisticInitial((current) => current?.taskId === task.id ? null : current);
          setComposerImageAttachments((current) => [...pendingAttachments, ...current].slice(0, MAX_IMAGE_ATTACHMENTS));
          setComposerFileAttachments((current) => [...pendingFiles, ...current].slice(0, MAX_FILE_ATTACHMENTS));
          setComposerValue((current) => current.trim() ? current : prompt);
        }
      } else if (attachments.length > 0) {
        // Queued todo: park the images in main so they survive a reload and reach the first Start.
        const parked = await api.setTaskPendingInitialAttachments({ taskId: task.id, attachments });
        // The thread now renders the parked images from their storageId; drop the composer blobs.
        releaseRetainedPreviews(pendingAttachments);
        for (const attachment of pendingAttachments) {
          forgetAttachmentPreview({ name: attachment.name, mimeType: attachment.mimeType, size: attachment.data.byteLength });
          releasePreviewUrl(attachment.previewUrl);
        }
        setTasks((current) => current.map((entry) => entry.id === parked.id ? parked : entry));
        setOptimisticInitial((current) => current?.taskId === task.id ? null : current);
      }
      await refreshWorkspace().catch(() => undefined);
      setTasks((current) => current.some((entry) => entry.id === task.id) ? current : [task, ...current]);
    } catch (error) {
      releaseRetainedPreviews(pendingAttachments);
      setOptimisticInitial((current) => current?.attachments === pendingMetadata ? null : current);
      setComposerValue((current) => current.trim() ? current : prompt);
      setComposerImageAttachments((current) => [...pendingAttachments, ...current].slice(0, MAX_IMAGE_ATTACHMENTS));
      setComposerFileAttachments((current) => [...pendingFiles, ...current].slice(0, MAX_FILE_ATTACHMENTS));
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [activeProject, composerFileAttachments, composerImageAttachments, composerValue, draftOwner, newTaskRuntimeOverride, newTaskScheduledAt, newTaskStartNow, newTaskTodoStartMode, pendingPrimaryTask, refreshWorkspace, selectedAccessMode, selectedDraftAgent, selectedRuntimeTarget, startTask]);

  const sendFollowup = useCallback(async (deliverAt?: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || (!composerValue.trim() && composerImageAttachments.length === 0 && composerFileAttachments.length === 0)) return;
    if (!canSendFollowup) return;
    const pendingAttachments = composerImageAttachments;
    const pendingFiles = composerFileAttachments;
    const pendingMentions = composerMentions;
    const text = formatFileAttachmentsForMessage(composerValue, pendingFiles);
    const attachments = imageAttachmentInputs(pendingAttachments);
    const pendingMetadata = imageAttachmentMetadata(pendingAttachments);
    const localId = `local-${++timelineIdRef.current}`;
    setNotice(null);
    // Clear the composer and show the message immediately so sending does not wait on IPC.
    setComposerValue("");
    setComposerMentions([]);
    setComposerImageAttachments([]);
    setComposerFileAttachments([]);
    retainComposerPreviews(pendingAttachments);
    const willQueue = pendingMentions.length === 0 && Boolean(canStopTask || queuedFollowups.length > 0 || (selectedTask && ["running", "checking"].includes(selectedTask.status)));
    if (deliverAt && pendingMentions.length === 0) {
      // Delayed delivery: nothing lands on the timeline yet; the parked message
      // shows in the composer strip from the refreshed task record instead.
      try {
        await api.sendTaskFollowup({
          taskId: selectedTask.id,
          message: text,
          ...(attachments.length ? { attachments } : {}),
          deliverAt,
        });
        for (const attachment of pendingAttachments) releasePreviewUrl(attachment.previewUrl);
        await refreshWorkspace();
      } catch (error) {
        releaseRetainedPreviews(pendingAttachments);
        setNotice(errorMessage(error));
        setComposerValue((current) => current.trim() ? current : composerValue);
        setComposerImageAttachments((current) => [...pendingAttachments, ...current].slice(0, MAX_IMAGE_ATTACHMENTS));
        setComposerFileAttachments((current) => [...pendingFiles, ...current].slice(0, MAX_FILE_ATTACHMENTS));
      }
      return;
    }
    setTaskTimeline((current) => appendLocalMessage(current, selectedTask.id, text, localId, {
      ...(pendingMetadata.length ? { attachments: pendingMetadata } : {}),
      queued: willQueue,
    }));
    try {
      if (attachments.length > 0) await yieldForPaint();
      await api.sendTaskFollowup({
        taskId: selectedTask.id,
        message: text,
        ...(attachments.length ? { attachments } : {}),
        ...(pendingMentions.length ? { mentions: pendingMentions } : {}),
      });
      for (const attachment of pendingAttachments) releasePreviewUrl(attachment.previewUrl);
      await refreshWorkspace();
    } catch (error) {
      releaseRetainedPreviews(pendingAttachments);
      setTaskTimeline((current) => current.filter((item) => item.id !== localId));
      setNotice(errorMessage(error));
      setComposerValue((current) => current.trim() ? current : composerValue);
      setComposerMentions((current) => [...pendingMentions, ...current].slice(0, 3));
      setComposerImageAttachments((current) => [...pendingAttachments, ...current].slice(0, MAX_IMAGE_ATTACHMENTS));
      setComposerFileAttachments((current) => [...pendingFiles, ...current].slice(0, MAX_FILE_ATTACHMENTS));
    }
  }, [canSendFollowup, composerFileAttachments, composerImageAttachments, composerMentions, composerValue, refreshWorkspace, selectedTask]);

  const sendDeskMessage = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId || (!composerValue.trim() && composerImageAttachments.length === 0 && composerFileAttachments.length === 0)) return;
    const pendingAttachments = composerImageAttachments;
    const pendingFiles = composerFileAttachments;
    const text = formatFileAttachmentsForMessage(composerValue, pendingFiles);
    const attachments = imageAttachmentInputs(pendingAttachments);
    const pendingMetadata = imageAttachmentMetadata(pendingAttachments);
    const localId = `local-${++timelineIdRef.current}`;
    const taskId = deskTaskId(activeRepoId);
    setNotice(null);
    setComposerValue("");
    setComposerImageAttachments([]);
    setComposerFileAttachments([]);
    retainComposerPreviews(pendingAttachments);
    const willQueue = Boolean(deskWorking || canStopDesk || deskQueuedFollowups.length > 0);
    setTaskTimeline((current) => appendLocalMessage(current, taskId, text, localId, {
      ...(pendingMetadata.length ? { attachments: pendingMetadata } : {}),
      queued: willQueue,
    }));
    beginTaskAction(taskId, "desk-send");
    try {
      if (attachments.length > 0) await yieldForPaint();
      const run = await api.sendManagerDesk({
        repoId: activeRepoId,
        message: text,
        runtimeTarget: effectiveRuntimeTarget,
        ...(deskNewSessionArmed ? { newSession: true } : deskTargetRunId ? { runId: deskTargetRunId } : {}),
        ...(attachments.length ? { attachments } : {}),
      });
      setDeskNewSessionArmed(false);
      setDeskRuns((current) => upsertAgentRun(current, run));
      // The real event stream owns the message from here: drop the optimistic
      // copy so it cannot resurface as a stale local message later.
      setTaskTimeline((current) => current.filter((item) => item.id !== localId));
      for (const attachment of pendingAttachments) releasePreviewUrl(attachment.previewUrl);
    } catch (error) {
      releaseRetainedPreviews(pendingAttachments);
      setTaskTimeline((current) => current.filter((item) => item.id !== localId));
      setNotice(errorMessage(error));
      setComposerValue((current) => current.trim() ? current : composerValue);
      setComposerImageAttachments((current) => [...pendingAttachments, ...current].slice(0, MAX_IMAGE_ATTACHMENTS));
      setComposerFileAttachments((current) => [...pendingFiles, ...current].slice(0, MAX_FILE_ATTACHMENTS));
    } finally {
      endTaskAction(taskId, "desk-send");
    }
  }, [activeRepoId, beginTaskAction, composerFileAttachments, composerImageAttachments, composerValue, deskNewSessionArmed, deskTargetRunId, effectiveRuntimeTarget, endTaskAction]);

  const managerRepoRef = useRef(activeRepoId);
  managerRepoRef.current = activeRepoId;
  const sendManagerEntrustment = useCallback(async (message: string, entrustment: ManagerEntrustmentScope) => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId) throw new Error("项目尚未就绪，请稍后重试。");
    const taskId = deskTaskId(activeRepoId);
    beginTaskAction(taskId, "desk-send");
    try {
      const run = await api.sendManagerDesk({
        repoId: activeRepoId,
        message,
        entrustment,
        runtimeTarget: effectiveRuntimeTarget,
        ...(deskNewSessionArmed ? { newSession: true } : deskTargetRunId ? { runId: deskTargetRunId } : {}),
      });
      if (managerRepoRef.current === activeRepoId) {
        setDeskNewSessionArmed(false);
        setDeskRuns((current) => upsertAgentRun(current, run));
      }
      return run.id;
    } finally {
      endTaskAction(taskId, "desk-send");
    }
  }, [activeRepoId, beginTaskAction, deskNewSessionArmed, deskTargetRunId, effectiveRuntimeTarget, endTaskAction]);

  const sendDeskVoiceMessage = useCallback(async (text: string): Promise<string> => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId) throw new Error("Manager is not ready.");
    const taskId = deskTaskId(activeRepoId);
    beginTaskAction(taskId, "desk-send");
    try {
      const run = await api.sendManagerDesk({
        repoId: activeRepoId,
        message: managerVoiceMessage(text),
        runtimeTarget: effectiveRuntimeTarget,
        ...(deskNewSessionArmed ? { newSession: true } : deskTargetRunId ? { runId: deskTargetRunId } : {}),
      });
      if (managerRepoRef.current === activeRepoId) {
        setDeskNewSessionArmed(false);
        setDeskRuns((current) => upsertAgentRun(current, run));
      }
      return run.id;
    } finally {
      endTaskAction(taskId, "desk-send");
    }
  }, [activeRepoId, beginTaskAction, deskNewSessionArmed, deskTargetRunId, effectiveRuntimeTarget, endTaskAction]);

  const stopDesk = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId) return;
    const taskId = deskTaskId(activeRepoId);
    beginTaskAction(taskId, "desk-stop");
    try {
      const run = await api.stopManagerDesk(activeRepoId);
      if (run) setDeskRuns((current) => upsertAgentRun(current, run));
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "desk-stop");
    }
  }, [activeRepoId, beginTaskAction, endTaskAction]);

  const sendDeliveryFeedback = useCallback(async (
    taskId: string,
    message: string,
    optionsOrTitle?: string | { taskTitle?: string; noticeText?: string },
  ) => {
    const api = window.ctxDesktop;
    if (!api || !message.trim()) return;
    const options = typeof optionsOrTitle === "string"
      ? { taskTitle: optionsOrTitle }
      : (optionsOrTitle ?? {});
    beginTaskAction(taskId, "delivery-feedback");
    setNotice(null);
    try {
      await api.sendTaskFollowup({ taskId, message });
      await refreshWorkspace();
      const defaultNotice = options.taskTitle
        ? `Feedback sent to ${options.taskTitle}.`
        : "Feedback sent to the main Agent.";
      setNotice(options.noticeText ?? defaultNotice);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "delivery-feedback");
    }
  }, [beginTaskAction, endTaskAction, refreshWorkspace]);

  const applyComposerDraftPatch = useCallback((patch: ComposerPatch) => {
    switch (patch.kind) {
      case "access": {
        const accessMode = patch.accessMode;
        setSelectedAccessMode(accessMode);
        persistProjectComposerPrefs(activeRepoId, { accessMode });
        return;
      }
      case "owner": {
        setSelectedOwner(patch.owner);
        if (patch.owner.type === "agent") setSelectedAgentId(patch.owner.id);
        else {
          const squad = squads.find((item) => item.id === patch.owner.id);
          if (squad) setSelectedAgentId(squad.leaderAgentId);
          if (newTaskRuntimeOverride) {
            setNewTaskRuntimeOverride(false);
            persistProjectComposerPrefs(activeRepoId, { runtimeOverride: false, runtimeTarget: selectedRuntimeTarget });
          }
        }
        return;
      }
      case "runtime": {
        const target = patch.runtimeTarget;
        if (floorOpen) {
          setDeskRuntimeTarget(target);
          setDeskRuntimeOverride(true);
          persistProjectDeskPrefs(activeRepoId, { runtimeOverride: true, runtimeTarget: target });
          return;
        }
        if (draftOwner?.type === "squad") return;
        setSelectedRuntimeTarget(target);
        setNewTaskRuntimeOverride(true);
        persistProjectComposerPrefs(activeRepoId, { runtimeOverride: true, runtimeTarget: target });
        return;
      }
      case "runtime-inherit":
        if (floorOpen) {
          setDeskRuntimeOverride(false);
          persistProjectDeskPrefs(activeRepoId, { runtimeOverride: false, runtimeTarget: deskRuntimeTarget });
          return;
        }
        setNewTaskRuntimeOverride(false);
        persistProjectComposerPrefs(activeRepoId, { runtimeOverride: false, runtimeTarget: selectedRuntimeTarget });
        return;
    }
  }, [activeRepoId, deskRuntimeTarget, draftOwner, floorOpen, newTaskRuntimeOverride, selectedRuntimeTarget, squads]);

  const applyComposerTaskPatch = useCallback(async (task: TaskRecord, patch: ComposerPatch) => {
    const api = window.ctxDesktop;
    if (!api) return;
    switch (patch.kind) {
      case "access": {
        if (!canChangeTaskAccessMode(task.status)) return;
        const accessMode = patch.accessMode;
        const taskId = task.id;
        beginTaskAction(taskId, "update-access");
        setNotice(null);
        try {
          const updated = await api.updateTaskAccessMode({ taskId, accessMode });
          setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
          persistProjectComposerPrefs(updated.repoId, { accessMode });
        } catch (error) {
          setNotice(errorMessage(error));
        } finally {
          endTaskAction(taskId, "update-access");
        }
        return;
      }
      case "owner": {
        if (!canChangeTaskOwner(task.status)) return;
        const owner = patch.owner;
        const taskId = task.id;
        beginTaskAction(taskId, "update-owner");
        setNotice(null);
        try {
          const updated = await api.updateTaskOwner({ taskId, owner });
          setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
        } catch (error) {
          setNotice(errorMessage(error));
        } finally {
          endTaskAction(taskId, "update-owner");
        }
        return;
      }
      case "runtime": {
        const owner = taskRosterOwner(task);
        if (owner?.type === "squad") return;
        if (!canChangeTaskRuntime(task.status)) return;
        const target = patch.runtimeTarget;
        const taskId = task.id;
        beginTaskAction(taskId, "update-runtime-target");
        setNotice(null);
        try {
          const updated = await api.updateTaskRuntimeTarget({ taskId, runtimeTarget: target });
          setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
          persistProjectComposerPrefs(updated.repoId, { runtimeOverride: true, runtimeTarget: target });
        } catch (error) {
          setNotice(errorMessage(error));
        } finally {
          endTaskAction(taskId, "update-runtime-target");
        }
        return;
      }
      case "runtime-inherit": {
        const owner = taskRosterOwner(task);
        if (owner?.type === "squad") return;
        if (!canChangeTaskRuntime(task.status)) return;
        const taskId = task.id;
        beginTaskAction(taskId, "inherit-runtime");
        setNotice(null);
        try {
          const updated = await api.updateTaskRuntimeSelection({
            taskId,
            runtimeSelection: { mode: "inherit", target: null },
          });
          setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
          persistProjectComposerPrefs(updated.repoId, { runtimeOverride: false, runtimeTarget: updated.runtimeTarget ?? selectedRuntimeTarget });
        } catch (error) {
          setNotice(errorMessage(error));
        } finally {
          endTaskAction(taskId, "inherit-runtime");
        }
        return;
      }
    }
  }, [beginTaskAction, endTaskAction, selectedRuntimeTarget, setTasks]);

  const applyComposerPatch = useCallback((patch: ComposerPatch) => {
    if (!composerTask) {
      applyComposerDraftPatch(patch);
      return;
    }
    void applyComposerTaskPatch(composerTask, patch);
  }, [applyComposerDraftPatch, applyComposerTaskPatch, composerTask]);

  const renameTask = useCallback(async (title: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    if (title.trim() === selectedTask.title) return;
    setNotice(null);
    try {
      const updated = await api.setTaskTitle({ taskId: selectedTask.id, title });
      setTasks((current) => current.map((task) => task.id === updated.id ? updated : task));
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, [selectedTask]);

  const stopTask = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "stop-task");
    try {
      await api.stopTask(taskId);
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "stop-task");
    }
  }, [beginTaskAction, endTaskAction, refreshWorkspace, selectedTask]);

  const editSelectedTaskInitialMessage = useCallback(async (initialMessage: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "edit-initial-message");
    try {
      const updated = await api.setTaskInitialMessage({ taskId, initialMessage });
      setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
    } finally {
      endTaskAction(taskId, "edit-initial-message");
    }
  }, [beginTaskAction, endTaskAction, selectedTask]);

  const updateSelectedTaskSchedule = useCallback(async (startMode: TaskStartMode, scheduledAt?: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "update-schedule");
    setNotice(null);
    try {
      const updated = await api.updateTaskSchedule({ taskId, startMode, ...(scheduledAt ? { scheduledAt } : {}) });
      setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (error) {
      setNotice(errorMessage(error));
      throw error;
    } finally {
      endTaskAction(taskId, "update-schedule");
    }
  }, [beginTaskAction, endTaskAction, selectedTask]);

  const respondQuestion = useCallback(async (
    event: Extract<TaskRunEvent, { kind: "question" }>,
    answers: Record<string, string[]>,
    reject = false,
  ) => {
    const api = window.ctxDesktop;
    if (!api || !event.runId) return;
    const taskId = event.taskId;
    const action = event.request.requestId;
    beginTaskAction(taskId, action);
    setNotice(null);
    try {
      const accepted = await api.respondTaskQuestion({
        taskId,
        runId: event.runId,
        sessionId: event.request.sessionId,
        requestId: event.request.requestId,
        answers,
        ...(reject ? { reject: true } : {}),
      });
      if (!accepted) setNotice("That question is no longer waiting for an answer.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, action);
    }
  }, [beginTaskAction, endTaskAction]);

  const interruptQueuedFollowup = useCallback(async (messageId: string) => {
    if (messageId.startsWith("local-")) return;
    const api = window.ctxDesktop;
    if (!api) return;
    if (floorOpen) {
      if (!activeRepoId) return;
      const taskId = deskTaskId(activeRepoId);
      const action = `interrupt-${messageId}`;
      beginTaskAction(taskId, action);
      setNotice(null);
      try {
        await api.sendManagerDesk({ repoId: activeRepoId, message: "", messageId, interrupt: true });
      } catch (error) {
        setNotice(errorMessage(error));
      } finally {
        endTaskAction(taskId, action);
      }
      return;
    }
    if (!selectedTask) return;
    const taskId = selectedTask.id;
    const action = `interrupt-${messageId}`;
    beginTaskAction(taskId, action);
    setNotice(null);
    try {
      await api.sendTaskFollowup({ taskId, message: "", messageId, interrupt: true });
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, action);
    }
  }, [activeRepoId, beginTaskAction, endTaskAction, floorOpen, selectedTask]);

  const discardQueuedFollowup = useCallback(async (messageId: string): Promise<boolean> => {
    if (messageId.startsWith("local-")) {
      setTaskTimeline((current) => current.filter((item) => item.id !== messageId));
      return true;
    }
    const api = window.ctxDesktop;
    if (!api) return false;
    if (floorOpen) {
      if (!activeRepoId) return false;
      const taskId = deskTaskId(activeRepoId);
      beginTaskAction(taskId, `discard-${messageId}`);
      setNotice(null);
      try {
        await api.sendManagerDesk({ repoId: activeRepoId, message: "", messageId, discard: true });
        return true;
      } catch (error) {
        setNotice(errorMessage(error));
        return false;
      } finally {
        endTaskAction(taskId, `discard-${messageId}`);
      }
    }
    if (!selectedTask) return false;
    setBusyAction(`discard-${messageId}`);
    setNotice(null);
    try {
      await api.sendTaskFollowup({ taskId: selectedTask.id, message: "", messageId, discard: true });
      return true;
    } catch (error) {
      setNotice(errorMessage(error));
      return false;
    } finally {
      setBusyAction(null);
    }
  }, [activeRepoId, beginTaskAction, endTaskAction, floorOpen, selectedTask]);

  const editQueuedFollowup = useCallback(async (messageId: string) => {
    const queued = (floorOpen ? deskQueuedFollowups : queuedFollowups).find((item) => item.messageId === messageId);
    if (!queued) return;
    if (await discardQueuedFollowup(messageId)) {
      setComposerValue((current) => current.trim() ? `${current.trimEnd()}\n\n${queued.message}` : queued.message);
    }
  }, [deskQueuedFollowups, discardQueuedFollowup, floorOpen, queuedFollowups]);

  const startSideChat = useCallback(async (agentId: string, message: string, runtimeTarget: RuntimeTarget) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    const agentName = agents.find((agent) => agent.id === agentId)?.name ?? "Agent";
    hiddenSideChatLaunchTaskRef.current = null;
    setAgentPanelOpen(false);
    setFileTreeOpen(false);
    setChangesReviewOpen(false);
    setStartingSideChat({ taskId, agentId, agentName, message });
    beginTaskAction(taskId, "side-chat");
    setNotice(null);
    try {
      await yieldForPaint();
      const run = await api.startSideChat({
        taskId,
        agentId,
        message,
        runtimeOverride: runtimeTarget,
      });
      sideRunIdsRef.current.add(run.id);
      setAgentRuns((current) => upsertAgentRun(current, run));
      if (hiddenSideChatLaunchTaskRef.current !== taskId) {
        setSideChatByTask((current) => ({ ...current, [taskId]: run.id }));
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setStartingSideChat((current) => current?.taskId === taskId ? null : current);
      endTaskAction(taskId, "side-chat");
    }
  }, [agents, beginTaskAction, endTaskAction, selectedTask]);

  const startPairWatch = useCallback(async (agentId: string, message?: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    setAgentPanelOpen(false);
    beginTaskAction(taskId, "pair-watch");
    setNotice(null);
    try {
      await api.startPairWatch({ taskId, agentId, ...(message ? { message } : {}) });
      await Promise.all([refreshWorkspace(), loadTaskOrchestration(taskId)]);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "pair-watch");
    }
  }, [beginTaskAction, endTaskAction, loadTaskOrchestration, refreshWorkspace, selectedTask]);

  const sendSideChatMessage = useCallback(async (message: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || !sideChatRun) return false;
    const taskId = selectedTask.id;
    const localId = `local-${++timelineIdRef.current}`;
    setSideTimeline((current) => appendLocalMessage(current, taskId, message, localId));
    beginTaskAction(taskId, "side-chat-message");
    setNotice(null);
    try {
      // resumeSideChat is the single entry point for side chat messages: it queues
      // onto the live session when there is one, and otherwise reactivates the run
      // against the current snapshot (rejoining the persisted provider session).
      await api.resumeSideChat({ runId: sideChatRun.id, message });
      await loadTaskOrchestration(taskId);
      return true;
    } catch (error) {
      setSideTimeline((current) => current.filter((item) => item.id !== localId));
      setNotice(errorMessage(error));
      return false;
    } finally {
      endTaskAction(taskId, "side-chat-message");
    }
  }, [beginTaskAction, endTaskAction, loadTaskOrchestration, selectedTask, sideChatRun]);

  const openSideChat = useCallback((runId: string) => {
    const run = agentRuns.find((item) => item.id === runId);
    if (!run) return;
    hiddenSideChatLaunchTaskRef.current = null;
    setAgentPanelOpen(false);
    setFileTreeOpen(false);
    setChangesReviewOpen(false);
    setSideChatByTask((current) => ({ ...current, [run.taskId]: run.id }));
    const api = window.ctxDesktop;
    if (!api) return;
    void api.listRunEvents(runId).then((records) => {
      setSideTimeline((current) => appendRunEventRecords(current, records));
    }).catch((error) => setNotice(errorMessage(error)));
  }, [agentRuns]);

  const createHandoffTask = useCallback(async (agentId: string, note: string, runtimeTarget: RuntimeTarget) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "handoff-task");
    setNotice(null);
    setHandoffTransfer({
      taskId,
      phase: "preparing",
      message: "Preparing the handoff…",
      startedAt: Date.now(),
    });
    try {
      const created = await api.createHandoffTask({
        taskId,
        agentId,
        note,
        runtimeTarget,
      });
      let refreshError: unknown = null;
      try {
        await refreshWorkspace();
      } catch (error) {
        refreshError = error;
      }
      setTasks((current) => current.some((task) => task.id === created.id)
        ? current.map((task) => task.id === created.id ? created : task)
        : [...current, created]);
      setHandoffTransfer(null);
      setSelectedTaskId(created.id);
      if (refreshError) setNotice("Handoff created, but the task list could not refresh. Reopen the project to see the new task.");
    } catch (error) {
      const message = errorMessage(error);
      setHandoffTransfer((current) => ({
        taskId,
        phase: "failed",
        message: current?.taskId === taskId ? message : `Handoff stopped: ${message}`,
        startedAt: current?.taskId === taskId ? current.startedAt : Date.now(),
        ...(current?.taskId === taskId
          ? { previousPhase: current.phase !== "failed" && current.phase !== "completed" ? current.phase : current.previousPhase }
          : {}),
      }));
      // A failure can happen after the successor task was created. Refreshing
      // here makes that partial result visible so the user will not blindly
      // start a duplicate handoff.
      await refreshWorkspace().catch(() => undefined);
    } finally {
      endTaskAction(taskId, "handoff-task");
    }
  }, [beginTaskAction, endTaskAction, refreshWorkspace, selectedTask]);

  const sendSideChatToMain = useCallback(async (runId: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    const run = sideRuns.find((item) => item.id === runId && item.taskId === taskId);
    if (!run) {
      setNotice("That side chat is no longer available.");
      return;
    }
    const summaryEvent = [...sideTimeline].reverse().find((item) => item.kind === "run"
      && item.event.runId === runId
      && (item.event.kind === "side-chat-summary" || item.event.kind === "side-review-report"));
    const storedSummary = summaryEvent?.kind === "run"
      ? summaryEvent.event.kind === "side-chat-summary"
        ? summaryEvent.event.summary.trim()
        : summaryEvent.event.kind === "side-review-report"
          ? summaryEvent.event.report.trim()
          : ""
      : "";
    const drawerSelectionOpen = sideChatByTask[taskId] === runId;
    let optimisticMessageId: string | null = null;
    beginTaskAction(taskId, "send-side-chat");
    // A successful forward completes the side chat; close the drawer when the
    // forwarded run is the one sitting in it.
    if (drawerSelectionOpen) {
      setSideChatByTask((current) => ({ ...current, [taskId]: null }));
    }
    setSideChatTransfer({ taskId, phase: "summarizing" });
    try {
      await yieldForPaint();
      const summary = storedSummary || await api.finishSideChat(runId);
      const message = sideChatForwardMessage(run.agent.name, summary);
      optimisticMessageId = `local-${++timelineIdRef.current}`;
      setTaskTimeline((current) => appendLocalMessage(current, taskId, message, optimisticMessageId!));
      setSideChatTransfer({ taskId, phase: "sending" });
      await yieldForPaint();
      await api.sendTaskFollowup({
        taskId,
        message,
      });
      setSideChatTransfer(null);
      setNotice(null);
    } catch (error) {
      if (optimisticMessageId) {
        const failedMessageId = optimisticMessageId;
        setTaskTimeline((current) => current.filter((item) => item.id !== failedMessageId));
      }
      if (drawerSelectionOpen) {
        setSideChatByTask((current) => ({ ...current, [taskId]: runId }));
      }
      setSideChatTransfer(null);
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "send-side-chat");
    }
  }, [beginTaskAction, endTaskAction, sideChatByTask, sideRuns, selectedTask, sideTimeline]);

  const retryRun = useCallback(async (runId: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "retry-run");
    setNotice(null);
    try {
      await api.retryAgentRun(runId);
      await Promise.all([refreshWorkspace(), loadTaskOrchestration(taskId)]);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "retry-run");
    }
  }, [beginTaskAction, endTaskAction, loadTaskOrchestration, refreshWorkspace, selectedTask]);

  const stopRun = useCallback(async (runId: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "stop-run");
    setNotice(null);
    try {
      await api.stopAgentRun(runId);
      await Promise.all([refreshWorkspace(), loadTaskOrchestration(taskId)]);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "stop-run");
    }
  }, [beginTaskAction, endTaskAction, loadTaskOrchestration, refreshWorkspace, selectedTask]);

  // Card follow-up: talk to the direct @ conversation, never the owner.
  const sendDirectCardFollowup = useCallback(async (runId: string, message: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    setNotice(null);
    try {
      await api.sendTaskFollowup({ taskId: selectedTask.id, message, runId });
    } catch (error) {
      setNotice(errorMessage(error));
      throw error;
    }
  }, [selectedTask]);

  // Forward direct @ reply: advisory followup into the main thread, speaking to the owner.
  const sendDirectForwardToOwner = useCallback(async (runId: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const run = directRuns.find((item) => item.id === runId);
    if (!run) return;
    const cardTimeline = memberTimeline.filter((item) => item.kind === "run" && item.event.runId === runId);
    const reply = extractDirectLastReply(cardTimeline);
    if (!reply) return;
    const message = directForwardMessage(run.agent.name, reply);
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "send-direct-forward");
    setNotice(null);
    let optimisticId: string | null = null;
    try {
      optimisticId = `local-${++timelineIdRef.current}`;
      setTaskTimeline((current) => appendLocalMessage(current, taskId, message, optimisticId!));
      await api.sendTaskFollowup({
        taskId,
        message,
      });
    } catch (error) {
      if (optimisticId) {
        const failedId = optimisticId;
        setTaskTimeline((current) => current.filter((item) => item.id !== failedId));
      }
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "send-direct-forward");
    }
  }, [beginTaskAction, directRuns, endTaskAction, memberTimeline, selectedTask]);

  const abortToolCall = useCallback(async (input: AbortToolCallInput) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      await api.abortToolCall(input);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const respondPermission = useCallback(async (
    event: Extract<TaskRunEvent, { kind: "permission" }>,
    reply: "once" | "reject",
  ) => {
    const api = window.ctxDesktop;
    if (!api) return;
    if (!event.runId) {
      setNotice("Permission request is missing its Agent Run identity.");
      return;
    }
    const taskId = event.taskId;
    const action = event.request.requestId;
    beginTaskAction(taskId, action);
    try {
      await api.respondTaskPermission({
        taskId,
        runId: event.runId,
        sessionId: event.request.sessionId,
        requestId: event.request.requestId,
        reply,
      });
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, action);
    }
  }, [beginTaskAction, endTaskAction, refreshWorkspace]);

  const verifyImpact = useCallback(async (claimId: string) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || memberLive) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, claimId);
    try {
      setDeliveryReview(await api.verifyImpactedClaim({ taskId, claimId }));
      await refreshWorkspace();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, claimId);
    }
  }, [beginTaskAction, endTaskAction, memberLive, refreshWorkspace, selectedTask]);

  const requestClaimUpdate = useCallback(async (impact: DeliveryImpactCard) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || !canResolveDelivery || selectedTaskBusy) return;
    const feedback = impactedClaimFeedback(impact);
    const taskTitle = selectedTask.title;
    await sendDeliveryFeedback(selectedTask.id, feedback, {
      taskTitle,
      noticeText: taskTitle
        ? `Claim update request sent to ${taskTitle}.`
        : "Claim update request sent to the main Agent.",
    });
  }, [canResolveDelivery, selectedTask, selectedTaskBusy, sendDeliveryFeedback]);

  const finishTask = useCallback(async (options?: { skipCheck?: boolean; skipMerge?: boolean }) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || memberLive) return;
    const taskId = selectedTask.id;
    const taskTitle = selectedTask.title;
    setDeliverySkippingCheck(options?.skipCheck === true);
    beginTaskAction(taskId, "finish-task");
    try {
      await api.acceptDelivery(taskId, options);
      await refreshWorkspace();
    } catch (error) {
      const detail = errorMessage(error);
      // When the worktree changed after the last review (e.g. user rebased
      // master), automatically re-run the delivery review so the user can
      // simply click Accept again without hitting a dead end.
      const worktreeChanged = /Worktree changed after the last delivery review/i.test(detail);
      const review = worktreeChanged
        ? await api.runDeliveryReview(taskId).catch(() => null)
            ?? await api.getLatestDeliveryReview(taskId).catch(() => null)
        : await api.getLatestDeliveryReview(taskId).catch(() => null);
      if (review) setDeliveryReview(review);
      await refreshWorkspace();
      const message = worktreeChanged && review
        ? "Worktree changed since last review — review refreshed, you can accept again."
        : detail;
      if (selectedTaskIdRef.current === taskId) {
        setNotice(message);
      } else {
        setNotice(null);
        setAcceptanceFailure(acceptanceFailureNotice({
          taskId,
          taskTitle,
          errorText: message,
          review,
        }));
      }
    } finally {
      setDeliverySkippingCheck(false);
      setLiveDeliveryChecks((current) => {
        if (!current[taskId]) return current;
        const next = { ...current };
        delete next[taskId];
        return next;
      });
      endTaskAction(taskId, "finish-task");
    }
  }, [beginTaskAction, endTaskAction, memberLive, refreshWorkspace, selectedTask]);

  const stopDeliveryCheck = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    try {
      await api.stopDeliveryCheck(selectedTask.id);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, [selectedTask]);

  const openTaskFromNotice = useCallback((taskId: string, options?: { openAgentPanel?: boolean }) => {
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task) {
      setNotice("That task is no longer available.");
      return;
    }
    setQuestionNotice((current) => current?.taskId === taskId ? null : current);
    setAcceptanceFailure((current) => current?.taskId === taskId ? null : current);
    // Reminders and question toasts should land on the conversation. Only the
    // acceptance-failure toast opens Agent controls, where the check UI lives.
    if (selectedTaskId === task.id) {
      if (options?.openAgentPanel) setAgentPanelOpen(true);
      return;
    }
    if (options?.openAgentPanel) openAgentPanelAfterSelectRef.current = task.id;
    selectTask(task);
  }, [selectedTaskId, selectTask, tasks]);

  const openAcceptanceFailureTask = useCallback(() => {
    const failed = acceptanceFailure;
    if (!failed) return;
    setAcceptanceFailure(null);
    openTaskFromNotice(failed.taskId, { openAgentPanel: true });
  }, [acceptanceFailure, openTaskFromNotice]);

  const openProjectContext = useCallback((repoId: string) => {
    if (activeRepoId === repoId) {
      setFloorOpen(false);
      setContextPanelOpen(true);
      return;
    }
    openContextAfterSelectRef.current = repoId;
    selectProject(repoId);
  }, [activeRepoId, selectProject]);

  const sendAcceptanceFailureFeedback = useCallback(() => {
    const failed = acceptanceFailure;
    if (!failed) return;
    void sendDeliveryFeedback(failed.taskId, failed.feedback, failed.taskTitle).finally(() => {
      setAcceptanceFailure((current) => current?.taskId === failed.taskId ? null : current);
    });
  }, [acceptanceFailure, sendDeliveryFeedback]);

  const abandonTask = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    const taskId = selectedTask.id;
    beginTaskAction(taskId, "abandon-task");
    setNotice(null);
    try {
      await api.abandonTask(taskId);
      await Promise.all([refreshWorkspace(), loadTaskOrchestration(taskId)]);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "abandon-task");
    }
  }, [beginTaskAction, endTaskAction, loadTaskOrchestration, refreshWorkspace, selectedTask]);

  const deleteTask = useCallback(async (taskId?: string) => {
    const api = window.ctxDesktop;
    const id = taskId ?? selectedTask?.id;
    if (!api || !id) return;
    beginTaskAction(id, "delete-task");
    setNotice(null);
    try {
      await api.deleteTask(id);
      if (selectedTaskId === id) {
        setSelectedTaskId(null);
      }
      const draftKey = composerDraftKey(activeRepoId, id);
      if (draftKey) {
        composerDraftsRef.current.delete(draftKey);
      }
      await refreshWorkspace();
      setFloorNowMs(Date.now());
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(id, "delete-task");
    }
  }, [activeRepoId, beginTaskAction, endTaskAction, refreshWorkspace, selectedTask, selectedTaskId]);

  const deleteSelectedTask = useCallback(() => {
    void deleteTask();
  }, [deleteTask]);

  const toggleTaskPin = useCallback(async (task: TaskRecord) => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const updated = await api.setTaskPinned({ taskId: task.id, pinned: !task.pinnedAt });
      setTasks((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void Promise.all([inspectRuntime(), refreshWorkspace(), loadAppInfo(), loadAppSettings(), loadPhoneBridge()]);
  }, [inspectRuntime, loadAppInfo, loadAppSettings, loadPhoneBridge, refreshWorkspace]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onPhoneBridgeEvent(setPhoneBridge);
  }, []);

  useEffect(() => () => {
    disposeComposerDrafts(composerDraftsRef.current, releasePreviewUrl);
    for (const attachment of composerImageAttachmentsRef.current) releasePreviewUrl(attachment.previewUrl);
  }, []);

  useEffect(() => {
    const preventWindowFileOpen = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", preventWindowFileOpen);
    window.addEventListener("drop", preventWindowFileOpen);
    return () => {
      window.removeEventListener("dragover", preventWindowFileOpen);
      window.removeEventListener("drop", preventWindowFileOpen);
    };
  }, []);

  useLayoutEffect(() => {
    const nextKey = composerDraftKey(activeRepoId, floorOpen && activeRepoId ? deskTaskId(activeRepoId) : composerTask?.id ?? null);
    const previousKey = composerSessionKeyRef.current;
    if (previousKey === nextKey) return;
    const restored = switchComposerDraft({
      drafts: composerDraftsRef.current,
      fromKey: previousKey,
      toKey: nextKey,
      current: {
        value: composerValueRef.current,
        imageAttachments: composerImageAttachmentsRef.current,
        fileAttachments: composerFileAttachmentsRef.current,
      },
      releasePreviewUrl,
    });
    setComposerValue(restored.value);
    setComposerImageAttachments(restored.imageAttachments);
    setComposerFileAttachments(restored.fileAttachments);
    // Mention chips are per-composer-session, not drafted: a new conversation starts clean.
    setComposerMentions([]);
    composerSessionKeyRef.current = nextKey;
  }, [activeRepoId, composerTask?.id, floorOpen]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId || runtime.status !== "ready") {
      setModelCatalog(null);
      setModelCatalogState("idle");
      return;
    }
    let cancelled = false;
    setModelCatalogState("loading");
    void api.listRuntimeModels({ repoId: activeRepoId, target: effectiveRuntimeTarget }).then((catalog) => {
      if (cancelled) return;
      setModelCatalog(catalog);
      setModelCatalogState("ready");
    }).catch(() => {
      if (cancelled) return;
      setModelCatalog(null);
      setModelCatalogState("error");
    });
    return () => { cancelled = true; };
  }, [activeRepoId, effectiveRuntimeTarget.profileId, effectiveRuntimeTarget.runtimeId, runtime.status]);

  useEffect(() => {
    if (activeRepoId) void refreshProjectById(activeRepoId);
  }, [activeRepoId, refreshProjectById]);

  useEffect(() => {
    if (!activeRepoId || selectedTaskId) return;
    const prefs = loadProjectComposerPrefs(activeRepoId);
    setSelectedAccessMode(prefs.accessMode);
    setNewTaskRuntimeOverride(prefs.runtimeOverride);
    setSelectedRuntimeTarget(prefs.runtimeTarget);
  }, [activeRepoId, selectedTaskId]);

  useEffect(() => {
    if (!activeRepoId) return;
    const prefs = loadProjectDeskPrefs(activeRepoId);
    setDeskRuntimeOverride(prefs.runtimeOverride);
    setDeskRuntimeTarget(prefs.runtimeTarget);
  }, [activeRepoId]);

  useEffect(() => {
    if (!activeRepoId) {
      setProjectContext(null);
      return;
    }
    void loadProjectContext(activeRepoId);
  }, [activeRepoId, loadProjectContext]);

  useEffect(() => {
    const preserveMemoryRequest = selectedTaskId === null && memoryTargetRepoRef.current === activeRepoId;
    if (preserveMemoryRequest) {
      memoryTargetRepoRef.current = null;
    } else {
      memoryRequestRef.current += 1;
      setMemoryStage("idle");
      setSourceInventory(null);
      setMemoryInterview(null);
    }
    setCandidates([]);
    setDeliveryReview(null);
    setAgentRuns([]);
    setAssignments([]);
    setSideTimeline([]);
    setMemberTimeline([]);
    const openAgentPanel = Boolean(selectedTaskId && openAgentPanelAfterSelectRef.current === selectedTaskId);
    openAgentPanelAfterSelectRef.current = null;
    setAgentPanelOpen(openAgentPanel);
    setFocusedAgentRunId(null);
    const openContextPanel = Boolean(activeRepoId && openContextAfterSelectRef.current === activeRepoId);
    openContextAfterSelectRef.current = null;
    setContextPanelOpen(openContextPanel);
    setWorktreePanelOpen(false);
    if (!activeRepoId) {
      setTerminalOpen(false);
      setFileTreeOpen(false);
      setChangesReviewOpen(false);
    }
    taskOrchestrationRequestRef.current += 1;
    if (selectedTaskId) {
      void loadCandidates(selectedTaskId);
      const task = tasksRef.current.find((item) => item.id === selectedTaskId);
      const started = task ? hasTaskStarted(task) : false;
      if (!started) {
        setTaskRunsLoading(false);
        // An unstarted task with a handoff source only loads the handoff artifact, never runs.
        if (task?.handedOffFromTaskId) {
          const api = window.ctxDesktop;
          const currentRequestId = taskOrchestrationRequestRef.current;
          if (api) {
            void api.getTaskHandoff(selectedTaskId).then((handoff) => {
              if (currentRequestId === taskOrchestrationRequestRef.current && selectedTaskIdRef.current === selectedTaskId) {
                setTaskHandoff(handoff);
              }
            }).catch(() => undefined);
          }
        } else {
          setTaskHandoff(null);
        }
      } else {
        void loadTaskOrchestration(selectedTaskId);
      }
    } else {
      setTaskRunsLoading(false);
      setTaskHandoff(null);
    }
  }, [activeRepoId, loadCandidates, loadTaskOrchestration, selectedTaskId]);

  useEffect(() => {
    stickToBottomRef.current = true;
    const scroller = scrollRef.current;
    if (scroller) requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }, [activeRepoId, selectedTaskId]);

  useEffect(() => {
    if (!selectedTaskId) return;
    setQuestionNotice((current) => current?.taskId === selectedTaskId ? null : current);
    setAcceptanceFailure((current) => current?.taskId === selectedTaskId ? null : current);
  }, [selectedTaskId]);

  useEffect(() => {
    if (!floorOpen || !deskPanelOpen) return;
    // The desk scroller mounts alongside the floor; pin it to the bottom
    // when the floor, activity record, or project changes.
    deskStickToBottomRef.current = true;
    const scroller = deskThreadRef.current;
    if (scroller) requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }, [floorOpen, deskId, deskPanelOpen]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || deliveryReview?.taskId === selectedTask.id || memberLive) return;
    const status = selectedTask.status;
    if (status !== "delivery_review" && status !== "accepted") return;
    let cancelled = false;
    // Load the stored review instead of re-running the (possibly slow) check on every open.
    // Accepted tasks keep their final review (with the last acceptance check result) for reference.
    // Only delivery_review tasks without any stored review (legacy) fall back to a fresh run.
    void api.getLatestDeliveryReview(selectedTask.id).then((stored) => {
      if (cancelled) return;
      if (stored || status === "accepted") {
        setDeliveryReview(stored);
        return;
      }
      return api.runDeliveryReview(selectedTask.id).then((review) => {
        if (!cancelled) setDeliveryReview(review);
      });
    }).catch((error) => {
      if (cancelled) return;
      const message = errorMessage(error);
      // Squad work can look like delivery_review while the leader is parked.
      // Don't toast a gate the user did not ask to cross.
      if (/not idle|assigned squad member|delivery inspection is not available/i.test(message)) return;
      setNotice(message);
    });
    return () => { cancelled = true; };
  }, [deliveryReview?.taskId, memberLive, selectedTask?.id, selectedTask?.status]);

  const runHydration = useMemo(() => createRunHydration(), []);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || agentRuns.length === 0) {
      setTaskHistoryLoading(false);
      return;
    }
    const runsToHydrate = agentRuns.filter((run) => run.taskId === selectedTask.id);
    if (runsToHydrate.length === 0) return;
    const mainRuns = runsToHydrate.filter((run) => run.lane !== "side" && run.lane !== "member" && run.lane !== "direct" && run.lane !== "pair");
    const sideHydrate = runsToHydrate.filter((run) => run.lane === "side");
    const memberHydrate = runsToHydrate.filter((run) => run.lane === "member" || run.lane === "direct" || run.lane === "pair");
    for (const run of sideHydrate) sideRunIdsRef.current.add(run.id);
    for (const run of memberHydrate) {
      if (run.lane === "direct") directRunIdsRef.current.add(run.id);
      else if (run.lane === "pair") pairRunIdsRef.current.add(run.id);
      else memberRunIdsRef.current.add(run.id);
    }
    // Only runs whose history is not in the timeline yet: a workspace update on a
    // task with many runs must not re-read every run's events.
    const claim = runHydration.claim(selectedTask.id, runsToHydrate);
    const pending = claim.runs;
    if (pending.length === 0) {
      setTaskHistoryLoading(false);
      return;
    }
    const pendingIds = new Set(pending.map((run) => run.id));
    const onlyPending = (runs: typeof runsToHydrate) => runs.filter((run) => pendingIds.has(run.id));
    let cancelled = false;
    setTaskHistoryLoading(true);
    void Promise.all([
      Promise.all(onlyPending(mainRuns).map(async (run) => api.listRunEvents(run.id))),
      Promise.all(onlyPending(sideHydrate).map(async (run) => api.listRunEvents(run.id))),
      Promise.all(onlyPending(memberHydrate).map(async (run) => api.listRunEvents(run.id))),
    ]).then(([mainEvents, sideEvents, memberEvents]) => {
      if (cancelled) {
        // Superseded while the histories were in flight: their results are dropped,
        // so give the reservation back and let the next update fetch them again.
        claim.release();
        return;
      }
      setTaskTimeline((current) => appendRunEventRecords(current, mainEvents.flat()));
      setSideTimeline((current) => appendRunEventRecords(current, sideEvents.flat()));
      setMemberTimeline((current) => appendRunEventRecords(current, memberEvents.flat()));
    }).catch((error) => {
      // A failed fetch stays unhydrated so the next workspace update retries it.
      claim.release();
      if (!cancelled) setNotice(errorMessage(error));
    }).finally(() => {
      if (!cancelled) setTaskHistoryLoading(false);
    });
    return () => { cancelled = true; };
  }, [selectedTask?.id, selectedRunIds]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onDeliveryCheckEvent((event) => {
      if (event.kind === "started") {
        setLiveDeliveryChecks((current) => ({
          ...current,
          [event.taskId]: { taskId: event.taskId, command: event.command, timeoutMs: event.timeoutMs, output: "", startedAt: Date.now() },
        }));
        return;
      }
      setLiveDeliveryChecks((current) => {
        const previous = current[event.taskId];
        const next = {
          taskId: event.taskId,
          command: previous?.command ?? "",
          timeoutMs: previous?.timeoutMs ?? 0,
          output: `${previous?.output ?? ""}${event.text}`.slice(-40_000),
          startedAt: previous?.startedAt ?? Date.now(),
        };
        return { ...current, [event.taskId]: next };
      });
    });
  }, []);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onTaskEvent((event) => {
      if (event.lane === "side" && event.runId) sideRunIdsRef.current.add(event.runId);
      if (event.lane === "member" && event.runId) memberRunIdsRef.current.add(event.runId);
      if (event.lane === "direct" && event.runId) directRunIdsRef.current.add(event.runId);
      if (event.lane === "pair" && event.runId) directRunIdsRef.current.add(event.runId);
      const isSideEvent = event.lane === "side" || Boolean(event.runId && sideRunIdsRef.current.has(event.runId));
      const isMemberEvent = event.lane === "member" || Boolean(event.runId && memberRunIdsRef.current.has(event.runId));
      // Direct cards share the member timeline bucket; each card filters by runId.
      const isDirectEvent = event.lane === "direct" || event.lane === "pair" || Boolean(event.runId && directRunIdsRef.current.has(event.runId));
      const isLeaderEvent = !isSideEvent && !isMemberEvent && !isDirectEvent;
      const append = () => {
        const appendTo = isSideEvent ? setSideTimeline : isMemberEvent || isDirectEvent ? setMemberTimeline : setTaskTimeline;
        appendTo((current) => appendRunEvent(
          current,
          event,
          `run-${++timelineIdRef.current}`,
          event.occurredAt,
        ));
      };
      // Side-chat streaming is advisory UI. Keep it at transition priority so
      // typing, closing, and sending remain responsive under a dense event flow.
      if (isSideEvent || isMemberEvent || isDirectEvent) startTransition(append);
      else append();
      if (isLeaderEvent && event.kind === "status") {
        setTasks((current) => current.map((task) => {
          if (task.id !== event.taskId) return task;
          if ((task.status === "accepted" || task.status === "abandoned") && event.status !== "accepted" && event.status !== "abandoned") return task;
          return {
            ...task,
            status: event.status,
            issue: event.status === "needs_attention" || event.status === "abandoned"
              ? event.message
              : event.status === "running" || event.status === "checking"
                ? null
                : task.issue,
            updatedAt: new Date().toISOString(),
          };
        }));
      }
      if (isLeaderEvent && event.kind === "task-renamed") {
        setTasks((current) => current.map((task) => task.id === event.taskId
          ? {
              ...task,
              title: event.title,
              ...(event.label !== undefined ? { label: event.label } : {}),
              updatedAt: new Date().toISOString(),
            }
          : task));
      }
      if (isLeaderEvent && event.kind === "task-deleted") {
        setTasks((current) => current.filter((task) => task.id !== event.taskId));
        setSelectedTaskId((current) => current === event.taskId ? null : current);
      }
      if (isLeaderEvent && event.kind === "permission") {
        setTasks((current) => current.map((task) => task.id === event.taskId && task.status !== "accepted" && task.status !== "abandoned"
          ? { ...task, status: "needs_permission", updatedAt: new Date().toISOString() }
          : task));
      }
      if (isLeaderEvent && event.kind === "permission-replied") {
        setTasks((current) => current.map((task) => task.id === event.taskId && task.status !== "accepted" && task.status !== "abandoned"
          ? { ...task, status: "running", issue: null, updatedAt: new Date().toISOString() }
          : task));
      }
      if (isLeaderEvent && event.kind === "question") {
        const preview = taskQuestionText(event.request) || "Waiting for an answer";
        setTasks((current) => current.map((task) => task.id === event.taskId && task.status !== "accepted" && task.status !== "abandoned"
          ? { ...task, status: "needs_input", issue: preview, updatedAt: new Date().toISOString() }
          : task));
        if (selectedTaskIdRef.current !== event.taskId && !isDeskTaskId(event.taskId)) {
          const task = tasksRef.current.find((candidate) => candidate.id === event.taskId);
          setQuestionNotice({
            taskId: event.taskId,
            taskTitle: task?.title ?? "Task",
            preview,
          });
        }
      }
      if (isLeaderEvent && event.kind === "question-replied") {
        setQuestionNotice((current) => current?.taskId === event.taskId ? null : current);
        setTasks((current) => current.map((task) => task.id === event.taskId && task.status !== "accepted" && task.status !== "abandoned"
          ? { ...task, status: "running", issue: null, updatedAt: new Date().toISOString() }
          : task));
      }
      if (isLeaderEvent && event.kind === "delivery-review") {
        setDeliveryReview(event.review);
        setTasks((current) => current.map((task) => task.id === event.taskId && task.status !== "accepted" && task.status !== "abandoned" ? {
          ...task,
          status: "delivery_review",
          issue: event.review.acceptBlockers.length > 0 ? event.review.acceptBlockers.join(" ") : null,
          updatedAt: event.review.updatedAt,
        } : task));
      }
      // Desk events are leader events too: status notices from Manager tool
      // calls (e.g. set_supervisor_mode) change project/task state that only a
      // workspace read surfaces in the sidebar and floor toggles.
      if (event.taskId === selectedTaskIdRef.current) {
        if ((event.kind === "tool" && (event.status === "completed" || event.status === "error")) || event.kind === "status" || event.kind === "delivery-review") {
          setDiffRefreshSeq((seq) => seq + 1);
        }
      }
      if (isLeaderEvent && ["status", "task-renamed", "task-deleted", "permission", "permission-replied", "question", "question-replied", "delivery-review", "error"].includes(event.kind)) {
        void refreshWorkspace();
      }
    });
  }, [refreshWorkspace]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onWorkflowEvent((event) => {
      if (event.kind === "handoff-progress") {
        setHandoffTransfer((current) => {
          if (current?.taskId !== event.taskId) return current;
          return {
            ...current,
            phase: event.phase,
            message: event.message,
            ...(event.phase === "failed" && current.phase !== "failed" ? { previousPhase: current.phase } : {}),
          };
        });
        return;
      }
      if (event.kind === "agent-run") {
        if (event.agentRun.lane === "side") sideRunIdsRef.current.add(event.agentRun.id);
        if (event.agentRun.lane === "member") memberRunIdsRef.current.add(event.agentRun.id);
        if (event.agentRun.lane === "direct") directRunIdsRef.current.add(event.agentRun.id);
        if (event.agentRun.lane === "pair") pairRunIdsRef.current.add(event.agentRun.id);
        if (event.taskId === selectedTaskId) {
          setAgentRuns((current) => upsertAgentRun(current, event.agentRun));
          setDiffRefreshSeq((seq) => seq + 1);
          if (event.agentRun.lane === "side"
            && startingSideChat?.taskId === event.taskId
            && hiddenSideChatLaunchTaskRef.current !== event.taskId) {
            setSideChatByTask((current) => ({ ...current, [event.taskId]: event.agentRun.id }));
          }
        }
        if (isDeskTaskId(event.taskId)) {
          setDeskRuns((current) => upsertAgentRun(current, event.agentRun));
          return;
        }
        if (floorOpenRef.current && event.agentRun.lane === "main") {
          setFloorRuns((current) => upsertFloorRun(current, event.agentRun));
        }
        // Side runs never own task status. Updating their local run record is
        // sufficient and avoids reloading every project, task, Agent, and flow.
        if (event.agentRun.lane === "side" || event.agentRun.lane === "member" || event.agentRun.lane === "direct" || event.agentRun.lane === "pair") return;
      }
      if (event.kind === "handoff" && event.taskId === selectedTaskId) setTaskHandoff(event.handoff);
      if (event.kind === "squad-assignment" && event.taskId === selectedTaskId) {
        setAssignments((current) => {
          const next = current.filter((item) => item.id !== event.assignment.id);
          next.push(event.assignment);
          return next.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
        });
        return;
      }
      void refreshWorkspace();
    });
  }, [refreshWorkspace, selectedTaskId, startingSideChat?.taskId]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    const apply = (snapshot: LiveSessionSnapshot) => {
      if (snapshot.revision <= liveSessionsRevisionRef.current) return;
      liveSessionsRevisionRef.current = snapshot.revision;
      setLiveSessions(snapshot.sessions);
    };
    const unsubscribe = api.onLiveSessions(apply);
    void api.listLiveSessions().then(apply).catch(() => undefined);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!floorOpen) return;
    setFloorNowMs(Date.now());
    const timer = window.setInterval(() => setFloorNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [floorOpen]);

  useEffect(() => {
    if (!floorOpen || !activeRepoId) {
      setFloorRuns([]);
      return;
    }
    const api = window.ctxDesktop;
    if (!api) return;
    let cancelled = false;
    void api.listTaskFloorRuns(activeRepoId).then((listed) => {
      if (cancelled) return;
      setFloorRuns((current) => mergeFloorAgentRuns(current, listed));
    }).catch((error) => {
      if (!cancelled) setNotice(errorMessage(error));
    });
    return () => {
      cancelled = true;
    };
  }, [activeRepoId, floorOpen]);

  useEffect(() => {
    if (!floorOpen || !activeRepoId) {
      setDeskRuns([]);
      setDeskRunsLoading(false);
      return;
    }
    const api = window.ctxDesktop;
    if (!api) return;
    const expectedDeskId = deskTaskId(activeRepoId);
    setDeskRuns((current) => current.filter((run) => run.taskId === expectedDeskId));
    let cancelled = false;
    setDeskRunsLoading(true);
    void api.listTaskAgentRuns(expectedDeskId).then((listed) => {
      if (cancelled) return;
      setDeskRuns((current) => listed.reduce((runs, run) => upsertAgentRun(runs, run), current.filter((run) => run.taskId === expectedDeskId)));
    }).catch((error) => {
      if (!cancelled) setNotice(errorMessage(error));
    }).finally(() => {
      if (!cancelled) setDeskRunsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [activeRepoId, floorOpen]);

  const deskRunIds = deskRuns.map((run) => run.id).join("\0");
  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api || !floorOpen || !deskId || deskRuns.length === 0) {
      setDeskHistoryLoading(false);
      return;
    }
    let cancelled = false;
    setDeskHistoryLoading(true);
    void Promise.all(deskRuns.map(async (run) => api.listRunEvents(run.id))).then((events) => {
      if (!cancelled) setTaskTimeline((current) => appendRunEventRecords(current, events.flat()));
    }).catch((error) => {
      if (!cancelled) setNotice(errorMessage(error));
    }).finally(() => {
      if (!cancelled) setDeskHistoryLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [deskId, deskRunIds, floorOpen]);

  useEffect(() => {
    const question = currentMemoryQuestion(memoryInterview);
    if (!kickoffVoiceEnabled || memoryStage !== "asking" || !question) return;
    if (spokenKickoffQuestionRef.current === question.id) return;
    spokenKickoffQuestionRef.current = question.id;
    speakKickoffQuestion(question.question);
  }, [kickoffVoiceEnabled, memoryInterview, memoryStage, speakKickoffQuestion]);

  useEffect(() => {
    const question = currentMemoryQuestion(memoryInterview);
    if (memoryStage !== "asking" || !question) return;
    requestAnimationFrame(() => {
      scrollRef.current?.querySelector(`[data-kickoff-question="${question.id}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [memoryInterview, memoryStage]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (stickToBottomRef.current) {
      stickToBottomRef.current = false;
      requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
      return;
    }
    const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distanceFromBottom < 180) requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" }));
  }, [selectedTimeline.length, selectedTimelineTail, memoryStage, memoryInterview?.turns.length, candidates, deliveryReview, sideChatTransfer?.phase, handoffTransfer?.phase]);

  useEffect(() => {
    const scroller = deskThreadRef.current;
    if (!scroller) return;
    if (deskStickToBottomRef.current) {
      deskStickToBottomRef.current = false;
      requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
      return;
    }
    const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distanceFromBottom < 180) requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" }));
  }, [floorDeskTimelineLength, floorDeskTimelineTail]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey)
        && !event.altKey
        && !event.shiftKey
        && (event.code === "Backquote" || event.key === "`")
      ) {
        event.preventDefault();
        if (activeRepoId) setTerminalOpen((open) => !open);
        return;
      }
      if (event.target instanceof Element && event.target.closest(".xterm")) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setTaskSearchOpen((current) => !current);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        startInboxTask();
      }
      if (event.key === "Escape") setTaskSearchOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeRepoId, startInboxTask]);

  const composerMode = getComposerMode(activeProject, composerTask, memoryStage, floorOpen);
  const currentQuestion = currentMemoryQuestion(memoryInterview);
  // @ mention candidates: active roster minus the owner, only on an existing task conversation.
  const composerMentionCandidates = useMemo(() => {
    if ((composerMode !== "follow-up" && composerMode !== "restart") || !selectedTask || sideChatActive) return undefined;
    const ownerId = composerOwner?.type === "agent"
      ? composerOwner.id
      : composerOwner?.type === "squad"
        ? squads.find((squad) => squad.id === composerOwner.id)?.leaderAgentId ?? null
        : null;
    return agents.filter((agent) => agent.status === "active" && agent.id !== ownerId);
  }, [composerMode, selectedTask, sideChatActive, composerOwner, squads, agents]);

  const submitComposer = () => {
    if (composerMode === "desk") void sendDeskMessage();
    if (composerMode === "new-task") void createTask();
    if (composerMode === "memory-answer") void submitMemoryAnswer(composerValue);
    if (composerMode === "follow-up" || composerMode === "restart") void sendFollowup();
  };

  const skipMemoryQuestion = useCallback(() => { void submitMemoryAnswer(""); }, [submitMemoryAnswer]);
  const startSelectedTask = useCallback(() => {
    if (!selectedTask) return;
    // Parked todo attachments live on the task record in main; runTask delivers them as source initial.
    void startTask(selectedTask);
  }, [selectedTask, startTask]);
  const handleMoveFloorTask = useCallback(async (task: TaskRecord, targetSectionId: FloorSectionId) => {
    const source = floorSectionId(task.status);
    if (!canMoveTaskToSection(task, targetSectionId)) return;
    if (source === "todo" && targetSectionId === "running") {
      await startTask(task);
    } else if (targetSectionId === "abandoned") {
      const api = window.ctxDesktop;
      if (!api) return;
      beginTaskAction(task.id, "abandon-task");
      setNotice(null);
      try {
        await api.abandonTask(task.id);
        await Promise.all([refreshWorkspace(), loadTaskOrchestration(task.id)]);
      } catch (error) {
        setNotice(errorMessage(error));
      } finally {
        endTaskAction(task.id, "abandon-task");
      }
    } else if (source === "delivery" && targetSectionId === "completed") {
      const api = window.ctxDesktop;
      if (!api) return;
      beginTaskAction(task.id, "finish-task");
      try {
        await api.acceptDelivery(task.id);
        await refreshWorkspace();
      } catch (error) {
        setNotice(errorMessage(error));
      } finally {
        endTaskAction(task.id, "finish-task");
      }
    }
  }, [beginTaskAction, endTaskAction, loadTaskOrchestration, refreshWorkspace, startTask]);
  const openAgentDetails = useCallback((runId?: string | null) => {
    setFocusedAgentRunId(runId ?? null);
    setAgentPanelOpen(true);
  }, []);
  const handleAgentPanelOpenChange = useCallback((open: boolean) => {
    setAgentPanelOpen(open);
    if (!open) setFocusedAgentRunId(null);
    if (open) {
      setContextPanelOpen(false);
      setWorktreePanelOpen(false);
    }
  }, []);
  const openRunInThread = useCallback((runId: string) => {
    setAgentPanelOpen(false);
    setFocusedAgentRunId(null);
    requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const target = Array.from(scroller.querySelectorAll<HTMLElement>("[data-run-id]"))
        .find((element) => element.dataset.runId === runId);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
      else scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    });
  }, []);
  const selectLinkedTask = useCallback((taskId: string) => {
    const linked = tasks.find((task) => task.id === taskId);
    if (linked) selectTask(linked);
  }, [selectTask, tasks]);
  const acceptSelectedTask = useCallback(() => { void finishTask(); }, [finishTask]);
  const skipSelectedTaskCheck = useCallback(() => { void finishTask({ skipCheck: true }); }, [finishTask]);
  const acceptSelectedTaskWithoutMerge = useCallback(() => {
    void finishTask({ skipMerge: true, skipCheck: true });
  }, [finishTask]);
  const sendSelectedTaskDeliveryFeedback = useCallback((message: string) => {
    if (selectedTask) void sendDeliveryFeedback(selectedTask.id, message);
  }, [selectedTask, sendDeliveryFeedback]);
  const openWorktreeReview = useCallback(() => {
    setChangesReviewOpen(true);
  }, []);
  const openProjectReview = useCallback((repoId: string) => {
    if (activeRepoId !== repoId || selectedTask?.repoId !== repoId) {
      setActiveRepoId(repoId);
      setSelectedTaskId(null);
      window.localStorage.setItem(LAST_PROJECT_KEY, repoId);
    }
    setContextPanelOpen(false);
    setFloorOpen(false);
    setDeskPanelOpen(false);
    setWorktreePanelOpen(false);
    setAgentPanelOpen(false);
    setFileTreeOpen(true);
  }, [activeRepoId, selectedTask?.repoId]);

  const composerDisabled = composerMode === "disabled"
    || Boolean(composerTask && editingInitialMessageTaskId === composerTask.id)
    || !effectiveRuntimeReady
    || (!floorOpen && sideChatActive)
    || Boolean(activeProject && !floorOpen && !composerTask && !(pendingPrimaryTask ? primaryCheckoutReady : activeProject.canCreateTask));

  // Single source of truth for which composer pickers (and the runtime Model
  // select) are locked. Replaces the previously scattered access/agent/runtime
  // disabled booleans computed inline at each call site.
  const composerAvailability = resolveComposerAvailability({
    taskStatus: composerTask?.status ?? null,
    selectedTaskBusy: floorOpen ? false : selectedTaskBusy,
    deskLive: floorOpen && deskWorking,
    modelState: modelCatalogState,
    memoryLocked: memoryStage !== "idle",
    composerLocked: composerDisabled,
  });

  return (
    <div className={`desktop-shell${sidebarCollapsed ? " sidebar-hidden" : ""}`}>
      <button
        className="icon-button sidebar-toggle global-sidebar-toggle"
        type="button"
        onClick={() => setSidebarCollapsed((current) => !current)}
        aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
        aria-expanded={!sidebarCollapsed}
      >
        <PanelLeft size={16} />
      </button>
      <Sidebar
        projects={projects}
        tasks={tasks}
        activeRepoId={activeRepoId}
        selectedTaskId={selectedTaskId}
        runtime={runtime}
        appVersion={appVersion}
        appCommit={appCommit}
        appSettings={appSettings}
        phoneBridge={phoneBridge}
        agents={agents}
        defaultAgentId={agentPreferences?.defaultAgentId ?? null}
        squads={squads}
        defaultOwner={agentPreferences?.defaultOwner ?? null}
        collapsed={sidebarCollapsed}
        onNewProject={openNewProjectDialog}
        onOpenProject={chooseProject}
        onSelectProject={(repoId) => void selectProject(repoId)}
        onRevealProject={(repoId) => void revealProject(repoId)}
        onRemoveProject={(repoId) => void removeProject(repoId)}
        onReorderProjects={(repoIds) => void reorderProjects(repoIds)}
        onUpdateAcceptCheck={updateAcceptCheck}
        onUpdateAppSettings={updateAppSettings}
        onUpdatePhoneBridge={updatePhoneBridge}
        onStartPhoneTunnel={startPhoneTunnel}
        onStopPhoneTunnel={stopPhoneTunnel}
        onNewPrimaryTask={startPrimaryTask}
        onSelectTask={selectTask}
        onToggleTaskPin={(task) => void toggleTaskPin(task)}
        onDeleteTask={(task) => void deleteTask(task.id)}
        onOpenTaskSearch={openTaskSearch}
        onOpenContext={openContext}
        onInspectRuntime={inspectRuntime}
        onSetDefaultAgent={setDefaultAgent}
        onSetDefaultOwner={setDefaultOwner}
        onManageAgents={openAgentManager}
        onManageWorktrees={openWorktreeManager}
        onOpenTaskFromNotice={openTaskFromNotice}
        onOpenProjectContext={openProjectContext}
        onOpenProjectReview={openProjectReview}
        usage={usageSnapshot}
        usageLoading={usageLoading}
        onOpenUsage={inspectUsage}
        onRefreshUsage={refreshUsage}
        onConnectUsage={(providerId, secret) => void connectUsage(providerId, secret)}
      />

      <main className="main-surface">
        <header className="main-titlebar">
          <span className="sidebar-toggle-slot" aria-hidden="true" />
          {floorOpen && activeProject ? (
            <div className="main-titlebar-task">
              <span className="main-titlebar-task-icon" aria-hidden="true">
                {isInboxProject(activeProject) ? <Inbox size={16} /> : <Folder size={16} />}
              </span>
              <span className="main-titlebar-title">{activeProject.name}</span>
              {floorHeadline ? (
                <span className="main-titlebar-subtitle">· {floorHeadline}</span>
              ) : null}
            </div>
          ) : selectedTask ? (
            <TaskTitleMenu
              key={selectedTask.id}
              title={selectedTask.title}
              icon={activeProject && isInboxProject(activeProject) ? <Inbox size={16} /> : <Folder size={16} />}
              locked={selectedTask.status === "accepted" || selectedTask.status === "abandoned"}
              canDelete={selectedTask.status === "ready_to_run" && selectedTask.agentSnapshot === null}
              onCommit={renameTask}
              onDelete={() => void deleteTask()}
            />
          ) : (
            <div className="main-titlebar-task is-placeholder">
              <span className="main-titlebar-task-icon" aria-hidden="true">
                {activeProject && isInboxProject(activeProject) ? <Inbox size={16} /> : <Folder size={16} />}
              </span>
              <span className="main-titlebar-title is-placeholder">{pendingPrimaryTask && activeProject ? "New task in project" : "New task"}</span>
            </div>
          )}
          <div className="main-titlebar-actions">
            {selectedTask && !floorOpen ? (
              <AgentControlPanel
                task={selectedTask}
                agent={taskAgent}
                squadName={selectedTask.squadSnapshot?.name ?? null}
                agents={agents}
                runs={agentRuns}
                liveSessions={liveSessions}
                deliveryReview={deliveryReview?.taskId === selectedTask.id ? deliveryReview : null}
                liveDeliveryCheck={liveDeliveryChecks[selectedTask.id] ?? null}
                deliveryCheckTimeoutMs={activeProject?.acceptCheckTimeoutMs ?? 120_000}
                busy={selectedTaskBusy}
                deliveryAccepting={deliveryAccepting}
                deliverySkippingCheck={deliverySkippingCheck}
                handoffProgress={handoffTransfer?.taskId === selectedTask.id ? handoffTransfer : null}
                canResolveDelivery={canResolveDelivery}
                runtimeInventory={runtime.inspection}
                open={agentPanelOpen}
                focusedRunId={focusedAgentRunId}
                onOpenChange={handleAgentPanelOpenChange}
                onStartSideChat={startSideChat}
                onStartPairWatch={startPairWatch}
                onCreateHandoffTask={createHandoffTask}
                onOpenSideChat={openSideChat}
                sideChatSnippets={sideChatSnippets}
                onSendSideChatToMain={sendSideChatToMain}
                onOpenRun={openRunInThread}
                onSelectLinkedTask={selectLinkedTask}
                onRetry={retryRun}
                onStop={stopRun}
                onDelete={deleteSelectedTask}
                onAbandon={abandonTask}
                onVerifyImpact={verifyImpact}
                onRequestClaimUpdate={requestClaimUpdate}
                onFinish={acceptSelectedTask}
                onSkipCheck={skipSelectedTaskCheck}
                onAcceptWithoutMerge={acceptSelectedTaskWithoutMerge}
                onSendDeliveryFeedback={sendSelectedTaskDeliveryFeedback}
                onStopDeliveryCheck={() => void stopDeliveryCheck()}
              />
            ) : null}
            {activeProject ? (
              <button
                className={`workspace-tool${floorOpen ? " is-active" : ""}`}
                type="button"
                aria-pressed={floorOpen}
                aria-label="Floor"
                title="Floor"
                onClick={() => {
                  setFloorOpen((open) => {
                    const next = !open;
                    if (next) {
                      setAgentPanelOpen(false);
                      setFloorNowMs(Date.now());
                    }
                    return next;
                  });
                }}
              >
                <LayoutGrid size={16} />
              </button>
            ) : null}
            {activeProject ? (
              <>
                <button
                  className={`workspace-tool${terminalOpen ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={terminalOpen}
                  aria-label="Terminal"
                  title="Terminal (⌘` / Ctrl+`)"
                  onClick={() => setTerminalOpen((open) => !open)}
                >
                  <PanelBottom size={16} />
                </button>
                <button
                  className={`workspace-tool${fileTreeOpen ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={fileTreeOpen}
                  aria-label="File tree"
                  title="File tree"
                  onClick={() => {
                    setChangesReviewOpen(false);
                    setFileTreeOpen((open) => !open);
                  }}
                >
                  <PanelRight size={16} />
                </button>
              </>
            ) : null}
          </div>
        </header>

        {activeProject ? (
          <ContextWorkspace
            showTrigger={false}
            open={contextPanelOpen}
            onOpenChange={(open) => {
              setContextPanelOpen(open);
              if (open) {
                setAgentPanelOpen(false);
                setWorktreePanelOpen(false);
              }
            }}
            snapshot={projectContext}
            loading={contextLoading}
            busy={busyAction !== null}
            projectName={activeProject.name}
            needsAttention={activeProject.ctxStatus === "needs_attention"}
            onReload={() => { void loadProjectContext(activeProject.repoId); }}
            onSave={saveProjectClaim}
            onDelete={deleteProjectClaim}
            onVerify={verifyProjectClaim}
          />
        ) : null}

        <div className="workspace-body">
        <div className="workspace-main">
        {!activeProject ? (
          <div className="main-scroll" ref={scrollRef}>
            <EmptyProject
              onNew={() => void openNewProjectDialog()}
              onOpen={() => void chooseProject()}
              busy={busyAction === "choose-project" || busyAction === "create-project"}
            />
          </div>
        ) : floorOpen ? (
          <div className="floor-workspace">
              <TaskFloor
                tasks={projectTasks}
                runs={floorRuns}
                agents={agents}
                squads={squads}
                liveSessions={liveSessions}
                selectedTaskId={selectedTaskId}
                nowMs={floorNowMs}
                onSelectTask={selectTask}
                onMoveTask={handleMoveFloorTask}
                onNewTask={startProjectTask}
                onFloorClick={() => {
                  setDeskPanelOpen(false);
                }}
              />
          </div>
        ) : (
          <div className="main-scroll" ref={scrollRef}>
          {selectedTask ? (
            <TaskThread
              key={selectedTask.id}
              task={selectedTask}
              projectKickoff={false}
              timeline={selectedTimeline}
              historyLoading={taskRunsLoading || taskHistoryLoading}
              optimisticInitialAttachments={optimisticInitial?.taskId === selectedTask.id ? optimisticInitial.attachments : EMPTY_IMAGE_ATTACHMENTS}
              sideChatTransfer={sideChatTransfer?.taskId === selectedTask.id ? sideChatTransfer : null}
              handoffTransfer={handoffTransfer?.taskId === selectedTask.id ? handoffTransfer : null}
              handoff={taskHandoff}
              sourceInventory={sourceInventory}
              memoryInterview={memoryInterview}
              memoryStage={memoryStage}
              kickoffVoiceEnabled={kickoffVoiceEnabled}
              speechPlaybackStatus={speechPlaybackStatus}
              candidates={candidates}
              repliedPermissionIds={repliedPermissionIds}
              repliedQuestionIds={repliedQuestionIds}
              busyAction={mainThreadBusyAction}
              canStartTask={canStartTask}
              agentName={currentAgent?.name ?? "Agent"}
              agent={currentAgent}
              agents={agents}
              agentColor={selectedTask.squadSnapshot && currentAgent?.color ? currentAgent.color : null}
              agentRuns={mainRuns}
              memberRuns={memberRuns}
              memberTimeline={memberTimeline}
              directRuns={directRuns}
              pairRuns={pairRuns}
              onDirectFollowup={sendDirectCardFollowup}
              onSendDirectToOwner={sendDirectForwardToOwner}
              assignments={assignments}
              liveSessions={liveSessions}
              onStopMember={stopRun}
              onStartInterview={startMemoryInterview}
              onSkipQuestion={skipMemoryQuestion}
              onFinishInterview={finishMemoryInterview}
              onToggleKickoffVoice={toggleKickoffVoice}
              onCandidateDecision={decideCandidate}
              onStartTask={startSelectedTask}
              onPermission={respondPermission}
              onQuestion={respondQuestion}
              onQuoteMessage={quoteMessage}
              onOpenAgentDetails={openAgentDetails}
              onDeleteTask={canDeleteTask(selectedTask) ? deleteSelectedTask : undefined}
              onUpdateSchedule={canDeleteTask(selectedTask) ? updateSelectedTaskSchedule : undefined}
              onEditInitialMessage={canDeleteTask(selectedTask) ? editSelectedTaskInitialMessage : undefined}
              onEditingInitialMessageChange={handleEditingInitialMessageChange}
              sideChatForwards={sideChatForwards}
              onOpenSideChatRun={openSideChat}
              onAbortToolCall={abortToolCall}
            />
          ) : memoryStage !== "idle" ? (
            <TaskThread
              task={projectKickoffTask(activeProject, selectedAccessMode, selectedRuntimeTarget, selectedDraftAgent?.id ?? agentPreferences?.defaultAgentId ?? "agent_generalist")}
              projectKickoff
              timeline={[]}
              sideChatTransfer={null}
              handoffTransfer={null}
              handoff={null}
              sourceInventory={sourceInventory}
              memoryInterview={memoryInterview}
              memoryStage={memoryStage}
              kickoffVoiceEnabled={kickoffVoiceEnabled}
              speechPlaybackStatus={speechPlaybackStatus}
              candidates={candidates}
              repliedPermissionIds={new Set()}
              repliedQuestionIds={new Set()}
              busyAction={busyAction}
              canStartTask={false}
              agentName={selectedDraftAgent?.name ?? "Agent"}
              agent={selectedDraftAgent ?? null}
              agents={agents}
              agentRuns={[]}
              onStartInterview={() => void startMemoryInterview()}
              onSkipQuestion={() => void submitMemoryAnswer("")}
              onFinishInterview={() => void finishMemoryInterview()}
              onToggleKickoffVoice={toggleKickoffVoice}
              onCandidateDecision={(id, decision) => void decideCandidate(id, decision)}
              onStartTask={cancelMemoryLearning}
              onPermission={() => undefined}
              onQuestion={() => undefined}
              onQuoteMessage={quoteMessage}
              onOpenAgentDetails={() => undefined}
              sideChatForwards={[]}
              onOpenSideChatRun={() => undefined}
            />
          ) : (
            <ProjectHome
              project={activeProject}
              tasks={projectTasks}
              runtime={runtime}
              context={projectContext}
              kickoffDisabled={hasActiveRun}
              suppressDirtyWarning={pendingPrimaryTask}
              onStartKickoff={() => void beginMemoryLearning(activeProject)}
              onUsePrompt={(prompt) => setComposerValue(prompt)}
              onSelectTask={selectTask}
              onOpenContext={openContext}
              onCreateInitialCommit={() => void createInitialCommit()}
            />
          )}
          </div>
        )}

        <AcceptanceCheckDialog
          project={projects.find((project) => project.repoId === mergeSetupSettingsRepoId) ?? null}
          onClose={() => setMergeSetupSettingsRepoId(null)}
          onSave={updateAcceptCheck}
        />
        <div className="notification-center" aria-label="Notifications">
          {acceptanceFailure ? (
            <NotificationToast
              tone="danger"
              label={acceptanceFailure.headline}
              title={acceptanceFailure.taskTitle}
              message={acceptanceFailure.detail}
              onDismiss={() => setAcceptanceFailure(null)}
              actions={<>
                <button className="button-secondary" type="button" onClick={openAcceptanceFailureTask}>Open task</button>
                <button className="button-primary" type="button" disabled={taskBusyAction(taskBusyActions, acceptanceFailure.taskId) === "delivery-feedback"} onClick={sendAcceptanceFailureFeedback}>
                  <MessagesSquare size={13} />
                  Send to Agent
                </button>
              </>}
            />
          ) : questionNotice ? (
            <NotificationToast
              tone="info"
              icon="question"
              label="Agent question"
              title={questionNotice.taskTitle}
              message={questionNotice.preview}
              onDismiss={() => setQuestionNotice(null)}
              actions={<button className="button-primary" type="button" onClick={() => {
                const target = questionNotice;
                setQuestionNotice(null);
                openTaskFromNotice(target.taskId);
              }}>Open task</button>}
            />
          ) : notice ? (
            <NotificationToast message={notice} onDismiss={() => setNotice(null)} />
          ) : null}

          {mergeSetupProject ? (
            <AcceptanceMergeSetupNotice
              projectName={mergeSetupProject.name}
              onDismiss={() => setMergeSetupRepoIds((current) => current.filter((id) => id !== mergeSetupProject.repoId))}
              onConfigure={() => setMergeSetupSettingsRepoId(mergeSetupProject.repoId)}
            />
          ) : null}

          {verifyBlocker ? (
            <NotificationToast
              tone="warning"
              label="Review dependency first"
              message={`${verifyBlocker.claimId} depends on ${verifyBlocker.dependencyId}, which needs review first.`}
              onDismiss={() => setVerifyBlocker(null)}
              actions={<button
                className="button-primary"
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  const blocker = verifyBlocker;
                  setVerifyBlocker(null);
                  void verifyProjectClaim(blocker.dependencyId)
                    .then(() => setNotice(`Verified ${blocker.dependencyId}. You can now verify ${blocker.claimId}.`))
                    .catch(() => undefined);
                }}
              >
                Verify {verifyBlocker.dependencyId}
              </button>}
            />
          ) : null}
        </div>

        <div className="composer-dock">
          {floorOpen ? (
            <DeskComposer
              key={deskId}
              followups={activeProject ? {
                items: managerFollowups,
                tasks: projectTasks,
                status: entrustmentStatus,
                loading: followupsLoading,
                migrationNotice: activeProject.managerFollowupMigrationNotice,
                onUpdate: (input) => window.ctxDesktop!.updateManagerFollowup(input),
                onSelectTask: selectTask,
                onEntrust: sendManagerEntrustment,
                managerWorking: deskWorking,
                entrustDisabled: deskWorking || composerDisabled || deskRunsLoading || deskHistoryLoading || Boolean(deskId && taskBusyAction(taskBusyActions, deskId)),
              } : undefined}
              followupsOpen={deskPanel === "followups"}
              onToggleFollowups={() => setDeskPanel(deskPanel === "followups" ? null : "followups")}
              open={deskPanelOpen}
              onToggleOpen={setDeskPanelOpen}
              loading={deskRunsLoading || deskHistoryLoading}
              threadRef={deskThreadRef}
              timeline={deskTimeline}
              runs={deskRuns}
              agent={managerAgent}
              agentName={managerAgent?.name ?? "Manager"}
              agentColor={managerAgent?.color ?? null}
              busyAction={deskId ? taskBusyAction(taskBusyActions, deskId) : null}
              repliedPermissionIds={deskRepliedPermissionIds}
              repliedQuestionIds={deskRepliedQuestionIds}
              onPermission={respondPermission}
              onQuestion={respondQuestion}
              onQuoteMessage={quoteMessage}
              onOpenAgentDetails={openAgentDetails}
              onAbortToolCall={abortToolCall}
              newSessionArmed={deskNewSessionArmed}
              onNewSession={() => setDeskNewSessionArmed(true)}
              exchange={deskExchange}
              working={deskWorking}
              value={composerValue}
              disabled={composerDisabled || deskRunsLoading || deskHistoryLoading}
              busy={Boolean(deskId && taskBusyAction(taskBusyActions, deskId))}
              canStop={canStopDesk}
              voiceStatus={voiceInput.status}
              voiceElapsedSeconds={voiceInput.elapsedSeconds}
              voicePartial={voiceInput.partialText}
              voiceDisabled={composerDisabled || deskRunsLoading || deskHistoryLoading}
              imageAttachments={composerImageAttachments}
              fileAttachments={composerFileAttachments}
              attachmentsDisabled={composerMode === "memory-answer" || composerDisabled}
              queuedFollowups={deskQueuedFollowups}
              onSteerQueuedFollowup={(messageId) => void interruptQueuedFollowup(messageId)}
              onDiscardQueuedFollowup={(messageId) => void discardQueuedFollowup(messageId)}
              onEditQueuedFollowup={(messageId) => void editQueuedFollowup(messageId)}
              onChange={setComposerValue}
              onAddFiles={(files) => { void addComposerFiles(files); }}
              onRemoveImageAttachment={removeComposerImageAttachment}
              onRemoveFileAttachment={removeComposerFileAttachment}
              onSubmit={() => void sendDeskMessage()}
              onStop={() => void stopDesk()}
              runtimeInventory={runtime.inspection}
              runtimeTarget={effectiveRuntimeTarget}
              runtimeInherited={!deskRuntimeOverride}
              runtimeHandoffNotice={deskRuntimeHandoffNotice}
              modelCatalog={modelCatalog}
              runtimeDisabled={composerAvailability.runtimeLocked}
              runtimeModelState={modelCatalogState}
              onRuntimeTargetChange={(target) => void applyComposerPatch({ kind: "runtime", runtimeTarget: target })}
              onUseInheritedRuntime={() => void applyComposerPatch({ kind: "runtime-inherit" })}
              onVoiceSend={sendDeskVoiceMessage}
              onVoiceClick={() => { stopSpeechPlayback(); void voiceInput.toggle(); }}
            />
          ) : (
            <>
          {hiddenLiveSideRun && hiddenSideUi ? (
            <div className="side-chat-reopen">
              <button
                className="side-chat-reopen-copy"
                type="button"
                aria-label={`Reopen side chat with ${hiddenLiveSideRun.agent.name}`}
                onClick={() => openSideChat(hiddenLiveSideRun.id)}
              >
                <MessagesSquare size={15} />
                <span>
                  <strong>Side chat with {hiddenLiveSideRun.agent.name} is still open</strong>
                  <small>The main Agent waits until you finish or send it.</small>
                </span>
              </button>
              <div className="side-chat-reopen-actions">
                {hiddenSideUi.canEnd ? (
                  <button className="button-quiet is-danger" type="button" disabled={selectedTaskBusy} onClick={() => void stopRun(hiddenLiveSideRun.id)}>End chat</button>
                ) : null}
                {hiddenSideUi.canSendToMain ? (
                  <button className="button-primary" type="button" disabled={selectedTaskBusy || hiddenSideSendBusy} onClick={() => void sendSideChatToMain(hiddenLiveSideRun.id)}>
                    {hiddenSideSendBusy ? <LoaderCircle size={13} className="run-status-spin" /> : <ArrowRight size={13} />}
                    Send to main
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          <Composer
            projectName={activeProject?.name ?? null}
            branch={composerTask?.branchName ?? activeProject?.branch ?? null}
            commit={composerTask ? (composerTask.diffLedger?.tipHead ?? composerTask.baseHead ?? null) : (activeProject?.head ?? null)}
            initialDiffSummary={composerTask?.diffLedger && composerTask.worktreePath ? {
              repoId: composerTask.repoId,
              cwd: composerTask.worktreePath,
              changed: composerTask.diffLedger.changed,
              untracked: composerTask.diffLedger.untracked,
              additions: composerTask.diffLedger.additions,
              deletions: composerTask.diffLedger.deletions,
              dirty: composerTask.diffLedger.dirty ?? false,
              frozen: composerTask.status === "accepted" || composerTask.status === "abandoned",
              capturedAt: composerTask.diffLedger.capturedAt,
              baseHead: composerTask.diffLedger.baseHead,
              tipHead: composerTask.diffLedger.tipHead,
            } : null}
            diffRefreshKey={`${diffRefreshSeq}:${Boolean(selectedTaskBusy)}`}
            hasCommit={activeProject?.hasCommit}
            onOpenCommitHistory={() => setCommitHistoryOpen(true)}
            repoId={activeProject?.repoId ?? null}
            taskId={composerTask?.id ?? null}
            onOpenFileTree={openWorktreeReview}
            value={composerValue}
            placeholder={deliveryAccepting
              ? "Accepting delivery… You can chat again when it finishes"
              : sideChatActive
              ? "Finish or send the side chat before continuing with the main Agent"
              : composerPlaceholder(composerMode, currentQuestion, modelCatalogState, composerTask, runtime.inspection, latestMainRun, false)}
            disabled={composerDisabled || deliveryAccepting}
            busy={selectedTaskBusy}
            canStop={canStopTask}
            accessMode={composerTask?.accessMode ?? selectedAccessMode}
            availability={composerAvailability}
            agents={agents}
            agentId={(composerTask ? currentAgent : selectedDraftAgent)?.id ?? null}
            squads={squads}
            owner={composerOwner}
            onOwnerChange={(owner) => void applyComposerPatch({ kind: "owner", owner })}
            runtimeInventory={runtime.inspection}
            runtimeTarget={effectiveRuntimeTarget}
            runtimeInherited={composerTask ? composerTask.runtimeSelection.mode === "inherit" : !newTaskRuntimeOverride}
            modelCatalog={modelCatalog}
            runtimeModelState={modelCatalogState}
            runtimeSwitchHint={runtimeHandoffNotice
              ?? (composerTask?.conversation
                ? "After you switch, the next session will include a context brief from the previous conversation."
                : null)}
            runtimeHandoffNotice={runtimeHandoffNotice}
            voiceStatus={voiceInput.status}
            voiceElapsedSeconds={voiceInput.elapsedSeconds}
            voicePartial={voiceInput.partialText}
            voiceDisabled={composerDisabled || selectedTaskBusy}
            imageAttachments={composerImageAttachments}
            fileAttachments={composerFileAttachments}
            attachmentsDisabled={composerMode === "memory-answer" || composerDisabled || deliveryAccepting}
            queuedFollowups={composerMode === "follow-up" && !sideChatActive ? queuedFollowups : []}
            {...(composerMode === "follow-up" || composerMode === "restart" ? {
              scheduledFollowups: scheduledFollowupPreviews,
              onScheduleSend: (deliverAt: string) => void sendFollowup(deliverAt),
              onDiscardScheduledFollowup: (messageId: string) => void discardQueuedFollowup(messageId),
            } : {})}
            {...(composerMentionCandidates !== undefined ? {
              mentionCandidates: composerMentionCandidates,
              mentions: composerMentions,
              onMentionsChange: setComposerMentions,
            } : {})}
            onSteerQueuedFollowup={(messageId) => void interruptQueuedFollowup(messageId)}
            onDiscardQueuedFollowup={(messageId) => void discardQueuedFollowup(messageId)}
            onEditQueuedFollowup={(messageId) => void editQueuedFollowup(messageId)}
            onChange={setComposerValue}
            onAddFiles={(files) => { void addComposerFiles(files); }}
            onRemoveImageAttachment={removeComposerImageAttachment}
            onRemoveFileAttachment={removeComposerFileAttachment}
            onSubmit={submitComposer}
            onStop={() => void stopTask()}
            {...(composerMode === "new-task" ? { startNow: newTaskStartNow, onStartNowChange: setNewTaskStartNow } : {})}
            {...(composerMode === "new-task" ? {
              todoStartMode: newTaskTodoStartMode,
              onTodoStartModeChange: setNewTaskTodoStartMode,
              scheduledAt: newTaskScheduledAt,
              onScheduledAtChange: setNewTaskScheduledAt,
            } : {})}
            onAccessModeChange={(mode) => void applyComposerPatch({ kind: "access", accessMode: mode })}
            onAgentChange={setSelectedAgentId}
            onRuntimeTargetChange={(target) => void applyComposerPatch({ kind: "runtime", runtimeTarget: target })}
            onUseInheritedRuntime={() => void applyComposerPatch({ kind: "runtime-inherit" })}
            onVoiceClick={() => { stopSpeechPlayback(); void voiceInput.toggle(); }}
            showContext
          />
            </>
          )}
        </div>
        {activeProject ? (
          <ProjectTerminal
            open={terminalOpen}
            repoId={activeProject.repoId}
            taskId={selectedTask?.id ?? null}
            onClose={() => setTerminalOpen(false)}
          />
        ) : null}
        </div>
        {floorOpen ? null : selectedTask && startingSideChat?.taskId === selectedTask.id ? (
          <SideChatLaunchingDrawer
            agentName={startingSideChat.agentName}
            agent={agents.find((agent) => agent.id === startingSideChat.agentId) ?? null}
            message={startingSideChat.message}
            onClose={() => {
              hiddenSideChatLaunchTaskRef.current = selectedTask.id;
              setSideChatByTask((current) => ({ ...current, [selectedTask.id]: null }));
              setStartingSideChat(null);
            }}
          />
        ) : selectedTask && sideChatRun ? (
          <SideChatDrawer
            run={sideChatRun}
            live={hasLiveRun(liveSessions, sideChatRun.id)}
            agent={agents.find((agent) => agent.id === sideChatRun.agent.agentId) ?? null}
            timeline={selectedSideTimeline}
            busy={selectedTaskBusy}
            repliedPermissionIds={sideRepliedPermissionIds}
            repliedQuestionIds={sideRepliedQuestionIds}
            draft={sideChatDraftByTask[selectedTask.id] ?? ""}
            onDraftChange={(value) => setSideChatDraftByTask((current) => ({ ...current, [selectedTask.id]: value }))}
            onClose={() => {
              hiddenSideChatLaunchTaskRef.current = selectedTask.id;
              setSideChatByTask((current) => ({ ...current, [selectedTask.id]: null }));
            }}
            onFollowup={sendSideChatMessage}
            onSendToMain={() => { if (sideChatRun) void sendSideChatToMain(sideChatRun.id); }}
            onStop={() => void stopRun(sideChatRun.id)}
            onPermission={(event, reply) => void respondPermission(event, reply)}
            onQuestion={(event, answers, reject) => void respondQuestion(event, answers, reject)}
            onAbortToolCall={abortToolCall}
          />
        ) : null}
        {activeProject && fileTreeOpen ? (
          <FileTree
            repoId={activeProject.repoId}
            taskId={selectedTask?.id ?? null}
            projectName={activeProject.name}
          />
        ) : null}
        {activeProject && changesReviewOpen ? (
          <FileTree
            variant="review"
            repoId={activeProject.repoId}
            taskId={selectedTask?.id ?? null}
            projectName={activeProject.name}
            onClose={() => setChangesReviewOpen(false)}
          />
        ) : null}
        {activeProject && commitHistoryOpen ? (
          <CommitHistoryDialog
            repoId={activeProject.repoId}
            taskId={selectedTask?.id ?? null}
            projectName={activeProject.name}
            branch={composerTask?.branchName ?? activeProject.branch ?? null}
            onClose={() => setCommitHistoryOpen(false)}
          />
        ) : null}
        </div>
      </main>

      <WorktreeManager
        open={worktreePanelOpen}
        onOpenChange={setWorktreePanelOpen}
        projects={projects}
        activeRepoId={activeRepoId}
        appSettings={appSettings}
        onUpdateAppSettings={(settings) => void updateAppSettings(settings)}
      />

      <AgentManager
        open={agentManagerOpen}
        agents={agents}
        defaultAgentId={agentPreferences?.defaultAgentId ?? null}
        squads={squads}
        defaultOwner={agentPreferences?.defaultOwner ?? null}
        repoId={activeRepoId}
        runtimeInventory={runtime.inspection}
        onClose={() => setAgentManagerOpen(false)}
        onCreate={createAgent}
        onUpdate={updateAgent}
        onArchive={archiveAgent}
        onSetDefault={setDefaultAgent}
        onSetAvatar={setAgentAvatar}
        onClearAvatar={clearAgentAvatar}
        onCreateSquad={createSquad}
        onUpdateSquad={updateSquad}
        onArchiveSquad={archiveSquad}
        onSetDefaultOwner={setDefaultOwner}
      />

      <TaskSearchDialog
        open={taskSearchOpen}
        projects={projects}
        tasks={tasks}
        onSelectTask={selectTask}
        onClose={() => setTaskSearchOpen(false)}
      />

      <CreateProjectDialog
        open={createProjectOpen}
        defaultParentPath={defaultParentPath}
        onClose={() => setCreateProjectOpen(false)}
        onCreate={createProject}
        onChooseDirectory={chooseDirectoryForNewProject}
      />

      <GitInitConfirmDialog
        open={Boolean(gitInitTarget)}
        directoryPath={gitInitTarget}
        onClose={() => setGitInitTarget(null)}
        onConfirm={initGitAndOpen}
      />
    </div>
  );
}

function canComposePrimaryTask(project: SavedProject, tasks: TaskRecord[]): boolean {
  return project.hasCommit
    && project.ctxStatus !== "needs_attention"
    && !tasks.some((task) => task.repoId === project.repoId && taskOccupiesPrimaryCheckout(task));
}



function composerPrefsStorage(): ComposerPrefsStorage {
  return window.localStorage;
}

function loadProjectComposerPrefs(repoId: string | null | undefined): ProjectComposerPrefs {
  return readProjectComposerPrefs(composerPrefsStorage(), repoId);
}

function lastProjectComposerPrefs(): ProjectComposerPrefs {
  return readProjectComposerPrefs(composerPrefsStorage(), window.localStorage.getItem(LAST_PROJECT_KEY));
}

function persistProjectComposerPrefs(repoId: string | null | undefined, patch: Partial<ProjectComposerPrefs>): void {
  writeProjectComposerPrefs(composerPrefsStorage(), repoId, patch);
}

function loadProjectDeskPrefs(repoId: string | null | undefined): ProjectDeskPrefs {
  return readProjectDeskPrefs(composerPrefsStorage(), repoId);
}

function lastProjectDeskPrefs(): ProjectDeskPrefs {
  return readProjectDeskPrefs(composerPrefsStorage(), window.localStorage.getItem(LAST_PROJECT_KEY));
}

function persistProjectDeskPrefs(repoId: string | null | undefined, patch: Partial<ProjectDeskPrefs>): void {
  writeProjectDeskPrefs(composerPrefsStorage(), repoId, patch);
}

function clipboardImageName(file: File, index: number): string {
  const supplied = file.name.trim();
  if (supplied) return supplied.slice(0, 160);
  const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] ?? "png";
  const timestamp = new Date().toISOString().replaceAll(":", "-").replace(/\.\d{3}Z$/, "Z");
  return `Screenshot ${timestamp}${index > 0 ? ` ${index + 1}` : ""}.${extension}`;
}

function imageAttachmentInputs(attachments: ComposerImageAttachment[]): ImageAttachmentInput[] {
  return attachments.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
}

function imageAttachmentMetadata(attachments: ComposerImageAttachment[]): ImageAttachmentMetadata[] {
  return attachments.map(({ name, mimeType, data }) => ({ name, mimeType, size: data.byteLength }));
}

function yieldForPaint(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function upsertAgentRun(current: AgentRun[], incoming: AgentRun): AgentRun[] {
  const index = current.findIndex((run) => run.id === incoming.id);
  if (index < 0) return [...current, incoming];
  if (current[index]?.updatedAt === incoming.updatedAt) return current;
  return current.map((run, runIndex) => runIndex === index ? incoming : run);
}

function projectKickoffTask(project: SavedProject, accessMode: TaskAccessMode, runtimeTarget: RuntimeTarget, ownerAgentId: string): TaskRecord {
  const now = new Date().toISOString();
  return {
    id: `project_${project.repoId}`,
    repoId: project.repoId,
    title: `Project kickoff for ${project.name}`,
    checkCommand: "",
    runtimeTarget,
    runtimeSelection: { mode: "override", target: runtimeTarget },
    accessMode,
    ownerAgentId,
    agentSnapshot: null,
    status: "ready_to_run",
    ctxInit: project.ctxStatus === "uninitialized" ? "pending" : "not_needed",
    branchName: project.branch ?? "current",
    baseHead: project.head ?? "",
    worktreePath: project.repoRoot,
    placement: "primary",
    createdAt: now,
    updatedAt: now,
    issue: null,
  };
}

function joinVoiceTranscript(current: string, addition: string): string {
  const left = current.trimEnd();
  const text = addition.trim();
  if (!left) return text;
  if (!text) return left;
  const leftLatin = /[A-Za-z0-9]$/.test(left);
  const rightLatin = /^[A-Za-z0-9]/.test(text);
  return leftLatin || rightLatin ? `${left} ${text}` : `${left}${text}`;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, "");
}
