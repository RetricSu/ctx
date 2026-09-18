import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { ChevronRight, Circle, File, Folder, FolderOpen, GitCommitHorizontal, LoaderCircle, RefreshCw } from "lucide-react";
import type { FileTreeNode, ProjectFilePreview, ProjectFileTree } from "../../../shared/ipc.js";
import { FilePreview } from "./FilePreview.js";

interface FileTreeProps {
  repoId: string;
  taskId: string | null;
  projectName: string;
  tree?: ProjectFileTree;
  initialPreview?: {
    path: string;
    name: string;
    preview: ProjectFilePreview | null;
  } | null;
}

interface PreviewState {
  path: string;
  name: string;
  preview: ProjectFilePreview | null;
  loading: boolean;
  error: string | null;
}

export function FileTree(props: FileTreeProps): ReactElement {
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
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (props.tree) return;
    setView("changes");
    void reload(true, "changes");
    setPreview(null);
  }, [props.repoId, props.taskId, Boolean(props.tree)]);

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const openPreview = async (node: FileTreeNode) => {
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
        error: caught instanceof Error ? caught.message : String(caught),
      });
    }
  };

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
                setView(nextView);
                void reload(true, nextView);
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
      {preview ? (
        <FilePreview
          path={preview.path}
          name={preview.name}
          preview={preview.preview}
          loading={preview.loading}
          error={preview.error}
          sidebar={tree ? (
            <div className="file-preview-tree">
              <div className="file-preview-tree-heading">
                <small>Files</small>
                <span>{tree.stats.changed > 0 ? `${tree.stats.changed} changed` : `${tree.stats.files} files`}</span>
              </div>
              <div className="file-preview-tree-scroll">
                {tree.entries.map((node) => (
                  <TreeNode
                    key={node.path}
                    node={node}
                    depth={0}
                    expanded={expanded}
                    previewPath={preview.path}
                    frozen={Boolean(tree.frozen)}
                    onToggle={toggle}
                    onPreview={(file) => void openPreview(file)}
                  />
                ))}
              </div>
            </div>
          ) : null}
          onClose={() => {
            previewRequest.current += 1;
            setPreview(null);
          }}
        />
      ) : null}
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

function defaultExpanded(entries: FileTreeNode[], view: "changes" | "all"): Set<string> {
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
