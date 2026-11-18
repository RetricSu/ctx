import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent, KeyboardEvent, ReactElement } from "react";
import { ArrowUp, CalendarClock, Circle, CornerUpLeft, Ellipsis, FileText, Folder, GitBranch, GitCommitHorizontal, Image as ImageIcon, LoaderCircle, Mic, Pencil, Plus, Square, Trash2, X } from "lucide-react";
import type {
  AgentDefinition,
  AgentMention,
  AgentSquad,
  ImageAttachmentMetadata,
  RosterOwner,
  RuntimeInventory,
  RuntimeModelCatalog,
  RuntimeTarget,
  TaskAccessMode,
  TaskStartMode,
  WorktreeDiffSummary,
} from "../../../shared/ipc.js";
import { MENTION_LIMIT } from "../../../shared/mentions.js";
import { useWorktreeDiffSummary } from "../hooks/useWorktreeDiffSummary.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import type { VoiceInputStatus } from "../hooks/useVoiceInput.js";
import type { ComposerFileAttachment } from "../composer-files.js";
import type { ComposerAvailability, ComposerModelState } from "../composer-availability.js";
import { ComposerControls } from "./ComposerControls.js";
import { ImagePreview } from "./ImagePreview.js";
import { RuntimeTargetPicker, RuntimeTargetFields, useRuntimeModelCatalog, targetLabel } from "./RuntimeTargetPicker.js";
import { runtimeDisplayName } from "../../../shared/runtime-labels.js";
import { AgentAvatarMark } from "./agent-glyphs.js";
import { dataTransferHasFiles, filesFromDataTransfer, syncTextareaHeight } from "./composer-input.js";
import { addMention, filterMentionCandidates, mentionQueryAt, removeMention, stripMentionToken, updateMention, type MentionQuery } from "../composer-mentions.js";

export type { ComposerFileAttachment };

interface ComposerProps {
  projectName: string | null;
  branch: string | null;
  commit?: string | null | undefined;
  hasCommit?: boolean | undefined;
  onOpenCommitHistory?(): void;
  repoId?: string | null;
  taskId?: string | null;
  /** Fixture override. When set, live git polling is skipped. */
  diffSummary?: WorktreeDiffSummary | null;
  diffLoading?: boolean;
  initialDiffSummary?: WorktreeDiffSummary | null;
  diffRefreshKey?: unknown;
  onOpenFileTree?(): void;
  value: string;
  placeholder: string;
  disabled?: boolean;
  busy?: boolean;
  canStop?: boolean;
  accessMode: TaskAccessMode;
  /** Single source of truth for which pickers (and the composer input) are locked. */
  availability: ComposerAvailability;
  agents: AgentDefinition[];
  agentId: string | null;
  squads?: AgentSquad[];
  owner?: RosterOwner | null;
  onOwnerChange?(owner: RosterOwner): void;
  runtimeInventory: RuntimeInventory | null;
  runtimeTarget: RuntimeTarget;
  runtimeInherited?: boolean;
  modelCatalog: RuntimeModelCatalog | null;
  /** Raw model-catalog readiness; only the Model select of the runtime picker is gated on it. */
  runtimeModelState: ComposerModelState;
  runtimeSwitchHint?: string | null;
  runtimeHandoffNotice?: string | null;
  voiceStatus: VoiceInputStatus;
  voiceElapsedSeconds: number;
  /** Live partial transcript shown while streaming recognition runs. */
  voicePartial?: string;
  voiceDisabled?: boolean;
  imageAttachments: ComposerImageAttachment[];
  fileAttachments: ComposerFileAttachment[];
  attachmentsDisabled?: boolean;
  /** Follow-ups waiting for the Agent to finish the current turn. Shown in place of the context bar. */
  queuedFollowups: QueuedFollowupPreview[];
  /** Follow-ups parked for delayed delivery; shown with their send time and a cancel action. */
  scheduledFollowups?: ScheduledFollowupPreview[];
  /** Follow-up mode only: undefined hides the send-later option on the send button. */
  onScheduleSend?(deliverAt: string): void;
  onDiscardScheduledFollowup?(messageId: string): void;
  /** Roster Agents that can be @-mentioned here (active, owner excluded). Undefined disables the mention menu. */
  mentionCandidates?: AgentDefinition[];
  /** Structured mentions submitted with the message; rendered as To-chips inside the card. */
  mentions?: AgentMention[];
  onMentionsChange?(mentions: AgentMention[]): void;
  /** Floor/desk mode hides the task context bar: the Manager strip is the context. */
  showContext?: boolean;
  onSteerQueuedFollowup(messageId: string): void;
  onDiscardQueuedFollowup(messageId: string): void;
  onEditQueuedFollowup(messageId: string): void;
  onChange(value: string): void;
  onAddFiles(files: File[]): void;
  onRemoveImageAttachment(id: string): void;
  onRemoveFileAttachment(id: string): void;
  onSubmit(): void;
  onStop(): void;
  /** New-task mode only: undefined hides the picker; true starts the run now, false queues a todo. */
  startNow?: boolean;
  onStartNowChange?(value: boolean): void;
  /** New-task mode only: controls the first run after a task is queued. */
  todoStartMode?: TaskStartMode;
  onTodoStartModeChange?(value: TaskStartMode): void;
  /** Local datetime-local value used by the one-shot scheduled mode. */
  scheduledAt?: string;
  onScheduledAtChange?(value: string): void;
  onAccessModeChange(value: TaskAccessMode): void;
  onAgentChange(agentId: string): void;
  onRuntimeTargetChange(value: RuntimeTarget): void;
  onUseInheritedRuntime(): void;
  onVoiceClick(): void;
}

export interface ComposerImageAttachment {
  id: string;
  name: string;
  previewUrl: string;
}

export interface QueuedFollowupPreview {
  messageId: string;
  message: string;
  attachments: ImageAttachmentMetadata[];
}

export interface ScheduledFollowupPreview {
  messageId: string;
  message: string;
  /** ISO timestamp of the planned delivery. */
  deliverAt: string;
  attachments?: ImageAttachmentMetadata[];
}

interface ComposerMentionChipProps {
  mention: AgentMention;
  candidate?: AgentDefinition | undefined;
  repoId: string | null;
  runtimeInventory: RuntimeInventory | null;
  disabled?: boolean | undefined;
  onUpdate(updated: AgentMention): void;
  onRemove(): void;
}

function ComposerMentionChip(props: ComposerMentionChipProps): ReactElement {
  const agentDefault: RuntimeTarget = props.candidate?.runtimeDefaults ?? {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  };
  const isOverridden = Boolean(props.mention.runtimeOverride);
  const currentTarget = props.mention.runtimeOverride ?? agentDefault;
  const { catalog, state: modelState } = useRuntimeModelCatalog(props.repoId, currentTarget);

  const compactLabel = currentTarget.model?.modelId
    ? `${runtimeDisplayName(currentTarget.runtimeId)} · ${currentTarget.model.modelId}`
    : currentTarget.profileId
      ? `${runtimeDisplayName(currentTarget.runtimeId)} (${currentTarget.profileId})`
      : runtimeDisplayName(currentTarget.runtimeId);

  return (
    <span className={`chip composer-mention-chip${isOverridden ? " is-overridden" : ""}`}>
      <span className="composer-mention-name">@{props.mention.name}</span>
      <RuntimeTargetPicker
        runtimeInventory={props.runtimeInventory}
        runtimeTarget={currentTarget}
        modelCatalog={catalog}
        disabled={props.disabled === true}
        modelState={modelState}
        summaryLabel={isOverridden ? compactLabel : "Default"}
        summaryMode={isOverridden ? "custom" : "default"}
        menuHeader={isOverridden ? (
          <button
            className="runtime-inherit-button"
            type="button"
            onClick={() => props.onUpdate({ ...props.mention, runtimeOverride: null })}
          >
            Use {props.mention.name}&apos;s default
          </button>
        ) : (
          <div className="runtime-inherited-header">
            <div className="runtime-inherited-note">Inheriting {props.mention.name}&apos;s default runtime. Pick below to override.</div>
          </div>
        )}
        onChange={(newTarget) => props.onUpdate({ ...props.mention, runtimeOverride: newTarget })}
      />
      <button
        className="composer-mention-remove"
        type="button"
        aria-label={`Remove ${props.mention.name}`}
        title={`Remove ${props.mention.name}`}
        onClick={props.onRemove}
      >
        <X size={12} />
      </button>
    </span>
  );
}

export function Composer(props: ComposerProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const lastEmittedValueRef = useRef(props.value);
  const [dragDepth, setDragDepth] = useState(0);
  const mentions = props.mentions ?? [];
  const mentionEnabled = props.mentionCandidates !== undefined && mentions.length < MENTION_LIMIT;
  // Initialized from the initial value so fixtures with a trailing "@query" open the menu.
  const [mentionToken, setMentionToken] = useState<MentionQuery | null>(() => mentionQueryAt(props.value, props.value.length));
  const [mentionIndex, setMentionIndex] = useState(0);
  const [pendingMention, setPendingMention] = useState<AgentDefinition | null>(null);
  const mentionChoices = mentionEnabled && mentionToken
    ? filterMentionCandidates(props.mentionCandidates ?? [], mentionToken.query, new Set(mentions.map((mention) => mention.agentId)))
    : [];
  const mentionMenuOpen = !pendingMention && mentionToken !== null && mentionChoices.length > 0;
  useLayoutEffect(() => {
    const menu = mentionMenuRef.current;
    const item = menu?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!menu || !item) return;
    // Scroll only the options, never the surrounding conversation.
    if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight;
    }
  }, [mentionIndex, mentionToken?.query, mentionMenuOpen]);
  const updateMentionToken = (value: string, caret: number) => {
    setPendingMention(null);
    setMentionToken(mentionEnabled ? mentionQueryAt(value, caret) : null);
    setMentionIndex(0);
  };
  const pickMention = (agent: AgentDefinition, runtimeTarget?: RuntimeTarget) => {
    if (!mentionToken) return;
    const caret = textareaRef.current?.selectionStart ?? props.value.length;
    const next = stripMentionToken(props.value, mentionToken, caret);
    lastEmittedValueRef.current = next;
    props.onChange(next);
    props.onMentionsChange?.(addMention(mentions, { agentId: agent.id, name: agent.name, ...(runtimeTarget ? { runtimeOverride: runtimeTarget } : {}) }));
    setPendingMention(null);
    setMentionToken(null);
    setMentionIndex(0);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(mentionToken.start, mentionToken.start);
    });
  };
  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    if (!(composingRef.current && props.value === lastEmittedValueRef.current)) {
      if (node.value !== props.value) node.value = props.value;
      lastEmittedValueRef.current = props.value;
    }
    syncTextareaHeight(node);
  }, [props.value, props.imageAttachments.length, props.fileAttachments.length, props.runtimeHandoffNotice]);

  useEffect(() => {
    if (props.taskId === null && !props.disabled) {
      textareaRef.current?.focus();
    }
  }, [props.taskId, props.disabled]);
  const liveDiff = useWorktreeDiffSummary(
    props.diffSummary !== undefined ? null : props.repoId,
    props.taskId,
    props.diffRefreshKey !== undefined ? props.diffRefreshKey : props.busy,
    props.initialDiffSummary,
  );
  const diffSummary = props.diffSummary !== undefined ? props.diffSummary : liveDiff.summary;
  const diffLoading = props.diffLoading !== undefined ? props.diffLoading : liveDiff.loading;
  const attachmentsDisabled = props.attachmentsDisabled === true || props.disabled === true;
  const currentCommit = diffSummary?.tipHead ?? props.commit ?? diffSummary?.baseHead ?? null;
  const commitLabel = currentCommit
    ? currentCommit.slice(0, 7)
    : props.hasCommit === false
      ? "No commits"
      : "Commits";
  const commitTitle = currentCommit
    ? `Commit ${currentCommit.slice(0, 7)} · View commit history`
    : props.hasCommit === false
      ? "No commits in repository"
      : "View commit history";
  const selectedRuntime = props.runtimeInventory?.runtimes.find((runtime) => runtime.id === props.runtimeTarget.runtimeId) ?? null;
  const selectedOwner = props.owner ?? (props.agentId ? { type: "agent" as const, id: props.agentId } : null);
  const selectedModel = props.modelCatalog?.models.find((model) => `${model.providerId ?? ""}/${model.modelId}` === `${props.runtimeTarget.model?.providerId ?? ""}/${props.runtimeTarget.model?.modelId}`) ?? null;
  const resolvedRuntimeLabel = targetLabel(selectedRuntime, props.runtimeTarget, selectedModel);
  const runtimeLabel = resolvedRuntimeLabel;
  const hasAttachments = props.imageAttachments.length > 0 || props.fileAttachments.length > 0;
  const scheduledFollowups = props.scheduledFollowups ?? [];
  const canSubmit = !props.disabled
    && !props.busy
    && !pendingMention
    && props.voiceStatus === "idle"
    && (props.value.trim() !== "" || hasAttachments);
  // Scheduling works while the Agent is busy: the message simply waits for its time.
  const canSchedule = props.onScheduleSend !== undefined
    && !props.disabled
    && !pendingMention
    && props.voiceStatus === "idle"
    && (props.value.trim() !== "" || hasAttachments);
  const showStop = Boolean(props.canStop && props.value.trim() === "" && !hasAttachments);
  const [sendLaterOpen, setSendLaterOpen] = useState(false);
  const [sendLaterAt, setSendLaterAt] = useState("");
  const sendLaterValid = (() => {
    if (!sendLaterAt) return false;
    const parsed = new Date(sendLaterAt).getTime();
    return Number.isFinite(parsed) && parsed > Date.now();
  })();
  const confirmSendLater = () => {
    if (!sendLaterValid || !props.onScheduleSend) return;
    props.onScheduleSend(new Date(sendLaterAt).toISOString());
    setSendLaterOpen(false);
    setSendLaterAt("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionMenuOpen && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((index) => (index + 1) % mentionChoices.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((index) => (index - 1 + mentionChoices.length) % mentionChoices.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        const choice = mentionChoices[Math.min(mentionIndex, mentionChoices.length - 1)];
        if (choice) setPendingMention(choice);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionToken(null);
        return;
      }
    }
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

  return (
    <div
      className="composer-wrap task-composer"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {props.queuedFollowups.length > 0 || scheduledFollowups.length > 0 ? (
        <div className="composer-queued" aria-label="Queued messages">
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
          {scheduledFollowups.map((scheduled) => (
            <ScheduledFollowupRow
              key={scheduled.messageId}
              onDiscard={() => props.onDiscardScheduledFollowup?.(scheduled.messageId)}
              scheduled={scheduled}
            />
          ))}
        </div>
      ) : props.showContext !== false ? (
        <div className="composer-context" aria-label="Task context">
          <span><Folder size={17} /><span className="composer-context-name" title={props.projectName ?? "No project"}>{props.projectName ?? "No project"}</span></span>
          {props.onOpenCommitHistory ? (
            <button
              className="composer-context-entry has-action"
              type="button"
              onClick={props.onOpenCommitHistory}
              title={commitTitle}
              aria-label={commitTitle}
            >
              <GitCommitHorizontal size={17} aria-hidden="true" />
              <span className="composer-context-name">{commitLabel}</span>
            </button>
          ) : (
            <span className="composer-context-entry" title={commitTitle}>
              <GitCommitHorizontal size={17} aria-hidden="true" />
              <span className="composer-context-name">{commitLabel}</span>
            </span>
          )}
          <span><GitBranch size={17} /><span className="composer-context-name" title={props.branch ?? "current branch"}>{props.branch ?? "current branch"}</span></span>
          <WorktreeDiffBadge summary={diffSummary} loading={diffLoading} {...(props.onOpenFileTree ? { onOpen: props.onOpenFileTree } : {})} />
        </div>
      ) : null}
      <div className={`composer-card${dragDepth > 0 ? " is-drop-target" : ""}`}>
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
                <AttachmentPreview attachment={attachment} />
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
        {mentions.length > 0 ? (
          <div className="composer-mentions" aria-label="Direct mentions">
            <span className="composer-mentions-label">To:</span>
            {mentions.map((mention) => (
              <ComposerMentionChip
                key={mention.agentId}
                mention={mention}
                candidate={props.mentionCandidates?.find((agent) => agent.id === mention.agentId)}
                repoId={props.repoId ?? null}
                runtimeInventory={props.runtimeInventory}
                disabled={props.disabled || props.availability.runtimeLocked}
                onUpdate={(updated) => props.onMentionsChange?.(updateMention(mentions, updated))}
                onRemove={() => props.onMentionsChange?.(removeMention(mentions, mention.agentId))}
              />
            ))}
          </div>
        ) : null}
        {mentionMenuOpen ? (
          <div ref={mentionMenuRef} className="menu-panel composer-mention-menu" role="listbox" aria-label="Mention an Agent for a read-only direct reply">
            {mentionChoices.map((agent, index) => (
              <button
                className={`menu-item composer-mention-item${index === mentionIndex ? " is-active" : ""}`}
                key={agent.id}
                type="button"
                role="option"
                aria-selected={index === mentionIndex}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setMentionIndex(index)}
                onClick={() => setPendingMention(agent)}
              >
                <AgentAvatarMark agent={agent} glyphSize={14} />
                <span><strong>{agent.name}</strong><small>Read-only direct reply</small></span>
              </button>
            ))}
          </div>
        ) : null}
        {pendingMention ? (
          <MentionModelStep
            agent={pendingMention}
            repoId={props.repoId ?? null}
            defaultTarget={pendingMention.runtimeDefaults ?? props.runtimeTarget}
            inventory={props.runtimeInventory}
            fallbackCatalog={props.modelCatalog}
            onBack={() => { setPendingMention(null); textareaRef.current?.focus(); }}
            onConfirm={(target) => pickMention(pendingMention, target)}
          />
        ) : null}
        <textarea
          ref={textareaRef}
          aria-label="Message"
          disabled={props.disabled}
          onChange={(event) => {
            lastEmittedValueRef.current = event.target.value;
            syncTextareaHeight(event.currentTarget);
            updateMentionToken(event.target.value, event.target.selectionStart ?? event.target.value.length);
            props.onChange(event.target.value);
          }}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            lastEmittedValueRef.current = event.currentTarget.value;
            syncTextareaHeight(event.currentTarget);
            updateMentionToken(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length);
            props.onChange(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          onSelect={(event) => updateMentionToken(event.currentTarget.value, event.currentTarget.selectionStart ?? 0)}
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
              <Plus size={18} />
            </button>
            <ComposerControls
              availability={props.availability}
              accessMode={props.accessMode}
              onAccessModeChange={props.onAccessModeChange}
              {...(props.startNow !== undefined ? {
                startNow: props.startNow,
                onStartNowChange: props.onStartNowChange,
                todoStartMode: props.todoStartMode,
                onTodoStartModeChange: props.onTodoStartModeChange,
                scheduledAt: props.scheduledAt,
                onScheduledAtChange: props.onScheduledAtChange,
              } : {})}
              agents={props.agents}
              squads={props.squads ?? []}
              owner={props.owner ?? null}
              agentId={props.agentId}
              {...(props.onOwnerChange ? { onOwnerChange: props.onOwnerChange } : {})}
              {...(props.onAgentChange ? { onAgentChange: props.onAgentChange } : {})}
            />
          </div>

          <div className="composer-toolbar-right">
            {selectedOwner?.type === "squad" ? null : (
            <RuntimeTargetPicker
              runtimeInventory={props.runtimeInventory}
              runtimeTarget={props.runtimeTarget}
              modelCatalog={props.modelCatalog}
              disabled={props.availability.runtimeLocked}
              modelState={props.runtimeModelState}
              summaryLabel={runtimeLabel}
              summaryMode={props.runtimeInherited ? "default" : "custom"}
              menuHeader={
                <div className="runtime-inherited-header">
                  <span
                    className="runtime-inherited-note"
                    title={props.runtimeInherited ? "Using the Agent or workspace runtime default." : "Using a custom runtime for this task."}
                  >
                    {props.runtimeInherited ? "Agent / workspace default" : "Custom for this task"}
                  </span>
                  <button
                    className="runtime-inherit-button button-quiet"
                    type="button"
                    aria-label={props.runtimeInherited ? "Customize runtime for this task" : "Use Agent default"}
                    onClick={() => props.runtimeInherited ? props.onRuntimeTargetChange(props.runtimeTarget) : props.onUseInheritedRuntime()}
                  >
                    {props.runtimeInherited ? "Customize" : "Use default"}
                  </button>
                </div>
              }
              switchHint={props.runtimeSwitchHint ?? null}
              onChange={props.onRuntimeTargetChange}
            />
            )}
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
                <Mic size={18} />
              ) : (
                <LoaderCircle className="voice-spinner" size={19} />
              )}
            </button>
            {props.onScheduleSend && !showStop ? (
              <div className="composer-send-later">
                <button
                  className="composer-send-later-toggle"
                  type="button"
                  aria-label="Schedule send"
                  aria-expanded={sendLaterOpen}
                  title="Schedule this message for later"
                  disabled={!canSchedule && !sendLaterOpen}
                  onClick={() => setSendLaterOpen((open) => !open)}
                >
                  <CalendarClock size={16} />
                </button>
                {sendLaterOpen ? (
                  <div className="composer-send-later-menu" role="dialog" aria-label="Schedule this message">
                    <label className="composer-send-later-label">
                      <span>Send at</span>
                      <input
                        type="datetime-local"
                        value={sendLaterAt}
                        onChange={(event) => setSendLaterAt(event.target.value)}
                      />
                    </label>
                    <p className="composer-send-later-note">This one message sends at the chosen time. The task itself is not scheduled.</p>
                    {sendLaterAt && !sendLaterValid ? (
                      <p className="composer-send-later-error" role="alert">Choose a time in the future.</p>
                    ) : null}
                    <div className="composer-send-later-actions">
                      <button type="button" className="button-quiet" onClick={() => { setSendLaterOpen(false); setSendLaterAt(""); }}>Cancel</button>
                      <button
                        type="button"
                        className="button-primary"
                        disabled={!sendLaterValid}
                        onClick={confirmSendLater}
                      >
                        Schedule send
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            <button
              className={`composer-submit${showStop ? " is-stop" : ""}`}
              type="button"
              aria-label={showStop ? "Stop task" : "Send"}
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
}

function WorktreeDiffBadge(props: {
  summary: WorktreeDiffSummary | null;
  loading?: boolean;
  onOpen?(): void;
}): ReactElement | null {
  if (props.loading && !props.summary) {
    return (
      <span className="composer-diff is-loading" role="status" aria-label="Loading diff summary" title="Loading diff summary…">
        <LoaderCircle size={13} className="spin composer-diff-spinner" aria-hidden="true" />
      </span>
    );
  }
  if (!props.summary) return null;
  const summary = props.summary;
  if (summary.changed === 0 && summary.untracked === 0) {
    if (props.loading) {
      return (
        <span className="composer-diff is-loading" role="status" aria-label="Loading diff summary" title="Loading diff summary…">
          <LoaderCircle size={13} className="spin composer-diff-spinner" aria-hidden="true" />
        </span>
      );
    }
    return null;
  }
  const label = worktreeDiffLabel(summary);
  const hasLineDiff = summary.additions > 0 || summary.deletions > 0;
  const loadingClass = props.loading ? " is-refreshing" : "";
  const inner = (
    <>
      {summary.dirty
        ? <Circle size={12} fill="currentColor" strokeWidth={2} className="composer-diff-dirty" aria-hidden="true" />
        : <GitCommitHorizontal size={13} strokeWidth={2} className="composer-diff-committed" aria-hidden="true" />}
      {summary.additions > 0 ? <em className="diff-add">+{summary.additions}</em> : null}
      {summary.deletions > 0 ? <em className="diff-del">-{summary.deletions}</em> : null}
      {summary.changed > 0 && !hasLineDiff
        ? <span>{summary.changed} {summary.changed === 1 ? "file" : "files"}</span>
        : null}
      {summary.untracked > 0 ? (
        <>
          {summary.changed > 0 || hasLineDiff
            ? <span className="composer-diff-sep" aria-hidden="true">·</span>
            : null}
          <span className="composer-diff-untracked">{summary.untracked}</span>
        </>
      ) : null}
      {props.loading ? <LoaderCircle size={11} className="spin composer-diff-spinner" aria-hidden="true" /> : null}
    </>
  );
  if (props.onOpen) {
    return (
      <button className={`composer-diff${loadingClass}`} type="button" aria-label={label} title={label} onClick={props.onOpen}>
        {inner}
      </button>
    );
  }
  return <span className={`composer-diff${loadingClass}`} aria-label={label} title={label}>{inner}</span>;
}

function worktreeDiffLabel(summary: WorktreeDiffSummary): string {
  const parts: string[] = [];
  if (summary.dirty) parts.push("uncommitted changes");
  else parts.push("committed");
  if (summary.changed > 0) parts.push(`${summary.changed} changed file${summary.changed === 1 ? "" : "s"}`);
  if (summary.additions > 0) parts.push(`+${summary.additions}`);
  if (summary.deletions > 0) parts.push(`−${summary.deletions}`);
  if (summary.untracked > 0) parts.push(`${summary.untracked} untracked file${summary.untracked === 1 ? "" : "s"}`);
  if (summary.frozen) return `${parts.join(", ")}. Recorded task changes. Review changes`;
  return `${parts.join(", ")}. Review changes`;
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
      <span className="composer-queued-icon" aria-hidden="true"><CornerUpLeft size={14} /></span>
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

function ScheduledFollowupRow(props: {
  scheduled: ScheduledFollowupPreview;
  onDiscard(): void;
}): ReactElement {
  const label = props.scheduled.message || "Image attachment";
  const when = new Date(props.scheduled.deliverAt);
  const whenLabel = Number.isFinite(when.getTime())
    ? when.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : props.scheduled.deliverAt;
  return (
    <div className="composer-queued-row composer-scheduled-row">
      <span className="composer-queued-icon" aria-hidden="true"><CalendarClock size={14} /></span>
      <span className="composer-queued-text" title={label}>{label}</span>
      <span className="composer-scheduled-when" title={`Scheduled to send at ${whenLabel}`}>Sends {whenLabel}</span>
      {props.scheduled.attachments && props.scheduled.attachments.length > 0 ? (
        <span className="composer-queued-attachments" title={`${props.scheduled.attachments.length} image attachment(s)`}>
          <ImageIcon size={12} />{props.scheduled.attachments.length}
        </span>
      ) : null}
      <div className="composer-queued-actions">
        <button
          className="composer-queued-icon-button"
          type="button"
          aria-label="Cancel scheduled send"
          title="Cancel scheduled send"
          onClick={props.onDiscard}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

function AttachmentPreview(props: { attachment: ComposerImageAttachment }): ReactElement {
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

function MentionModelStep(props: {
  agent: AgentDefinition;
  repoId: string | null;
  defaultTarget: RuntimeTarget;
  inventory: RuntimeInventory | null;
  fallbackCatalog: RuntimeModelCatalog | null;
  onBack(): void;
  onConfirm(target?: RuntimeTarget): void;
}): ReactElement {
  const [custom, setCustom] = useState(false);
  const [target, setTarget] = useState(props.defaultTarget);
  const models = useRuntimeModelCatalog(props.repoId, target);
  return (
    <div
      className="runtime-menu composer-mention-model"
      role="dialog"
      aria-label={`Choose model for ${props.agent.name}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          props.onBack();
        }
      }}
    >
      <div className="composer-mention-model-heading">
        <button type="button" className="button-quiet" onClick={props.onBack}>Back</button>
        <strong>{props.agent.name}</strong>
      </div>
      <label>
        <span>Model mode</span>
        <select autoFocus value={custom ? "custom" : "default"} onChange={(event) => setCustom(event.target.value === "custom")}>
          <option value="default">Default</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {custom ? (
        <RuntimeTargetFields
          runtimeInventory={props.inventory}
          runtimeTarget={target}
          modelCatalog={props.repoId ? models.catalog : props.fallbackCatalog}
          modelState={props.repoId ? (models.state === "idle" ? "loading" : models.state) : "ready"}
          onChange={setTarget}
        />
      ) : (
        <p className="runtime-inherited-note">{targetLabel(props.inventory?.runtimes.find((runtime) => runtime.id === props.defaultTarget.runtimeId) ?? null, props.defaultTarget, null)}</p>
      )}
      {custom && models.state === "error" ? <button type="button" className="button-quiet" onClick={models.retry}>Retry model list</button> : null}
      <button type="button" className="button-primary" onClick={() => props.onConfirm(custom ? target : undefined)}>Add mention</button>
    </div>
  );
}
