import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from "react";
import { Search } from "lucide-react";
import type { SavedProject, TaskRecord } from "../../../shared/ipc.js";
import { isFinishedTask } from "../task-list.js";

export interface TaskSearchResult {
  task: TaskRecord;
  project: SavedProject;
  matchScore: number;
}

export interface TaskStatusPresentation {
  label: string;
  tone: "idle" | "working" | "attention" | "complete";
}

export function taskStatusPresentation(status: TaskRecord["status"]): TaskStatusPresentation {
  if (["running", "checking"].includes(status)) {
    return { label: status === "checking" ? "Checking" : "Working", tone: "working" };
  }
  if (["needs_permission", "needs_input", "needs_attention", "delivery_review"].includes(status)) {
    return {
      label:
        status === "delivery_review"
          ? "Ready to finish"
          : status === "needs_input"
            ? "Waiting for answer"
            : status === "needs_permission"
              ? "Needs approval"
              : "Needs attention",
      tone: "attention",
    };
  }
  if (["accepted", "abandoned"].includes(status)) {
    return { label: status === "accepted" ? "Finished" : "Abandoned", tone: "complete" };
  }
  return { label: status === "ready_to_run" ? "Queued" : "Context review", tone: "idle" };
}

export function taskStatusDotClass(tone: TaskStatusPresentation["tone"]): string {
  switch (tone) {
    case "working":
      return "is-working";
    case "attention":
      return "is-attention";
    case "complete":
      return "is-ready";
    case "idle":
    default:
      return "is-idle";
  }
}

export function searchOpenTasks(
  tasks: readonly TaskRecord[],
  projects: readonly SavedProject[],
  query: string,
): TaskSearchResult[] {
  const projectMap = new Map<string, SavedProject>();
  for (const project of projects) {
    projectMap.set(project.repoId, project);
  }

  const trimmed = query.trim().toLowerCase();
  const candidates: Array<{ task: TaskRecord; project: SavedProject }> = [];
  for (const task of tasks) {
    const project = projectMap.get(task.repoId);
    if (!project) continue;
    if (trimmed === "" && isFinishedTask(task)) continue;
    candidates.push({ task, project });
  }

  if (trimmed === "") {
    candidates.sort((left, right) => {
      const timeRight = right.task.statusChangedAt ?? right.task.updatedAt ?? right.task.createdAt;
      const timeLeft = left.task.statusChangedAt ?? left.task.updatedAt ?? left.task.createdAt;
      return timeRight.localeCompare(timeLeft);
    });
    return candidates.map(({ task, project }) => ({ task, project, matchScore: 0 }));
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const matched: TaskSearchResult[] = [];

  for (const { task, project } of candidates) {
    const titleLower = task.title.toLowerCase();
    const projectNameLower = project.name.toLowerCase();
    const branchLower = (task.branchName ?? "").toLowerCase();

    const allTokensMatch = tokens.every(
      (token) =>
        titleLower.includes(token) ||
        projectNameLower.includes(token) ||
        branchLower.includes(token),
    );

    if (!allTokensMatch) continue;

    let score = 0;
    if (titleLower === trimmed) {
      score += 100;
    } else if (titleLower.startsWith(trimmed)) {
      score += 60;
    } else if (titleLower.includes(trimmed)) {
      score += 40;
    }

    for (const token of tokens) {
      if (titleLower.startsWith(token)) score += 15;
      else if (titleLower.includes(` ${token}`)) score += 10;
      else if (titleLower.includes(token)) score += 5;
      if (projectNameLower.includes(token)) score += 2;
    }

    matched.push({ task, project, matchScore: score });
  }

  matched.sort((left, right) => {
    if (right.matchScore !== left.matchScore) {
      return right.matchScore - left.matchScore;
    }
    const leftFinished = isFinishedTask(left.task) ? 1 : 0;
    const rightFinished = isFinishedTask(right.task) ? 1 : 0;
    if (leftFinished !== rightFinished) return leftFinished - rightFinished;
    const timeRight = right.task.statusChangedAt ?? right.task.updatedAt ?? right.task.createdAt;
    const timeLeft = left.task.statusChangedAt ?? left.task.updatedAt ?? left.task.createdAt;
    return timeRight.localeCompare(timeLeft);
  });

  return matched;
}

export interface TaskSearchDialogProps {
  open: boolean;
  projects: readonly SavedProject[];
  tasks: readonly TaskRecord[];
  onSelectTask(task: TaskRecord): void;
  onClose(): void;
  inline?: boolean | undefined;
  initialQuery?: string | undefined;
}

export function TaskSearchDialog(props: TaskSearchDialogProps): ReactElement | null {
  const [query, setQuery] = useState(props.initialQuery ?? "");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const resultsId = useId();

  useEffect(() => {
    if (props.open) {
      setQuery(props.initialQuery ?? "");
      setActiveIndex(0);
    }
  }, [props.open, props.initialQuery]);

  useEffect(() => {
    if (props.inline) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (props.open && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!props.open && dialog.open) {
      dialog.close();
    }
  }, [props.inline, props.open]);

  useEffect(() => {
    if (props.inline && props.open) {
      inputRef.current?.focus();
    }
  }, [props.inline, props.open]);

  const results = useMemo(
    () => searchOpenTasks(props.tasks, props.projects, query),
    [props.tasks, props.projects, query],
  );

  const totalOpenTaskCount = useMemo(() => {
    const projectSet = new Set(props.projects.map((p) => p.repoId));
    return props.tasks.filter((t) => projectSet.has(t.repoId) && !isFinishedTask(t)).length;
  }, [props.tasks, props.projects]);

  useEffect(() => {
    if (activeIndex >= results.length && results.length > 0) {
      setActiveIndex(results.length - 1);
    }
  }, [activeIndex, results.length]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const activeEl = list.children[activeIndex] as HTMLElement | undefined;
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => Math.min(current + 1, Math.max(0, results.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const selected = results[activeIndex];
      if (selected) {
        props.onSelectTask(selected.task);
        props.onClose();
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
    }
  };

  const choose = (task: TaskRecord) => {
    props.onSelectTask(task);
    props.onClose();
  };

  const hasQuery = query.trim() !== "";
  const showEmptyNoOpen = !hasQuery && totalOpenTaskCount === 0;

  const content = (
    <div className="task-search-panel">
      <div className="task-search-header">
        <Search size={16} className="task-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="task-search-input"
          placeholder="Search tasks…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          aria-label="Search tasks"
          aria-autocomplete="list"
          aria-controls={resultsId}
          aria-activedescendant={results[activeIndex] ? `task-search-opt-${results[activeIndex].task.id}` : undefined}
        />
        <kbd className="task-search-kbd" aria-hidden="true">Esc</kbd>
      </div>

      <div
        className="task-search-list"
        id={resultsId}
        role="listbox"
        ref={listRef}
      >
        {showEmptyNoOpen ? (
          <div className="task-search-empty" role="status">
            <p className="task-search-empty-title">No open tasks</p>
            <p className="task-search-empty-detail">Open tasks across sidebar projects will show up here.</p>
          </div>
        ) : results.length === 0 ? (
          <div className="task-search-empty" role="status">
            <p className="task-search-empty-title">No matching tasks</p>
            <p className="task-search-empty-detail">No tasks match “{query}”.</p>
          </div>
        ) : (
          results.map(({ task, project }, index) => {
            const statusInfo = taskStatusPresentation(task.status);
            const isSelected = index === activeIndex;
            return (
              <button
                key={task.id}
                id={`task-search-opt-${task.id}`}
                role="option"
                aria-selected={isSelected}
                className={`task-search-item${isSelected ? " is-active" : ""}`}
                type="button"
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(task)}
              >
                <div className="task-search-item-main">
                  <span
                    className={`status-dot ${taskStatusDotClass(statusInfo.tone)}`}
                    aria-hidden="true"
                  />
                  <span className="task-search-item-title" title={task.title}>
                    {task.title}
                  </span>
                </div>
                <div className="task-search-item-meta">
                  <span className="task-search-item-project">{project.name}</span>
                  <span className="task-search-item-sep" aria-hidden="true">·</span>
                  <span className="task-search-item-status">{statusInfo.label}</span>
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="task-search-footer">
        <span className="task-search-count">
          {hasQuery
            ? `${results.length} matching task${results.length === 1 ? "" : "s"}`
            : `${results.length} open task${results.length === 1 ? "" : "s"}`}
        </span>
        <div className="task-search-hints" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );

  if (props.inline) {
    return <div className="task-search-inline-frame">{content}</div>;
  }

  return (
    <dialog
      ref={dialogRef}
      className="task-search-dialog"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) props.onClose();
      }}
    >
      {content}
    </dialog>
  );
}
