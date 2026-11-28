import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { AgentDefinition, AgentSquad, FloorRun, LiveAgentSession, ManagerSupervisorMode, TaskRecord } from "../../../shared/ipc.js";
import {
  boardDropActionLabel,
  brickAriaDetail,
  buildTaskFloor,
  buildTaskFloorSections,
  canDragFloorTask,
  canMoveTaskToSection,
  floorStatusLabel,
  formatFloorDuration,
  readFloorView,
  writeFloorView,
  type FloorBrickTone,
  type FloorSectionId,
  type FloorView,
} from "../task-floor.js";

export interface TaskFloorProps {
  tasks: readonly TaskRecord[];
  runs: readonly FloorRun[];
  agents: readonly AgentDefinition[];
  squads?: readonly AgentSquad[];
  liveSessions: readonly LiveAgentSession[];
  selectedTaskId: string | null;
  nowMs: number;
  initialView?: FloorView;
  supervisorMode?: ManagerSupervisorMode | undefined;
  onToggleSupervisor?: (() => void) | undefined;
  onSelectTask(task: TaskRecord): void;
  onMoveTask?: ((task: TaskRecord, targetSectionId: FloorSectionId) => void | Promise<void>) | undefined;
  onNewTask?: (() => void) | undefined;
  onFloorClick?: (() => void) | undefined;
}

function brickOwnerColor(
  task: TaskRecord,
  agents: readonly AgentDefinition[],
  squads: readonly AgentSquad[],
): string {
  if (task.owner?.type === "squad") {
    const squad = squads.find((item) => item.id === task.owner?.id);
    if (squad?.color) return squad.color;
  }
  return agents.find((agent) => agent.id === task.ownerAgentId)?.color ?? "transparent";
}

function brickOwnerName(
  task: TaskRecord,
  agents: readonly AgentDefinition[],
  squads: readonly AgentSquad[],
): string {
  if (task.squadSnapshot?.name) return task.squadSnapshot.name;
  if (task.owner?.type === "squad") {
    const squad = squads.find((item) => item.id === task.owner?.id);
    if (squad?.name) return squad.name;
  }
  return agents.find((agent) => agent.id === task.ownerAgentId)?.name ?? "Agent";
}

function boardDotTone(tone: FloorBrickTone, live: boolean): string {
  if (live) return "live";
  switch (tone) {
    case "success":
      return "success";
    case "warning":
      return "attention";
    case "todo":
      return "todo";
    case "muted":
      return "idle";
    case "danger":
      return "danger";
  }
}

function floorSectionDotTone(sectionId: string): string {
  if (sectionId === "todo") return "todo";
  if (sectionId === "running") return "live";
  if (sectionId === "delivery") return "attention";
  return "idle";
}

const COLLAPSIBLE_BOARD_SECTIONS = new Set<FloorSectionId>(["completed", "abandoned"]);

export function TaskFloor(props: TaskFloorProps): ReactElement {
  const [view, setView] = useState<FloorView>(() => props.initialView ?? readFloorView());
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dropSectionId, setDropSectionId] = useState<FloorSectionId | null>(null);
  const [collapsedColumns, setCollapsedColumns] = useState<Partial<Record<FloorSectionId, boolean>>>({
    abandoned: true,
  });

  const toggleColumnCollapsed = (sectionId: FloorSectionId) => {
    setCollapsedColumns((current) => ({ ...current, [sectionId]: !current[sectionId] }));
  };

  useEffect(() => {
    if (props.initialView !== undefined) {
      setView(props.initialView);
    }
  }, [props.initialView]);

  const handleViewChange = (nextView: FloorView) => {
    setView(nextView);
    if (props.initialView === undefined) {
      writeFloorView(nextView);
    }
  };

  const squads = props.squads ?? [];
  const liveTaskIds = useMemo(
    () => new Set(props.liveSessions.map((session) => session.taskId)),
    [props.liveSessions],
  );
  const bricks = useMemo(
    () => buildTaskFloor(props.tasks, props.runs, liveTaskIds, props.nowMs),
    [liveTaskIds, props.nowMs, props.runs, props.tasks],
  );
  const sections = useMemo(() => buildTaskFloorSections(bricks), [bricks]);
  const filledSections = sections.filter((section) => section.bricks.length > 0);
  const emptySections = sections.filter((section) => section.bricks.length === 0);
  const draggedBrick = useMemo(
    () => (dragTaskId ? bricks.find((b) => b.task.id === dragTaskId) ?? null : null),
    [bricks, dragTaskId],
  );

  // Empty toolbar space is floor background and collapses the desk.
  // Only New task and Floor/Board swallow the click.
  const renderToolbar = () => (
    <div className="floor-toolbar">
      {props.onNewTask ? (
        <button
          type="button"
          className="floor-new-task-button"
          onClick={(event) => {
            event.stopPropagation();
            props.onNewTask?.();
          }}
        >
          <Plus size={13} aria-hidden="true" />
          <span>New task</span>
        </button>
      ) : null}
      <div className="floor-toolbar-actions">
        {props.onToggleSupervisor || props.supervisorMode !== undefined ? (
          <button
            type="button"
            className={`floor-supervisor-toggle${props.supervisorMode === "review_and_continue" ? " is-active" : ""}`}
            aria-pressed={props.supervisorMode === "review_and_continue"}
            title={props.supervisorMode === "review_and_continue" ? "Manager Supervisor is active for this project" : "Enable Manager Supervisor for this project"}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleSupervisor?.();
            }}
          >
            <span className="floor-supervisor-dot" />
            <span>Supervisor</span>
          </button>
        ) : null}
        <div
          className="floor-view-toggle segmented compact"
          role="group"
          aria-label="Floor view"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className={view === "global" ? "is-active" : ""}
            aria-pressed={view === "global"}
            onClick={() => handleViewChange("global")}
          >
            Floor
          </button>
          <button
            type="button"
            className={view === "board" ? "is-active" : ""}
            aria-pressed={view === "board"}
            onClick={() => handleViewChange("board")}
          >
            Board
          </button>
        </div>
      </div>
    </div>
  );

  if (props.tasks.length === 0) {
    return (
      <div className={`task-floor is-empty is-${view}`} onClick={props.onFloorClick}>
        {renderToolbar()}
        <p>No tasks in this project</p>
      </div>
    );
  }

  return (
    <div className={`task-floor is-${view}`} onClick={props.onFloorClick}>
      {renderToolbar()}
      {view === "board" ? (
        <div className="floor-board" role="region" aria-label="Task board">
          {sections.map((section) => {
            const isDropTarget = dropSectionId === section.id;
            const canDropHere = draggedBrick ? canMoveTaskToSection(draggedBrick.task, section.id) : false;
            const isCollapsible = COLLAPSIBLE_BOARD_SECTIONS.has(section.id);
            const isCollapsed = isCollapsible && Boolean(collapsedColumns[section.id]) && !(isDropTarget && canDropHere);
            return (
              <div
                key={section.id}
                className={`floor-board-column is-${section.id}${isCollapsed ? " is-collapsed" : ""}${isDropTarget && canDropHere ? " is-drop-target" : ""}`}
                onDragOver={(event) => {
                  if (!draggedBrick || !canMoveTaskToSection(draggedBrick.task, section.id)) {
                    return;
                  }
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dropSectionId !== section.id) {
                    setDropSectionId(section.id);
                  }
                }}
                onDragLeave={(event) => {
                  if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget as Node)) {
                    return;
                  }
                  if (dropSectionId === section.id) {
                    setDropSectionId(null);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const taskId = dragTaskId || event.dataTransfer.getData("application/x-ctx-task-id") || event.dataTransfer.getData("text/plain");
                  const targetTask = bricks.find((b) => b.task.id === taskId)?.task ?? draggedBrick?.task;
                  setDragTaskId(null);
                  setDropSectionId(null);
                  if (!targetTask || !canMoveTaskToSection(targetTask, section.id)) return;
                  void props.onMoveTask?.(targetTask, section.id);
                }}
              >
                {isCollapsed ? (
                  <button
                    type="button"
                    className="floor-board-collapsed-rail"
                    aria-expanded="false"
                    aria-label={`Expand ${section.title} (${section.bricks.length})`}
                    title={`Expand ${section.title} (${section.bricks.length})`}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleColumnCollapsed(section.id);
                    }}
                  >
                    <ChevronLeft size={13} aria-hidden="true" />
                    <span className={`status-dot is-${floorSectionDotTone(section.id)}`} aria-hidden="true" />
                    <span className="floor-board-collapsed-title">{section.title}</span>
                    <span className="floor-board-column-count">{section.bricks.length}</span>
                  </button>
                ) : (
                  <>
                <header className="floor-board-column-header" title={section.hint}>
                  <div className="floor-board-column-title-group">
                    <span className="floor-board-column-title">
                      <span className={`status-dot is-${floorSectionDotTone(section.id)}`} aria-hidden="true" />
                      {section.title}
                    </span>
                    <span className="floor-board-column-count">{section.bricks.length}</span>
                    {isCollapsible ? (
                      <button
                        type="button"
                        className="floor-board-column-toggle"
                        aria-expanded="true"
                        aria-label={`Collapse ${section.title}`}
                        title={`Collapse ${section.title}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleColumnCollapsed(section.id);
                        }}
                      >
                        <ChevronRight size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </header>
                <div className="floor-board-cards">
                  {section.bricks.map((brick) => {
                    const owner = brickOwnerName(brick.task, props.agents, squads);
                    const ownerColor = brickOwnerColor(brick.task, props.agents, squads);
                    const status = floorStatusLabel(brick.task.status);
                    const duration = formatFloorDuration(brick.durationMs);
                    const compactDuration = duration.replace(/seconds?/, "s").replace(/minutes?/, "min").replace(/hours?/, "h");
                    const isSelected = props.selectedTaskId === brick.task.id;
                    const isDragging = dragTaskId === brick.task.id;
                    const canDrag = canDragFloorTask(brick.task);
                    const label = `${brick.task.title}, ${owner}, ${status}, ${duration}${brick.live ? ", live" : ""}`;
                    const tooltip = canDrag
                      ? section.id === "todo"
                        ? `${label} · Drag to Running to start`
                        : `${label} · Drag to move`
                      : label;
                    return (
                      <button
                        key={brick.task.id}
                        type="button"
                        className={`floor-board-card${isSelected ? " is-selected" : ""}${isDragging ? " is-dragging" : ""}`}
                        aria-current={isSelected ? "true" : undefined}
                        title={tooltip}
                        aria-label={label}
                        draggable={canDrag}
                        onDragStart={(event) => {
                          if (!canDrag) return;
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", brick.task.id);
                          event.dataTransfer.setData("application/x-ctx-task-id", brick.task.id);
                          setDragTaskId(brick.task.id);
                        }}
                        onDragEnd={() => {
                          setDragTaskId(null);
                          setDropSectionId(null);
                        }}
                        onClick={() => props.onSelectTask(brick.task)}
                      >
                        <span className="floor-board-card-title">{brick.task.title}</span>
                        <div className="floor-board-card-meta">
                          {brick.task.label ? (
                            <span className="chip task-label-chip">{brick.task.label}</span>
                          ) : null}
                          <span className="floor-board-card-owner">
                            <span
                              className="status-dot"
                              style={{ backgroundColor: ownerColor }}
                              aria-hidden="true"
                            />
                            <span>{owner}</span>
                          </span>
                          {brick.durationMs > 0 ? <span className="floor-board-card-duration">{compactDuration}</span> : null}
                        </div>
                        {section.id === "running" ? (
                          <span className="floor-board-card-status">
                            <span className={`status-dot is-${boardDotTone(brick.tone, brick.live)}`} aria-hidden="true" />
                            <span>{status}</span>
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                  {section.bricks.length === 0 ? (
                    <div className={`floor-board-empty-hint${isDropTarget && canDropHere ? " is-drop-target" : ""}`}>
                      <span>
                        {isDropTarget && draggedBrick && canDropHere
                          ? (boardDropActionLabel(draggedBrick.task, section.id) ?? "Drop here")
                          : "No tasks"}
                      </span>
                    </div>
                  ) : isDropTarget && canDropHere && draggedBrick ? (
                    <div className="floor-board-drop-indicator">
                      <span>{boardDropActionLabel(draggedBrick.task, section.id) ?? "Drop here"}</span>
                    </div>
                  ) : null}
                </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          {filledSections.map((section) => (
            <section key={section.id} className={`floor-section is-${section.id}`} aria-labelledby={`floor-section-${section.id}`}>
              <header className="floor-section-heading">
                <div className="floor-section-label">
                  <span className="floor-section-title" id={`floor-section-${section.id}`}>
                    <span className={`status-dot is-${floorSectionDotTone(section.id)}`} aria-hidden="true" />
                    {section.title}
                  </span>
                  <span className="floor-section-hint">{section.hint}</span>
                </div>
                <span className="floor-section-count">{section.bricks.length}</span>
              </header>
              <div className="floor-bricks">
                {section.bricks.map((brick) => {
                  const owner = brickOwnerName(brick.task, props.agents, squads);
                  const detail = brickAriaDetail(brick);
                  const label = `${brick.task.title}, ${owner}, ${detail}`;
                  return (
                    <button
                      key={brick.task.id}
                      type="button"
                      className={`floor-brick is-${brick.tone}${brick.live ? " is-live" : ""}${props.selectedTaskId === brick.task.id ? " is-current" : ""}`}
                      style={{
                        "--floor-width": `${brick.widthPx}px`,
                        "--floor-owner": brickOwnerColor(brick.task, props.agents, squads),
                      } as CSSProperties}
                      title={label}
                      aria-label={label}
                      onClick={() => props.onSelectTask(brick.task)}
                    />
                  );
                })}
              </div>
            </section>
          ))}
          {emptySections.length > 0 ? (
            <div className="floor-empty-sections" aria-label="Empty sections">
              {emptySections.map((section) => (
                <span key={section.id} className={`chip floor-empty-chip is-${section.id}`}>
                  <span className={`status-dot is-${floorSectionDotTone(section.id)}`} aria-hidden="true" />
                  <span>{section.title}</span>
                  <span className="floor-empty-count">0</span>
                </span>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
