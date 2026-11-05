import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { AppSettings, DesktopApi, ProjectWorktreeSnapshot, SavedProject } from "../../../../shared/ipc.js";
import { WorktreeManager } from "../../components/WorktreeManager.js";
import type { FixtureSection } from "../types.js";
import { now, noop } from "../shared.js";

const worktreeFixtureSnapshot: ProjectWorktreeSnapshot = {
  repoId: "repo-fixture",
  repoRoot: "/tmp/ctx-fixture",
  loadedAt: now,
  removableCount: 1,
  removableSizeBytes: 620_000,
  worktrees: [
    {
      path: "/tmp/ctx-fixture",
      head: "6259768",
      branch: "main",
      kind: "primary",
      reason: "Primary project checkout.",
      locked: false,
      dirty: false,
      taskId: null,
      taskTitle: null,
      taskStatus: null,
      behindCount: 0,
      aheadCount: 0,
      sizeBytes: 1_869_400_000,
      canRemove: false,
    },
    {
      path: "/tmp/ctx-fixture/task-active",
      head: "f4a91d2",
      branch: "ctx/task-active",
      kind: "active",
      reason: "In use by “Improve the settings flow”.",
      locked: true,
      dirty: false,
      taskId: "task-active",
      taskTitle: "Improve the settings flow",
      taskStatus: "running",
      behindCount: 0,
      aheadCount: 3,
      sizeBytes: 7_800_000,
      canRemove: false,
    },
    {
      path: "/tmp/ctx-fixture/task-stale",
      head: "deadbee",
      branch: "ctx/task-stale",
      kind: "stale",
      reason: "No task uses this worktree.",
      locked: false,
      dirty: true,
      taskId: null,
      taskTitle: null,
      taskStatus: null,
      behindCount: 0,
      aheadCount: 0,
      sizeBytes: 620_000,
      canRemove: true,
    },
  ],
};

function WorktreeManagerFixture(props?: {
  deleteWorktreeOnAccept?: boolean;
  emptyProjects?: boolean;
}): ReactElement {
  const [ready, setReady] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>({
    deleteWorktreeOnAccept: props?.deleteWorktreeOnAccept === true,
  });

  const fixtureProjects: SavedProject[] = props?.emptyProjects
    ? []
    : [
        {
          repoId: "repo-fixture",
          repoRoot: "/tmp/ctx-fixture",
          name: "ctx",
          branch: "main",
          head: "1234567",
          hasCommit: true,
          dirty: false,
          dirtySummary: [],
          ctxStatus: "ok",
          updatedAt: now,
          kind: "repo",
          acceptCheck: "",
          acceptCheckTimeoutMs: 120_000,
        },
        {
          repoId: "repo-fixture-2",
          repoRoot: "/tmp/other-fixture",
          name: "backend-service",
          branch: "master",
          head: "abcdef0",
          hasCommit: true,
          dirty: false,
          dirtySummary: [],
          ctxStatus: "ok",
          updatedAt: now,
          kind: "repo",
          acceptCheck: "",
          acceptCheckTimeoutMs: 120_000,
        },
      ] as unknown as SavedProject[];

  useEffect(() => {
    const previous = window.ctxDesktop;
    let current = worktreeFixtureSnapshot;
    const api: Pick<DesktopApi, "listProjectWorktrees" | "removeProjectWorktree" | "removeStaleProjectWorktrees"> = {
      listProjectWorktrees: async (repoId) => {
        if (repoId === "repo-fixture-2") {
          return {
            repoId: "repo-fixture-2",
            repoRoot: "/tmp/other-fixture",
            loadedAt: now,
            primaryBranch: "master",
            primaryHead: "abcdef0",
            primaryDirty: false,
            removableCount: 0,
            removableSizeBytes: 0,
            worktrees: [
              {
                path: "/tmp/other-fixture",
                head: "abcdef0",
                branch: "master",
                kind: "primary",
                reason: "Primary checkout.",
                locked: false,
                dirty: false,
                taskId: null,
                taskTitle: null,
                taskStatus: null,
                behindCount: 0,
                aheadCount: 0,
                sizeBytes: 850_000,
                canRemove: false,
              },
            ],
          };
        }
        return current;
      },
      removeProjectWorktree: async ({ worktreePath }) => {
        const removed = current.worktrees.find((worktree) => worktree.path === worktreePath);
        current = {
          ...current,
          worktrees: current.worktrees.filter((worktree) => worktree.path !== worktreePath),
          removableCount: Math.max(0, current.removableCount - (removed?.canRemove ? 1 : 0)),
          removableSizeBytes: Math.max(0, current.removableSizeBytes - (removed?.sizeBytes ?? 0)),
        };
        return current;
      },
      removeStaleProjectWorktrees: async () => {
        current = {
          ...current,
          worktrees: current.worktrees.filter((worktree) => !worktree.canRemove),
          removableCount: 0,
          removableSizeBytes: 0,
        };
        return current;
      },
    };
    window.ctxDesktop = { ...previous, ...api } as DesktopApi;
    setReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, []);
  return ready ? (
    <WorktreeManager open
      onOpenChange={noop}
      projects={fixtureProjects}
      activeRepoId="repo-fixture"
      appSettings={appSettings}
      onUpdateAppSettings={setAppSettings}
    />
  ) : <div aria-hidden="true" />;
}

export const section: FixtureSection = {
  id: "worktree-manager",
  title: "Worktree manager",
  component: "WorktreeManager",
  files: ["WorktreeManager.tsx", "app.css"],
  fixtures: [
    { id: "open", title: "Open", note: "manage worktrees and global retention policy", frame: "worktree", render: () => <WorktreeManagerFixture /> },
    { id: "settings-worktree-on", title: "Settings · delete on accept", note: "worktree policy toggle on", frame: "worktree", render: () => <WorktreeManagerFixture deleteWorktreeOnAccept /> },
    { id: "no-projects", title: "No projects", note: "empty project list", frame: "worktree", render: () => <WorktreeManagerFixture emptyProjects /> },
  ],
};
