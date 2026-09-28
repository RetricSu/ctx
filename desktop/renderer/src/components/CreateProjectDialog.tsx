import { useEffect, useState } from "react";
import type { FormEvent, ReactElement } from "react";
import { FolderPlus, GitBranch, TriangleAlert, X } from "lucide-react";
import type { CreateProjectInput } from "../../../shared/ipc.js";

interface CreateProjectDialogProps {
  open: boolean;
  defaultParentPath?: string;
  onClose(): void;
  onCreate(input: CreateProjectInput): Promise<void>;
  onChooseDirectory(): Promise<string | null>;
}

export function CreateProjectDialog(props: CreateProjectDialogProps): ReactElement | null {
  const [name, setName] = useState("");
  const [parentPath, setParentPath] = useState(props.defaultParentPath ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (props.open) {
      setName("");
      setParentPath(props.defaultParentPath ?? "");
      setError(null);
      setBusy(false);
    }
  }, [props.open, props.defaultParentPath]);

  useEffect(() => {
    if (!props.open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) props.onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [props.open, busy, props.onClose]);

  if (!props.open) return null;

  const trimmedName = name.trim();
  const trimmedParent = parentPath.trim();
  const normalizedParent = trimmedParent.replace(/[/\\]+$/, "");
  const targetPreview = trimmedName && normalizedParent ? `${normalizedParent}/${trimmedName}` : "";

  const handleBrowse = async () => {
    setError(null);
    try {
      const selected = await props.onChooseDirectory();
      if (selected) {
        setParentPath(selected);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!trimmedName) {
      setError("Please enter a project name.");
      return;
    }
    if (trimmedName.includes("/") || trimmedName.includes("\\") || trimmedName === "." || trimmedName === "..") {
      setError("Project name cannot contain slashes or relative segments.");
      return;
    }
    if (!trimmedParent) {
      setError("Please choose a location for the project.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await props.onCreate({
        name: trimmedName,
        parentPath: trimmedParent,
        initGit: true,
      });
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="accept-check-modal-backdrop create-project-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) props.onClose(); }}
    >
      <section
        className="accept-check-modal create-project-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-project-title"
        aria-describedby="create-project-description"
      >
        <header className="accept-check-modal-header">
          <div className="accept-check-modal-title">
            <span className="accept-check-modal-icon" aria-hidden="true"><FolderPlus size={18} /></span>
            <div>
              <small>New repository</small>
              <h2 id="create-project-title">New project</h2>
            </div>
          </div>
          <button className="icon-button" type="button" onClick={props.onClose} disabled={busy} aria-label="Close dialog">
            <X size={18} />
          </button>
        </header>

        <form className="accept-check-modal-form create-project-modal-form" onSubmit={handleSubmit}>
          <p className="accept-check-modal-description" id="create-project-description">
            Create a new local project. Git will be initialized with a baseline commit so tasks can run in isolated worktrees immediately.
          </p>

          <label className="accept-check-modal-field create-project-field">
            <span>Project name</span>
            <input
              type="text"
              className="create-project-input"
              placeholder="e.g. my-app"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(null); }}
              autoFocus
              disabled={busy}
              spellCheck={false}
            />
          </label>

          <div className="accept-check-modal-field create-project-field">
            <span>Location</span>
            <div className="create-project-location-row">
              <input
                type="text"
                className="create-project-input"
                placeholder="/path/to/projects"
                value={parentPath}
                onChange={(e) => { setParentPath(e.target.value); setError(null); }}
                disabled={busy}
                spellCheck={false}
              />
              <button
                type="button"
                className="button-secondary create-project-browse-button"
                onClick={handleBrowse}
                disabled={busy}
              >
                Browse…
              </button>
            </div>
            {targetPreview ? (
              <small className="create-project-preview-path">
                Target: <code>{targetPreview}</code>
              </small>
            ) : null}
          </div>

          <div className="create-project-git-hint">
            <GitBranch size={15} />
            <span>Git repository and baseline commit will be configured automatically.</span>
          </div>

          {error ? (
            <div className="create-project-error" role="alert">
              <TriangleAlert size={16} />
              <span>{error}</span>
            </div>
          ) : null}

          <footer className="accept-check-modal-actions">
            <button className="button-secondary" type="button" onClick={props.onClose} disabled={busy}>
              Cancel
            </button>
            <button className="button-primary" type="submit" disabled={busy || !trimmedName || !trimmedParent}>
              {busy ? "Creating…" : "Create project"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
