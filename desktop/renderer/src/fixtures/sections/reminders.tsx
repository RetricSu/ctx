import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { SavedProject, TaskRecord } from "../../../../shared/ipc.js";
import { Sidebar } from "../../components/Sidebar.js";
import type { FixtureSection } from "../types.js";
import { now, generalist, makeTask, noop, teamAgents, sidebarProjects, makeRuntimeInventory } from "../shared.js";

const reminderTasks: TaskRecord[] = [
  {
    ...makeTask("needs_input"),
    id: "task-remind-question",
    title: "Database schema migration",
    issue: "Should we create a dedicated reminders module?",
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
  },
  {
    ...makeTask("delivery_review"),
    id: "task-remind-check-fail",
    title: "Acceptance check runner",
    issue: "Check command exited 1.",
    updatedAt: new Date(Date.now() - 120_000).toISOString(),
  },
  {
    ...makeTask("needs_permission"),
    id: "task-remind-permission",
    title: "Update project settings",
    updatedAt: new Date(Date.now() - 180_000).toISOString(),
  },
];

const reminderProjects: SavedProject[] = [
  ...sidebarProjects,
  {
    repoId: "repo-needs-review",
    repoRoot: "/repos/payments-sdk",
    name: "Payments SDK",
    kind: "repo",
    branch: "main",
    head: "1234567",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "needs_attention",
    ctxSummary: "2 claims impacted by recent commits",
    canCreateTask: true,
    issue: null,
    checkedAt: now,
    updatedAt: now,
    acceptCheck: "pnpm test",
    acceptCheckTimeoutMs: 30_000,
  },
];

function RemindersFixture(props: {
  empty?: boolean;
  blocked?: boolean;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    hostRef.current?.querySelector("details.reminders-control")?.setAttribute("open", "");
  }, []);
  return (
    <div ref={hostRef} className="fixture-sidebar-host">
      <Sidebar
        projects={props.empty ? sidebarProjects : reminderProjects}
        tasks={props.empty ? [] : reminderTasks}
        activeRepoId="repo-fixture"
        selectedTaskId={null}
        runtime={props.blocked
          ? { status: "blocked", inspection: makeRuntimeInventory(false) }
          : { status: "ready", inspection: makeRuntimeInventory(true) }}
        appVersion="0.1.0"
        appCommit="709a074"
        agents={teamAgents}
        defaultAgentId={generalist.id}
        collapsed={false}
        onOpenProject={noop}
        onSelectProject={noop}
        onRevealProject={noop}
        onRemoveProject={noop}
        onUpdateAcceptCheck={noop}
        onNewPrimaryTask={noop}
        onSelectTask={noop}
        onOpenCommands={noop}
        onOpenContext={noop}
        onInspectRuntime={noop}
        onSetDefaultAgent={noop}
        onManageAgents={noop}
        onManageWorktrees={noop}
        usage={null}
        usageLoading={false}
        onOpenUsage={noop}
        onRefreshUsage={noop}
        onConnectUsage={noop}
      />
    </div>
  );
}

export const section: FixtureSection = {
  id: "reminders",
  title: "Reminders",
  component: "Sidebar",
  files: ["Sidebar.tsx", "reminders.ts"],
  fixtures: [
    {
      id: "waiting",
      title: "Waiting items",
      note: "agent question preview, check failure why, runtime, context",
      frame: "sidebar",
      render: () => <RemindersFixture blocked />,
    },
    {
      id: "empty",
      title: "Empty",
      note: "all caught up",
      frame: "sidebar",
      render: () => <RemindersFixture empty />,
    },
  ],
};
