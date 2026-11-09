import { useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent, KeyboardEvent, ReactElement, Ref } from "react";
import { ArrowUp, Ellipsis, FileText, Image as ImageIcon, LoaderCircle, MessageSquarePlus, Mic, Pencil, Plus, Square, Trash2, X } from "lucide-react";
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
import type { DeskExchangeSummary, DeskSession } from "../desk-sessions.js";
import { DESK_LOCAL_SESSION_KEY, deskRunStatusLabel } from "../desk-sessions.js";
import type { ComposerImageAttachment, QueuedFollowupPreview } from "./Composer.js";
import { DeskConversation } from "./DeskConversation.js";
import { DeskPanel } from "./DeskPanel.js";
import { DeskSessions } from "./DeskSessions.js";
import { DeskStrip } from "./DeskStrip.js";
import { ImagePreview } from "./ImagePreview.js";
import { RuntimeTargetPicker, targetLabel } from "./RuntimeTargetPicker.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import type { ComposerModelState } from "../composer-availability.js";
import { dataTransferHasFiles, filesFromDataTransfer, syncTextareaHeight } from "./composer-input.js";

// The floor's Manager composer is its own product piece, not the task
// composer with knobs hidden. The Manager's access is fixed by the Manager
// definition, so there is no access/owner/approval UI — only the message
// controls (attach, voice, runtime, send/stop) plus the one conversation
// entry point: New conversation, which lives in the always-visible composer
// toolbar so it cannot hide behind an open panel. The panel (history +
// current thread) and the input card are one fused card: the panel grows
// straight out of the input's top edge, same border, same radius, no seam.

interface DeskComposerProps {
  /** Whether any desk history, live run, or load is in flight — decides strip vs bare input. */
  hasContent: boolean;
  open: boolean;
  onToggleOpen(open: boolean): void;
  loading: boolean;
  // Conversation
  sessions: DeskSession[];
  selectedKey: string;
  onSelectSession(key: string): void;
  onNewConversation(): void;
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
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onQuoteMessage(text: string): void;
  onOpenAgentDetails(runId?: string | null): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
  supervisorMode?: ManagerSupervisorMode | undefined;
  supervisorTargetRunId?: string | null | undefined;
  onToggleSupervisor?: ((targetRunId?: string | null) => void) | undefined;
  // Collapsed strip
  exchange: DeskExchangeSummary | null;
  working: boolean;
  // Input
  value: string;
  placeholder: string;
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
  onVoiceClick(): void;
}

export function DeskComposer(props: DeskComposerProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const lastEmittedValueRef = useRef(props.value);
  const [dragDepth, setDragDepth] = useState(0);

  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    if (!(composingRef.current && props.value === lastEmittedValueRef.current)) {
      if (node.value !== props.value) node.value = props.value;
      lastEmittedValueRef.current = props.value;
    }
    syncTextareaHeight(node);
  }, [props.value, props.imageAttachments.length, props.fileAttachments.length]);

  const hasPastSessions = props.sessions.some((session) => session.key !== DESK_LOCAL_SESSION_KEY);
  const armedNew = props.selectedKey === DESK_LOCAL_SESSION_KEY;
  const hasAttachments = props.imageAttachments.length > 0 || props.fileAttachments.length > 0;
  const canSubmit = !props.disabled
    && !props.busy
    && props.voiceStatus === "idle"
    && (props.value.trim() !== "" || hasAttachments);
  const showStop = Boolean(props.canStop && props.value.trim() === "" && !hasAttachments);
  const attachmentsDisabled = props.attachmentsDisabled === true || props.disabled === true;
  const selectedRuntime = props.runtimeInventory?.runtimes.find((runtime) => runtime.id === props.runtimeTarget.runtimeId) ?? null;
  const selectedModel = props.modelCatalog?.models.find((model) => `${model.providerId ?? ""}/${model.modelId}` === `${props.runtimeTarget.model?.providerId ?? ""}/${props.runtimeTarget.model?.modelId}`) ?? null;
  const runtimeLabel = targetLabel(selectedRuntime, props.runtimeTarget, selectedModel);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) props.onSubmit();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (attachmentsDisabled) return;
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    event.preventDefault();
    props.onAddFiles(files);
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (attachmentsDisabled || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    setDragDepth((depth) => depth + 1);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (attachmentsDisabled || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = () => {
    setDragDepth((depth) => Math.max(0, depth - 1));
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragDepth(0);
    if (attachmentsDisabled) return;
    const files = filesFromDataTransfer(event.dataTransfer);
    if (files.length > 0) props.onAddFiles(files);
  };

  const inputCard = (
    <div
      className="composer-wrap"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {props.queuedFollowups.length > 0 ? (
        <div className="composer-queued desk-queued" aria-label="Queued messages">
          {props.queuedFollowups.map((queued) => (
            <QueuedFollowupRow
              busy={props.busy === true}
              key={queued.messageId}
              onDiscard={() => props.onDiscardQueuedFollowup(queued.messageId)}
              onEdit={() => props.onEditQueuedFollowup(queued.messageId)}
              onSteer={() => props.onSteerQueuedFollowup(queued.messageId)}
              queued={queued}
            />
          ))}
        </div>
      ) : null}
      <div
        className={`composer-card desk-composer-card${dragDepth > 0 ? " is-drop-target" : ""}`}
        onClick={(event) => {
          const target = event.target as HTMLElement | null;
          if (target && !target.closest("button, input, select, textarea, a, [role='button']")) {
            textareaRef.current?.focus();
          }
        }}
      >
        {dragDepth > 0 ? (
          <div className="composer-drop-hint" role="status">Drop files to attach</div>
        ) : null}
        {props.runtimeHandoffNotice ? (
          <p className="composer-handoff-notice" role="status">{props.runtimeHandoffNotice}</p>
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
                <span className="composer-attachment-fallback" title={attachment.name}>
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
        <textarea
          ref={textareaRef}
          aria-label="Message to the Manager"
          disabled={props.disabled}
          onFocus={() => {
            if (!props.open) {
              props.onToggleOpen(true);
            }
          }}
          onChange={(event) => {
            lastEmittedValueRef.current = event.target.value;
            syncTextareaHeight(event.currentTarget);
            props.onChange(event.target.value);
          }}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            lastEmittedValueRef.current = event.currentTarget.value;
            syncTextareaHeight(event.currentTarget);
            props.onChange(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={props.placeholder}
          rows={1}
          defaultValue={props.value}
        />
        {props.voiceStatus === "recording" && props.voicePartial ? (
          <p className="composer-voice-partial" role="status">{props.voicePartial}</p>
        ) : null}
        <div className="composer-toolbar">
          <div className="composer-toolbar-left">
            <input
              ref={fileInputRef}
              className="sr-only"
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              disabled={attachmentsDisabled}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length > 0) props.onAddFiles(files);
              }}
            />
            <button
              className="composer-icon-button"
              type="button"
              aria-label="Attach files"
              title="Attach files"
              disabled={attachmentsDisabled}
              onClick={() => fileInputRef.current?.click()}
            >
              <Plus size={20} />
            </button>
            {hasPastSessions ? (
              <button
                className="desk-new-conversation"
                type="button"
                disabled={armedNew}
                title="Start a new conversation with the Manager"
                onClick={props.onNewConversation}
              >
                <MessageSquarePlus size={15} />
                <span>New conversation</span>
              </button>
            ) : null}
          </div>

          <div className="composer-toolbar-right">
            <RuntimeTargetPicker
              runtimeInventory={props.runtimeInventory}
              runtimeTarget={props.runtimeTarget}
              modelCatalog={props.modelCatalog}
              disabled={props.runtimeDisabled === true}
              modelState={props.runtimeModelState}
              summaryLabel={runtimeLabel}
              summaryMode={props.runtimeInherited ? "default" : "custom"}
              switchHint={props.runtimeHandoffNotice ?? null}
              menuHeader={props.runtimeInherited ? (
                <div className="runtime-inherited-header">
                  <div className="runtime-inherited-note">Using the Manager's workspace runtime default.</div>
                  <button
                    className="runtime-inherit-button"
                    type="button"
                    onClick={() => props.onRuntimeTargetChange(props.runtimeTarget)}
                  >
                    Customize for this desk
                  </button>
                </div>
              ) : (
                <button className="runtime-inherit-button" type="button" onClick={props.onUseInheritedRuntime}>Use Manager default</button>
              )}
              onChange={props.onRuntimeTargetChange}
            />
            {props.voiceStatus === "recording" ? (
              <span className="voice-elapsed" aria-hidden="true">{formatDuration(props.voiceElapsedSeconds)}</span>
            ) : null}
            <button
              className={`voice-input-button state-${props.voiceStatus}`}
              type="button"
              aria-label={voiceLabel(props.voiceStatus, props.voiceElapsedSeconds)}
              title={voiceLabel(props.voiceStatus, props.voiceElapsedSeconds)}
              onClick={props.onVoiceClick}
              disabled={props.voiceDisabled || props.voiceStatus === "checking" || props.voiceStatus === "transcribing"}
            >
              {props.voiceStatus === "recording" ? (
                <Square size={13} fill="currentColor" />
              ) : props.voiceStatus === "idle" ? (
                <Mic size={20} />
              ) : (
                <LoaderCircle className="voice-spinner" size={19} />
              )}
            </button>
            <button
              className={`composer-submit${showStop ? " is-stop" : ""}`}
              type="button"
              aria-label={showStop ? "Stop the Manager" : "Send to the Manager"}
              onClick={showStop ? props.onStop : props.onSubmit}
              disabled={showStop ? props.busy : !canSubmit}
            >
              {showStop ? <Square size={12} strokeWidth={1.8} fill="currentColor" /> : <ArrowUp size={19} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (!props.hasContent) return inputCard;

  return (
    <div className={`desk-anchor${props.open ? " is-open" : ""}`}>
      {props.open ? (
        <DeskPanel>
          {/* The conversation state now lives on the session selector: the
              leading dot carries the tone and the row already shows the live
              status word and last activity, so the generic "Waiting for your
              next message" copy is dropped rather than duplicated. */}
          <div className="desk-card-head">
            <span className="desk-card-title">Manager</span>
            <DeskSessions
              sessions={props.sessions}
              selectedKey={props.selectedKey}
              supervisorTargetRunId={props.supervisorTargetRunId}
              onSelect={(key) => {
                if (key === DESK_LOCAL_SESSION_KEY) return;
                props.onSelectSession(key);
              }}
            />
            <div className="desk-card-actions">
              {props.onToggleSupervisor ? (
                <button
                  className={`desk-supervisor-toggle${props.supervisorMode === "review_and_continue" && props.supervisorTargetRunId === props.selectedKey ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={props.supervisorMode === "review_and_continue" && props.supervisorTargetRunId === props.selectedKey}
                  title={
                    props.supervisorMode === "review_and_continue"
                      ? props.supervisorTargetRunId === props.selectedKey
                        ? "Supervisor hook is active on this conversation. Click to detach."
                        : "Supervisor is active on another conversation. Click to attach here."
                      : "Attach Supervisor hook to this conversation"
                  }
                  onClick={() => {
                    const targetId = props.selectedKey === DESK_LOCAL_SESSION_KEY ? null : props.selectedKey;
                    props.onToggleSupervisor?.(targetId);
                  }}
                >
                  <span className="desk-supervisor-dot" />
                  <span>Supervisor</span>
                </button>
              ) : null}
              <button
                className="desk-card-close"
                type="button"
                aria-label="Hide Manager conversation"
                title="Hide Manager conversation"
                onClick={() => props.onToggleOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
          </div>
          <DeskConversation
            threadRef={props.threadRef}
            timeline={props.timeline}
            runs={props.runs}
            sessionKey={props.selectedKey}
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
            {...(props.onAbortToolCall ? { onAbortToolCall: props.onAbortToolCall } : {})}
          />
        </DeskPanel>
      ) : (
        <DeskStrip
          working={props.working}
          failed={props.exchange?.failed ?? false}
          runState={props.exchange ? deskRunStatusLabel(props.exchange.runStatus) : null}
          text={props.exchange?.text ?? ""}
          at={props.exchange?.at ?? ""}
          onToggle={() => props.onToggleOpen(true)}
        />
      )}
      {inputCard}
    </div>
  );
}

function DeskAttachmentPreview(props: { attachment: ComposerImageAttachment }): ReactElement {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="composer-attachment-fallback" title={props.attachment.name}>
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
      <span className="composer-queued-icon" aria-hidden="true"><MessageSquarePlus size={14} /></span>
      <span className="composer-queued-text" title={label}>{label}</span>
      {props.queued.attachments.length > 0 ? (
        <span className="composer-queued-attachments" title={`${props.queued.attachments.length} image attachment(s)`}>
          <ImageIcon size={12} />{props.queued.attachments.length}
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
          <summary aria-label="More actions for queued message" title="More actions"><Ellipsis size={14} /></summary>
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
  if (status === "recording") return `Stop recording, ${formatDuration(elapsedSeconds)}`;
  if (status === "checking") return "Preparing local speech recognition";
  if (status === "transcribing") return "Transcribing locally";
  return "Dictate with local speech recognition";
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
