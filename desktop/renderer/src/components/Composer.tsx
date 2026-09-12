import { useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent, KeyboardEvent, ReactElement } from "react";
import { ArrowUp, Check, ChevronDown, ChevronRight, Circle, Clock3, CornerUpLeft, Ellipsis, FileText, Folder, GitBranch, GitCommitHorizontal, Hand, Image as ImageIcon, Laptop, ListTodo, LoaderCircle, Mic, Pencil, Play, Plus, Search, Shield, ShieldAlert, Square, Trash2, X } from "lucide-react";
import type {
  AgentDefinition,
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
import { rosterOwnersEqual } from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { useWorktreeDiffSummary } from "../hooks/useWorktreeDiffSummary.js";
import { AgentAvatarMark, agentGlyph, agentTileStyle } from "./agent-glyphs.js";
import type { VoiceInputStatus } from "../hooks/useVoiceInput.js";
import type { ComposerFileAttachment } from "../composer-files.js";
import { ImagePreview } from "./ImagePreview.js";
import { RuntimeTargetPicker, targetLabel } from "./RuntimeTargetPicker.js";
import { dataTransferHasFiles, filesFromDataTransfer, syncTextareaHeight } from "./composer-input.js";

export type { ComposerFileAttachment };

interface ComposerProps {
  projectName: string | null;
  branch: string | null;
  repoId?: string | null;
  taskId?: string | null;
  /** Fixture override. When set, live git polling is skipped. */
  diffSummary?: WorktreeDiffSummary | null;
  onOpenFileTree?(): void;
  value: string;
  placeholder: string;
  disabled?: boolean;
  busy?: boolean;
  canStop?: boolean;
  accessMode: TaskAccessMode;
  accessDisabled?: boolean;
  agents: AgentDefinition[];
  agentId: string | null;
  agentDisabled?: boolean;
  squads?: AgentSquad[];
  owner?: RosterOwner | null;
  onOwnerChange?(owner: RosterOwner): void;
  runtimeInventory: RuntimeInventory | null;
  runtimeTarget: RuntimeTarget;
  runtimeInherited?: boolean;
  modelCatalog: RuntimeModelCatalog | null;
  runtimeDisabled?: boolean;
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
  startNowDisabled?: boolean;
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

function localDateTimeInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Composer(props: ComposerProps): ReactElement {
  const accessMenuRef = useRef<HTMLDetailsElement>(null);
  const startNowMenuRef = useRef<HTMLDetailsElement>(null);
  const agentMenuRef = useRef<HTMLDetailsElement>(null);
  const ownerSearchRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const lastEmittedValueRef = useRef(props.value);
  const [dragDepth, setDragDepth] = useState(0);
  const [ownerQuery, setOwnerQuery] = useState("");
  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    if (!(composingRef.current && props.value === lastEmittedValueRef.current)) {
      if (node.value !== props.value) node.value = props.value;
      lastEmittedValueRef.current = props.value;
    }
    syncTextareaHeight(node);
  }, [props.value, props.imageAttachments.length, props.fileAttachments.length, props.runtimeHandoffNotice]);
  useDismissibleDetails(accessMenuRef, startNowMenuRef, agentMenuRef);
  const liveDiffSummary = useWorktreeDiffSummary(
    props.diffSummary !== undefined ? null : props.repoId,
    props.taskId,
    props.busy,
  );
  const diffSummary = props.diffSummary !== undefined ? props.diffSummary : liveDiffSummary;
  const attachmentsDisabled = props.attachmentsDisabled === true || props.disabled === true;
  const selectedRuntime = props.runtimeInventory?.runtimes.find((runtime) => runtime.id === props.runtimeTarget.runtimeId) ?? null;
  const activeSquads = (props.squads ?? []).filter((squad) => squad.status === "active");
  const ownerFilter = ownerQuery.trim().toLowerCase();
  const visibleAgents = props.agents.filter((agent) => agent.status === "active" && matchesOwnerFilter(ownerFilter, agent.name, agent.description, agent.workspaceMode));
  const visibleSquads = activeSquads.filter((squad) => {
    const leader = props.agents.find((agent) => agent.id === squad.leaderAgentId);
    return matchesOwnerFilter(ownerFilter, squad.name, squad.description, leader?.name);
  });
  const selectedOwner = props.owner ?? (props.agentId ? { type: "agent" as const, id: props.agentId } : null);
  const selectedSquad = selectedOwner?.type === "squad" ? activeSquads.find((squad) => squad.id === selectedOwner.id) ?? null : null;
  const selectedAgent = selectedSquad
    ? props.agents.find((agent) => agent.id === selectedSquad.leaderAgentId) ?? null
    : props.agents.find((agent) => agent.id === selectedOwner?.id || agent.id === props.agentId) ?? null;
  const selectedOwnerColor = selectedSquad?.color ?? selectedAgent?.color ?? "#5b6ee1";
  const selectedOwnerName = selectedSquad?.name ?? selectedAgent?.name ?? "Choose Agent";
  const chooseOwner = (owner: RosterOwner) => {
    if (props.onOwnerChange) props.onOwnerChange(owner);
    else if (owner.type === "agent") props.onAgentChange(owner.id);
    agentMenuRef.current?.removeAttribute("open");
  };
  const selectedModel = props.modelCatalog?.models.find((model) => `${model.providerId ?? ""}/${model.modelId}` === `${props.runtimeTarget.model?.providerId ?? ""}/${props.runtimeTarget.model?.modelId}`) ?? null;
  const resolvedRuntimeLabel = targetLabel(selectedRuntime, props.runtimeTarget, selectedModel);
  const runtimeLabel = props.runtimeInherited ? `Agent default · ${resolvedRuntimeLabel}` : resolvedRuntimeLabel;
  const hasAttachments = props.imageAttachments.length > 0 || props.fileAttachments.length > 0;
  const canSubmit = !props.disabled
    && !props.busy
    && props.voiceStatus === "idle"
    && (props.value.trim() !== "" || hasAttachments);
  const showStop = Boolean(props.canStop && props.value.trim() === "" && !hasAttachments);
  const todoLabel = props.startNow ? "Start now" : "Todo";
  const todoStartMode = props.todoStartMode ?? "manual";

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

  return (
    <div
      className="composer-wrap"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {props.queuedFollowups.length > 0 ? (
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
        </div>
      ) : props.showContext !== false ? (
        <div className="composer-context" aria-label="Task context">
          <span><Folder size={17} />{props.projectName ?? "No project"}</span>
          <span><Laptop size={17} />Local</span>
          <span><GitBranch size={17} />{props.branch ?? "current branch"}</span>
          <WorktreeDiffBadge summary={diffSummary} {...(props.onOpenFileTree ? { onOpen: props.onOpenFileTree } : {})} />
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
        <textarea
          ref={textareaRef}
          aria-label="Message"
          disabled={props.disabled}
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
            <details className={`access-picker access-${props.accessMode}${props.accessDisabled ? " is-disabled" : ""}`} ref={accessMenuRef}>
              <summary
                aria-label="Agent access permissions"
                onClick={(event) => { if (props.accessDisabled) event.preventDefault(); }}
              >
                {accessIcon(props.accessMode)}
                <span>{accessLabel(props.accessMode)}</span>
                <ChevronDown size={14} />
              </summary>
              <div className="access-menu" role="menu" aria-label="How should agent actions be approved?">
                <div className="access-menu-heading">How should agent actions be approved?</div>
                {ACCESS_OPTIONS.map((option) => (
                  <button
                    className={option.value === props.accessMode ? "is-selected" : ""}
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option.value === props.accessMode}
                    onClick={() => {
                      props.onAccessModeChange(option.value);
                      accessMenuRef.current?.removeAttribute("open");
                    }}
                  >
                    {accessIcon(option.value)}
                    <span><strong>{option.label}</strong><small>{option.detail}</small></span>
                    {option.value === props.accessMode ? <Check size={17} /> : null}
                  </button>
                ))}
              </div>
            </details>
            {props.startNow !== undefined ? (
              <details
                className={`start-now-picker${props.startNow ? " is-start-now" : " is-todo"}${props.startNowDisabled ? " is-disabled" : ""}`}
                ref={startNowMenuRef}
              >
                <summary
                  aria-label="Choose when this new task should start"
                  onClick={(event) => { if (props.startNowDisabled) event.preventDefault(); }}
                >
                  {props.startNow ? <Play size={14} /> : todoStartMode === "scheduled" ? <Clock3 size={14} /> : <ListTodo size={14} />}
                  <span>{todoStartMode === "scheduled" && !props.startNow ? "Scheduled" : todoLabel}</span>
                  <ChevronDown size={14} />
                </summary>
                <div className="start-now-menu" role="menu" aria-label="When should this new task start?">
                  <div className="access-menu-heading">When should this new task start?</div>
                  <button
                    className={props.startNow ? "is-selected" : ""}
                    type="button"
                    role="menuitemradio"
                    aria-checked={props.startNow}
                    onClick={() => {
                      props.onStartNowChange?.(true);
                      props.onTodoStartModeChange?.("manual");
                      props.onScheduledAtChange?.("");
                      startNowMenuRef.current?.removeAttribute("open");
                    }}
                  >
                    <Play size={15} />
                    <span><strong>Start now</strong><small>Run the agent immediately</small></span>
                    {props.startNow ? <Check size={17} /> : null}
                  </button>
                  {props.startNow ? (
                    <button
                      className="todo-entry"
                      type="button"
                      onClick={() => {
                        props.onStartNowChange?.(false);
                        props.onTodoStartModeChange?.("manual");
                        props.onScheduledAtChange?.("");
                      }}
                    >
                      <ListTodo size={15} />
                      <span><strong>Todo</strong><small>Choose when it should run</small></span>
                      <ChevronRight size={16} />
                    </button>
                  ) : (
                    <div className="todo-start-options" role="group" aria-label="Todo start mode">
                      <div className="todo-start-heading">Todo</div>
                      <button
                        className={todoStartMode === "manual" ? "is-selected" : ""}
                        type="button"
                        role="menuitemradio"
                        aria-checked={todoStartMode === "manual"}
                        onClick={() => {
                          props.onTodoStartModeChange?.("manual");
                          props.onScheduledAtChange?.("");
                          startNowMenuRef.current?.removeAttribute("open");
                        }}
                      >
                        <ListTodo size={15} />
                        <span><strong>Run when I start it</strong><small>Keep it on the board until you start it</small></span>
                        {todoStartMode === "manual" ? <Check size={17} /> : null}
                      </button>
                      <div className={`todo-schedule-option${todoStartMode === "scheduled" ? " is-selected" : ""}`}>
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={todoStartMode === "scheduled"}
                          onClick={() => props.onTodoStartModeChange?.("scheduled")}
                        >
                          <Clock3 size={15} />
                          <span><strong>Run at a scheduled time</strong><small>Start the agent automatically once</small></span>
                          {todoStartMode === "scheduled" ? <Check size={17} /> : null}
                        </button>
                        {todoStartMode === "scheduled" ? (
                          <label className="todo-schedule-field">
                            <span>Start at</span>
                            <input
                              aria-label="Schedule task for"
                              type="datetime-local"
                              value={props.scheduledAt ?? ""}
                              min={localDateTimeInputValue(new Date())}
                              onChange={(event) => props.onScheduledAtChange?.(event.target.value)}
                            />
                          </label>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>
              </details>
            ) : null}
            <details
              className={`agent-picker${props.agentDisabled ? " is-disabled" : ""}`}
              ref={agentMenuRef}
              onToggle={(event) => {
                if (!event.currentTarget.open) {
                  setOwnerQuery("");
                  return;
                }
                ownerSearchRef.current?.focus({ preventScroll: true });
                event.currentTarget.querySelector<HTMLElement>("button.is-selected")?.scrollIntoView({ block: "nearest" });
              }}
            >
              <summary aria-label="Responsible Agent" onClick={(event) => { if (props.agentDisabled) event.preventDefault(); }}>
                <span className="agent-picker-dot" style={{ background: selectedOwnerColor }} />
                <span>{selectedOwnerName}</span>
                <ChevronDown size={14} />
              </summary>
              <div className="agent-picker-menu">
                <label className="agent-picker-search">
                  <Search size={14} />
                  <input
                    ref={ownerSearchRef}
                    type="search"
                    aria-label="Filter agents and squads"
                    placeholder="Filter"
                    value={ownerQuery}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setOwnerQuery(event.target.value)}
                  />
                </label>
                <div className="agent-picker-menu-scroller" role="menu" aria-label="Choose the Agent or squad for this new task">
                {visibleAgents.length > 0 ? <div className="access-menu-heading">Responsible Agent</div> : null}
                {visibleAgents.map((agent) => {
                  const selected = rosterOwnersEqual(selectedOwner, { type: "agent", id: agent.id });
                  return (
                  <button
                    className={selected ? "is-selected" : ""}
                    key={agent.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => chooseOwner({ type: "agent", id: agent.id })}
                  >
                    <AgentAvatarMark agent={agent} glyphSize={14} />
                    <span><strong>{agent.name}</strong><small>{agent.description || (agent.workspaceMode === "read_only" ? "Read only" : "Read and write")}</small></span>
                    {selected ? <Check size={17} /> : null}
                  </button>
                  );
                })}
                {visibleSquads.length > 0 ? <div className="access-menu-heading">Squads</div> : null}
                {visibleSquads.map((squad) => {
                  const SquadGlyph = agentGlyph(squad.icon);
                  const selected = rosterOwnersEqual(selectedOwner, { type: "squad", id: squad.id });
                  const leader = props.agents.find((agent) => agent.id === squad.leaderAgentId);
                  return (
                  <button
                    className={selected ? "is-selected" : ""}
                    key={squad.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => chooseOwner({ type: "squad", id: squad.id })}
                  >
                    <i style={agentTileStyle(squad.color)}><SquadGlyph size={14} /></i>
                    <span><strong>{squad.name}</strong><small>Leader {leader?.name ?? "unknown"} · {squad.memberAgentIds.length} members</small></span>
                    {selected ? <Check size={17} /> : null}
                  </button>
                  );
                })}
                {ownerFilter && visibleAgents.length === 0 && visibleSquads.length === 0 ? (
                  <p className="agent-picker-empty">No matching agents</p>
                ) : null}
                </div>
              </div>
            </details>
          </div>

          <div className="composer-toolbar-right">
            {selectedOwner?.type === "squad" ? null : (
            <RuntimeTargetPicker
              runtimeInventory={props.runtimeInventory}
              runtimeTarget={props.runtimeTarget}
              modelCatalog={props.modelCatalog}
              disabled={props.runtimeDisabled === true}
              summaryLabel={runtimeLabel}
              menuHeader={props.runtimeInherited ? (
                <div className="runtime-inherited-note">Using the Agent or workspace runtime default.</div>
              ) : (
                <button className="runtime-inherit-button" type="button" onClick={() => props.onUseInheritedRuntime()}>Use Agent default</button>
              )}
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
                <Mic size={20} />
              ) : (
                <LoaderCircle className="voice-spinner" size={19} />
              )}
            </button>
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
  onOpen?(): void;
}): ReactElement | null {
  if (!props.summary) return null;
  const summary = props.summary;
  if (summary.changed === 0 && summary.untracked === 0) return null;
  const label = worktreeDiffLabel(summary);
  const hasLineDiff = summary.additions > 0 || summary.deletions > 0;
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
    </>
  );
  if (props.onOpen && !summary.frozen) {
    return (
      <button className="composer-diff" type="button" aria-label={label} title={label} onClick={props.onOpen}>
        {inner}
      </button>
    );
  }
  return <span className="composer-diff" aria-label={label} title={label}>{inner}</span>;
}

function worktreeDiffLabel(summary: WorktreeDiffSummary): string {
  const parts: string[] = [];
  if (summary.dirty) parts.push("uncommitted changes");
  else parts.push("committed");
  if (summary.changed > 0) parts.push(`${summary.changed} changed file${summary.changed === 1 ? "" : "s"}`);
  if (summary.additions > 0) parts.push(`+${summary.additions}`);
  if (summary.deletions > 0) parts.push(`−${summary.deletions}`);
  if (summary.untracked > 0) parts.push(`${summary.untracked} untracked file${summary.untracked === 1 ? "" : "s"}`);
  if (summary.frozen) return `${parts.join(", ")}. Recorded task changes`;
  return `${parts.join(", ")}. Open file tree`;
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
          disabled={props.busy}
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

const ACCESS_OPTIONS: Array<{ value: TaskAccessMode; label: string; detail: string }> = [
  { value: "ask", label: "Ask for approval", detail: "Ask before edits, commands, internet, and external files" },
  { value: "auto", label: "Approve for me", detail: "Allow project work; ask for external files or unsafe loops" },
  { value: "full", label: "Full access", detail: "Unrestricted access to the internet and any file" },
];

function matchesOwnerFilter(query: string, ...parts: Array<string | null | undefined>): boolean {
  if (!query) return true;
  return parts.some((part) => part?.toLowerCase().includes(query));
}

function accessLabel(mode: TaskAccessMode): string {
  return ACCESS_OPTIONS.find((option) => option.value === mode)?.label ?? "Ask for approval";
}

function accessIcon(mode: TaskAccessMode): ReactElement {
  if (mode === "ask") return <Hand size={17} />;
  if (mode === "auto") return <Shield size={17} />;
  return <ShieldAlert size={17} />;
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
