import type { ReactElement } from "react";
import type { SavedProject, TaskRecord } from "../../../../shared/ipc.js";
import { TaskSearchDialog } from "../../components/TaskSearchDialog.js";
import type { FixtureSection } from "../types.js";
import { now, makeFloorTask, noop } from "../shared.js";

function makeSearchProject(repoId: string, name: string): SavedProject {
  return {
    repoId,
    repoRoot: `/tmp/${name}`,
    name,
    kind: "repo",
    branch: "main",
    head: "6259768",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "clean",
    ctxSummary: "",
    canCreateTask: true,
    issue: null,
    checkedAt: now,
    updatedAt: now,
    acceptCheck: "",
    acceptCheckTimeoutMs: 120_000,
  };
}

function TaskSearchFixture(props: {
  initialQuery?: string;
  tasks?: TaskRecord[];
  projects?: SavedProject[];
}): ReactElement {
  const projects = props.projects ?? [
    makeSearchProject("repo-ctx", "ctx"),
    makeSearchProject("repo-desktop", "ctx-desktop"),
    makeSearchProject("repo-docs", "ctx-docs"),
  ];
  const tasks = props.tasks ?? [
    makeFloorTask("task-1", "running", "Task search via sidebar button and Cmd+K", { repoId: "repo-ctx" }),
    makeFloorTask("task-2", "needs_attention", "Fix terminal PTY window resize on macOS", { repoId: "repo-desktop" }),
    makeFloorTask("task-3", "ready_to_run", "Refactor agent manager and continuity", { repoId: "repo-desktop" }),
    makeFloorTask("task-4", "delivery_review", "Add architecture documentation for context graph", { repoId: "repo-docs" }),
    makeFloorTask("task-5", "needs_input", "Clarify kickoff memory questions", { repoId: "repo-ctx" }),
    makeFloorTask("task-6", "accepted", "Ship task search across finished history", { repoId: "repo-ctx" }),
    makeFloorTask("task-7", "abandoned", "Abandoned search prototype", { repoId: "repo-docs" }),
  ];

  return (
    <div className="task-search-fixture-wrapper" style={{ width: "100%", maxWidth: 540, margin: "0 auto" }}>
      <TaskSearchDialog
        open
        inline
        projects={projects}
        tasks={tasks}
        initialQuery={props.initialQuery}
        onSelectTask={noop}
        onClose={noop}
      />
    </div>
  );
}

export const section: FixtureSection = {
  id: "task-search",
  title: "Task search",
  component: "TaskSearchDialog",
  files: ["TaskSearchDialog.tsx"],
  fixtures: [
    {
      id: "results",
      title: "Query results",
      note: "matches open and finished tasks across sidebar projects",
      width: 560,
      render: () => <TaskSearchFixture initialQuery="search" />,
    },
    {
      id: "all-open",
      title: "All open tasks",
      note: "initial state before typing, newest first",
      width: 560,
      render: () => <TaskSearchFixture />,
    },
    {
      id: "no-match",
      title: "No match",
      note: "empty search result message",
      width: 560,
      render: () => <TaskSearchFixture initialQuery="nonexistent" />,
    },
    {
      id: "empty",
      title: "No open tasks",
      note: "when zero open tasks exist across projects",
      width: 560,
      render: () => <TaskSearchFixture tasks={[]} />,
    },
  ],
};
