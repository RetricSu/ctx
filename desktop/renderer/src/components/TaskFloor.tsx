import { useMemo } from "react";
import type { CSSProperties, ReactElement } from "react";
import type { AgentDefinition, AgentSquad, LiveAgentSession, TaskRecord } from "../../../shared/ipc.js";
import {
  brickDwellCopy,
  buildTaskFloor,
  floorStatusLabel,
} from "../task-floor.js";

interface TaskFloorProps {
  tasks: readonly TaskRecord[];
  agents: readonly AgentDefinition[];
  squads?: readonly AgentSquad[];
  liveSessions: readonly LiveAgentSession[];
  selectedTaskId: string | null;
  nowMs: number;
  onSelectTask(task: TaskRecord): void;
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
  const bands = useMemo(
    () => buildTaskFloor(props.tasks, liveTaskIds, props.nowMs),
    [liveTaskIds, props.nowMs, props.tasks],
  );

  if (bands.length === 0) {
    return (
      <div className="task-floor is-empty">
        <p>No active tasks in this project</p>
      </div>
    );
  }

  return (
    <div className="task-floor">
      {bands.map((band) => (
        <section key={band.id} className={`floor-band floor-band-${band.id}`}>
          <header className="floor-band-header">
            <strong>{band.label}</strong>
            <span>{band.bricks.length}</span>
          </header>
          <div className="floor-band-bricks">
            {band.bricks.map((brick) => {
              const owner = brickOwnerName(brick.task, props.agents, squads);
              const status = floorStatusLabel(brick.task.status);
              const dwell = brickDwellCopy(brick, props.nowMs);
              const label = `${brick.task.title}, ${owner}, ${status}, ${dwell}`;
              return (
                <button
                  key={brick.task.id}
                  type="button"
                  className={`floor-brick${props.selectedTaskId === brick.task.id ? " is-current" : ""}`}
                  style={{
                    "--floor-heat": String(brick.heat),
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
    </div>
  );
}
