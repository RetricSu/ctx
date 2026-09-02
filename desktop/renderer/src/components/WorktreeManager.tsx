import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { FolderGit2, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import type { ProjectWorktree, ProjectWorktreeKind, ProjectWorktreeSnapshot } from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";

interface WorktreeManagerProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  repoId: string;
  projectName: string;
}

export function WorktreeManager(props: WorktreeManagerProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(panelRef);
  const [snapshot, setSnapshot] = useState<ProjectWorktreeSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    setLoading(true);
    try {
      const next = await api.listProjectWorktrees(props.repoId);
      setSnapshot(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (panelRef.current && panelRef.current.open !== props.open) panelRef.current.open = props.open;
  }, [props.open]);

  useEffect(() => {
    if (props.open) void reload();
  }, [props.open, props.repoId]);

  const extras = snapshot?.worktrees.filter((worktree) => worktree.kind !== "primary") ?? [];
  const staleHint = snapshot && snapshot.removableCount > 0;

  const removeOne = async (worktree: ProjectWorktree) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusy(worktree.path);
    try {
      const next = await api.removeProjectWorktree({
        repoId: props.repoId,
        worktreePath: worktree.path,
        ...(worktree.dirty ? { force: true } : {}),
      });
      setSnapshot(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const removeStale = async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusy("stale");
    try {
      const next = await api.removeStaleProjectWorktrees(props.repoId);
      setSnapshot(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      await reload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <details
      className="context-control worktree-control"
      ref={panelRef}
      open={props.open}
      onToggle={(event) => props.onOpenChange(event.currentTarget.open)}
    >
      <summary aria-label={`${props.projectName} worktrees${staleHint ? `, ${snapshot?.removableCount ?? 0} can be removed` : ""}`} title="Manage worktrees">
        <FolderGit2 size={16} />
        {staleHint ? <i aria-hidden="true" /> : null}
      </summary>
      <section className="context-control-panel worktree-control-panel" aria-label="Project worktrees">
        <header className="context-control-heading">
          <span className="context-control-avatar"><FolderGit2 size={17} /></span>
          <span>
            <small>Worktrees</small>
            <strong>{props.projectName}</strong>
          </span>
          <button className="icon-button compact" type="button" onClick={() => void reload()} disabled={loading || busy !== null} aria-label="Refresh worktrees">
            {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
          </button>
        </header>
        <p className="context-control-summary">
          {snapshot
            ? snapshot.removableCount > 0
              ? `${snapshot.removableCount} stale or merged worktree${snapshot.removableCount === 1 ? "" : "s"} can be deleted${snapshot.removableSizeBytes > 0 ? ` · ${formatBytes(snapshot.removableSizeBytes)}` : ""}.`
              : extras.length === 0
                ? "Only the primary checkout is present. Task worktrees will show up here."
                : "Every extra worktree is still in use."
            : "Loading worktrees…"}
        </p>
        <small className="worktree-history-note">Removing a worktree does not delete its task or chat history.</small>
        {error ? <p className="worktree-error">{error}</p> : null}
        {snapshot && snapshot.removableCount > 0 ? (
          <div className="worktree-toolbar">
            <button className="button-secondary" type="button" onClick={() => void removeStale()} disabled={busy !== null}>
              <Trash2 size={14} /> Remove stale
            </button>
          </div>
        ) : null}
        <div className="context-control-body">
          {snapshot?.worktrees.map((worktree) => (
            <WorktreeRow
              key={worktree.path}
              worktree={worktree}
              busy={busy === worktree.path || busy === "stale"}
              onRemove={() => void removeOne(worktree)}
            />
          ))}
        </div>
      </section>
    </details>
  );
}

function WorktreeRow(props: {
  worktree: ProjectWorktree;
  busy: boolean;
  onRemove(): void;
}): ReactElement {
  const worktree = props.worktree;
  const label = worktree.taskTitle ?? worktree.branch ?? pathTail(worktree.path);
  return (
    <article className={`worktree-row is-${worktree.kind}`}>
      <div>
        <strong>{worktree.kind === "primary" ? "Primary checkout" : label}</strong>
        <small>
          {kindLabel(worktree.kind)}
          {worktree.branch && worktree.kind !== "primary" ? ` · ${worktree.branch}` : ""}
          {worktree.sizeBytes != null ? ` · ${formatBytes(worktree.sizeBytes)}` : ""}
        </small>
        <p>{worktree.reason}</p>
      </div>
      {worktree.canRemove ? (
        <button
          className="icon-button compact"
          type="button"
          onClick={props.onRemove}
          disabled={props.busy}
          aria-label={worktree.dirty ? `Force remove ${label}` : `Remove ${label}`}
          title={worktree.dirty ? "Remove anyway (has local changes)" : "Remove worktree"}
        >
          {props.busy ? <LoaderCircle size={15} className="spin" /> : <Trash2 size={15} />}
        </button>
      ) : null}
    </article>
  );
}

function kindLabel(kind: ProjectWorktreeKind): string {
  if (kind === "primary") return "Primary";
  if (kind === "active") return "In use";
  if (kind === "merged") return "Merged";
  if (kind === "prunable") return "Missing";
  return "Stale";
}

function pathTail(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? value;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
