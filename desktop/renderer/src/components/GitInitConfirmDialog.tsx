import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { GitBranch, TriangleAlert, X } from "lucide-react";

interface GitInitConfirmDialogProps {
  open: boolean;
  directoryPath: string | null;
  onClose(): void;
  onConfirm(directoryPath: string): Promise<void>;
}

export function GitInitConfirmDialog(props: GitInitConfirmDialogProps): ReactElement | null {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (props.open) {
      setError(null);
      setBusy(false);
    }
  }, [props.open]);

  useEffect(() => {
    if (!props.open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) props.onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [props.open, busy, props.onClose]);

  if (!props.open || !props.directoryPath) return null;

  const directoryPath = props.directoryPath;
  const folderName = directoryPath.split(/[/\\]/).filter(Boolean).pop() ?? "This folder";

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await props.onConfirm(directoryPath);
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
        className="accept-check-modal git-init-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-init-title"
        aria-describedby="git-init-description"
      >
        <header className="accept-check-modal-header">
          <div className="accept-check-modal-title">
            <span className="accept-check-modal-icon" aria-hidden="true"><GitBranch size={18} /></span>
            <div>
              <small>Git setup</small>
              <h2 id="git-init-title">Initialize Git repository</h2>
            </div>
          </div>
          <button className="icon-button" type="button" onClick={props.onClose} disabled={busy} aria-label="Close dialog">
            <X size={18} />
          </button>
        </header>

        <div className="accept-check-modal-form git-init-confirm-form">
          <p className="accept-check-modal-description" id="git-init-description">
            “<strong>{folderName}</strong>” is not a Git repository yet. ctx uses Git to run tasks in isolated worktrees and safely review changes.
          </p>

          <div className="git-init-location-box">
            <small>Directory path</small>
            <code>{directoryPath}</code>
          </div>

          <div className="create-project-git-hint">
            <GitBranch size={15} />
            <span>Git will be initialized with a baseline commit so you can start creating tasks immediately.</span>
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
            <button className="button-primary" type="button" onClick={handleConfirm} disabled={busy}>
              {busy ? "Initializing…" : "Initialize Git & Open"}
            </button>
          </footer>
        </div>
      </section>
    </div>
  );
}
