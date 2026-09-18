import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactElement, Ref } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Ellipsis,
  Folder,
  Inbox,
  LayoutGrid,
  LoaderCircle,
  MessageCircleQuestion,
  MessagesSquare,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  Waypoints,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  AgentDefinition,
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
  TaskRunEvent,
  AbortToolCallInput,
  AppSettings,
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
  isAgentRunInProgress,
  isDeskTaskId,
  isInboxProject,
  taskOccupiesPrimaryCheckout,
  taskQuestionText,
  taskRosterOwner,
} from "../../shared/ipc.js";
import { Composer } from "./components/Composer.js";
import { ContextWorkspace } from "./components/ContextWorkspace.js";
import { FileTree } from "./components/FileTree.js";
import { ProjectTerminal } from "./components/ProjectTerminal.js";
import { WorktreeManager } from "./components/WorktreeManager.js";
import { ImagePreview } from "./components/ImagePreview.js";
import {
  AnalysisMessage,
  CandidateCard,
  friendlyErrorMessage,
  HandoffProgress,
  type HandoffProgressState,
  isTransportFailure,
  HandoffSummary,
  isAnalysisMessage,
  MarkdownMessage,
  ReconnectNotice,
  TaskStartNotice,
  isReconnectStatus,
  shouldShowReconnectNotice,
  isVisibleRuntimeSwitchStatus,
  isCompletedRuntimeSwitchStatus,
  RuntimeSwitchNotice,
  PermissionPrompt,
  QuestionPrompt,
  SquadAssignmentResult,
  FollowupDelivered,
  ThreadMessage,
  ToolEvent,
  AgentSharedText,
  parseSquadAssignmentResult,
} from "./components/Conversation.js";
import { Sidebar } from "./components/Sidebar.js";
import { TaskSearchDialog } from "./components/TaskSearchDialog.js";
import { AgentManager } from "./components/AgentManager.js";
import { AcceptanceFailureToast } from "./components/AcceptanceFailureToast.js";
import { AgentControlPanel } from "./components/WorkflowRail.js";
import { SquadMemberCard } from "./components/SquadMemberCard.js";
import { SideChatDrawer, SideChatLaunchingDrawer } from "./components/SideChatDrawer.js";
import { TaskFloor } from "./components/TaskFloor.js";
import { DeskComposer } from "./components/DeskComposer.js";
import {
  AgentSharedImage,
  MessageAttachmentList,
  forgetAttachmentPreview,
  releasePreviewUrl,
  releaseRetainedPreviews,
  rememberAttachmentPreview,
  retainComposerPreviews,
} from "./components/thread-attachments.js";
import { sideChatUiState } from "./side-chat-state.js";
import { useVoiceInput } from "./hooks/useVoiceInput.js";
import { useSpeechPlayback, type SpeechPlaybackStatus } from "./hooks/useSpeechPlayback.js";
import { useDismissibleDetails } from "./hooks/useDismissibleDetails.js";
import {
  appendLocalMessage,
  appendRunEventRecords,
  appendRunEvent,
  buildMessageTimings,
  shouldShowAgentWorkingHint,
  splitsAssistantText,
  stripContinuityCandidates,
  type TaskTimelineItem,
} from "./task-timeline.js";
import { acceptanceFailureNotice, type AcceptanceFailureNotice } from "./delivery-check.js";
import { impactedClaimFeedback } from "./delivery-impact.js";
import { mergeSidebarProjects } from "./project-list.js";
import { countFloorTasks, formatFloorHeadline, mergeFloorAgentRuns, upsertFloorRun } from "./task-floor.js";
import { DESK_LOCAL_SESSION_KEY, groupDeskSessions, latestDeskExchange } from "./desk-sessions.js";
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
import ctxLogoUrl from "./assets/ctx-logo.png";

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

type MemoryStage = "idle" | "discovering" | "preview" | "planning" | "asking" | "thinking" | "synthesizing" | "candidates";

interface ComposerImageAttachment extends ImageAttachmentInput {
  id: string;
  previewUrl: string;
}

interface StartingSideChat {
  taskId: string;
  agentName: string;
  message: string;
}

type SideChatTransferPhase = "summarizing" | "sending";

interface SideChatTransfer {
  taskId: string;
  phase: SideChatTransferPhase;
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
const SIDE_CHAT_BUSY_ACTIONS = new Set(["side-chat", "side-chat-message", "send-side-chat"]);

/** Fixed wrapper the App uses to forward a side chat into the main conversation. */
function sideChatForwardMessage(agentName: string, summary: string): string {
  return `Side chat from ${agentName}:\n\n${summary}\n\nTreat this as advisory context and incorporate it where appropriate.`;
}

/** Best-effort attribution: does this main-thread user message match one of the
 * summaries the user forwarded from a side chat? */
function sideChatForwardTarget(
  text: string,
  forwards: ReadonlyArray<{ runId: string; agentName: string; summary: string }>,
): { runId: string; agentName: string } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  for (const entry of forwards) {
    if (!entry.agentName || !entry.summary.trim()) continue;
    if (sideChatForwardMessage(entry.agentName, entry.summary).trim() === trimmed) {
      return { runId: entry.runId, agentName: entry.agentName };
    }
  }
  return null;
}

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
  const [usageSnapshot, setUsageSnapshot] = useState<UsageSnapshot | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [squads, setSquads] = useState<AgentSquad[]>([]);
  const [agentPreferences, setAgentPreferences] = useState<AgentPreferences | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedOwner, setSelectedOwner] = useState<RosterOwner | null>(null);
  const [agentManagerOpen, setAgentManagerOpen] = useState(false);
  const [agentRuns, setAgentRuns] = useState<AgentRun[]>([]);
  const [liveSessions, setLiveSessions] = useState<LiveAgentSession[]>([]);
  const liveSessionsRevisionRef = useRef(-1);
  const [taskHandoff, setTaskHandoff] = useState<HandoffArtifact | null>(null);
  const [assignments, setAssignments] = useState<SquadAssignment[]>([]);
  const [handoffTransfer, setHandoffTransfer] = useState<HandoffTransfer | null>(null);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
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
  const [previewHost, setPreviewHost] = useState<HTMLElement | null>(null);
  const previewHostRef = useCallback((element: HTMLElement | null) => {
    setPreviewHost(element);
  }, []);
  const [floorOpen, setFloorOpen] = useState(false);
  const [deskPanelOpen, setDeskPanelOpen] = useState(false);
  // The selected Manager conversation: a run id, or null to follow the latest
  // run, or DESK_LOCAL_SESSION_KEY after New conversation. Only one desk
  // conversation is live at a time; the rest are parked and resumable.
  const [deskSessionKey, setDeskSessionKey] = useState<string | null>(null);
  const [deskRunsLoading, setDeskRunsLoading] = useState(false);
  const [floorNowMs, setFloorNowMs] = useState(() => Date.now());
  const [floorRuns, setFloorRuns] = useState<FloorRun[]>([]);
  const [deskRuns, setDeskRuns] = useState<AgentRun[]>([]);
  const [projectContext, setProjectContext] = useState<ProjectContextSnapshot | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [composerValue, setComposerValue] = useState("");
  const [composerImageAttachments, setComposerImageAttachments] = useState<ComposerImageAttachment[]>([]);
  const [composerFileAttachments, setComposerFileAttachments] = useState<ComposerFileAttachment[]>([]);
  const [optimisticInitial, setOptimisticInitial] = useState<{ taskId: string; attachments: ImageAttachmentMetadata[] } | null>(null);
  // New-task composer only: true starts immediately; false queues a todo. The
  // todo mode and local schedule are converted into the persisted task contract.
  const [newTaskStartNow, setNewTaskStartNow] = useState(true);
  const [newTaskTodoStartMode, setNewTaskTodoStartMode] = useState<TaskStartMode>("manual");
  const [newTaskScheduledAt, setNewTaskScheduledAt] = useState("");
  const [selectedAccessMode, setSelectedAccessMode] = useState<TaskAccessMode>(() => lastProjectComposerPrefs().accessMode);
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
  const inboxProject = projects.find((project) => isInboxProject(project)) ?? null;
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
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
  const contextReadOnly = Boolean(activeProject && tasks.some((task) => task.repoId === activeProject.repoId
    && ["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status)));
  const effectiveRuntimeReady = runtime.inspection?.runtimes.some((candidate) => candidate.id === effectiveRuntimeTarget.runtimeId && candidate.compatible) ?? false;
  const sideRuns = useMemo(() => agentRuns.filter((run) => run.lane === "side"), [agentRuns]);
  const memberRuns = useMemo(() => agentRuns.filter((run) => run.lane === "member"), [agentRuns]);
  const sideRunIdKey = sideRuns.map((run) => run.id).join("\0");
  const sideRunIds = useMemo(() => new Set(sideRuns.map((run) => run.id)), [sideRunIdKey]);
  const memberRunIds = useMemo(() => new Set(memberRuns.map((run) => run.id)), [memberRuns.map((run) => run.id).join("\0")]);
  const mainRunVersion = agentRuns
    .filter((run) => run.lane !== "side" && run.lane !== "member")
    .map((run) => `${run.id}:${run.updatedAt}`)
    .join("\0");
  const mainRuns = useMemo(() => agentRuns.filter((run) => run.lane !== "side" && run.lane !== "member"), [mainRunVersion]);
  const latestMainRun = mainRuns.at(-1) ?? null;
  const selectedTimeline = useMemo(() => selectedTask
    ? taskTimeline.filter((item) => item.taskId === selectedTask.id
      && !(item.kind === "run" && item.event.runId != null && (sideRunIds.has(item.event.runId) || memberRunIds.has(item.event.runId))))
    : [], [selectedTask, sideRunIds, memberRunIds, taskTimeline]);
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
  const queuedFollowups = useMemo(() => selectedTimeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "followup" && item.event.status === "queued" && item.event.source !== "initial"
      ? [{ messageId: item.event.messageId, message: item.event.message, attachments: item.event.attachments ?? [] }]
      : []
  )), [selectedTimeline]);
  const selectedRunIds = useMemo(() => agentRuns.map((run) => run.id).join("\0"), [agentRuns]);
  const canStartTask = selectedTask ? ["ready_to_run", "needs_attention"].includes(selectedTask.status) : false;
  const deskId = activeRepoId ? deskTaskId(activeRepoId) : null;
  const deskTimeline = useMemo(() => deskId
    ? taskTimeline.filter((item) => item.taskId === deskId)
    : [], [deskId, taskTimeline]);
  const floorDeskTimelineLength = floorOpen ? deskTimeline.length : 0;
  const floorDeskTimelineTail = floorOpen ? deskTimeline.at(-1) ?? null : null;
  const deskSessions = useMemo(() => groupDeskSessions(deskTimeline, deskRuns), [deskTimeline, deskRuns]);
  // The send target: the selected run, the latest run while no selection is
  // pinned, or no run at all for a freshly armed New conversation. The panel
  // and composer always speak to this one session.
  const deskTargetSessionKey = deskSessionKey ?? deskRuns.at(-1)?.id ?? DESK_LOCAL_SESSION_KEY;
  const deskTargetRunId = deskTargetSessionKey === DESK_LOCAL_SESSION_KEY ? null : deskTargetSessionKey;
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
  // Split the floor from the desk only when there is a desk thread to show;
  // collapsed by default — the desk is a strip above the composer until opened.
  const deskHasContent = floorOpen && (deskTimeline.length > 0 || deskLive || deskRunsLoading);
  const deskExchange = useMemo(() => latestDeskExchange(deskTimeline, deskRuns), [deskTimeline, deskRuns]);
  // "Manager is working" only while a turn is in flight or a desk message is
  // being sent — an idle live desk is waiting for the next message, not working.
  const deskWorking = Boolean(deskLiveRun && isAgentRunInProgress(deskLiveRun.status))
    || taskBusyAction(taskBusyActions, deskId) === "desk-send";
  const deskQueuedFollowups = useMemo(() => deskTimeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "followup" && item.event.status === "queued" && item.event.source !== "initial"
      ? [{ messageId: item.event.messageId, message: item.event.message, attachments: item.event.attachments ?? [] }]
      : []
  )), [deskTimeline]);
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
  const selectedTaskBusy = selectedTaskBusyAction !== null;
  const hiddenSideUi = hiddenLiveSideRun ? sideChatUiState(hiddenLiveSideRun.status, true) : null;
  const hiddenSideSendBusy = Boolean(selectedTask && selectedTaskBusyAction === "send-side-chat");
  const deliveryAccepting = selectedTaskBusyAction === "finish-task";
  const mainThreadBusyAction = selectedTaskBusyAction && SIDE_CHAT_BUSY_ACTIONS.has(selectedTaskBusyAction) ? null : selectedTaskBusyAction;
  const repliedPermissionIds = useMemo(() => new Set(
    [...selectedTimeline, ...memberTimeline]
      .flatMap((item) => item.kind === "run" && item.event.kind === "permission-replied" ? [item.event.requestId] : []),
  ), [selectedTimeline, memberTimeline]);
  const repliedQuestionIds = useMemo(() => new Set(
    [...selectedTimeline, ...memberTimeline].flatMap((item) => item.kind === "run" && item.event.kind === "question-replied" ? [item.event.requestId] : []),
  ), [selectedTimeline, memberTimeline]);

  activeRepoRef.current = activeRepoId;
  selectedTaskIdRef.current = selectedTaskId;
  tasksRef.current = tasks;
  floorOpenRef.current = floorOpen;
  composerValueRef.current = composerValue;
  composerImageAttachmentsRef.current = composerImageAttachments;
  composerFileAttachmentsRef.current = composerFileAttachments;

  const refreshWorkspace = useCallback(async () => {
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
      setAppSettings(saved);
      setNotice(saved.deleteWorktreeOnAccept
        ? "Worktrees will be removed when a delivery is accepted."
        : "Accepted task worktrees will be kept.");
    } catch (error) {
      setNotice(errorMessage(error));
    }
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

  const inspectUsage = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    const requestId = ++usageRequestRef.current;
    setUsageLoading(true);
    try {
      const snapshot = await api.inspectUsage({ includeExperimental: true });
      if (requestId === usageRequestRef.current) setUsageSnapshot(snapshot);
    } catch (error) {
      if (requestId === usageRequestRef.current) setNotice(errorMessage(error));
    } finally {
      if (requestId === usageRequestRef.current) setUsageLoading(false);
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
      if (!result.cancelled && result.project) {
        setActiveRepoId(result.project.repoId);
        setSelectedTaskId(null);
        setPendingPrimaryTask(false);
        setContextPanelOpen(false);
        window.localStorage.setItem(LAST_PROJECT_KEY, result.project.repoId);
        await refreshWorkspace();
        setActiveRepoId(result.project.repoId);
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshWorkspace]);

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

  const selectTask = useCallback((task: TaskRecord) => {
    setActiveRepoId(task.repoId);
    setSelectedTaskId(task.id);
    setPendingPrimaryTask(false);
    setContextPanelOpen(false);
    setFloorOpen(false);
    setDeskPanelOpen(false);
    setQuestionNotice((current) => current?.taskId === task.id ? null : current);
    window.localStorage.setItem(LAST_PROJECT_KEY, task.repoId);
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
    const { id, name, description, instructions, outputContract, icon, color, workspaceMode, accessCeiling, runtimeDefaults } = input;
    await api.updateAgent({ id, name, description, instructions, outputContract, icon, color, workspaceMode, accessCeiling, runtimeDefaults });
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
    setTaskHandoff(null);
    const [runs, handoff, nextAssignments] = await Promise.all([
      api.listTaskAgentRuns(taskId),
      api.getTaskHandoff(taskId),
      api.listTaskAssignments(taskId),
    ]);
    if (requestId !== taskOrchestrationRequestRef.current) return;
    setAgentRuns(runs);
    setTaskHandoff(handoff);
    setAssignments(nextAssignments);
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

  const sendFollowup = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || (!composerValue.trim() && composerImageAttachments.length === 0 && composerFileAttachments.length === 0)) return;
    if (!canSendFollowup) return;
    const pendingAttachments = composerImageAttachments;
    const pendingFiles = composerFileAttachments;
    const text = formatFileAttachmentsForMessage(composerValue, pendingFiles);
    const attachments = imageAttachmentInputs(pendingAttachments);
    const pendingMetadata = imageAttachmentMetadata(pendingAttachments);
    const localId = `local-${++timelineIdRef.current}`;
    setNotice(null);
    // Clear the composer and show the message immediately so sending does not wait on IPC.
    setComposerValue("");
    setComposerImageAttachments([]);
    setComposerFileAttachments([]);
    retainComposerPreviews(pendingAttachments);
    setTaskTimeline((current) => appendLocalMessage(current, selectedTask.id, text, localId, {
      ...(pendingMetadata.length ? { attachments: pendingMetadata } : {}),
    }));
    try {
      if (attachments.length > 0) await yieldForPaint();
      await api.sendTaskFollowup({ taskId: selectedTask.id, message: text, ...(attachments.length ? { attachments } : {}) });
      for (const attachment of pendingAttachments) releasePreviewUrl(attachment.previewUrl);
      await refreshWorkspace();
    } catch (error) {
      releaseRetainedPreviews(pendingAttachments);
      setTaskTimeline((current) => current.filter((item) => item.id !== localId));
      setNotice(errorMessage(error));
      setComposerValue((current) => current.trim() ? current : composerValue);
      setComposerImageAttachments((current) => [...pendingAttachments, ...current].slice(0, MAX_IMAGE_ATTACHMENTS));
      setComposerFileAttachments((current) => [...pendingFiles, ...current].slice(0, MAX_FILE_ATTACHMENTS));
    }
  }, [canSendFollowup, composerFileAttachments, composerImageAttachments, composerValue, refreshWorkspace, selectedTask]);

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
    setTaskTimeline((current) => appendLocalMessage(current, taskId, text, localId, {
      ...(pendingMetadata.length ? { attachments: pendingMetadata } : {}),
    }));
    setDeskPanelOpen(true);
    beginTaskAction(taskId, "desk-send");
    try {
      if (attachments.length > 0) await yieldForPaint();
      const run = await api.sendManagerDesk({
        repoId: activeRepoId,
        message: text,
        runtimeTarget: effectiveRuntimeTarget,
        ...(deskTargetRunId ? { runId: deskTargetRunId } : {}),
        ...(attachments.length ? { attachments } : {}),
      });
      setDeskRuns((current) => upsertAgentRun(current, run));
      // The real event stream owns the message from here: drop the optimistic
      // copy so it cannot resurface as a stale local message later.
      setTaskTimeline((current) => current.filter((item) => item.id !== localId));
      // A fresh conversation just became a real run: follow it from now on.
      if (!deskTargetRunId) {
        setDeskSessionKey(run.id);
      }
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
  }, [activeRepoId, beginTaskAction, composerFileAttachments, composerImageAttachments, composerValue, deskTargetRunId, effectiveRuntimeTarget, endTaskAction]);

  const newDeskConversation = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !activeRepoId) return;
    const taskId = deskTaskId(activeRepoId);
    beginTaskAction(taskId, "desk-release");
    setNotice(null);
    try {
      // Park the live conversation immediately; the next send creates a fresh run.
      const run = await api.releaseManagerDesk(activeRepoId);
      if (run) setDeskRuns((current) => upsertAgentRun(current, run));
      setDeskSessionKey(DESK_LOCAL_SESSION_KEY);
      // The armed empty state lives in the panel: reveal it so a collapsed
      // New conversation never feels like a no-op.
      setDeskPanelOpen(true);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      endTaskAction(taskId, "desk-release");
    }
  }, [activeRepoId, beginTaskAction, endTaskAction]);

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
        const taskId = task.id;
        beginTaskAction(taskId, "inherit-runtime");
        setNotice(null);
        try {
          const updated = await api.updateTaskRuntimeSelection({
            taskId,
            runtimeSelection: { mode: "inherit", target: null },
          });
          setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
          persistProjectComposerPrefs(updated.repoId, { runtimeOverride: false, runtimeTarget: selectedRuntimeTarget });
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
    setStartingSideChat({ taskId, agentName, message });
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

  const finishTask = useCallback(async (options?: { skipCheck?: boolean }) => {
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

  useEffect(() => {
    void Promise.all([inspectRuntime(), refreshWorkspace(), loadAppInfo(), loadAppSettings()]);
  }, [inspectRuntime, loadAppInfo, loadAppSettings, refreshWorkspace]);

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
    }
    if (selectedTaskId) {
      void loadCandidates(selectedTaskId);
      void loadTaskOrchestration(selectedTaskId).catch((error) => setNotice(errorMessage(error)));
    }
  }, [activeRepoId, loadCandidates, loadTaskOrchestration, selectedTaskId]);

  useEffect(() => {
    stickToBottomRef.current = true;
    const scroller = scrollRef.current;
    if (scroller) requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }, [activeRepoId, selectedTaskId]);

  useEffect(() => {
    if (!floorOpen || !deskPanelOpen) return;
    // The desk scroller mounts alongside the floor; pin it to the bottom
    // when the floor opens, the panel opens, the project desk changes, or
    // the user switches to another conversation.
    deskStickToBottomRef.current = true;
    const scroller = deskThreadRef.current;
    if (scroller) requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }, [floorOpen, deskId, deskPanelOpen, deskTargetSessionKey]);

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

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask || agentRuns.length === 0) return;
    const runsToHydrate = agentRuns.filter((run) => run.taskId === selectedTask.id);
    if (runsToHydrate.length === 0) return;
    let cancelled = false;
    const mainRuns = runsToHydrate.filter((run) => run.lane !== "side" && run.lane !== "member");
    const sideHydrate = runsToHydrate.filter((run) => run.lane === "side");
    const memberHydrate = runsToHydrate.filter((run) => run.lane === "member");
    for (const run of sideHydrate) sideRunIdsRef.current.add(run.id);
    for (const run of memberHydrate) memberRunIdsRef.current.add(run.id);
    void Promise.all([
      Promise.all(mainRuns.map(async (run) => api.listRunEvents(run.id))),
      Promise.all(sideHydrate.map(async (run) => api.listRunEvents(run.id))),
      Promise.all(memberHydrate.map(async (run) => api.listRunEvents(run.id))),
    ]).then(([mainEvents, sideEvents, memberEvents]) => {
      if (cancelled) return;
      setTaskTimeline((current) => appendRunEventRecords(current, mainEvents.flat()));
      setSideTimeline((current) => appendRunEventRecords(current, sideEvents.flat()));
      setMemberTimeline((current) => appendRunEventRecords(current, memberEvents.flat()));
    }).catch((error) => {
      if (!cancelled) setNotice(errorMessage(error));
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
      const isSideEvent = event.lane === "side" || Boolean(event.runId && sideRunIdsRef.current.has(event.runId));
      const isMemberEvent = event.lane === "member" || Boolean(event.runId && memberRunIdsRef.current.has(event.runId));
      const isLeaderEvent = !isSideEvent && !isMemberEvent;
      const append = () => {
        const appendTo = isSideEvent ? setSideTimeline : isMemberEvent ? setMemberTimeline : setTaskTimeline;
        appendTo((current) => appendRunEvent(
          current,
          event,
          `run-${++timelineIdRef.current}`,
          event.occurredAt,
        ));
      };
      // Side-chat streaming is advisory UI. Keep it at transition priority so
      // typing, closing, and sending remain responsive under a dense event flow.
      if (isSideEvent || isMemberEvent) startTransition(append);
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
      if (isLeaderEvent && !isDeskTaskId(event.taskId) && ["status", "task-renamed", "task-deleted", "permission", "permission-replied", "question", "question-replied", "delivery-review", "error"].includes(event.kind)) {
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
        if (event.taskId === selectedTaskId) {
          setAgentRuns((current) => upsertAgentRun(current, event.agentRun));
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
        if (event.agentRun.lane === "side" || event.agentRun.lane === "member") return;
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
    if (!api || !floorOpen || !deskId || deskRuns.length === 0) return;
    let cancelled = false;
    void Promise.all(deskRuns.map(async (run) => api.listRunEvents(run.id))).then((events) => {
      if (!cancelled) setTaskTimeline((current) => appendRunEventRecords(current, events.flat()));
    }).catch((error) => {
      if (!cancelled) setNotice(errorMessage(error));
    });
    return () => {
      cancelled = true;
    };
  }, [deskId, deskRunIds, floorOpen]);

  // The desk selection belongs to the open floor: switching projects or
  // closing the floor falls back to the default (latest run).
  useEffect(() => {
    setDeskSessionKey(null);
  }, [activeRepoId, floorOpen]);
  // A selected run that disappeared (never started, or removed) falls back to
  // the latest run instead of pointing the composer at a dead conversation.
  useEffect(() => {
    if (deskSessionKey === null || deskSessionKey === DESK_LOCAL_SESSION_KEY) return;
    if (!deskRuns.some((run) => run.id === deskSessionKey)) {
      setDeskSessionKey(null);
    }
  }, [deskRuns, deskSessionKey]);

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
  const openAgentDetails = useCallback((runId?: string | null) => {
    setFocusedAgentRunId(runId ?? null);
    setAgentPanelOpen(true);
  }, []);

  const composerDisabled = composerMode === "disabled"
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
        agents={agents}
        defaultAgentId={agentPreferences?.defaultAgentId ?? null}
        squads={squads}
        defaultOwner={agentPreferences?.defaultOwner ?? null}
        collapsed={sidebarCollapsed}
        onOpenProject={() => void chooseProject()}
        onSelectProject={(repoId) => void selectProject(repoId)}
        onRevealProject={(repoId) => void revealProject(repoId)}
        onRemoveProject={(repoId) => void removeProject(repoId)}
        onUpdateAcceptCheck={(repoId, acceptCheck, acceptCheckTimeoutMs) => void updateAcceptCheck(repoId, acceptCheck, acceptCheckTimeoutMs)}
        onNewPrimaryTask={startPrimaryTask}
        onSelectTask={selectTask}
        onOpenTaskSearch={() => setTaskSearchOpen(true)}
        onOpenContext={openContext}
        onInspectRuntime={() => void inspectRuntime()}
        onSetDefaultAgent={(agentId) => void setDefaultAgent(agentId)}
        onSetDefaultOwner={(owner) => void setDefaultOwner(owner)}
        onManageAgents={() => setAgentManagerOpen(true)}
        onManageWorktrees={() => {
          setContextPanelOpen(false);
          setAgentPanelOpen(false);
          setWorktreePanelOpen(true);
        }}
        onOpenTaskFromNotice={openTaskFromNotice}
        onOpenProjectContext={openProjectContext}
        usage={usageSnapshot}
        usageLoading={usageLoading}
        onOpenUsage={() => void inspectUsage()}
        onRefreshUsage={() => void inspectUsage()}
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
              <span className="main-titlebar-title">{floorHeadline}</span>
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
                onOpenChange={(open) => {
                  setAgentPanelOpen(open);
                  if (!open) setFocusedAgentRunId(null);
                  if (open) {
                    setContextPanelOpen(false);
                    setWorktreePanelOpen(false);
                  }
                }}
                onStartSideChat={(agentId, message, runtimeTarget) => void startSideChat(agentId, message, runtimeTarget)}
                onCreateHandoffTask={(agentId, note, runtimeTarget) => void createHandoffTask(agentId, note, runtimeTarget)}
                onOpenSideChat={openSideChat}
                sideChatSnippets={sideChatSnippets}
                onSendSideChatToMain={(runId) => void sendSideChatToMain(runId)}
                onOpenRun={(runId) => {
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
                }}
                onSelectLinkedTask={(taskId) => {
                  const linked = tasks.find((task) => task.id === taskId);
                  if (linked) selectTask(linked);
                }}
                onRetry={(runId) => void retryRun(runId)}
                onStop={(runId) => void stopRun(runId)}
                onDelete={() => void deleteTask()}
                onAbandon={() => void abandonTask()}
                onVerifyImpact={(claimId) => void verifyImpact(claimId)}
                onRequestClaimUpdate={(impact) => void requestClaimUpdate(impact)}
                onFinish={() => void finishTask()}
                onSkipCheck={() => void finishTask({ skipCheck: true })}
                onSendDeliveryFeedback={(message) => void sendDeliveryFeedback(selectedTask.id, message)}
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
                  onClick={() => setFileTreeOpen((open) => !open)}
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
            readOnly={contextReadOnly}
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
            <EmptyProject onOpen={() => void chooseProject()} busy={busyAction === "choose-project"} />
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
                onFloorClick={() => {
                  if (deskPanelOpen) setDeskPanelOpen(false);
                }}
              />
          </div>
        ) : (
          <div className="main-scroll" ref={scrollRef}>
          {selectedTask ? (
            <TaskThread
              task={selectedTask}
              projectKickoff={false}
              timeline={selectedTimeline}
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
              assignments={assignments}
              liveSessions={liveSessions}
              onStopMember={(runId) => void stopRun(runId)}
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
              onDeleteTask={canDeleteTask(selectedTask) ? () => void deleteTask() : undefined}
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
            />
          )}
          </div>
        )}

        {acceptanceFailure ? (
          <AcceptanceFailureToast
            notice={acceptanceFailure}
            busy={taskBusyAction(taskBusyActions, acceptanceFailure.taskId) === "delivery-feedback"}
            onOpen={openAcceptanceFailureTask}
            onSend={sendAcceptanceFailureFeedback}
            onDismiss={() => setAcceptanceFailure(null)}
          />
        ) : questionNotice ? (
          <div className="toast toast-acceptance toast-question" role="alert">
            <div className="toast-acceptance-head">
              <span className="toast-acceptance-icon" aria-hidden="true">
                <MessageCircleQuestion size={15} />
              </span>
              <div className="toast-acceptance-copy">
                <strong>Agent question</strong>
                <span title={questionNotice.taskTitle}>{questionNotice.taskTitle}</span>
                <small>{questionNotice.preview}</small>
              </div>
              <button className="icon-button compact" type="button" onClick={() => setQuestionNotice(null)} aria-label="Dismiss">
                <X size={15} />
              </button>
            </div>
            <div className="toast-acceptance-actions">
              <button
                className="button-primary"
                type="button"
                onClick={() => {
                  const target = questionNotice;
                  setQuestionNotice(null);
                  openTaskFromNotice(target.taskId);
                }}
              >Open task</button>
            </div>
          </div>
        ) : notice ? (
          <div className="toast" role="status">
            <span>{notice}</span>
            <button className="icon-button compact" type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
              <X size={15} />
            </button>
          </div>
        ) : null}

        {verifyBlocker ? (
          <div className="toast toast-action" role="alert">
            <span>
              {verifyBlocker.claimId} depends on {verifyBlocker.dependencyId}, which needs review first.
            </span>
            <button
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
            </button>
            <button className="icon-button compact" type="button" onClick={() => setVerifyBlocker(null)} aria-label="Dismiss">
              <X size={15} />
            </button>
          </div>
        ) : null}

        <div className="composer-dock">
          {floorOpen ? (
            <DeskComposer
              key={deskId}
              hasContent={deskHasContent}
              open={deskPanelOpen}
              onToggleOpen={setDeskPanelOpen}
              loading={deskRunsLoading}
              sessions={deskSessions}
              selectedKey={deskTargetSessionKey}
              onSelectSession={(key) => setDeskSessionKey(key)}
              onNewConversation={() => void newDeskConversation()}
              threadRef={deskThreadRef}
              timeline={deskTimeline}
              runs={deskRuns}
              agent={managerAgent}
              agentName={managerAgent?.name ?? "Manager"}
              agentColor={managerAgent?.color ?? null}
              busyAction={deskId ? taskBusyAction(taskBusyActions, deskId) : null}
              repliedPermissionIds={new Set(deskTimeline.flatMap((item) => item.kind === "run" && item.event.kind === "permission-replied" ? [item.event.requestId] : []))}
              repliedQuestionIds={new Set(deskTimeline.flatMap((item) => item.kind === "run" && item.event.kind === "question-replied" ? [item.event.requestId] : []))}
              onPermission={respondPermission}
              onQuestion={respondQuestion}
              onQuoteMessage={quoteMessage}
              onOpenAgentDetails={openAgentDetails}
              onAbortToolCall={abortToolCall}
              exchange={deskExchange}
              working={deskWorking}
              value={composerValue}
              placeholder={composerPlaceholder(composerMode, currentQuestion, modelCatalogState, composerTask, runtime.inspection, latestMainRun, deskTargetRunId !== null)}
              disabled={composerDisabled}
              busy={Boolean(deskId && taskBusyAction(taskBusyActions, deskId))}
              canStop={canStopDesk}
              voiceStatus={voiceInput.status}
              voiceElapsedSeconds={voiceInput.elapsedSeconds}
              voicePartial={voiceInput.partialText}
              voiceDisabled={composerDisabled}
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
            repoId={activeProject?.repoId ?? null}
            taskId={composerTask?.id ?? null}
            onOpenFileTree={() => setFileTreeOpen(true)}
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
        <div className="file-preview-host" ref={previewHostRef} />
        </div>
        {floorOpen ? null : selectedTask && startingSideChat?.taskId === selectedTask.id ? (
          <SideChatLaunchingDrawer
            agentName={startingSideChat.agentName}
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
            repliedPermissionIds={new Set(selectedSideTimeline.flatMap((item) => item.kind === "run" && item.event.kind === "permission-replied" ? [item.event.requestId] : []))}
            repliedQuestionIds={new Set(selectedSideTimeline.flatMap((item) => item.kind === "run" && item.event.kind === "question-replied" ? [item.event.requestId] : []))}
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
            previewHost={previewHost}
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
    </div>
  );
}

function EmptyProject(props: { busy: boolean; onOpen(): void }): ReactElement {
  return (
    <section className="empty-project-view">
      <img className="ctx-mark" src={ctxLogoUrl} alt="" aria-hidden="true" />
      <h1>Open a local project</h1>
      <p>Choose a Git repository to start a task with an agent runtime.</p>
      <button className="button-primary" type="button" onClick={props.onOpen} disabled={props.busy}>
        {props.busy ? "Opening…" : "Open project"}
      </button>
    </section>
  );
}

function ProjectHome(props: {
  project: SavedProject;
  tasks: TaskRecord[];
  runtime: RuntimeState;
  context: ProjectContextSnapshot | null;
  kickoffDisabled: boolean;
  suppressDirtyWarning?: boolean;
  onStartKickoff(): void;
  onUsePrompt(prompt: string): void;
  onSelectTask(task: TaskRecord): void;
  onOpenContext(): void;
}): ReactElement {
  if (isInboxProject(props.project)) {
    return (
      <section className="project-home">
        <div className="home-heading">
          <img className="ctx-mark" src={ctxLogoUrl} alt="" aria-hidden="true" />
          <h1>What should we do?</h1>
        </div>
        <p>Tasks here don't belong to a project. Type below to start.</p>
        {props.runtime.status === "blocked" ? (
          <div className="home-warning"><TriangleAlert size={18} /><span>{props.runtime.message}</span></div>
        ) : null}
      </section>
    );
  }
  const recent = props.tasks[0];
  return (
    <section className="project-home">
      <div className="home-heading">
        <img className="ctx-mark" src={ctxLogoUrl} alt="" aria-hidden="true" />
        <h1>What should we build in <span>{props.project.name}</span>?</h1>
      </div>

      <div className="home-suggestions">
        {props.project.ctxStatus !== "uninitialized" ? (
          <button type="button" onClick={props.onOpenContext}>
            <Waypoints size={17} />
            <span>{projectHomeClaimLabel(props.project, props.context)}</span>
          </button>
        ) : null}
        {props.project.ctxStatus === "uninitialized" ? (
          <button type="button" onClick={props.onStartKickoff} disabled={!canStartProjectKickoff(props.project) || props.kickoffDisabled}>
            <ShieldCheck size={17} />
            <span>Start a project kickoff to initialize ctx</span>
          </button>
        ) : (
          <button type="button" onClick={() => props.onUsePrompt("Review the current project context, then suggest the most useful next improvement.")}>
            <Sparkles size={17} />
            <span>Ask an agent for the most useful next improvement</span>
          </button>
        )}
        {recent ? (
          <button type="button" onClick={() => props.onSelectTask(recent)}>
            <RefreshCw size={17} />
            <span>Continue “{recent.title}”</span>
          </button>
        ) : (
          <button type="button" onClick={() => props.onUsePrompt("Inspect the repository and explain the smallest useful change we should make next.")}>
            <Sparkles size={17} />
            <span>Inspect the repository and suggest a small next task</span>
          </button>
        )}
      </div>

      {!props.project.canCreateTask && !(props.suppressDirtyWarning && props.project.dirty && props.project.hasCommit && props.project.ctxStatus !== "needs_attention") ? (
        props.project.ctxStatus === "needs_attention" ? (
          <button className="home-warning is-action" type="button" onClick={props.onOpenContext}>
            <TriangleAlert size={18} />
            <span>{props.project.issue ?? props.project.ctxSummary}</span>
            <strong>Open Context to repair</strong>
          </button>
        ) : canStartProjectKickoff(props.project) && props.project.ctxStatus === "uninitialized" ? (
          <button className="home-warning is-action" type="button" onClick={props.onStartKickoff} disabled={props.kickoffDisabled}>
            <TriangleAlert size={18} />
            <span>{props.project.issue ?? props.project.ctxSummary}</span>
            <strong>Start a new kickoff</strong>
          </button>
        ) : (
          <div className="home-warning"><TriangleAlert size={18} /><span>{props.project.issue ?? props.project.ctxSummary}</span></div>
        )
      ) : props.runtime.status === "blocked" ? (
        <div className="home-warning"><TriangleAlert size={18} /><span>{props.runtime.message}</span></div>
      ) : null}
    </section>
  );
}

const TaskThread = memo(function TaskThread(props: {
  task: TaskRecord;
  projectKickoff: boolean;
  timeline: TaskTimelineItem[];
  optimisticInitialAttachments?: ImageAttachmentMetadata[];
  sideChatTransfer: SideChatTransfer | null;
  handoffTransfer: HandoffTransfer | null;
  handoff: HandoffArtifact | null;
  sourceInventory: SourceInventory | null;
  memoryInterview: MemoryInterview | null;
  memoryStage: MemoryStage;
  kickoffVoiceEnabled: boolean;
  speechPlaybackStatus: SpeechPlaybackStatus;
  candidates: CandidateRecord[];
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  busyAction: string | null;
  canStartTask: boolean;
  agentName: string;
  agent?: AgentDefinition | null;
  agents: AgentDefinition[];
  agentColor?: string | null;
  agentRuns: AgentRun[];
  memberRuns?: AgentRun[];
  memberTimeline?: TaskTimelineItem[];
  assignments?: SquadAssignment[];
  liveSessions?: readonly LiveAgentSession[];
  onStopMember?(runId: string): void;
  onStartInterview(): void;
  onSkipQuestion(): void;
  onFinishInterview(): void;
  onToggleKickoffVoice(): void;
  onCandidateDecision(id: string, decision: "protect" | "task" | "ignore"): void;
  onStartTask(): void;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onQuoteMessage(text: string): void;
  onOpenAgentDetails(runId?: string | null): void;
  onDeleteTask?: (() => void) | undefined;
  /** Recorded side-chat summaries the user forwarded; drives the source marker on matching user messages. */
  sideChatForwards: ReadonlyArray<{ runId: string; agentName: string; summary: string }>;
  onOpenSideChatRun(runId: string): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
}): ReactElement {
  const currentQuestion = currentMemoryQuestion(props.memoryInterview);
  const answeredTurns = props.memoryInterview?.turns.filter((turn) => turn.answer !== null) ?? [];
  const currentTopicId = currentQuestion?.topicId ?? null;
  const runtimeName = runtimeDisplayName(taskRuntimeTarget(props.task)?.runtimeId);
  const initialEvents = props.timeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "followup" && item.event.source === "initial"
      ? [item.event]
      : []
  ));
  const initialMessage = props.task.initialMessage
    ?? initialEvents[0]?.message
    ?? props.task.title;
  const persistedInitialAttachments = initialEvents.flatMap((event) => event.attachments ?? []);
  const initialAttachments = persistedInitialAttachments.length > 0
    ? persistedInitialAttachments
    : (props.task.pendingInitialAttachments ?? props.optimisticInitialAttachments ?? []);
  const showAgentWorkingHint = shouldShowAgentWorkingHint({
    timeline: props.timeline,
    taskStatus: props.task.status,
    busyAction: props.busyAction,
    runStatuses: props.agentRuns.map((run) => run.status),
    projectKickoff: props.projectKickoff,
    memoryStage: props.memoryStage,
  });

  return (
    <section
      className={props.agentColor ? "thread has-leader-accent" : "thread"}
      style={props.agentColor ? { "--thread-leader-accent": props.agentColor } as CSSProperties : undefined}
      aria-label={props.projectKickoff ? "Project kickoff" : `Task ${props.task.title}`}
    >
      {!props.projectKickoff ? (
        <div className="user-message-group">
          {initialAttachments.length > 0 ? <MessageAttachmentList attachments={initialAttachments} /> : null}
          <ThreadMessage role="user">
            <MarkdownMessage text={initialMessage} />
          </ThreadMessage>
        </div>
      ) : null}

      {!props.projectKickoff && props.task.handedOffFromTaskId && props.handoff ? (
        <ThreadMessage role="system">
          <HandoffSummary handoff={props.handoff} />
        </ThreadMessage>
      ) : null}

      {props.task.issue && props.task.status !== "abandoned" && props.task.status !== "accepted" ? (
        <ThreadMessage role="system" icon="warning"><p>{friendlyErrorMessage(props.task.issue)}</p></ThreadMessage>
      ) : null}

      {props.memoryStage === "discovering" ? (
        <ThreadMessage role="system"><p className="thinking-line">Finding high-signal project documents…</p></ThreadMessage>
      ) : null}

      {props.memoryStage !== "idle" && props.sourceInventory ? (
        <ThreadMessage role="system">
          <p>I found {props.sourceInventory.sources.length} bounded project source excerpt{props.sourceInventory.sources.length === 1 ? "" : "s"}, including only selected manifests and key entrypoints, plus a shallow directory outline.</p>
          <details className="source-preview">
            <summary>Review exactly what will be sent</summary>
            {props.sourceInventory.overview ? <pre>{props.sourceInventory.overview.entries.join("\n") || "(empty project)"}</pre> : null}
            {props.sourceInventory.sources.map((source) => (
              <details key={source.path}>
                <summary>{source.path}<small>{source.kind}</small></summary>
                <pre>{source.excerpt || "(empty source)"}</pre>
              </details>
            ))}
          </details>
          {props.memoryStage === "preview" ? (
            <div className="message-actions">
              <button className="button-primary" type="button" onClick={props.onStartInterview} disabled={props.busyAction !== null}>Begin kickoff</button>
              <button className="button-secondary" type="button" onClick={props.onStartTask} disabled={props.busyAction !== null}>{props.projectKickoff ? "Cancel" : "Skip and start"}</button>
            </div>
          ) : null}
        </ThreadMessage>
      ) : null}

      {props.memoryStage === "planning" ? (
        <ThreadMessage role="assistant"><p className="thinking-line">Preparing a short kickoff outline and the first question…</p></ThreadMessage>
      ) : null}

      {props.memoryInterview ? (
        <ThreadMessage role="assistant" copyText={props.memoryInterview.opening} onQuote={props.onQuoteMessage}>
          <p>{props.memoryInterview.opening}</p>
          <div className="kickoff-outline" aria-label="Project kickoff agenda">
            <div className="kickoff-outline-heading">
              <strong>Kickoff outline</strong>
              <span>Adaptive · max {props.memoryInterview.maxTurns} turns</span>
            </div>
            <ol>
              {props.memoryInterview.outline.map((item) => {
                const covered = answeredTurns.some((turn) => turn.topicId === item.id);
                const active = item.id === currentTopicId;
                return (
                  <li className={active ? "is-active" : covered ? "is-covered" : ""} key={item.id}>
                    <span className="kickoff-topic-state">{covered && !active ? <Check size={13} /> : null}</span>
                    <span><strong>{item.title}</strong><small>{item.uncertainty}</small></span>
                  </li>
                );
              })}
            </ol>
          </div>
        </ThreadMessage>
      ) : null}

      {answeredTurns.map((turn) => (
        <div className="question-pair" key={turn.id}>
          <ThreadMessage role="assistant" copyText={[turn.question, turn.why].filter(Boolean).join("\n\n")} onQuote={props.onQuoteMessage}><p>{turn.question}</p>{turn.why ? <small>{turn.why}</small> : null}</ThreadMessage>
          <ThreadMessage role="user"><p className={!turn.answer ? "muted-answer" : ""}>{turn.answer || "Skipped"}</p></ThreadMessage>
        </div>
      ))}

      {props.memoryStage === "asking" && currentQuestion ? (
        <div className="kickoff-current-question" data-kickoff-question={currentQuestion.id}>
          <ThreadMessage role="assistant" copyText={[currentQuestion.question, currentQuestion.why].filter(Boolean).join("\n\n")} onQuote={props.onQuoteMessage}>
            <span className="question-progress">{currentQuestion.kind === "follow_up" ? "Follow-up" : "Question"} {answeredTurns.length + 1} · one at a time</span>
            <p>{currentQuestion.question}</p>
            {currentQuestion.why ? <small>{currentQuestion.why}</small> : null}
            <div className="question-actions">
              <button
                className={`button-quiet voice-meeting-toggle${props.kickoffVoiceEnabled ? " is-active" : ""}`}
                type="button"
                onClick={props.onToggleKickoffVoice}
                disabled={props.speechPlaybackStatus === "unavailable"}
              >
                {props.speechPlaybackStatus === "preparing"
                  ? <LoaderCircle className="voice-spinner" size={15} />
                  : props.kickoffVoiceEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                {props.speechPlaybackStatus === "preparing"
                  ? "Preparing local voice…"
                  : props.kickoffVoiceEnabled ? "Voice on" : "Read questions aloud"}
              </button>
              <button className="button-quiet" type="button" onClick={props.onSkipQuestion}>Skip question</button>
              <button className="button-quiet" type="button" onClick={props.onFinishInterview}>Wrap up now</button>
            </div>
          </ThreadMessage>
        </div>
      ) : null}

      {props.memoryStage === "thinking" ? (
        <ThreadMessage role="assistant"><p className="thinking-line">Checking whether your answer needs a follow-up…</p></ThreadMessage>
      ) : null}

      {props.memoryStage === "synthesizing" ? (
        <ThreadMessage role="system"><p className="thinking-line">Turning the reviewed evidence into Context suggestions…</p></ThreadMessage>
      ) : null}

      {props.candidates.length > 0 ? (
        <ThreadMessage role="system">
          <p>These are suggestions, not project truth. Remember only the decisions future tasks should inherit.</p>
          <div className="inline-card-stack">
            {props.candidates.map((candidate) => (
              <CandidateCard
                key={candidate.id}
                candidate={candidate}
                busy={props.busyAction === candidate.id}
                mutable={props.projectKickoff || props.canStartTask}
                allowTaskDecision={!props.projectKickoff}
                onDecision={(decision) => props.onCandidateDecision(candidate.id, decision)}
              />
            ))}
          </div>
          {props.canStartTask && !props.projectKickoff ? (
            <div className="message-actions"><button className="button-primary" type="button" onClick={props.onStartTask} disabled={props.busyAction !== null}>{props.busyAction === "run-task" ? "Starting…" : `Start ${runtimeName}`}</button></div>
          ) : null}
        </ThreadMessage>
      ) : props.memoryStage === "candidates" ? (
        <ThreadMessage role="system" icon="success">
          <p>No durable Context claim was suggested. That is a valid result.</p>
          {props.projectKickoff
            ? <div className="message-actions"><button className="button-secondary" type="button" onClick={props.onStartTask}>Back to project</button></div>
            : <div className="message-actions"><button className="button-primary" type="button" onClick={props.onStartTask} disabled={props.busyAction !== null}>{props.busyAction === "run-task" ? "Starting…" : `Start ${runtimeName}`}</button></div>}
        </ThreadMessage>
      ) : props.task.status === "ready_to_run" && props.canStartTask && props.memoryStage === "idle" && props.candidates.length === 0 && !showAgentWorkingHint ? (
        <TaskStartNotice
          runtimeName={runtimeName}
          busy={props.busyAction === "run-task"}
          disabled={props.busyAction !== null}
          onStartTask={props.onStartTask}
          onDeleteTask={props.onDeleteTask}
        />
      ) : null}

      {renderTimeline(props)}

      {props.handoffTransfer ? <HandoffProgress progress={props.handoffTransfer} onOpenControls={props.onOpenAgentDetails} /> : null}

      {props.sideChatTransfer ? (
        <RuntimeSwitchNotice
          loading
          message={props.sideChatTransfer.phase === "summarizing"
            ? "Summarizing the side chat for the main Agent…"
            : "Sending the side chat summary to the main Agent…"}
        />
      ) : null}

      {showAgentWorkingHint ? (
        <ThreadMessage role="assistant" model={props.agentRuns.at(-1)?.runtimeTarget.model?.modelId ?? null} agent={props.agent ?? null}><p className="thinking-line">{props.agentName} is working</p></ThreadMessage>
      ) : null}
    </section>
  );
});

function renderTimeline(props: Parameters<typeof TaskThread>[0]): ReactElement[] {
  const rendered: ReactElement[] = [];
  const memberRuns = [...(props.memberRuns ?? [])].sort((left, right) => (left.startedAt ?? left.updatedAt).localeCompare(right.startedAt ?? right.updatedAt) || left.id.localeCompare(right.id));
  let nextMember = 0;
  const flushMembers = (before: string | null) => {
    while (nextMember < memberRuns.length) {
      const run = memberRuns[nextMember]!;
      const started = run.startedAt ?? run.updatedAt;
      if (before && started > before) break;
      rendered.push(
        <SquadMemberCard
          key={run.id}
          run={run}
          goal={(props.assignments ?? []).find((item) => item.memberRunId === run.id)?.goal ?? null}
          memberMark={props.agents.find((agent) => agent.id === run.agent.agentId) ?? null}
          liveSessions={props.liveSessions ?? []}
          timeline={(props.memberTimeline ?? []).filter((item) => item.kind === "run" && item.event.runId === run.id)}
          busyAction={props.busyAction}
          repliedPermissionIds={props.repliedPermissionIds}
          repliedQuestionIds={props.repliedQuestionIds}
          onPermission={props.onPermission}
          onQuestion={props.onQuestion}
          onStop={() => props.onStopMember?.(run.id)}
          {...(props.onAbortToolCall ? { onAbortToolCall: props.onAbortToolCall } : {})}
        />,
      );
      nextMember += 1;
    }
  };
  const lastSwitchNoticeId = [...props.timeline].reverse().find((item) => (
    item.kind === "run" && item.event.kind === "status" && isCompletedRuntimeSwitchStatus(item.event.message)
  ))?.id ?? null;
  // A restored event supersedes the earlier live notice. Keep only the latest
  // reconnect state visible so a successful recovery cannot leave an old
  // spinner stranded above the rest of the conversation.
  const lastReconnectNoticeId = [...props.timeline].reverse().find((item) => (
    item.kind === "run" && item.event.kind === "status" && isReconnectStatus(item.event.message)
  ))?.id ?? null;
  const timings = buildMessageTimings(props.timeline, props.agentRuns, props.task);
  let textBuffer = "";
  let textKey = "";
  let textTimingKey = "";
  let textRunId: string | null = null;
  let toolBuffer: ReactElement[] = [];
  let toolStackKey = "";
  let toolStackRunId: string | null = null;
  const flushText = () => {
    if (!textBuffer.trim()) {
      textBuffer = "";
      textKey = "";
      textTimingKey = "";
      textRunId = null;
      return;
    }
    const copyText = stripContinuityCandidates(textBuffer).trim();
    if (!copyText) { textBuffer = ""; textKey = ""; textTimingKey = ""; textRunId = null; return; }
    const runId = textRunId;
    rendered.push(
      <ThreadMessage
        role="assistant"
        key={`text-${textKey}`}
        copyText={copyText}
        timing={timings.get(textTimingKey) ?? null}
        runId={runId}
        model={speakingModel(props.agentRuns, runId)}
        agent={speakingAgent(props.agentRuns, props.agents, runId) ?? props.agent ?? null}
        onQuote={props.onQuoteMessage}
        onOpenDetails={() => props.onOpenAgentDetails(runId)}
      >
        {isAnalysisMessage(copyText)
          ? <AnalysisMessage text={copyText} />
          : <MarkdownMessage text={copyText} />}
      </ThreadMessage>,
    );
    textBuffer = "";
    textKey = "";
    textTimingKey = "";
    textRunId = null;
  };
  const flushTools = () => {
    if (toolBuffer.length === 0) return;
    rendered.push(<div className="tool-event-stack" data-run-id={toolStackRunId || undefined} key={`tools-${toolStackKey}`}>{toolBuffer}</div>);
    toolBuffer = [];
    toolStackKey = "";
    toolStackRunId = null;
  };

  const renderSideSource = (text: string | null): ReactElement | null => {
    const target = text ? sideChatForwardTarget(text, props.sideChatForwards) : null;
    if (!target) return null;
    return (
      <button
        type="button"
        className="side-chat-source"
        title={`Open the side chat with ${target.agentName}`}
        onClick={() => props.onOpenSideChatRun(target.runId)}
      >
        <MessagesSquare size={11} />
        From {target.agentName}
      </button>
    );
  };

  const insertDueMembers = (before: string | null) => {
    const run = memberRuns[nextMember];
    if (!run) return;
    const started = run.startedAt ?? run.updatedAt;
    if (before && started > before) return;
    flushText();
    flushTools();
    flushMembers(before);
  };

  for (let itemIndex = 0; itemIndex < props.timeline.length; itemIndex++) {
    const item = props.timeline[itemIndex]!;
    insertDueMembers(item.createdAt);
    if (item.kind === "local") {
      flushText();
      flushTools();
      rendered.push(
        <div className="user-message-group" key={item.id}>
          {item.attachments?.length ? <MessageAttachmentList attachments={item.attachments} /> : null}
          {item.text ? (
            <>
              <ThreadMessage role="user">
                <MarkdownMessage text={item.text} />
              </ThreadMessage>
              {renderSideSource(item.text)}
            </>
          ) : null}
        </div>,
      );
      continue;
    }
    const event = item.event;
    if (event.kind === "status" && (isVisibleRuntimeSwitchStatus(event.message) || isReconnectStatus(event.message))) {
      flushText();
      flushTools();
      if (isReconnectStatus(event.message)) {
        if (item.id !== lastReconnectNoticeId) continue;
        const reconnectRun = event.runId
          ? props.agentRuns.find((run) => run.id === event.runId) ?? null
          : null;
        if (!shouldShowReconnectNotice({
          run: reconnectRun,
          timeline: props.timeline,
          itemIndex,
          runId: event.runId ?? null,
        })) {
          continue;
        }
        rendered.push(
          <ReconnectNotice
            key={item.id}
            message={event.message}
            occurredAt={item.createdAt}
            runId={event.runId ?? null}
            runtimeTarget={reconnectRun?.runtimeTarget ?? null}
          />,
        );
        continue;
      }
      rendered.push(
        <RuntimeSwitchNotice
          key={item.id}
          message={event.message}
          brief={item.id === lastSwitchNoticeId ? runtimeSwitchBrief(props.handoff) : null}
        />,
      );
      continue;
    }
    if (event.kind === "text") {
      const eventRunId = event.runId ?? null;
      if (textKey && textRunId !== eventRunId) flushText();
      if (!textKey) {
        flushTools();
        textKey = item.id;
        textRunId = eventRunId;
      }
      textTimingKey = item.id;
      textBuffer += event.text;
      continue;
    }
    if (!splitsAssistantText(event.kind)) continue;
    flushText();
    if (event.kind === "tool") {
      const eventRunId = event.runId ?? null;
      if (toolStackKey && toolStackRunId !== eventRunId) flushTools();
      if (!toolStackKey) {
        toolStackKey = item.id;
        toolStackRunId = eventRunId;
      }
      toolBuffer.push(
        <ToolEvent
          key={item.id}
          tool={event.tool}
          title={event.title}
          detail={event.detail ?? null}
          status={event.status}
          abortScope={event.abortScope}
          onAbort={props.onAbortToolCall ? () => {
            props.onAbortToolCall?.({
              taskId: props.task.id,
              runId: event.runId ?? undefined,
              callId: event.callId ?? undefined,
              sessionId: event.sessionId ?? undefined,
            });
          } : undefined}
        />,
      );
      continue;
    }
    if (event.kind === "permission-replied") {
      const eventRunId = event.runId ?? null;
      if (toolStackKey && toolStackRunId !== eventRunId) flushTools();
      if (!toolStackKey) {
        toolStackKey = `reply-${event.requestId}`;
        toolStackRunId = eventRunId;
      }
      toolBuffer.push(
        <ToolEvent
          key={`reply-${event.requestId}`}
          tool="permission"
          title={event.reply === "once" ? "Allowed once" : "Rejected"}
          detail={event.requestId}
          status="completed"
        />,
      );
      continue;
    }
    flushTools();
    if (event.kind === "followup") {
      // Queued follow-ups live above the composer (Codex-style strip) until they are
      // sent; discarded ones leave no trace in the thread at all.
      if (event.source === "squad-assignment") {
        if (event.status !== "sent") continue;
        rendered.push(
          <SquadAssignmentResult
            key={item.id}
            message={event.message}
            member={squadAssignmentMember(props.assignments, props.agents, event.message)}
            model={squadAssignmentModel(props.assignments, props.agents, props.memberRuns, event.message)}
          />,
        );
        continue;
      }
      if (event.source === "initial" || event.status !== "sent") continue;
      rendered.push(
        <div className="user-message-group" data-run-id={event.runId || undefined} key={item.id}>
          {event.attachments?.length ? <MessageAttachmentList attachments={event.attachments} /> : null}
          <ThreadMessage role="user">
            {event.message ? <MarkdownMessage text={event.message} /> : null}
          </ThreadMessage>
          <FollowupDelivered />
          {renderSideSource(event.message)}
        </div>,
      );
    }
    if (event.kind === "image") {
      rendered.push(
        <ThreadMessage role="assistant" runId={event.runId ?? null} model={speakingModel(props.agentRuns, event.runId ?? null)} agent={speakingAgent(props.agentRuns, props.agents, event.runId ?? null) ?? props.agent ?? null} key={item.id}>
          <AgentSharedImage attachment={event.attachment} caption={event.caption} />
        </ThreadMessage>,
      );
    }
    if (event.kind === "text-preview") {
      rendered.push(
        <ThreadMessage role="assistant" runId={event.runId ?? null} model={speakingModel(props.agentRuns, event.runId ?? null)} agent={speakingAgent(props.agentRuns, props.agents, event.runId ?? null) ?? props.agent ?? null} key={item.id}>
          <AgentSharedText name={event.name} content={event.content} caption={event.caption} truncated={event.truncated} />
        </ThreadMessage>,
      );
    }
    if (event.kind === "permission" && !props.repliedPermissionIds.has(event.request.requestId)) {
      rendered.push(
        <ThreadMessage role="system" icon="warning" runId={event.runId ?? null} key={`permission-${event.request.requestId}`}>
          <PermissionPrompt
            request={event.request}
            busy={props.busyAction === event.request.requestId}
            onAllow={() => props.onPermission(event, "once")}
            onReject={() => props.onPermission(event, "reject")}
          />
        </ThreadMessage>,
      );
    }
    if (event.kind === "question" && !props.repliedQuestionIds.has(event.request.requestId)) {
      rendered.push(
        <ThreadMessage role="system" runId={event.runId ?? null} key={`question-${event.request.requestId}`}>
          <QuestionPrompt
            request={event.request}
            busy={props.busyAction === event.request.requestId}
            onSubmit={(answers, reject) => props.onQuestion(event, answers, reject)}
          />
        </ThreadMessage>,
      );
    }
    if (event.kind === "error") {
      rendered.push(<ThreadMessage role="system" icon="warning" runId={event.runId ?? null} key={item.id}><p>{friendlyErrorMessage(event.message)}</p></ThreadMessage>);
    }
  }
  flushText();
  flushTools();
  insertDueMembers(null);
  return rendered;
}

function currentMemoryQuestion(interview: MemoryInterview | null): MemoryInterview["turns"][number] | null {
  const current = interview?.turns.at(-1);
  return current?.answer === null ? current : null;
}

/** Resolves the speaking Agent of a run event so its avatar mark can be shown; null when unknown. */
function speakingAgent(
  runs: readonly AgentRun[],
  agents: readonly AgentDefinition[],
  runId: string | null,
): AgentDefinition | null {
  if (!runId) return null;
  const run = runs.find((candidate) => candidate.id === runId);
  if (!run) return null;
  return agents.find((agent) => agent.id === run.agent.agentId) ?? null;
}

/** Resolves the model recorded on the run that produced a timeline message. */
function speakingModel(runs: readonly AgentRun[], runId: string | null): string | null {
  if (!runId) return null;
  return runs.find((run) => run.id === runId)?.runtimeTarget.model?.modelId ?? null;
}

/**
 * Resolves the member Agent behind a squad assignment result so its own mark
 * (photo or glyph) can be shown. The followup message only carries the member
 * name, so it is cross-checked against the assignment's toAgentId, then falls
 * back to the live Agent list by name; AgentSnapshot never carries an avatar.
 */
function squadAssignmentMember(
  assignments: readonly SquadAssignment[] | undefined,
  agents: readonly AgentDefinition[],
  message: string,
): AgentDefinition | null {
  const memberName = parseSquadAssignmentResult(message)?.memberName;
  if (!memberName) return null;
  const assignment = assignments?.find((item) => (
    agents.some((agent) => agent.id === item.toAgentId && agent.name === memberName)
  ));
  return assignment
    ? agents.find((agent) => agent.id === assignment.toAgentId) ?? null
    : agents.find((agent) => agent.name === memberName) ?? null;
}

/** Resolves the member run model for the returned assignment card avatar. */
function squadAssignmentModel(
  assignments: readonly SquadAssignment[] | undefined,
  agents: readonly AgentDefinition[],
  memberRuns: readonly AgentRun[] | undefined,
  message: string,
): string | null {
  const member = squadAssignmentMember(assignments, agents, message);
  if (!member) return null;
  const memberRunId = assignments?.find((assignment) => assignment.toAgentId === member.id)?.memberRunId;
  return memberRunId ? speakingModel(memberRuns ?? [], memberRunId) : null;
}

function canComposePrimaryTask(project: SavedProject, tasks: TaskRecord[]): boolean {
  return project.hasCommit
    && project.ctxStatus !== "needs_attention"
    && !tasks.some((task) => task.repoId === project.repoId && taskOccupiesPrimaryCheckout(task));
}

function canStartProjectKickoff(project: SavedProject): boolean {
  return project.canStartKickoff ?? project.canCreateTask;
}

function projectHomeClaimLabel(project: SavedProject, context: ProjectContextSnapshot | null): string {
  if (!context) return project.ctxSummary;
  const needsReview = context.nodes.filter((node) => node.health === "invalid" || node.health === "impacted").length;
  return `${context.counts.total} claims · ${needsReview} need review`;
}

function getComposerMode(project: SavedProject | null, task: TaskRecord | null, memoryStage: MemoryStage, floorOpen = false): "desk" | "new-task" | "memory-answer" | "follow-up" | "restart" | "disabled" {
  if (!project) return "disabled";
  if (memoryStage === "asking") return "memory-answer";
  if (floorOpen) return memoryStage === "idle" ? "desk" : "disabled";
  if (!task) return memoryStage === "idle" ? "new-task" : "disabled";
  if (["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status)) return "follow-up";
  if (["ready_to_run", "needs_attention"].includes(task.status)) return "restart";
  return "disabled";
}

function composerPlaceholder(
  mode: ReturnType<typeof getComposerMode>,
  question: MemoryInterview["turns"][number] | null,
  modelState: "idle" | "loading" | "ready" | "error",
  task: TaskRecord | null,
  runtimeInventory: RuntimeInventory | null,
  latestRun: AgentRun | null = null,
  deskThread = false,
): string {
  if (mode === "desk") {
    if (modelState === "loading") return "Loading models…";
    // With a desk thread the message continues the same conversation.
    return deskThread ? "Ask the Manager for a change or send a follow-up" : "Talk to the project Manager";
  }
  if (mode === "new-task") return modelState === "loading" ? "Loading models…" : "Do anything";
  if (mode === "memory-answer") return question ? "Answer by typing or speaking" : "Answer the kickoff question";
  if (mode === "follow-up") {
    if (task?.conversation && taskRuntimeTarget(task)?.runtimeId !== task.conversation.runtimeId) {
      return `Send to continue on ${runtimeDisplayName(taskRuntimeTarget(task)?.runtimeId)}`;
    }
    return "Ask for a change or send a follow-up";
  }
  if (mode === "restart") {
    if (!task) return "Add an instruction to continue";
    const failed = latestRun != null && ["failed", "stopped", "stale", "needs_attention"].includes(latestRun.status);
    if (failed && latestRun.issue && isTransportFailure(latestRun.issue)) {
      return "Switch the model if the channel is down, then send to retry";
    }
    if (failed) return "Send a follow-up to retry — or abandon this task from Agent actions";
    const conversation = task.conversation;
    const effectiveRuntime = taskRuntimeTarget(task)?.runtimeId ?? "opencode";
    if (!conversation) return "Add an instruction to continue";
    const resumeCapability = runtimeInventory?.runtimes.find((candidate) => candidate.id === effectiveRuntime)?.supportsConversationResume;
    const resumable = conversation.runtimeId === effectiveRuntime && (resumeCapability ?? true);
    if (resumable) return "Continue the conversation — your message goes to the same Agent session";
    return "Start a new run — the task contract will be rebuilt with a context brief from the previous conversation";
  }
  return "This task is not accepting messages";
}

function taskRuntimeTarget(task: TaskRecord | null): RuntimeTarget | null {
  if (!task) return null;
  if (task.runtimeTarget) return task.runtimeTarget;
  return { ...DEFAULT_RUNTIME_TARGET, model: task.model ?? null };
}

function runtimeDisplayName(runtimeId: string | undefined): string {
  if (runtimeId === "codex") return "Codex";
  if (runtimeId === "pi") return "Pi";
  if (runtimeId === "omp") return "Oh My Pi";
  if (runtimeId === "dsh") return "DeepSeek Harness";
  return "OpenCode";
}

function runtimeSwitchBrief(handoff: HandoffArtifact | null): string | null {
  const brief = handoff?.summaryDocument?.trim() || null;
  if (!brief || !handoff?.successCriteria.includes("Continue this task after switching Agent runtimes.")) return null;
  return brief;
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

function TaskTitleMenu(props: {
  title: string;
  icon: ReactElement;
  locked: boolean;
  canDelete?: boolean | undefined;
  onCommit: (title: string) => void;
  onDelete?: (() => void) | undefined;
}): ReactElement {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(props.title);
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useDismissibleDetails(menuRef);

  useEffect(() => {
    setDraft(props.title);
  }, [props.title]);

  const closeMenu = () => {
    menuRef.current?.removeAttribute("open");
    setRenaming(false);
    setConfirmingDelete(false);
    setDraft(props.title);
  };

  const startRename = () => {
    if (props.locked) return;
    setDraft(props.title);
    setRenaming(true);
    setConfirmingDelete(false);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const copyTitle = async () => {
    try {
      await navigator.clipboard.writeText(props.title);
    } catch {
      // Clipboard may be unavailable (e.g. unfocused window) — ignore.
    }
    closeMenu();
  };

  const commit = () => {
    const next = draft.trim();
    if (!next) return;
    closeMenu();
    if (next !== props.title) void props.onCommit(next);
  };

  return (
    <div className="main-titlebar-task">
      <span className="main-titlebar-task-icon" aria-hidden="true">{props.icon}</span>
      <span className="main-titlebar-title" title={props.title}>{props.title}</span>
      <details
        className="task-title-menu"
        ref={menuRef}
        onToggle={(event) => {
          if (event.currentTarget.open) setDraft(props.title);
          setRenaming(false);
          setConfirmingDelete(false);
        }}
      >
        <summary className="icon-button compact" aria-label={`Task actions for ${props.title}`} title="Task actions">
          <Ellipsis size={16} />
        </summary>
        <div className="task-title-menu-panel">
          {renaming ? (
            <form onSubmit={(event) => { event.preventDefault(); commit(); }}>
              <label>
                <span>Rename task</span>
                <input
                  ref={inputRef}
                  value={draft}
                  aria-label="Task title"
                  disabled={props.locked}
                  maxLength={80}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      closeMenu();
                    }
                  }}
                />
              </label>
              {props.locked ? <small>Completed tasks cannot be renamed.</small> : null}
              <div className="task-title-menu-actions">
                <button className="button-quiet" type="button" onClick={() => { setRenaming(false); setDraft(props.title); }}>Back</button>
                <button className="button-primary" type="submit" disabled={props.locked || !draft.trim() || draft.trim() === props.title}>Save</button>
              </div>
            </form>
          ) : confirmingDelete ? (
            <div className="task-title-menu-confirm">
              <p>Delete this unstarted todo task. The worktree will be removed.</p>
              <div className="task-title-menu-actions">
                <button className="button-quiet" type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
                <button
                  className="button-quiet is-danger"
                  type="button"
                  onClick={() => {
                    closeMenu();
                    props.onDelete?.();
                  }}
                >
                  Confirm delete
                </button>
              </div>
            </div>
          ) : (
            <div className="task-title-menu-list" role="menu" aria-label={`Task actions for ${props.title}`}>
              <button
                className="task-title-menu-item"
                type="button"
                role="menuitem"
                disabled={props.locked}
                title={props.locked ? "Completed tasks cannot be renamed" : undefined}
                onClick={startRename}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Rename…</span>
              </button>
              <button
                className="task-title-menu-item"
                type="button"
                role="menuitem"
                onClick={() => void copyTitle()}
              >
                <Copy size={14} aria-hidden="true" />
                <span>Copy title</span>
              </button>
              {props.canDelete && props.onDelete ? (
                <>
                  <div className="project-menu-separator" role="separator" />
                  <button
                    className="task-title-menu-item is-destructive"
                    type="button"
                    role="menuitem"
                    onClick={() => setConfirmingDelete(true)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span>Delete task</span>
                  </button>
                </>
              ) : null}
            </div>
          )}
        </div>
      </details>
    </div>
  );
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
