import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { ChevronRight, Circle, File, Folder, FolderOpen, GitCommitHorizontal, LoaderCircle, RefreshCw } from "lucide-react";
import type { FileTreeNode, ProjectFilePreview, ProjectFileTree } from "../../../shared/ipc.js";
import { FilePreview } from "./FilePreview.js";

export interface FileTreeProps {
  repoId: string;
  taskId: string | null;
  projectName: string;
  tree?: ProjectFileTree;
  initialPreview?: {
    path: string;
    name: string;
    preview: ProjectFilePreview | null;
  } | null;
  /** Review dialog from the composer diff badge. No workspace file-tree panel. */
  variant?: "panel" | "review";
  onClose?(): void;
  onViewChange?(view: "changes" | "all"): void;
}

interface PreviewState {
  path: string;
  name: string;
  preview: ProjectFilePreview | null;
  loading: boolean;
  error: string | null;
}

export function FileTree(props: FileTreeProps): ReactElement | null {
  const [tree, setTree] = useState<ProjectFileTree | null>(props.tree ?? null);
  const [view, setView] = useState<"changes" | "all">(props.tree?.view ?? "changes");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() =>
    props.tree ? defaultExpanded(props.tree.entries, props.tree.view ?? "changes") : new Set(),
  );
  const [preview, setPreview] = useState<PreviewState | null>(() =>
    props.initialPreview
      ? {
          path: props.initialPreview.path,
          name: props.initialPreview.name,
          preview: props.initialPreview.preview,
          loading: false,
          error: null,
        }
      : null,
  );
  const previewRequest = useRef(0);
  const reviewOpenedRef = useRef(false);

  useEffect(() => {
    if (props.tree) {
      setTree(props.tree);
      setView(props.tree.view ?? "changes");
      setExpanded(defaultExpanded(props.tree.entries, props.tree.view ?? "changes"));
      setError(null);
      if (!props.initialPreview) {
        setPreview(null);
      }
    }
  }, [props.tree, props.initialPreview]);

  const reload = async (resetExpanded = false, targetView?: "changes" | "all") => {
    if (props.tree) return;
    const api = window.ctxDesktop;
    if (!api) return;
    setLoading(true);
    const activeView = targetView ?? view;
    try {
      const next = await api.listProjectFileTree({
        repoId: props.repoId,
        ...(props.taskId ? { taskId: props.taskId } : {}),
        ...(props.taskId ? { view: activeView } : {}),
      });
      setTree(next);
      if (next.view) setView(next.view);
      if (resetExpanded) setExpanded(defaultExpanded(next.entries, next.view ?? activeView));
      setError(null);
    } catch (caught) {
      setError(cleanErrorMessage(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (props.tree) return;
    reviewOpenedRef.current = false;
    setView("changes");
    void reload(true, "changes");
    setPreview(null);
  }, [props.repoId, props.taskId, Boolean(props.tree)]);

  const switchView = async (nextView: "changes" | "all") => {
    if (nextView === (tree?.view ?? view)) return;
    setView(nextView);
    props.onViewChange?.(nextView);
    await reload(true, nextView);
  };

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const openPreview = async (node: FileTreeNode) => {
    if (node.kind === "directory") return;
    setExpanded((current) => ensureAncestorsExpanded(current, node.path));
    const api = window.ctxDesktop;
    if (!api) return;
    const request = previewRequest.current + 1;
    previewRequest.current = request;
    setPreview({ path: node.path, name: node.name, preview: null, loading: true, error: null });
    try {
      const next = await api.previewProjectFile({
        repoId: props.repoId,
        ...(props.taskId ? { taskId: props.taskId } : {}),
        path: node.path,
      });
      if (previewRequest.current !== request) return;
      setPreview({ path: node.path, name: node.name, preview: next, loading: false, error: null });
    } catch (caught) {
      if (previewRequest.current !== request) return;
      setPreview({
        path: node.path,
        name: node.name,
        preview: null,
        loading: false,
        error: cleanErrorMessage(caught),
      });
    }
  };

  useEffect(() => {
    if (props.variant !== "review" || !tree || reviewOpenedRef.current) return;
    const firstFile = findFirstFileNode(tree.entries, true);
    if (!firstFile) return;
    reviewOpenedRef.current = true;
    void openPreview(firstFile);
  }, [props.variant, tree]);

  const sidebar = tree ? (
    <div className="file-preview-tree">
      <div className="file-preview-tree-heading">
        {props.taskId && !tree.frozen ? (
          <div className="file-preview-tree-tabs segmented" role="tablist" aria-label="Review filter">
            <button
              type="button"
              role="tab"
              aria-selected={(tree.view ?? view) === "changes"}
              className={`file-preview-tree-tab${(tree.view ?? view) === "changes" ? " is-active" : ""}`}
              onClick={() => void switchView("changes")}
            >
              <span>Changes</span>
              {tree.stats.changed > 0 ? (
                <span className="file-preview-tree-badge">{tree.stats.changed}</span>
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={(tree.view ?? view) === "all"}
              className={`file-preview-tree-tab${(tree.view ?? view) === "all" ? " is-active" : ""}`}
              onClick={() => void switchView("all")}
            >
              <span>Files</span>
              <span className="file-preview-tree-badge">{tree.stats.files}</span>
            </button>
          </div>
        ) : (
          <>
            <small>Files</small>
            <span>{tree.stats.changed > 0 ? `${tree.stats.changed} changed` : `${tree.stats.files} files`}</span>
          </>
        )}
      </div>
      <div className="file-preview-tree-scroll">
        {tree.entries.length === 0 ? (
          <p className="file-tree-empty">
            {props.taskId && (tree.view ?? view) !== "all"
              ? "No changes since this task started."
              : "No files to show."}
          </p>
        ) : (
          tree.entries.map((node) => (
            <TreeNode
              key={node.path}
              node={node}
              depth={0}
              expanded={expanded}
              previewPath={preview?.path ?? null}
              frozen={Boolean(tree.frozen)}
              onToggle={toggle}
              onPreview={(file) => void openPreview(file)}
            />
          ))
        )}
      </div>
    </div>
  ) : null;

  const closePreview = () => {
    previewRequest.current += 1;
    setPreview(null);
    if (props.variant === "review") props.onClose?.();
  };

  const previewDialog = preview || props.variant === "review" ? (
    <FilePreview
      path={preview?.path ?? ""}
      name={preview?.name ?? props.projectName}
      preview={preview?.preview ?? null}
      loading={Boolean(preview?.loading) || (props.variant === "review" && loading && !preview)}
      error={preview?.error ?? (props.variant === "review" ? error : null)}
      sidebar={sidebar}
      onClose={closePreview}
    />
  ) : null;

  if (props.variant === "review") return previewDialog;

  return (
    <aside className="file-tree-panel" aria-label="Project files">
      <header className="file-tree-heading">
        <span>
          <small>Files</small>
          <strong>{tree?.rootName ?? props.projectName}</strong>
        </span>
        <button
          className="icon-button compact"
          type="button"
          onClick={() => void reload()}
          disabled={loading || Boolean(tree?.frozen)}
          aria-label="Refresh file tree"
        >
          {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
        </button>
      </header>
      {tree ? (
        <div className="file-tree-stats">
          {tree.frozen ? (
            <span className="file-tree-state is-frozen" title="Recorded task changes">Recorded</span>
          ) : tree.dirty ? (
            <span className="file-tree-state is-dirty" title="uncommitted changes">
              <Circle size={8} fill="currentColor" aria-hidden="true" />
            </span>
          ) : props.taskId ? (
            <span className="file-tree-state is-committed" title="committed">
              <GitCommitHorizontal size={13} aria-hidden="true" />
            </span>
          ) : null}
          <span>
            {props.taskId || tree.stats.changed > 0
              ? `${tree.stats.changed} changed`
              : `${tree.stats.files} files`}
          </span>
          {tree.stats.additions > 0 || tree.stats.deletions > 0 ? (
            <>
              {tree.stats.additions > 0 ? <em className="diff-add">+{tree.stats.additions}</em> : null}
              {tree.stats.deletions > 0 ? <em className="diff-del">−{tree.stats.deletions}</em> : null}
            </>
          ) : null}
          {props.taskId && !tree.frozen ? (
            <button
              className="file-tree-view-toggle"
              type="button"
              aria-label={(tree.view ?? view) === "changes" ? "Show all files" : "Show changed files"}
              onClick={() => {
                const nextView = (tree.view ?? view) === "changes" ? "all" : "changes";
                void switchView(nextView);
              }}
            >
              {(tree.view ?? view) === "changes" ? "All files" : "Changes"}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="file-tree-stats">{loading ? "Loading…" : "Open a project to inspect files."}</p>
      )}
      {error ? <p className="file-tree-error">{error}</p> : null}
      {tree?.note ? <p className="file-tree-note">{tree.note}</p> : null}
      {tree?.truncated && !tree.note ? <p className="file-tree-note">Showing the first {tree.stats.files} files.</p> : null}
      <div className="file-tree-body">
        {tree && tree.entries.length === 0 ? (
          <p className="file-tree-empty">
            {props.taskId && (tree.view ?? view) !== "all"
              ? "No changes since this task started."
              : "No files to show."}
          </p>
        ) : (
          tree?.entries.map((node) => (
            <TreeNode
              key={node.path}
              node={node}
              depth={0}
              expanded={expanded}
              previewPath={preview?.path ?? null}
              frozen={Boolean(tree.frozen)}
              onToggle={toggle}
              onPreview={(file) => void openPreview(file)}
            />
          ))
        )}
      </div>
      {previewDialog}
    </aside>
  );
}

function TreeNode(props: {
  node: FileTreeNode;
  depth: number;
  expanded: Set<string>;
  previewPath: string | null;
  frozen: boolean;
  onToggle(path: string): void;
  onPreview(node: FileTreeNode): void;
}): ReactElement {
  const directory = props.node.kind === "directory";
  const open = directory && props.expanded.has(props.node.path);
  const previewing = !directory && props.previewPath === props.node.path;
  const fileLocked = !directory && props.frozen;
  return (
    <div className="file-tree-node">
      <button
        className={`file-tree-row is-${props.node.status}${directory ? " is-directory" : ""}${previewing ? " is-previewing" : ""}`}
        type="button"
        style={{ paddingLeft: 8 + props.depth * 12 }}
        disabled={fileLocked}
        onClick={() => (directory ? props.onToggle(props.node.path) : props.onPreview(props.node))}
        title={fileLocked ? "Recorded snapshot — file is no longer on disk." : props.node.path}
        aria-label={directory ? undefined : fileLocked ? `${props.node.name} (recorded)` : `Preview ${props.node.name}`}
      >
        {directory ? <ChevronRight size={13} className={open ? "is-open" : ""} /> : <span className="file-tree-spacer" />}
        {directory ? (open ? <FolderOpen size={14} /> : <Folder size={14} />) : <File size={14} />}
        <span className="file-tree-name">{props.node.name}</span>
        <DiffCount additions={props.node.additions} deletions={props.node.deletions} />
      </button>
      {open ? props.node.children?.map((child) => (
        <TreeNode
          key={child.path}
          node={child}
          depth={props.depth + 1}
          expanded={props.expanded}
          previewPath={props.previewPath}
          frozen={props.frozen}
          onToggle={props.onToggle}
          onPreview={props.onPreview}
        />
      )) : null}
    </div>
  );
}

function DiffCount(props: { additions: number | null; deletions: number | null }): ReactElement | null {
  if (!props.additions && !props.deletions) return null;
  return (
    <span className="file-tree-diff">
      {props.additions ? <em className="diff-add">+{props.additions}</em> : null}
      {props.deletions ? <em className="diff-del">-{props.deletions}</em> : null}
    </span>
  );
}

export function defaultExpanded(entries: FileTreeNode[], view: "changes" | "all"): Set<string> {
  const next = new Set<string>();
  const walk = (nodes: FileTreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === "directory") {
        if (view === "changes") {
          next.add(node.path);
          if (node.children) walk(node.children);
        } else {
          if (node.status !== "clean") {
            next.add(node.path);
            if (node.children) walk(node.children);
          }
        }
      }
    }
  };
  walk(entries);
  return next;
}

function findChangedFile(nodes: FileTreeNode[]): FileTreeNode | null {
  for (const node of nodes) {
    if (node.kind === "file" && node.status !== "clean") return node;
    if (node.kind === "directory" && node.children) {
      const found = findChangedFile(node.children);
      if (found) return found;
    }
  }
  return null;
}

function findAnyFile(nodes: FileTreeNode[]): FileTreeNode | null {
  for (const node of nodes) {
    if (node.kind === "file") return node;
    if (node.kind === "directory" && node.children) {
      const found = findAnyFile(node.children);
      if (found) return found;
    }
  }
  return null;
}

export function findFirstFileNode(nodes: FileTreeNode[], preferChanged = true): FileTreeNode | null {
  if (preferChanged) {
    const changed = findChangedFile(nodes);
    if (changed) return changed;
  }
  return findAnyFile(nodes);
}

export function ensureAncestorsExpanded(expanded: Set<string>, filePath: string): Set<string> {
  const parts = filePath.split("/");
  if (parts.length <= 1) return expanded;
  const next = new Set(expanded);
  let changed = false;
  for (let i = 1; i < parts.length; i++) {
    const parent = parts.slice(0, i).join("/");
    if (!next.has(parent)) {
      next.add(parent);
      changed = true;
    }
  }
  return changed ? next : expanded;
}

function cleanErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, "");
}
