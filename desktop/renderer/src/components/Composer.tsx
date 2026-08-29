import { useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent, ReactElement } from "react";
import { ArrowUp, Check, ChevronDown, Folder, GitBranch, Hand, Image as ImageIcon, Laptop, LoaderCircle, Mic, Plus, Shield, ShieldAlert, Square, X } from "lucide-react";
import type {
  AgentDefinition,
  RuntimeDescriptor,
  RuntimeInventory,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeTarget,
  TaskAccessMode,
} from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import type { VoiceInputStatus } from "../hooks/useVoiceInput.js";

interface ComposerProps {
  projectName: string | null;
  branch: string | null;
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
  runtimeInventory: RuntimeInventory | null;
  runtimeTarget: RuntimeTarget;
  runtimeInherited?: boolean;
  modelCatalog: RuntimeModelCatalog | null;
  runtimeDisabled?: boolean;
  voiceStatus: VoiceInputStatus;
  voiceElapsedSeconds: number;
  voiceDisabled?: boolean;
  imageAttachments: ComposerImageAttachment[];
  imageAttachmentsDisabled?: boolean;
  onChange(value: string): void;
  onPasteImages(files: File[]): void;
  onRemoveImageAttachment(id: string): void;
  onSubmit(): void;
  onStop(): void;
  onOpenProject(): void;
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

const DEFAULT_MODEL_KEY = "__opencode_default__";

export function Composer(props: ComposerProps): ReactElement {
  const accessMenuRef = useRef<HTMLDetailsElement>(null);
  const agentMenuRef = useRef<HTMLDetailsElement>(null);
  const runtimeMenuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(accessMenuRef, agentMenuRef, runtimeMenuRef);
  const selectedRuntime = props.runtimeInventory?.runtimes.find((runtime) => runtime.id === props.runtimeTarget.runtimeId) ?? null;
  const selectedAgent = props.agents.find((agent) => agent.id === props.agentId) ?? null;
  const selectedModel = props.modelCatalog?.models.find((model) => modelKey(model) === modelRefKey(props.runtimeTarget.model)) ?? null;
  const resolvedRuntimeLabel = targetLabel(selectedRuntime, props.runtimeTarget, selectedModel);
  const runtimeLabel = props.runtimeInherited ? `Agent default · ${resolvedRuntimeLabel}` : resolvedRuntimeLabel;
  const canSubmit = !props.disabled
    && !props.busy
    && props.voiceStatus === "idle"
    && (props.value.trim() !== "" || props.imageAttachments.length > 0);
  const showStop = Boolean(props.canStop && props.value.trim() === "" && props.imageAttachments.length === 0);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) props.onSubmit();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (props.imageAttachmentsDisabled) return;
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .flatMap((item) => {
        const file = item.getAsFile();
        return file ? [file] : [];
      });
    if (files.length === 0) return;
    event.preventDefault();
    props.onPasteImages(files);
  };

  return (
    <div className="composer-wrap">
      <div className="composer-context" aria-label="Task context">
        <span><Folder size={17} />{props.projectName ?? "No project"}</span>
        <span><Laptop size={17} />Local</span>
        <span><GitBranch size={17} />{props.branch ?? "current branch"}</span>
      </div>
      <div className="composer-card">
        {props.imageAttachments.length > 0 ? (
          <div className="composer-attachments" aria-label="Image attachments">
            {props.imageAttachments.map((attachment) => (
              <figure className="composer-attachment" key={attachment.id}>
                <AttachmentPreview attachment={attachment} />
                <button
                  type="button"
                  aria-label={`Remove ${attachment.name}`}
                  title={`Remove ${attachment.name}`}
                  onClick={() => props.onRemoveImageAttachment(attachment.id)}
                >
                  <X size={13} />
                </button>
              </figure>
            ))}
          </div>
        ) : null}
        <textarea
          aria-label="Message"
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={props.placeholder}
          rows={3}
          value={props.value}
        />
        <div className="composer-toolbar">
          <div className="composer-toolbar-left">
            <button className="composer-icon-button" type="button" onClick={props.onOpenProject} aria-label="Open another project">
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
            <details className={`agent-picker${props.agentDisabled ? " is-disabled" : ""}`} ref={agentMenuRef}>
              <summary aria-label="Responsible Agent" onClick={(event) => { if (props.agentDisabled) event.preventDefault(); }}>
                <span className="agent-picker-dot" style={{ background: selectedAgent?.color ?? "#5b6ee1" }} />
                <span>{selectedAgent?.name ?? "Choose Agent"}</span>
                <ChevronDown size={14} />
              </summary>
              <div className="agent-picker-menu" role="menu" aria-label="Choose the Agent for this new task">
                <div className="access-menu-heading">Responsible Agent</div>
                {props.agents.filter((agent) => agent.status === "active").map((agent) => (
                  <button
                    className={agent.id === props.agentId ? "is-selected" : ""}
                    key={agent.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={agent.id === props.agentId}
                    onClick={() => { props.onAgentChange(agent.id); agentMenuRef.current?.removeAttribute("open"); }}
                  >
                    <i style={{ background: agent.color }}>{agent.name.slice(0, 1).toUpperCase()}</i>
                    <span><strong>{agent.name}</strong><small>{agent.description || agent.role}</small></span>
                    {agent.id === props.agentId ? <Check size={17} /> : null}
                  </button>
                ))}
              </div>
            </details>
          </div>

          <div className="composer-toolbar-right">
            <details className={`runtime-picker${props.runtimeDisabled ? " is-disabled" : ""}`} ref={runtimeMenuRef}>
              <summary
                aria-label="Runtime, profile, and model"
                title={runtimeLabel}
                onClick={(event) => { if (props.runtimeDisabled) event.preventDefault(); }}
              >
                <span>{runtimeLabel}</span><ChevronDown size={15} />
              </summary>
              <div className="runtime-menu">
                {props.runtimeInherited ? (
                  <div className="runtime-inherited-note">Using the Agent or workspace runtime default.</div>
                ) : (
                  <button className="runtime-inherit-button" type="button" onClick={() => { props.onUseInheritedRuntime(); runtimeMenuRef.current?.removeAttribute("open"); }}>Use Agent default</button>
                )}
                <label>
                  <span>Runtime</span>
                  <select
                    value={props.runtimeTarget.runtimeId}
                    onChange={(event) => {
                      const runtime = props.runtimeInventory?.runtimes.find((candidate) => candidate.id === event.target.value);
                      if (!runtime) return;
                      props.onRuntimeTargetChange({
                        runtimeId: runtime.id,
                        profileId: runtime.profiles.find((profile) => profile.isDefault)?.id || null,
                        model: null,
                        reasoningEffort: null,
                      });
                    }}
                  >
                    {(props.runtimeInventory?.runtimes ?? []).map((runtime) => (
                      <option key={runtime.id} value={runtime.id} disabled={!runtime.compatible}>{runtime.label}</option>
                    ))}
                  </select>
                </label>
                {selectedRuntime && selectedRuntime.profiles.length > 1 ? (
                  <label>
                    <span>Profile</span>
                    <select
                      value={props.runtimeTarget.profileId ?? ""}
                      onChange={(event) => props.onRuntimeTargetChange({
                        ...props.runtimeTarget,
                        profileId: event.target.value || null,
                        model: null,
                        reasoningEffort: null,
                      })}
                    >
                      {selectedRuntime.profiles.map((profile) => <option key={profile.id || "default"} value={profile.id}>{profile.label}</option>)}
                    </select>
                  </label>
                ) : null}
                <label>
                  <span>Model</span>
                  <select
                    value={modelRefKey(props.runtimeTarget.model)}
                    onChange={(event) => {
                      const model = props.modelCatalog?.models.find((candidate) => modelKey(candidate) === event.target.value) ?? null;
                      props.onRuntimeTargetChange({
                        ...props.runtimeTarget,
                        model: model ? { providerId: model.providerId, modelId: model.modelId } : null,
                        reasoningEffort: model?.defaultReasoningEffort ?? null,
                      });
                    }}
                  >
                    <option value={DEFAULT_MODEL_KEY}>Runtime default</option>
                    {groupModelsByProvider(props.modelCatalog?.models ?? []).map(([providerName, models]) => (
                      <optgroup key={providerName} label={providerName}>
                        {models.map((model) => <option key={modelKey(model)} value={modelKey(model)}>{model.modelName}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </label>
                {selectedModel && selectedModel.reasoningEfforts.length > 0 ? (
                  <label>
                    <span>Reasoning</span>
                    <select
                      value={props.runtimeTarget.reasoningEffort ?? selectedModel.defaultReasoningEffort ?? ""}
                      onChange={(event) => props.onRuntimeTargetChange({ ...props.runtimeTarget, reasoningEffort: event.target.value || null })}
                    >
                      {selectedModel.reasoningEfforts.map((effort) => <option key={effort} value={effort}>{titleCase(effort)}</option>)}
                    </select>
                  </label>
                ) : null}
              </div>
            </details>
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
  return <img src={props.attachment.previewUrl} alt={props.attachment.name} onError={() => setFailed(true)} />;
}

const ACCESS_OPTIONS: Array<{ value: TaskAccessMode; label: string; detail: string }> = [
  { value: "ask", label: "Ask for approval", detail: "Ask before edits, commands, internet, and external files" },
  { value: "auto", label: "Approve for me", detail: "Allow project work; ask for external files or unsafe loops" },
  { value: "full", label: "Full access", detail: "Unrestricted access to the internet and any file" },
];

function accessLabel(mode: TaskAccessMode): string {
  return ACCESS_OPTIONS.find((option) => option.value === mode)?.label ?? "Ask for approval";
}

function accessIcon(mode: TaskAccessMode): ReactElement {
  if (mode === "ask") return <Hand size={17} />;
  if (mode === "auto") return <Shield size={17} />;
  return <ShieldAlert size={17} />;
}

function modelKey(model: Pick<RuntimeModelOption, "providerId" | "modelId">): string {
  return `${model.providerId ?? ""}/${model.modelId}`;
}

function modelRefKey(model: RuntimeTarget["model"]): string {
  return model ? `${model.providerId ?? ""}/${model.modelId}` : DEFAULT_MODEL_KEY;
}

function groupModelsByProvider(models: RuntimeModelOption[]): Array<[string, RuntimeModelOption[]]> {
  const groups = new Map<string, RuntimeModelOption[]>();
  for (const model of models) {
    const name = model.providerName ?? "Models";
    const current = groups.get(name) ?? [];
    current.push(model);
    groups.set(name, current);
  }
  return [...groups.entries()];
}

function targetLabel(runtime: RuntimeDescriptor | null, target: RuntimeTarget, model: RuntimeModelOption | null): string {
  const profile = runtime?.profiles.find((candidate) => candidate.id === target.profileId)?.label;
  const parts = [runtime?.label ?? target.runtimeId, profile && !runtime?.profiles.find((candidate) => candidate.id === target.profileId)?.isDefault ? profile : null, model?.modelName ?? target.model?.modelId ?? "Default"];
  return parts.filter(Boolean).join(" · ");
}

function titleCase(value: string): string {
  return value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function voiceLabel(status: VoiceInputStatus, elapsedSeconds: number): string {
  if (status === "recording") return `Stop recording, ${formatDuration(elapsedSeconds)}`;
  if (status === "checking") return "Checking local speech recognition";
  if (status === "transcribing") return "Transcribing locally";
  return "Dictate with local speech recognition";
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
