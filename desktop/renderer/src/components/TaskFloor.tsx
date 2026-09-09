import { useMemo } from "react";
import type { CSSProperties, ReactElement } from "react";
import type { AgentDefinition, AgentSquad, FloorRun, LiveAgentSession, TaskRecord } from "../../../shared/ipc.js";
import {
  brickAriaDetail,
  buildTaskFloor,
  buildTaskFloorSections,
} from "../task-floor.js";

interface TaskFloorProps {
  tasks: readonly TaskRecord[];
  runs: readonly FloorRun[];
  agents: readonly AgentDefinition[];
  squads?: readonly AgentSquad[];
  liveSessions: readonly LiveAgentSession[];
  selectedTaskId: string | null;
  nowMs: number;
  onSelectTask(task: TaskRecord): void;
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

export function TaskFloor(props: TaskFloorProps): ReactElement {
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

  if (props.tasks.length === 0) {
    return (
      <div className="task-floor is-empty" onClick={props.onFloorClick}>
        <p>No tasks in this project</p>
      </div>
    );
  }

  return (
    <div className="task-floor" onClick={props.onFloorClick}>
      {filledSections.map((section) => (
        <section key={section.id} className={`floor-section is-${section.id}`} aria-labelledby={`floor-section-${section.id}`}>
          <header className="floor-section-heading">
            <div className="floor-section-label">
              <span className="floor-section-title" id={`floor-section-${section.id}`}>{section.title}</span>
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
              <span className="floor-empty-dot" aria-hidden="true" />
              <span>{section.title}</span>
              <span className="floor-empty-count">0</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
