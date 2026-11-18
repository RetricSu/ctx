import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Copy, Ellipsis, Pencil, Trash2 } from "lucide-react";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";

export function TaskTitleMenu(props: {
  title: string;
  icon: ReactElement;
  locked: boolean;
  canDelete?: boolean | undefined;
  initialOpen?: boolean | undefined;
  initialPane?: "rename" | "delete" | undefined;
  onCommit: (title: string) => void;
  onDelete?: (() => void) | undefined;
}): ReactElement {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(props.title);
  const [renaming, setRenaming] = useState(props.initialPane === "rename");
  const [confirmingDelete, setConfirmingDelete] = useState(props.initialPane === "delete");
  useDismissibleDetails(menuRef);

  useEffect(() => {
    setDraft(props.title);
  }, [props.title]);

  const closeMenu = () => {
    menuRef.current?.removeAttribute("open");
    setRenaming(false);
    setConfirmingDelete(false);
    setDraft(props.title);
  };

  const startRename = () => {
    if (props.locked) return;
    setDraft(props.title);
    setRenaming(true);
    setConfirmingDelete(false);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const copyTitle = async () => {
    try {
      await navigator.clipboard.writeText(props.title);
    } catch {
      // Clipboard may be unavailable (e.g. unfocused window) — ignore.
    }
    closeMenu();
  };

  const commit = () => {
    const next = draft.trim();
    if (!next) return;
    closeMenu();
    if (next !== props.title) void props.onCommit(next);
  };

  return (
    <div className="main-titlebar-task">
      <span className="main-titlebar-task-icon" aria-hidden="true">{props.icon}</span>
      <span className="main-titlebar-title" title={props.title}>{props.title}</span>
      <details
        className="task-title-menu"
        ref={menuRef}
        open={props.initialOpen}
        onToggle={(event) => {
          if (event.currentTarget.open) {
            setDraft(props.title);
          } else {
            setRenaming(false);
            setConfirmingDelete(false);
          }
        }}
      >
        <summary className="icon-button compact" aria-label={`Task actions for ${props.title}`} title="Task actions">
          <Ellipsis size={16} />
        </summary>
        <div className="menu-panel task-title-menu-panel">
          {renaming ? (
            <form onSubmit={(event) => { event.preventDefault(); commit(); }}>
              <label className="field">
                <span>Rename task</span>
                <input
                  ref={inputRef}
                  value={draft}
                  aria-label="Task title"
                  disabled={props.locked}
                  maxLength={80}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      closeMenu();
                    }
                  }}
                />
              </label>
              {props.locked ? <small>Completed tasks cannot be renamed.</small> : null}
              <div className="task-title-menu-actions">
                <button className="button-quiet" type="button" onClick={() => { setRenaming(false); setDraft(props.title); }}>Back</button>
                <button className="button-primary" type="submit" disabled={props.locked || !draft.trim() || draft.trim() === props.title}>Save</button>
              </div>
            </form>
          ) : confirmingDelete ? (
            <div className="task-title-menu-confirm">
              <p>Delete this unstarted todo task. The worktree will be removed.</p>
              <div className="task-title-menu-actions">
                <button className="button-quiet" type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
                <button
                  className="button-quiet is-danger"
                  type="button"
                  onClick={() => {
                    closeMenu();
                    props.onDelete?.();
                  }}
                >
                  Confirm delete
                </button>
              </div>
            </div>
          ) : (
            <div className="task-title-menu-list" role="menu" aria-label={`Task actions for ${props.title}`}>
              <button
                className="menu-item project-menu-tool task-title-menu-item"
                type="button"
                role="menuitem"
                disabled={props.locked}
                title={props.locked ? "Completed tasks cannot be renamed" : undefined}
                onClick={startRename}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Rename…</span>
              </button>
              <button
                className="menu-item project-menu-tool task-title-menu-item"
                type="button"
                role="menuitem"
                onClick={() => void copyTitle()}
              >
                <Copy size={14} aria-hidden="true" />
                <span>Copy title</span>
              </button>
              {props.canDelete && props.onDelete ? (
                <>
                  <div className="menu-separator" role="separator" />
                  <button
                    className="menu-item project-menu-tool task-title-menu-item is-destructive"
                    type="button"
                    role="menuitem"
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
      </details>
    </div>
  );
}
