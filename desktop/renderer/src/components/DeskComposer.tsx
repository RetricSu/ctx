import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type {
  ClipboardEvent,
  DragEvent,
  KeyboardEvent,
  ReactElement,
  Ref,
} from "react";
import {
  ArrowUp,
  AudioLines,
  Bot,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  FileText,
  History,
  ListChecks,
  Image as ImageIcon,
  LoaderCircle,
  MessageSquarePlus,
  Mic,
  Pencil,
  Plus,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type {
  AgentDefinition,
  AgentRun,
  RuntimeInventory,
  RuntimeModelCatalog,
  RuntimeTarget,
  TaskRunEvent,
  AbortToolCallInput,
  ManagerSupervisorMode,
} from "../../../shared/ipc.js";
import type { ComposerFileAttachment } from "../composer-files.js";
import type { VoiceInputStatus } from "../hooks/useVoiceInput.js";
import type { TaskTimelineItem } from "../task-timeline.js";
import type { DeskExchangeSummary } from "../desk-sessions.js";
import type {
  ComposerImageAttachment,
  QueuedFollowupPreview,
} from "./Composer.js";
import { ManagerFollowups, useFollowupSummary, type ManagerFollowupsProps } from "./ManagerFollowups.js";
import { AgentAvatarMark } from "./agent-glyphs.js";
import { DeskConversation } from "./DeskConversation.js";
import { DeskPanel } from "./DeskPanel.js";
import { ManagerVoiceConversation } from "./ManagerVoiceConversation.js";
import { DeskStrip } from "./DeskStrip.js";
import { ImagePreview } from "./ImagePreview.js";
import { RuntimeTargetPicker, targetLabel } from "./RuntimeTargetPicker.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import type { ComposerModelState } from "../composer-availability.js";
import {
  dataTransferHasFiles,
  filesFromDataTransfer,
  syncTextareaHeight,
} from "./composer-input.js";
import "../manager-assistant.css";

// One project assistant, one continuing conversation. Voice and text share
// the same draft; the transcript and runtime controls are secondary disclosures.

interface DeskComposerProps {
  followups?: ManagerFollowupsProps | undefined;
  followupsOpen?: boolean;
  onToggleFollowups?(): void;
  open: boolean;
  onToggleOpen(open: boolean): void;
  loading: boolean;
  // Conversation
  /** Scroll container of the desk thread; the state footer stays pinned below it. */
  threadRef?: Ref<HTMLDivElement>;
  timeline: TaskTimelineItem[];
  runs: AgentRun[];
  agent?: AgentDefinition | null;
  agentName: string;
  agentColor: string | null;
  busyAction: string | null;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  onPermission(
    event: Extract<TaskRunEvent, { kind: "permission" }>,
    reply: "once" | "reject",
  ): void;
  onQuestion(
    event: Extract<TaskRunEvent, { kind: "question" }>,
    answers: Record<string, string[]>,
    reject?: boolean,
  ): void;
  onQuoteMessage(text: string): void;
  onOpenAgentDetails(runId?: string | null): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
  supervisorMode?: ManagerSupervisorMode | undefined;
  supervisorTargetRunId?: string | null | undefined;
  onToggleSupervisor?: ((targetRunId?: string | null) => void) | undefined;
  newSessionArmed?: boolean;
  onNewSession?: (() => void) | undefined;
  // Assistant overview
  exchange: DeskExchangeSummary | null;
  working: boolean;
  // Input
  value: string;
  disabled?: boolean;
  busy?: boolean;
  canStop?: boolean;
  voiceStatus: VoiceInputStatus;
  voiceElapsedSeconds: number;
  voicePartial?: string;
  voiceDisabled?: boolean;
  imageAttachments: ComposerImageAttachment[];
  fileAttachments: ComposerFileAttachment[];
  attachmentsDisabled?: boolean;
  queuedFollowups: QueuedFollowupPreview[];
  onSteerQueuedFollowup(messageId: string): void;
  onDiscardQueuedFollowup(messageId: string): void;
  onEditQueuedFollowup(messageId: string): void;
  onChange(value: string): void;
  onAddFiles(files: File[]): void;
  onRemoveImageAttachment(id: string): void;
  onRemoveFileAttachment(id: string): void;
  onSubmit(): void;
  onStop(): void;
  runtimeInventory: RuntimeInventory | null;
  runtimeTarget: RuntimeTarget;
  runtimeInherited?: boolean;
  runtimeHandoffNotice?: string | null;
  modelCatalog: RuntimeModelCatalog | null;
  /** Policy lock for the whole runtime picker (desk live / busy). Model-load state is separate. */
  runtimeDisabled?: boolean;
  /** Raw model-catalog readiness; only the Model select of the runtime picker is gated on it. */
  runtimeModelState: ComposerModelState;
  onRuntimeTargetChange(value: RuntimeTarget): void;
  onUseInheritedRuntime(): void;
  onVoiceSend?: ((text: string) => Promise<string>) | undefined;
  onVoiceClick(): void;
}

export function DeskComposer(props: DeskComposerProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const settingsRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(settingsRef);
  const activityId = useId();
  const followupsId = useId();
  const followupsToggle = useRef<HTMLButtonElement>(null);
  const composingRef = useRef(false);
  const lastEmittedValueRef = useRef(props.value);
  const [voiceConversation, setVoiceConversation] = useState(false);
  const [dragDepth, setDragDepth] = useState(0);
  const [collapsed, setCollapsed] = useState(false);

  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    if (
      !(composingRef.current && props.value === lastEmittedValueRef.current)
    ) {
      if (node.value !== props.value) node.value = props.value;
      lastEmittedValueRef.current = props.value;
    }
    syncTextareaHeight(node, 26, 140);
  }, [
    props.value,
    props.followupsOpen,
    props.imageAttachments.length,
    props.fileAttachments.length,
  ]);

  const hasAttachments =
    props.imageAttachments.length > 0 || props.fileAttachments.length > 0;
  const canSubmit =
    !props.disabled &&
    !props.busy &&
    props.voiceStatus === "idle" &&
    (props.value.trim() !== "" || hasAttachments);
  const attachmentsDisabled =
    props.attachmentsDisabled === true || props.disabled === true || props.followupsOpen === true;
  const selectedRuntime =
    props.runtimeInventory?.runtimes.find(
      (runtime) => runtime.id === props.runtimeTarget.runtimeId,
    ) ?? null;
  const selectedModel =
    props.modelCatalog?.models.find(
      (model) =>
        `${model.providerId ?? ""}/${model.modelId}` ===
        `${props.runtimeTarget.model?.providerId ?? ""}/${props.runtimeTarget.model?.modelId}`,
    ) ?? null;
  const runtimeLabel = targetLabel(
    selectedRuntime,
    props.runtimeTarget,
    selectedModel,
  );

  const pendingRequestKey = props.timeline
    .flatMap((item) => {
      if (item.kind !== "run") return [];
      const event = item.event;
      if (
        event.kind === "permission" &&
        !props.repliedPermissionIds.has(event.request.requestId)
      )
        return [event.request.requestId];
      if (
        event.kind === "question" &&
        !props.repliedQuestionIds.has(event.request.requestId)
      )
        return [event.request.requestId];
      return [];
    })
    .join("\0");
  useEffect(() => {
    if (pendingRequestKey) props.onToggleOpen(true);
  }, [pendingRequestKey, props.onToggleOpen]);
  useEffect(() => {
    if (!props.open || !pendingRequestKey) return;
    const requests = document
      .getElementById(activityId)
      ?.querySelectorAll<HTMLElement>("[data-manager-request]");
    requests?.[requests.length - 1]?.scrollIntoView({ block: "nearest" });
  }, [activityId, pendingRequestKey, props.open]);

  const followupAttention = useFollowupSummary(props.followups).attention;
  const recording = props.voiceStatus === "recording";
  const voiceBusy =
    props.voiceStatus === "checking" || props.voiceStatus === "transcribing";
  const needsResponse = pendingRequestKey !== "";
  const status = recording
    ? `Listening · ${formatDuration(props.voiceElapsedSeconds)}`
    : props.voiceStatus === "checking"
      ? "Preparing the microphone…"
      : props.voiceStatus === "transcribing"
        ? "Transcribing your words…"
        : needsResponse
          ? "Needs your response"
          : props.loading
            ? "Loading activity…"
            : props.disabled
              ? "Assistant unavailable"
              : props.working
                ? "Working on it"
                : props.exchange?.runStatus === "stopped"
                  ? "Stopped · ready to continue"
                  : props.exchange?.failed
                    ? "Needs attention"
                    : props.newSessionArmed
                      ? "New session ready"
                      : followupAttention ? `${followupAttention} 项跟进需要你处理` : "Ready when you are";
  const tone =
    recording || voiceBusy || props.working
      ? "is-live"
      : needsResponse || props.exchange?.failed || followupAttention > 0
        ? "is-attention"
        : "is-idle";

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    event.preventDefault();
    if (canSubmit) props.onSubmit();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (attachmentsDisabled || voiceConversation) return;
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    event.preventDefault();
    props.onAddFiles(files);
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (voiceConversation || attachmentsDisabled || !dataTransferHasFiles(event.dataTransfer))
      return;
    event.preventDefault();
    setDragDepth((depth) => depth + 1);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (voiceConversation || attachmentsDisabled || !dataTransferHasFiles(event.dataTransfer))
      return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = () => {
    setDragDepth((depth) => Math.max(0, depth - 1));
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragDepth(0);
    if (attachmentsDisabled || voiceConversation) return;
    const files = filesFromDataTransfer(event.dataTransfer);
    if (files.length > 0) props.onAddFiles(files);
  };

  const isCompact =
    collapsed &&
    !voiceConversation &&
    props.voiceStatus === "idle" &&
    !props.followupsOpen &&
    !props.open &&
    !hasAttachments &&
    props.queuedFollowups.length === 0 &&
    !props.value.trim();

  return (
    <section
      className={`manager-assistant${props.open ? " is-open" : ""}`}
      aria-label="Manager personal assistant"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || (!props.open && !props.followupsOpen))
          return;
        if ((event.target as Element).closest(".manager-settings")) return;
        if (props.followupsOpen) {
          props.onToggleFollowups?.();
          followupsToggle.current?.focus();
          return;
        }
        props.onToggleOpen(false);
        textareaRef.current?.focus();
      }}
    >
      {props.open ? (
        <DeskPanel id={activityId}>
          <div className="manager-activity-head">
            <strong>Activity</strong>
            <span>One ongoing conversation</span>
            <button
              className="icon-button compact"
              type="button"
              aria-label="Close Manager activity"
              onClick={() => props.onToggleOpen(false)}
            >
              <X size={16} />
            </button>
          </div>
          <DeskConversation
            threadRef={props.threadRef}
            timeline={props.timeline}
            runs={props.runs}
            loading={props.loading}
            agent={props.agent}
            agentName={props.agentName}
            agentColor={props.agentColor}
            busyAction={props.busyAction}
            repliedPermissionIds={props.repliedPermissionIds}
            repliedQuestionIds={props.repliedQuestionIds}
            onPermission={props.onPermission}
            onQuestion={props.onQuestion}
            onQuoteMessage={props.onQuoteMessage}
            onOpenAgentDetails={props.onOpenAgentDetails}
            {...(props.onAbortToolCall
              ? { onAbortToolCall: props.onAbortToolCall }
              : {})}
          />
        </DeskPanel>
      ) : null}
      <div
        className={`manager-assistant-card${isCompact ? " is-collapsed" : ""}${dragDepth > 0 ? " is-drop-target" : ""}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragDepth > 0 ? (
          <div className="composer-drop-hint" role="status">
            Drop files to attach
          </div>
        ) : null}
        <header className="manager-assistant-header">
          <span className="manager-assistant-mark" aria-hidden="true">
            {props.agent ? (
              <AgentAvatarMark agent={props.agent} glyphSize={20} />
            ) : (
              <Bot size={21} strokeWidth={1.6} />
            )}
          </span>
          <div className="manager-assistant-identity">
            <strong>Manager</strong>
            <span className="manager-assistant-status" role="status">
              <span className={`status-dot ${tone}`} aria-hidden="true" />
              {status}
            </span>
          </div>
          <div className="manager-assistant-actions">
            {props.canStop ? (
              <button
                className="button-quiet manager-stop"
                type="button"
                disabled={props.busy}
                onClick={props.onStop}
              >
                <Square size={12} fill="currentColor" />
                Stop
              </button>
            ) : null}
            {props.followups && (
              <button
                ref={followupsToggle}
                className={`button-quiet manager-followups-toggle${props.followupsOpen ? " is-active" : ""}`}
                type="button"
                aria-expanded={Boolean(props.followupsOpen)}
                aria-controls={followupsId}
                disabled={voiceConversation || props.voiceStatus !== "idle"}
                onClick={props.onToggleFollowups}
              >
                <ListChecks size={16} />
                Follow-ups
                {props.followups.items.some((item) => item.state === "active") && <span className="status-dot is-live" aria-label="Active follow-ups" />}
              </button>
            )}
            <button
              className={`button-quiet manager-activity-toggle${props.open ? " is-active" : ""}`}
              type="button"
              aria-label="Manager activity"
              aria-expanded={props.open}
              aria-controls={props.open ? activityId : undefined}
              onClick={() => props.onToggleOpen(!props.open)}
            >
              <History size={16} />
              <span>Activity</span>
              {needsResponse ? (
                <span
                  className="status-dot is-attention"
                  aria-label="Response needed"
                />
              ) : null}
            </button>
            <details className="manager-settings" ref={settingsRef}>
              <summary
                className="icon-button compact"
                aria-label="Manager settings"
                title="Manager settings"
              >
                <Ellipsis size={18} />
              </summary>
              <div className="menu-panel manager-settings-panel">
                <strong>Manager settings</strong>
                <RuntimeTargetPicker
                  runtimeInventory={props.runtimeInventory}
                  runtimeTarget={props.runtimeTarget}
                  modelCatalog={props.modelCatalog}
                  disabled={props.runtimeDisabled === true || voiceConversation}
                  modelState={props.runtimeModelState}
                  summaryLabel={runtimeLabel}
                  summaryMode={props.runtimeInherited ? "default" : "custom"}
                  switchHint={props.runtimeHandoffNotice ?? null}
                  menuHeader={
                    props.runtimeInherited ? (
                      <div className="runtime-inherited-header">
                        <div className="runtime-inherited-note">
                          Using the Manager’s workspace default.
                        </div>
                        <button
                          className="runtime-inherit-button"
                          type="button"
                          onClick={() =>
                            props.onRuntimeTargetChange(props.runtimeTarget)
                          }
                        >
                          Customize for this assistant
                        </button>
                      </div>
                    ) : (
                      <button
                        className="runtime-inherit-button"
                        type="button"
                        onClick={props.onUseInheritedRuntime}
                      >
                        Use Manager default
                      </button>
                    )
                  }
                  onChange={props.onRuntimeTargetChange}
                />
                {props.onNewSession ? (
                  <button
                    className="menu-item"
                    type="button"
                    disabled={props.working || voiceConversation || props.newSessionArmed || props.runs.length === 0}
                    onClick={() => {
                      props.onNewSession?.();
                      if (settingsRef.current) settingsRef.current.open = false;
                    }}
                  >
                    <MessageSquarePlus size={14} />
                    New session
                  </button>
                ) : null}
                {props.onToggleSupervisor ? (
                  <button
                    className="menu-item"
                    type="button"
                    aria-pressed={
                      props.supervisorMode === "review_and_continue"
                    }
                    onClick={() =>
                      props.onToggleSupervisor?.(props.supervisorTargetRunId)
                    }
                  >
                    <span
                      className={`status-dot ${props.supervisorMode === "review_and_continue" ? "is-live" : "is-idle"}`}
                    />
                    Supervisor
                  </button>
                ) : null}
              </div>
            </details>
            <button
              className="icon-button compact manager-collapse-toggle"
              type="button"
              aria-label={isCompact ? "Expand Manager" : "Minimize Manager"}
              title={isCompact ? "Expand Manager" : "Minimize Manager"}
              aria-expanded={!isCompact}
              onClick={() => setCollapsed((current) => !current)}
            >
              {isCompact ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          </div>
        </header>
        {props.followups && <div className="manager-followups-pane" id={followupsId} hidden={!props.followupsOpen}>
          <ManagerFollowups {...props.followups} visible={props.followupsOpen} onOpenConversation={() => props.onToggleOpen(true)} />
        </div>}
        <div hidden={props.followupsOpen}>
        {!isCompact ? (
        <div className="manager-assistant-body">
          {voiceConversation && props.onVoiceSend ? <ManagerVoiceConversation
            timeline={props.timeline}
            runs={props.runs}
            onSend={props.onVoiceSend}
            onRecover={(text) => props.onChange(props.value.trim() ? `${props.value}\n${text}` : text)}
            onEnd={() => setVoiceConversation(false)}
            onActivity={() => props.onToggleOpen(true)}
          /> : <>
          {props.voiceStatus !== "idle" ? (
            <div className="manager-overview">
              <p className="manager-overview-heading">
                {recording
                  ? "I’m listening."
                  : voiceBusy && props.voiceStatus === "transcribing"
                    ? "Putting it into words…"
                    : "One moment…"}
              </p>
              <p
                className={`manager-overview-hint${props.voicePartial ? " manager-overview-transcript" : ""}`}
                role="status"
              >
                {props.voicePartial ||
                  (recording
                    ? "Speak naturally. Finish when you’re ready."
                    : "Your words will appear below for you to review and send.")}
              </p>
            </div>
          ) : (
            <DeskStrip
              working={props.working}
              loading={props.loading}
              exchange={props.exchange}
            />
          )}
          <div className="manager-voice-action">
            <button
              className={`manager-voice-button state-${props.voiceStatus}`}
              type="button"
              aria-label={props.onVoiceSend && !recording ? "Start voice conversation with Manager" : voiceLabel(
                props.voiceStatus,
                props.voiceElapsedSeconds,
              )}
              aria-pressed={recording}
              onClick={() => {
                if (props.onVoiceSend && !recording) setVoiceConversation(true);
                else props.onVoiceClick();
              }}
              disabled={voiceBusy || (props.voiceDisabled && !recording) || Boolean(props.onVoiceSend && !recording && (props.working || props.busy || props.value.trim() || hasAttachments || props.queuedFollowups.length > 0))}
            >
              {recording ? (
                <Square size={15} fill="currentColor" />
              ) : voiceBusy ? (
                <LoaderCircle className="voice-spinner" size={20} />
              ) : (
                <Mic size={20} />
              )}
              <span>
                {recording
                  ? "Finish dictation"
                  : voiceBusy
                    ? "Please wait"
                    : props.onVoiceSend ? "Voice conversation" : "Talk to Manager"}
              </span>
            </button>
            <span className="manager-voice-note">
              {recording ? (
                <>
                  <AudioLines size={13} aria-hidden="true" />
                  {formatDuration(props.voiceElapsedSeconds)}
                </>
              ) : (
                props.onVoiceSend ? (props.value.trim() || hasAttachments ? "Send or clear your draft to start" : props.working ? "Available when Manager finishes" : "Tap to send · Replies spoken aloud") : "Voice → review → send"
              )}
            </span>
            {props.onVoiceSend && !recording ? <button className="button-quiet" type="button" disabled={voiceBusy || props.voiceDisabled} onClick={props.onVoiceClick}>Dictate a draft</button> : null}
          </div>
          </>}
        </div>
        ) : null}
        {props.runtimeHandoffNotice ? (
          <p className="manager-handoff-notice" role="status">
            {props.runtimeHandoffNotice}
          </p>
        ) : null}
        {hasAttachments ? (
          <div className="composer-attachments" aria-label="Attachments">
            {props.imageAttachments.map((attachment) => (
              <figure className="composer-attachment" key={attachment.id}>
                <DeskAttachmentPreview attachment={attachment} />
                <button
                  className="composer-attachment-remove"
                  type="button"
                  aria-label={`Remove ${attachment.name}`}
                  title={`Remove ${attachment.name}`}
                  onClick={() => props.onRemoveImageAttachment(attachment.id)}
                >
                  <X size={13} />
                </button>
              </figure>
            ))}
            {props.fileAttachments.map((attachment) => (
              <figure className="composer-attachment" key={attachment.id}>
                <span
                  className="composer-attachment-fallback"
                  title={attachment.name}
                >
                  <FileText size={17} />
                  <small>{attachment.name}</small>
                </span>
                <button
                  className="composer-attachment-remove"
                  type="button"
                  aria-label={`Remove ${attachment.name}`}
                  title={`Remove ${attachment.name}`}
                  onClick={() => props.onRemoveFileAttachment(attachment.id)}
                >
                  <X size={13} />
                </button>
              </figure>
            ))}
          </div>
        ) : null}
        {props.queuedFollowups.length > 0 ? (
          <div className="manager-queued" aria-label="Queued instructions">
            {props.queuedFollowups.map((queued) => (
              <QueuedFollowupRow
                busy={props.busy === true}
                key={queued.messageId}
                onDiscard={() =>
                  props.onDiscardQueuedFollowup(queued.messageId)
                }
                onEdit={() => props.onEditQueuedFollowup(queued.messageId)}
                onSteer={() => props.onSteerQueuedFollowup(queued.messageId)}
                queued={queued}
              />
            ))}
          </div>
        ) : null}
        <div className="manager-instruction">
          <input
            ref={fileInputRef}
            className="sr-only"
            type="file"
            multiple
            tabIndex={-1}
            aria-hidden="true"
            disabled={attachmentsDisabled || voiceConversation}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length > 0) props.onAddFiles(files);
            }}
          />
          <button
            className="icon-button compact"
            type="button"
            aria-label="Attach files"
            title="Attach files"
            disabled={attachmentsDisabled || voiceConversation}
            onClick={() => fileInputRef.current?.click()}
          >
            <Plus size={18} />
          </button>
          <textarea
            ref={textareaRef}
            aria-label="Instruction for Manager"
            disabled={props.disabled || voiceConversation}
            onChange={(event) => {
              lastEmittedValueRef.current = event.target.value;
              syncTextareaHeight(event.currentTarget, 26, 140);
              props.onChange(event.target.value);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              lastEmittedValueRef.current = event.currentTarget.value;
              syncTextareaHeight(event.currentTarget, 26, 140);
              props.onChange(event.currentTarget.value);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder="Or type what you need…"
            rows={1}
            defaultValue={props.value}
          />
          <button
            className="manager-send"
            type="button"
            aria-label="Send to Manager"
            title="Send to Manager"
            onClick={props.onSubmit}
            disabled={!canSubmit || voiceConversation}
          >
            <ArrowUp size={18} />
          </button>
        </div>
        </div>
      </div>
    </section>
  );
}

function DeskAttachmentPreview(props: {
  attachment: ComposerImageAttachment;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        className="composer-attachment-fallback"
        title={props.attachment.name}
      >
        <ImageIcon size={17} />
        <small>Preview unavailable</small>
      </span>
    );
  }
  return (
    <ImagePreview
      className="composer-attachment-preview"
      src={props.attachment.previewUrl}
      name={props.attachment.name}
      onError={() => setFailed(true)}
    />
  );
}

function QueuedFollowupRow(props: {
  queued: QueuedFollowupPreview;
  busy: boolean;
  onSteer(): void;
  onDiscard(): void;
  onEdit(): void;
}): ReactElement {
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(menuRef);
  const label = props.queued.message || "Image attachment";
  return (
    <div className="composer-queued-row">
      <span className="composer-queued-icon" aria-hidden="true">
        <MessageSquarePlus size={14} />
      </span>
      <span className="composer-queued-text" title={label}>
        {label}
      </span>
      {props.queued.attachments.length > 0 ? (
        <span
          className="composer-queued-attachments"
          title={`${props.queued.attachments.length} image attachment(s)`}
        >
          <ImageIcon size={12} />
          {props.queued.attachments.length}
        </span>
      ) : null}
      <div className="composer-queued-actions">
        <button
          className="composer-queued-steer"
          type="button"
          disabled={props.busy || props.queued.messageId.startsWith("local-")}
          title="Send now, interrupting the current turn"
          onClick={props.onSteer}
        >
          Steer
        </button>
        <button
          className="composer-queued-icon-button"
          type="button"
          aria-label="Discard queued message"
          title="Discard queued message"
          disabled={props.busy}
          onClick={props.onDiscard}
        >
          <Trash2 size={14} />
        </button>
        <details className="composer-queued-menu" ref={menuRef}>
          <summary
            aria-label="More actions for queued message"
            title="More actions"
          >
            <Ellipsis size={14} />
          </summary>
          <div className="composer-queued-menu-list" role="menu">
            <button
              type="button"
              role="menuitem"
              disabled={props.busy}
              onClick={() => {
                menuRef.current?.removeAttribute("open");
                props.onEdit();
              }}
            >
              <Pencil size={14} />
              <span>Edit message</span>
            </button>
          </div>
        </details>
      </div>
    </div>
  );
}

function voiceLabel(status: VoiceInputStatus, elapsedSeconds: number): string {
  if (status === "recording")
    return `Stop recording, ${formatDuration(elapsedSeconds)}`;
  if (status === "checking") return "Preparing local speech recognition";
  if (status === "transcribing") return "Transcribing locally";
  return "Talk to Manager with local speech recognition";
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
