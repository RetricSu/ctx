import type { KeyboardEvent, ReactElement } from "react";
import { ArrowUp, ChevronDown, Folder, GitBranch, Laptop, LoaderCircle, Mic, Plus, ShieldCheck, Square } from "lucide-react";
import type { OpenCodeModelOption } from "../../../shared/ipc.js";
import type { VoiceInputStatus } from "../hooks/useVoiceInput.js";

interface ComposerProps {
  projectName: string | null;
  branch: string | null;
  value: string;
  placeholder: string;
  disabled?: boolean;
  busy?: boolean;
  canStop?: boolean;
  memoryState: "unavailable" | "optional" | "active" | "attention";
  memorySelected?: boolean;
  memoryDisabled?: boolean;
  selectedModelKey: string;
  modelOptions: OpenCodeModelOption[];
  modelDisabled?: boolean;
  voiceStatus: VoiceInputStatus;
  voiceElapsedSeconds: number;
  voiceDisabled?: boolean;
  onChange(value: string): void;
  onSubmit(): void;
  onStop(): void;
  onOpenProject(): void;
  onMemoryClick(): void;
  onModelChange(value: string): void;
  onVoiceClick(): void;
}

const DEFAULT_MODEL_KEY = "__opencode_default__";

export function Composer(props: ComposerProps): ReactElement {
  const groups = groupModelsByProvider(props.modelOptions);
  const canSubmit = !props.disabled && !props.busy && props.voiceStatus === "idle" && props.value.trim() !== "";
  const showStop = Boolean(props.canStop && props.value.trim() === "");

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) props.onSubmit();
  };

  return (
    <div className="composer-wrap">
      <div className="composer-context" aria-label="Task context">
        <span><Folder size={17} />{props.projectName ?? "No project"}</span>
        <span><Laptop size={17} />Local</span>
        <span><GitBranch size={17} />{props.branch ?? "current branch"}</span>
      </div>
      <div className="composer-card">
        <textarea
          aria-label="Message"
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={props.placeholder}
          rows={3}
          value={props.value}
        />
        <div className="composer-toolbar">
          <div className="composer-toolbar-left">
            <button className="composer-icon-button" type="button" onClick={props.onOpenProject} aria-label="Open another project">
              <Plus size={20} />
            </button>
            <button
              className={`memory-toggle state-${props.memoryState}${props.memorySelected ? " is-selected" : ""}`}
              type="button"
              onClick={props.onMemoryClick}
              disabled={props.memoryState === "unavailable" || props.memoryDisabled}
            >
              <ShieldCheck size={17} />
              <span>{memoryLabel(props.memoryState)}</span>
            </button>
          </div>

          <div className="composer-toolbar-right">
            <label className="model-picker">
              <span className="sr-only">Model for this conversation</span>
              <select
                aria-label="Model for this conversation"
                disabled={props.modelDisabled}
                value={props.selectedModelKey}
                onChange={(event) => props.onModelChange(event.target.value)}
              >
                <option value={DEFAULT_MODEL_KEY}>OpenCode default</option>
                {groups.map(([providerName, models]) => (
                  <optgroup key={providerName} label={providerName}>
                    {models.map((model) => (
                      <option key={modelKey(model)} value={modelKey(model)}>{model.modelName}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <ChevronDown size={15} />
            </label>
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
              {showStop ? <Square size={18} fill="currentColor" /> : <ArrowUp size={19} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function memoryLabel(state: ComposerProps["memoryState"]): string {
  if (state === "active") return "ctx memory on";
  if (state === "attention") return "ctx attention";
  if (state === "optional") return "Project kickoff";
  return "ctx unavailable";
}

function modelKey(model: Pick<OpenCodeModelOption, "providerId" | "modelId">): string {
  return `${model.providerId}/${model.modelId}`;
}

function groupModelsByProvider(models: OpenCodeModelOption[]): Array<[string, OpenCodeModelOption[]]> {
  const groups = new Map<string, OpenCodeModelOption[]>();
  for (const model of models) {
    const current = groups.get(model.providerName) ?? [];
    current.push(model);
    groups.set(model.providerName, current);
  }
  return [...groups.entries()];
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
