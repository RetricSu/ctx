import { useMemo } from "react";
import type { CSSProperties, ReactElement } from "react";
import type { AgentDefinition, AgentRun, AgentSquad, LiveAgentSession, TaskRecord } from "../../../shared/ipc.js";
import {
  brickAriaDetail,
  buildTaskFloor,
} from "../task-floor.js";

interface TaskFloorProps {
  tasks: readonly TaskRecord[];
  runs: readonly AgentRun[];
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
  const bricks = useMemo(
    () => buildTaskFloor(props.tasks, props.runs, liveTaskIds, props.nowMs),
    [liveTaskIds, props.nowMs, props.runs, props.tasks],
  );

  if (props.tasks.length === 0) {
    return (
      <div className="task-floor is-empty">
        <p>No tasks in this project</p>
      </div>
    );
  }

  return (
    <div className="task-floor">
      {bricks.map((brick) => {
        const owner = brickOwnerName(brick.task, props.agents, squads);
        const detail = brickAriaDetail(brick);
        const label = `${brick.task.title}, ${owner}, ${detail}`;
        return (
          <button
            key={brick.task.id}
            type="button"
            className={`floor-brick is-${brick.tone}${props.selectedTaskId === brick.task.id ? " is-current" : ""}`}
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
  );
}
