import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { ChevronRight, File, Folder, FolderOpen, LoaderCircle, RefreshCw } from "lucide-react";
import type { FileTreeNode, ProjectFileTree } from "../../../shared/ipc.js";

interface FileTreeProps {
  repoId: string;
  taskId: string | null;
  projectName: string;
}

export function FileTree(props: FileTreeProps): ReactElement {
  const [tree, setTree] = useState<ProjectFileTree | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const reload = async (resetExpanded = false) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setLoading(true);
    try {
      const next = await api.listProjectFileTree({
        repoId: props.repoId,
        ...(props.taskId ? { taskId: props.taskId } : {}),
      });
      setTree(next);
      if (resetExpanded) setExpanded(defaultExpanded(next.entries));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload(true);
  }, [props.repoId, props.taskId]);

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <aside className="file-tree-panel" aria-label="Project files">
      <header className="file-tree-heading">
        <span>
          <small>Files</small>
          <strong>{tree?.rootName ?? props.projectName}</strong>
        </span>
        <button className="icon-button compact" type="button" onClick={() => void reload()} disabled={loading} aria-label="Refresh file tree">
          {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
        </button>
      </header>
      {tree ? (
        <p className="file-tree-stats">
          {tree.stats.changed > 0
            ? `${tree.stats.changed} changed`
            : `${tree.stats.files} files`}
          {tree.stats.additions > 0 || tree.stats.deletions > 0 ? (
            <>
              {tree.stats.additions > 0 ? <em className="diff-add">+{tree.stats.additions}</em> : null}
              {tree.stats.deletions > 0 ? <em className="diff-del">-{tree.stats.deletions}</em> : null}
            </>
          ) : null}
        </p>
      ) : (
        <p className="file-tree-stats">{loading ? "Loading…" : "Open a project to inspect files."}</p>
      )}
      {error ? <p className="file-tree-error">{error}</p> : null}
      {tree?.truncated ? <p className="file-tree-error">Showing the first {tree.stats.files} files.</p> : null}
      <div className="file-tree-body">
        {tree?.entries.map((node) => (
          <TreeNode key={node.path} node={node} depth={0} expanded={expanded} onToggle={toggle} />
        ))}
      </div>
    </aside>
  );
}

function TreeNode(props: {
  node: FileTreeNode;
  depth: number;
  expanded: Set<string>;
  onToggle(path: string): void;
}): ReactElement {
  const directory = props.node.kind === "directory";
  const open = directory && props.expanded.has(props.node.path);
  return (
    <div className="file-tree-node">
      <button
        className={`file-tree-row is-${props.node.status}${directory ? " is-directory" : ""}`}
        type="button"
        style={{ paddingLeft: 8 + props.depth * 12 }}
        onClick={() => directory && props.onToggle(props.node.path)}
        title={props.node.path}
      >
        {directory ? <ChevronRight size={13} className={open ? "is-open" : ""} /> : <span className="file-tree-spacer" />}
        {directory ? (open ? <FolderOpen size={14} /> : <Folder size={14} />) : <File size={14} />}
        <span className="file-tree-name">{props.node.name}</span>
        <DiffCount additions={props.node.additions} deletions={props.node.deletions} />
      </button>
      {open ? props.node.children?.map((child) => (
        <TreeNode key={child.path} node={child} depth={props.depth + 1} expanded={props.expanded} onToggle={props.onToggle} />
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

function defaultExpanded(entries: FileTreeNode[]): Set<string> {
  const next = new Set<string>();
  for (const node of entries) {
    if (node.kind === "directory") next.add(node.path);
  }
  return next;
}
