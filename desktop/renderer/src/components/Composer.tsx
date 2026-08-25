import type { KeyboardEvent, ReactElement } from "react";
import type { OpenCodeModelOption } from "../../../shared/ipc.js";
import {
  ArrowUpIcon,
  BranchIcon,
  ChevronDownIcon,
  FolderIcon,
  LaptopIcon,
  PlusIcon,
  ShieldIcon,
  StopIcon,
} from "./Icons.js";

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
  showModelPicker: boolean;
  onChange(value: string): void;
  onSubmit(): void;
  onStop(): void;
  onOpenProject(): void;
  onMemoryClick(): void;
  onModelChange(value: string): void;
}

const DEFAULT_MODEL_KEY = "__opencode_default__";

export function Composer(props: ComposerProps): ReactElement {
  const groups = groupModelsByProvider(props.modelOptions);
  const canSubmit = !props.disabled && !props.busy && props.value.trim() !== "";
  const showStop = Boolean(props.canStop && props.value.trim() === "");

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) props.onSubmit();
  };

  return (
    <div className="composer-wrap">
      <div className="composer-context" aria-label="Task context">
        <span><FolderIcon size={17} />{props.projectName ?? "No project"}</span>
        <span><LaptopIcon size={17} />Local</span>
        <span><BranchIcon size={17} />{props.branch ?? "current branch"}</span>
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
              <PlusIcon size={20} />
            </button>
            <button
              className={`memory-toggle state-${props.memoryState}${props.memorySelected ? " is-selected" : ""}`}
              type="button"
              onClick={props.onMemoryClick}
              disabled={props.memoryState === "unavailable" || props.memoryDisabled}
            >
              <ShieldIcon size={17} />
              <span>{memoryLabel(props.memoryState)}</span>
            </button>
          </div>

          <div className="composer-toolbar-right">
            {props.showModelPicker ? (
              <label className="model-picker">
                <span className="sr-only">Model</span>
                <select value={props.selectedModelKey} onChange={(event) => props.onModelChange(event.target.value)}>
                  <option value={DEFAULT_MODEL_KEY}>OpenCode default</option>
                  {groups.map(([providerName, models]) => (
                    <optgroup key={providerName} label={providerName}>
                      {models.map((model) => (
                        <option key={modelKey(model)} value={modelKey(model)}>{model.modelName}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ChevronDownIcon size={15} />
              </label>
            ) : (
              <span className="selected-model">{modelLabel(props.selectedModelKey, props.modelOptions)}</span>
            )}
            <button
              className={`composer-submit${showStop ? " is-stop" : ""}`}
              type="button"
              aria-label={showStop ? "Stop task" : "Send"}
              onClick={showStop ? props.onStop : props.onSubmit}
              disabled={showStop ? props.busy : !canSubmit}
            >
              {showStop ? <StopIcon size={18} /> : <ArrowUpIcon size={19} />}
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
  if (state === "optional") return "Learn project";
  return "ctx unavailable";
}

function modelKey(model: Pick<OpenCodeModelOption, "providerId" | "modelId">): string {
  return `${model.providerId}/${model.modelId}`;
}

function modelLabel(key: string, models: OpenCodeModelOption[]): string {
  if (key === DEFAULT_MODEL_KEY) return "OpenCode default";
  return models.find((model) => modelKey(model) === key)?.modelName ?? key;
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
