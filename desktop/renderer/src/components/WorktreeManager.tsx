import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { FolderGit2, LoaderCircle, RefreshCw, Trash2, X } from "lucide-react";
import type {
  AppSettings,
  ProjectWorktree,
  ProjectWorktreeKind,
  ProjectWorktreeSnapshot,
  SavedProject,
} from "../../../shared/ipc.js";

interface WorktreeManagerProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  projects?: SavedProject[];
  activeRepoId?: string | null;
  appSettings?: AppSettings;
  onUpdateAppSettings?(settings: AppSettings): void;
  repoId?: string;
  projectName?: string;
}

export function WorktreeManager(props: WorktreeManagerProps): ReactElement | null {
  const projects = useMemo(() => {
    if (props.projects && props.projects.length > 0) return props.projects;
    if (props.repoId) {
      return [
        {
          repoId: props.repoId,
          repoRoot: "",
          name: props.projectName ?? "Project",
          kind: "repo",
          branch: null,
          head: null,
          hasCommit: true,
          dirty: false,
          dirtySummary: [],
          ctxStatus: "ok",
          updatedAt: "",
          acceptCheck: "",
          acceptCheckTimeoutMs: 120_000,
        } as unknown as SavedProject,
      ];
    }
    return [];
  }, [props.projects, props.repoId, props.projectName]);

  const initialRepoId = useMemo(() => {
    if (props.activeRepoId && projects.some((p) => p.repoId === props.activeRepoId)) {
      return props.activeRepoId;
    }
    if (props.repoId && projects.some((p) => p.repoId === props.repoId)) {
      return props.repoId;
    }
    return projects[0]?.repoId ?? "";
  }, [projects, props.activeRepoId, props.repoId]);

  const [selectedRepoId, setSelectedRepoId] = useState<string>(initialRepoId);
  const [snapshot, setSnapshot] = useState<ProjectWorktreeSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!props.open) return;
    if (props.activeRepoId && projects.some((p) => p.repoId === props.activeRepoId)) {
      setSelectedRepoId(props.activeRepoId);
    } else if (props.repoId && projects.some((p) => p.repoId === props.repoId)) {
      setSelectedRepoId(props.repoId);
    } else if (!projects.some((p) => p.repoId === selectedRepoId)) {
      setSelectedRepoId(projects[0]?.repoId ?? "");
    }
  }, [props.open, props.activeRepoId, props.repoId, projects]);

  const reload = async (targetRepoId = selectedRepoId) => {
    if (!targetRepoId) {
      setSnapshot(null);
      return;
    }
    const api = window.ctxDesktop;
    if (!api) return;
    setLoading(true);
    try {
      const next = await api.listProjectWorktrees(targetRepoId);
      setSnapshot(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (props.open && selectedRepoId) {
      void reload(selectedRepoId);
    } else if (!selectedRepoId) {
      setSnapshot(null);
      setError(null);
    }
  }, [props.open, selectedRepoId]);

  useEffect(() => {
    if (!props.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onOpenChange(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [props.open, props.onOpenChange]);

  const extras = snapshot?.worktrees.filter((worktree) => worktree.kind !== "primary") ?? [];

  const removeOne = async (worktree: ProjectWorktree) => {
    const api = window.ctxDesktop;
    if (!api || !selectedRepoId) return;
    setBusy(worktree.path);
    try {
      const next = await api.removeProjectWorktree({
        repoId: selectedRepoId,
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
    if (!api || !selectedRepoId) return;
    setBusy("stale");
    try {
      const next = await api.removeStaleProjectWorktrees(selectedRepoId);
      setSnapshot(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      await reload(selectedRepoId);
    } finally {
      setBusy(null);
    }
  };

  if (!props.open) return null;

  return (
    <div
      className="worktree-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onOpenChange(false);
      }}
    >
      <section className="worktree-modal" role="dialog" aria-modal="true" aria-label="Manage worktrees">
        <header className="context-control-heading worktree-modal-heading">
          <span className="context-control-avatar"><FolderGit2 size={17} aria-hidden="true" /></span>
          <span>
            <small>Settings</small>
            <strong>Worktrees</strong>
          </span>
          <div className="worktree-modal-actions">
            <button
              className="icon-button compact"
              type="button"
              onClick={() => void reload()}
              disabled={loading || busy !== null || !selectedRepoId}
              aria-label="Refresh worktrees"
              title="Refresh worktrees"
            >
              {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
            </button>
            <button
              className="icon-button compact"
              type="button"
              onClick={() => props.onOpenChange(false)}
              aria-label="Close worktree manager"
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="worktree-modal-body">
          {props.appSettings && props.onUpdateAppSettings ? (
            <div className="worktree-modal-settings">
              <button
                className="worktree-setting-row"
                type="button"
                role="switch"
                aria-checked={props.appSettings.deleteWorktreeOnAccept}
                aria-label="Delete accepted task worktree"
                title={props.appSettings.deleteWorktreeOnAccept ? "Delete accepted task worktree" : "Keep accepted task worktree"}
                onClick={() => props.onUpdateAppSettings?.({
                  ...props.appSettings!,
                  deleteWorktreeOnAccept: !props.appSettings!.deleteWorktreeOnAccept,
                })}
              >
                <div className="worktree-setting-copy">
                  <span className="worktree-setting-title">Worktrees on accept</span>
                  <span className="worktree-setting-hint">Automatically delete task worktree when task delivery is accepted</span>
                </div>
                <span className={`settings-switch${props.appSettings.deleteWorktreeOnAccept ? " is-on" : ""}`} aria-hidden="true">
                  <span />
                </span>
              </button>
            </div>
          ) : null}

          <div className="worktree-project-selector-bar">
            <label className="worktree-project-picker">
              <span className="worktree-project-label">Project</span>
              <select
                className="worktree-project-select"
                aria-label="Select project"
                value={selectedRepoId}
                onChange={(event) => setSelectedRepoId(event.target.value)}
                disabled={projects.length === 0}
              >
                {projects.length === 0 ? (
                  <option value="">No projects available</option>
                ) : (
                  projects.map((project) => (
                    <option key={project.repoId} value={project.repoId}>
                      {project.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          <p className="context-control-summary">
            {projects.length === 0
              ? "No projects open yet. Add a project to manage worktrees."
              : !selectedRepoId
                ? "Select a project above to inspect worktrees."
                : snapshot
                  ? snapshot.removableCount > 0
                    ? `${snapshot.removableCount} stale or merged worktree${snapshot.removableCount === 1 ? "" : "s"} can be deleted${snapshot.removableSizeBytes > 0 ? ` · ${formatBytes(snapshot.removableSizeBytes)}` : ""}.`
                    : extras.length === 0
                      ? "Only the primary checkout is present. Task worktrees will show up here."
                      : "Every extra worktree is still in use."
                  : "Loading worktrees…"}
          </p>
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
        </div>
      </section>
    </div>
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
