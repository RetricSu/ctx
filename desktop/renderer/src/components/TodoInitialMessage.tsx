import { useEffect, useRef, useState, type ReactElement } from "react";
import { Pencil } from "lucide-react";
import { friendlyErrorMessage, MarkdownMessage, ThreadMessage } from "./Conversation.js";

/** Edits the queued instruction without sending a follow-up or starting a run. */
export function TodoInitialMessage(props: {
  message: string;
  disabled?: boolean;
  editing?: boolean;
  onSave(message: string): Promise<void>;
  onEditingChange?(editing: boolean): void;
}): ReactElement {
  const [editing, setEditing] = useState(Boolean(props.editing));
  const [draft, setDraft] = useState(props.message);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  const disabled = props.disabled || saving;

  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const closeEditor = () => {
    setEditing(false);
    setError(null);
    props.onEditingChange?.(false);
  };
  const save = async () => {
    if (disabled || !draft.trim()) return;
    if (draft.trim() === props.message.trim()) {
      closeEditor();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await props.onSave(draft.trim());
      closeEditor();
    } catch (cause) {
      setError(friendlyErrorMessage(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <form className="todo-message-editor" aria-label="Edit first message" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <textarea
          className="field-input"
          aria-label="First message"
          aria-invalid={Boolean(error)}
          value={draft}
          disabled={disabled}
          autoFocus
          onChange={(event) => { setDraft(event.target.value); setError(null); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && !saving) {
              event.preventDefault();
              closeEditor();
            } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void save();
            }
          }}
        />
        {error ? <small className="todo-message-error" role="alert">{error}</small> : null}
        <div className="todo-message-actions">
          <button className="button-quiet" type="button" disabled={saving} onClick={closeEditor}>Cancel</button>
          <button className="button-primary" type="submit" disabled={disabled || !draft.trim()}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    );
  }

  return (
    <>
      <ThreadMessage role="user"><MarkdownMessage text={props.message} /></ThreadMessage>
      <button
        ref={editButton}
        className="button-quiet todo-message-edit"
        type="button"
        aria-label="Edit first message"
        disabled={props.disabled}
        onClick={() => {
          setDraft(props.message);
          setError(null);
          setEditing(true);
          props.onEditingChange?.(true);
        }}
      >
        <Pencil size={13} aria-hidden="true" />
        Edit
      </button>
    </>
  );
}
