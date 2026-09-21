import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { ShieldCheck, X } from "lucide-react";
import type { SavedProject } from "../../../shared/ipc.js";
import {
  buildAcceptanceCommand,
  splitAcceptanceCommand,
  type AcceptanceMergeStrategy,
} from "../acceptance-check-preset.js";

interface AcceptanceCheckDialogProps {
  project: SavedProject | null;
  onClose(): void;
  onSave(repoId: string, acceptCheck: string, acceptCheckTimeoutMs: number): void;
}

export function AcceptanceCheckDialog(props: AcceptanceCheckDialogProps): ReactElement | null {
  const project = props.project;
  const [acceptCheckDraft, setAcceptCheckDraft] = useState("");
  const [acceptCheckTimeoutSeconds, setAcceptCheckTimeoutSeconds] = useState("120");
  const [mergeStrategy, setMergeStrategy] = useState<AcceptanceMergeStrategy>("none");

  useEffect(() => {
    if (!project) return;
    const preset = splitAcceptanceCommand(project.acceptCheck);
    setAcceptCheckDraft(preset.checkCommand);
    setMergeStrategy(preset.mergeStrategy);
    setAcceptCheckTimeoutSeconds(String(project.acceptCheckTimeoutMs / 1_000));
  }, [project]);

  useEffect(() => {
    if (!project) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [project, props.onClose]);

  if (!project) return null;

  return (
    <div
      className="accept-check-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}
    >
      <section
        className="accept-check-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="accept-check-modal-title"
        aria-describedby="accept-check-modal-description"
      >
        <header className="accept-check-modal-header">
          <div className="accept-check-modal-title">
            <span className="accept-check-modal-icon" aria-hidden="true"><ShieldCheck size={18} /></span>
            <div>
              <small>Project settings · {project.name}</small>
              <h2 id="accept-check-modal-title">Acceptance check</h2>
            </div>
          </div>
          <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close Acceptance check">
            <X size={18} />
          </button>
        </header>

        <form
          className="accept-check-modal-form"
          aria-label={`Acceptance check for ${project.name}`}
          onSubmit={(event) => {
            event.preventDefault();
            props.onSave(
              project.repoId,
              buildAcceptanceCommand(acceptCheckDraft, mergeStrategy),
              Number(acceptCheckTimeoutSeconds) * 1_000,
            );
            props.onClose();
          }}
        >
          <p className="accept-check-modal-description" id="accept-check-modal-description">
            Run project checks, then optionally land the task in the primary checkout.
          </p>

          <fieldset className="accept-check-modal-strategy">
            <legend>After checks pass</legend>
            <div className="accept-check-modal-options">
              {([
                ["none", "Accept only", "Keep the task branch separate."],
                ["merge", "Merge commit", "Preserve the task's commits."],
                ["squash", "Squash merge", "Land the task as one commit."],
              ] as const).map(([value, label, detail]) => (
                <label key={value} className="accept-check-modal-option">
                  <input
                    type="radio"
                    name="accept-merge-strategy"
                    value={value}
                    checked={mergeStrategy === value}
                    onChange={() => setMergeStrategy(value)}
                  />
                  <span><strong>{label}</strong><small>{detail}</small></span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="accept-check-modal-field">
            <span>{mergeStrategy === "none" ? "Check command" : "Command before merge"} <small>Optional</small></span>
            <textarea
              rows={4}
              maxLength={2_000}
              autoFocus
              spellCheck={false}
              placeholder="e.g. pnpm test && pnpm run typecheck"
              value={acceptCheckDraft}
              onChange={(event) => setAcceptCheckDraft(event.target.value)}
            />
          </label>

          <div className="accept-check-modal-timeout">
            <label className="accept-check-modal-field">
              <span>Timeout</span>
              <input
                type="number"
                min="1"
                max="86400"
                step="1"
                inputMode="numeric"
                required
                value={acceptCheckTimeoutSeconds}
                onChange={(event) => setAcceptCheckTimeoutSeconds(event.target.value)}
              />
            </label>
            <span className="accept-check-modal-unit">seconds</span>
          </div>

          <p className="accept-check-modal-hint">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>
              {mergeStrategy === "none"
                ? "A non-zero exit or timeout blocks delivery. Leave the command empty to disable."
                : `Ctx will verify both checkouts are clean, preview the merge, and land the task without pushing.`}
            </span>
          </p>

          <footer className="accept-check-modal-actions">
            <button className="button-quiet" type="button" onClick={props.onClose}>Cancel</button>
            <button className="button-primary" type="submit">Save changes</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
