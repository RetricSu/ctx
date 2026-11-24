import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Copy, Pin, PinOff, Trash2 } from "lucide-react";
import { canDeleteTask, type TaskRecord } from "../../../shared/ipc.js";

export interface TaskContextMenuAnchor {
  taskId: string;
  x: number;
  y: number;
}

/** Right-click menu for a sidebar task row: pin, copy, and delete with confirmation. */
export function TaskContextMenu(props: {
  task: TaskRecord;
  x: number;
  y: number;
  onClose(): void;
  onTogglePin?(task: TaskRecord): void;
  onDelete?(task: TaskRecord): void;
}): ReactElement {
  const panelRef = useRef<HTMLDivElement>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [position, setPosition] = useState({ left: props.x, top: props.y });
  const pinned = Boolean(props.task.pinnedAt);
  const deletable = canDeleteTask(props.task);
  const onClose = props.onClose;

  // Clamp the panel inside the viewport once it has been measured.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const left = Math.max(4, Math.min(props.x, window.innerWidth - rect.width - 4));
    const top = Math.max(4, Math.min(props.y, window.innerHeight - rect.height - 4));
    setPosition((current) => (current.left === left && current.top === top ? current : { left, top }));
  }, [props.x, props.y, confirmingDelete]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onScrollOrResize = () => onClose();
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("contextmenu", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("blur", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("contextmenu", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("blur", onScrollOrResize);
    };
  }, [onClose]);

  const copyTitle = async () => {
    try {
      await navigator.clipboard.writeText(props.task.title);
    } catch {
      // Clipboard may be unavailable (e.g. unfocused window) — ignore.
    }
    onClose();
  };

  return (
    <div
      className="menu-panel task-context-menu"
      ref={panelRef}
      style={{ left: position.left, top: position.top }}
      role="menu"
      aria-label={`Task actions for ${props.task.title}`}
    >
      {confirmingDelete ? (
        <div className="task-title-menu-confirm">
          <p>Delete this unstarted todo task. The worktree will be removed.</p>
          <div className="task-title-menu-actions">
            <button className="button-quiet" type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
            <button
              className="button-quiet is-danger"
              type="button"
              onClick={() => {
                onClose();
                props.onDelete?.(props.task);
              }}
            >
              Confirm delete
            </button>
          </div>
        </div>
      ) : (
        <div className="task-title-menu-list">
          {props.onTogglePin ? (
            <button
              className="menu-item project-menu-tool task-title-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                props.onTogglePin?.(props.task);
              }}
            >
              {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
              <span>{pinned ? "Unpin" : "Pin to top"}</span>
            </button>
          ) : null}
          <button
            className="menu-item project-menu-tool task-title-menu-item"
            type="button"
            role="menuitem"
            onClick={() => void copyTitle()}
          >
            <Copy size={14} aria-hidden="true" />
            <span>Copy title</span>
          </button>
          {props.onDelete ? (
            <>
              <div className="menu-separator" role="separator" />
              <button
                className="menu-item project-menu-tool task-title-menu-item is-destructive"
                type="button"
                role="menuitem"
                disabled={!deletable}
                title={deletable ? undefined : "Only unstarted todo tasks can be deleted"}
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Delete task</span>
              </button>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
