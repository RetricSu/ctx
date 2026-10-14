import React, { useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type {
  RuntimeDescriptor,
  RuntimeInventory,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeTarget,
} from "../../../shared/ipc.js";
import type { ComposerModelState } from "../composer-availability.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";

const DEFAULT_MODEL_KEY = "__runtime_default__";

export function useRuntimeModelCatalog(
  repoId: string | null,
  target: RuntimeTarget,
): { catalog: RuntimeModelCatalog | null; state: "idle" | "loading" | "ready" | "error"; retry(): void } {
  const [catalog, setCatalog] = useState<RuntimeModelCatalog | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [retryKey, setRetryKey] = useState(0);
  const catalogKey = `${repoId ?? "none"}:${target.runtimeId}:${target.profileId ?? "default"}`;
  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api || !repoId) return;
    let cancelled = false;
    setState("loading");
    api.listRuntimeModels({ repoId, target })
      .then((result) => {
        if (cancelled) return;
        setCatalog(result);
        setState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setCatalog(null);
        setState("error");
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogKey, retryKey]);
  return { catalog, state, retry: () => setRetryKey((current) => current + 1) };
}

interface RuntimeTargetPickerProps {
  runtimeInventory: RuntimeInventory | null;
  runtimeTarget: RuntimeTarget;
  modelCatalog: RuntimeModelCatalog | null;
  /** Policy lock: when true the whole picker is closed. Model-load state is separate (see modelState). */
  disabled?: boolean;
  /** Model catalog readiness. Only the Model <select> is gated on this; Runtime/Profile stay usable. */
  modelState?: ComposerModelState;
  summaryLabel?: string;
  /** Composer-only visual mode marker; the full mode remains available in the summary title. */
  summaryMode?: "default" | "custom";
  menuHeader?: ReactNode;
  switchHint?: string | null;
  onChange(target: RuntimeTarget): void;
}

export function RuntimeTargetPicker(props: RuntimeTargetPickerProps): ReactElement {
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(menuRef);
  const selectedRuntime = props.runtimeInventory?.runtimes.find((runtime) => runtime.id === props.runtimeTarget.runtimeId) ?? null;
  const selectedModel = selectedRuntimeModel(props.modelCatalog, props.runtimeTarget);
  const label = props.summaryLabel ?? targetLabel(selectedRuntime, props.runtimeTarget, selectedModel);
  const summaryTitle = props.summaryMode ? `${props.summaryMode === "default" ? "Default" : "Custom"} · ${label}` : label;
  const runtimeOnlyLabel = selectedRuntime?.label ?? props.runtimeTarget.runtimeId;
  const modelState = props.modelState ?? "ready";
  return (
    <details className={`runtime-picker${props.disabled ? " is-disabled" : ""}`} ref={menuRef}>
      <summary
        aria-label="Runtime, profile, and model"
        title={summaryTitle}
        onClick={(event) => { if (props.disabled) event.preventDefault(); }}
      >
        {props.summaryMode ? <span className={`runtime-picker-mode-dot is-${props.summaryMode}`} aria-hidden="true" /> : null}
        <span className="runtime-picker-label">{label}</span>
        {props.summaryMode ? <span className="runtime-picker-compact-label">{runtimeOnlyLabel}</span> : null}
        <ChevronDown size={15} />
      </summary>
      <div className="runtime-menu">
        {props.menuHeader}
        {props.switchHint ? <div className="runtime-inherited-note">{props.switchHint}</div> : null}
        {modelState === "error" ? (
          <div className="runtime-inherited-note" role="status">Model list could not be loaded — choose a runtime now and you can pick the model later.</div>
        ) : null}
        <RuntimeTargetFields
          runtimeInventory={props.runtimeInventory}
          runtimeTarget={props.runtimeTarget}
          modelCatalog={props.modelCatalog}
          disabled={props.disabled === true}
          modelState={modelState}
          onChange={props.onChange}
        />
      </div>
    </details>
  );
}

interface RuntimeTargetFieldsProps {
  runtimeInventory: RuntimeInventory | null;
  runtimeTarget: RuntimeTarget;
  modelCatalog: RuntimeModelCatalog | null;
  disabled?: boolean;
  modelState?: ComposerModelState;
  noneOption?: boolean;
  noneSelected?: boolean;
  runtimeLabel?: string;
  onChange(target: RuntimeTarget): void;
  onClear?(): void;
}

export function RuntimeTargetFields(props: RuntimeTargetFieldsProps): ReactElement {
  const selectedRuntime = props.runtimeInventory?.runtimes.find((runtime) => runtime.id === props.runtimeTarget.runtimeId) ?? null;
  const selectedModel = selectedRuntimeModel(props.modelCatalog, props.runtimeTarget);
  const showDetails = !props.noneSelected;
  const modelState = props.modelState ?? "ready";
  const modelUnavailable = modelState === "loading" || modelState === "error";
  const modelSelectDisabled = props.disabled === true || modelUnavailable;
  return (
    <>
      <label className={props.noneOption ? "span-two" : undefined}>
        <span>{props.runtimeLabel ?? "Runtime"}</span>
        <select
          value={props.noneSelected ? "" : props.runtimeTarget.runtimeId}
          disabled={props.disabled}
          onChange={(event) => {
            if (props.noneOption && event.target.value === "") {
              props.onClear?.();
              return;
            }
            const runtime = props.runtimeInventory?.runtimes.find((candidate) => candidate.id === event.target.value);
            if (!runtime) return;
            props.onChange({
              runtimeId: runtime.id,
              profileId: runtime.profiles.find((profile) => profile.isDefault)?.id || null,
              model: null,
              reasoningEffort: null,
            });
          }}
        >
          {props.noneOption ? <option value="">No preference</option> : null}
          {(props.runtimeInventory?.runtimes ?? []).map((runtime) => (
            <option key={runtime.id} value={runtime.id} disabled={!runtime.compatible}>{runtime.label}</option>
          ))}
        </select>
      </label>
      {showDetails && selectedRuntime && selectedRuntime.profiles.length > 1 ? (
        <label>
          <span>Profile</span>
          <select
            value={props.runtimeTarget.profileId ?? ""}
            disabled={props.disabled}
            onChange={(event) => props.onChange({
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
      {showDetails ? (
        <label className={!selectedRuntime || selectedRuntime.profiles.length <= 1 ? "span-two" : undefined}>
          <span>Model</span>
          <select
            value={modelUnavailable ? DEFAULT_MODEL_KEY : modelRefKey(props.runtimeTarget.model)}
            disabled={modelSelectDisabled}
            onChange={(event) => {
              const model = props.modelCatalog?.models.find((candidate) => modelKey(candidate) === event.target.value) ?? null;
              props.onChange({
                ...props.runtimeTarget,
                model: model ? { providerId: model.providerId, modelId: model.modelId } : null,
                reasoningEffort: model?.defaultReasoningEffort ?? null,
              });
            }}
          >
            {modelState === "loading" ? (
              <option value={DEFAULT_MODEL_KEY} disabled>Loading models…</option>
            ) : modelState === "error" ? (
              <option value={DEFAULT_MODEL_KEY} disabled>Models unavailable</option>
            ) : (
              <>
                <option value={DEFAULT_MODEL_KEY}>Runtime default</option>
                {groupModelsByProvider(props.modelCatalog?.models ?? []).map(([providerName, models]) => (
                  <optgroup key={providerName} label={providerName}>
                    {models.map((model) => <option key={modelKey(model)} value={modelKey(model)}>{model.modelName}</option>)}
                  </optgroup>
                ))}
              </>
            )}
          </select>
        </label>
      ) : null}
      {showDetails && selectedModel && selectedModel.reasoningEfforts.length > 0 ? (
        <label className="span-two">
          <span>Reasoning</span>
          <select
            value={props.runtimeTarget.reasoningEffort ?? selectedModel.defaultReasoningEffort ?? ""}
            disabled={props.disabled}
            onChange={(event) => props.onChange({ ...props.runtimeTarget, reasoningEffort: event.target.value || null })}
          >
            {selectedModel.reasoningEfforts.map((effort) => <option key={effort} value={effort}>{titleCase(effort)}</option>)}
          </select>
        </label>
      ) : null}
    </>
  );
}

export function modelKey(model: Pick<RuntimeModelOption, "providerId" | "modelId">): string {
  return `${model.providerId ?? ""}/${model.modelId}`;
}

export function modelRefKey(model: RuntimeTarget["model"]): string {
  return model ? `${model.providerId ?? ""}/${model.modelId}` : DEFAULT_MODEL_KEY;
}

export function selectedRuntimeModel(catalog: RuntimeModelCatalog | null, target: RuntimeTarget): RuntimeModelOption | null {
  if (!catalog) return null;
  if (!target.model) return catalog.models.find((model) => model.isDefault) ?? null;
  return catalog.models.find((model) => modelKey(model) === modelRefKey(target.model)) ?? null;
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

export function targetLabel(runtime: RuntimeDescriptor | null, target: RuntimeTarget, model: RuntimeModelOption | null): string {
  const profile = runtime?.profiles.find((candidate) => candidate.id === target.profileId)?.label;
  const parts = [runtime?.label ?? target.runtimeId, profile && !runtime?.profiles.find((candidate) => candidate.id === target.profileId)?.isDefault ? profile : null, model?.modelName ?? target.model?.modelId ?? "Default"];
  return parts.filter(Boolean).join(" · ");
}

function titleCase(value: string): string {
  return value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}
