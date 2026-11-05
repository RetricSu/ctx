import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { ProjectFileTree } from "../../../../shared/ipc.js";
import { FileTree } from "../../components/FileTree.js";
import type { FixtureSection } from "../types.js";
import { makeFilePreview } from "../shared.js";

function makeFileTreeFixture(overrides: Partial<ProjectFileTree> = {}): ProjectFileTree {
  return {
    repoId: "repo_test",
    cwd: "/workspace/ctx",
    rootName: "ctx",
    truncated: false,
    entries: [],
    stats: { files: 0, changed: 0, additions: 0, deletions: 0 },
    view: "changes",
    dirty: false,
    frozen: false,
    note: null,
    ...overrides,
  };
}

function FileTreePreviewFixture(props: { initialView?: "changes" | "all" } = {}): ReactElement {
  const [view, setView] = useState<"changes" | "all">(props.initialView ?? "changes");
  const changesTree = useMemo(() => makeFileTreeFixture({
    view: "changes",
    dirty: true,
    frozen: false,
    entries: [
      {
        name: "src",
        path: "src",
        kind: "directory",
        status: "modified",
        additions: 14,
        deletions: 3,
        children: [
          {
            name: "app.ts",
            path: "src/app.ts",
            kind: "file",
            status: "modified",
            additions: 14,
            deletions: 3,
          },
          {
            name: "new.ts",
            path: "src/new.ts",
            kind: "file",
            status: "untracked",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "README.md",
        path: "README.md",
        kind: "file",
        status: "modified",
        additions: 2,
        deletions: 0,
      },
    ],
    stats: { files: 3, changed: 3, additions: 16, deletions: 3 },
  }), []);

  const allTree = useMemo(() => makeFileTreeFixture({
    view: "all",
    dirty: true,
    frozen: false,
    entries: [
      {
        name: "docs",
        path: "docs",
        kind: "directory",
        status: "clean",
        additions: null,
        deletions: null,
        children: [
          {
            name: "spec.md",
            path: "docs/spec.md",
            kind: "file",
            status: "clean",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "src",
        path: "src",
        kind: "directory",
        status: "modified",
        additions: 14,
        deletions: 3,
        children: [
          {
            name: "app.ts",
            path: "src/app.ts",
            kind: "file",
            status: "modified",
            additions: 14,
            deletions: 3,
          },
          {
            name: "new.ts",
            path: "src/new.ts",
            kind: "file",
            status: "untracked",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "package.json",
        path: "package.json",
        kind: "file",
        status: "clean",
        additions: null,
        deletions: null,
      },
      {
        name: "README.md",
        path: "README.md",
        kind: "file",
        status: "modified",
        additions: 2,
        deletions: 0,
      },
    ],
    stats: { files: 5, changed: 3, additions: 16, deletions: 3 },
  }), []);

  return (
    <div className="workspace-body" style={{ height: 640, width: "100%", display: "flex", position: "relative" }}>
      <div className="workspace-main" style={{ flex: 1, minWidth: 0, position: "relative", display: "flex", flexDirection: "column" }}>
        <div className="main-scroll" style={{ flex: 1, background: "var(--surface-subtle)" }} />
      </div>
      <FileTree
        repoId="repo_test"
        taskId="task_1"
        projectName="ctx"
        initialPreview={{
          path: "src/app.ts",
          name: "app.ts",
          preview: makeFilePreview({
            path: "src/app.ts",
            name: "app.ts",
            status: "modified",
            additions: 14,
            deletions: 3,
            original: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
            content: "export function greet(name: string): string {\n  const greeting = `Hello, ${name}`;\n  return greeting;\n}\n",
          }),
        }}
        tree={view === "all" ? allTree : changesTree}
        onViewChange={setView}
      />
    </div>
  );
}

export const section: FixtureSection = {
  id: "file-tree",
  title: "File tree",
  component: "FileTree",
  files: ["FileTree.tsx"],
  fixtures: [
    {
      id: "changes-dirty",
      title: "Changes · dirty",
      note: "uncommitted changes against baseHead",
      width: 268,
      render: () => (
        <div style={{ height: 420, display: "flex", width: 268 }}>
          <FileTree
            repoId="repo_test"
            taskId="task_1"
            projectName="ctx"
            tree={makeFileTreeFixture({
              view: "changes",
              dirty: true,
              frozen: false,
              entries: [
                {
                  name: "src",
                  path: "src",
                  kind: "directory",
                  status: "modified",
                  additions: 14,
                  deletions: 3,
                  children: [
                    {
                      name: "app.ts",
                      path: "src/app.ts",
                      kind: "file",
                      status: "modified",
                      additions: 14,
                      deletions: 3,
                    },
                    {
                      name: "new.ts",
                      path: "src/new.ts",
                      kind: "file",
                      status: "untracked",
                      additions: null,
                      deletions: null,
                    },
                  ],
                },
                {
                  name: "README.md",
                  path: "README.md",
                  kind: "file",
                  status: "modified",
                  additions: 2,
                  deletions: 0,
                },
              ],
              stats: { files: 3, changed: 3, additions: 16, deletions: 3 },
            })}
          />
        </div>
      ),
    },
    {
      id: "committed",
      title: "Changes · committed",
      note: "committed changes against baseHead",
      width: 268,
      render: () => (
        <div style={{ height: 420, display: "flex", width: 268 }}>
          <FileTree
            repoId="repo_test"
            taskId="task_1"
            projectName="ctx"
            tree={makeFileTreeFixture({
              view: "changes",
              dirty: false,
              frozen: false,
              entries: [
                {
                  name: "src",
                  path: "src",
                  kind: "directory",
                  status: "modified",
                  additions: 8,
                  deletions: 1,
                  children: [
                    {
                      name: "core.ts",
                      path: "src/core.ts",
                      kind: "file",
                      status: "modified",
                      additions: 8,
                      deletions: 1,
                    },
                  ],
                },
              ],
              stats: { files: 1, changed: 1, additions: 8, deletions: 1 },
            })}
          />
        </div>
      ),
    },
    {
      id: "empty",
      title: "Changes · empty",
      note: "no changes since task started",
      width: 268,
      render: () => (
        <div style={{ height: 420, display: "flex", width: 268 }}>
          <FileTree
            repoId="repo_test"
            taskId="task_1"
            projectName="ctx"
            tree={makeFileTreeFixture({
              view: "changes",
              dirty: false,
              frozen: false,
              entries: [],
              stats: { files: 0, changed: 0, additions: 0, deletions: 0 },
            })}
          />
        </div>
      ),
    },
    {
      id: "frozen",
      title: "Changes · frozen",
      note: "recorded snapshot from ledger after worktree removed",
      width: 268,
      render: () => (
        <div style={{ height: 420, display: "flex", width: 268 }}>
          <FileTree
            repoId="repo_test"
            taskId="task_1"
            projectName="ctx"
            tree={makeFileTreeFixture({
              view: "changes",
              dirty: false,
              frozen: true,
              entries: [
                {
                  name: "src",
                  path: "src",
                  kind: "directory",
                  status: "modified",
                  additions: 5,
                  deletions: 2,
                  children: [
                    {
                      name: "api.ts",
                      path: "src/api.ts",
                      kind: "file",
                      status: "modified",
                      additions: 5,
                      deletions: 2,
                    },
                  ],
                },
              ],
              stats: { files: 1, changed: 1, additions: 5, deletions: 2 },
            })}
          />
        </div>
      ),
    },
    {
      id: "all",
      title: "All files",
      note: "full tree showing changed and clean files",
      width: 268,
      render: () => (
        <div style={{ height: 420, display: "flex", width: 268 }}>
          <FileTree
            repoId="repo_test"
            taskId="task_1"
            projectName="ctx"
            tree={makeFileTreeFixture({
              view: "all",
              dirty: true,
              frozen: false,
              entries: [
                {
                  name: "docs",
                  path: "docs",
                  kind: "directory",
                  status: "clean",
                  additions: null,
                  deletions: null,
                  children: [
                    {
                      name: "spec.md",
                      path: "docs/spec.md",
                      kind: "file",
                      status: "clean",
                      additions: null,
                      deletions: null,
                    },
                  ],
                },
                {
                  name: "src",
                  path: "src",
                  kind: "directory",
                  status: "modified",
                  additions: 14,
                  deletions: 3,
                  children: [
                    {
                      name: "app.ts",
                      path: "src/app.ts",
                      kind: "file",
                      status: "modified",
                      additions: 14,
                      deletions: 3,
                    },
                  ],
                },
                {
                  name: "package.json",
                  path: "package.json",
                  kind: "file",
                  status: "clean",
                  additions: null,
                  deletions: null,
                },
              ],
              stats: { files: 3, changed: 1, additions: 14, deletions: 3 },
            })}
          />
        </div>
      ),
    },
    {
      id: "preview-open",
      title: "Preview open",
      note: "preview opens as a wide modal with the file tree embedded on its left",
      frame: "file-tree-preview",
      render: () => <FileTreePreviewFixture />,
    },
    {
      id: "preview-open-all",
      title: "Preview open · all files",
      note: "preview modal with file tree switched to all files mode",
      frame: "file-tree-preview",
      render: () => <FileTreePreviewFixture initialView="all" />,
    },
    {
      id: "preview-open-dark",
      title: "Preview open · dark",
      note: "preview opens as a wide modal in dark theme",
      frame: "file-tree-preview",
      theme: "dark",
      render: () => <FileTreePreviewFixture />,
    },
    {
      id: "preview-open-narrow",
      title: "Preview open · narrow",
      note: "wide modal on a narrow viewport shrinks gracefully",
      width: 720,
      frame: "file-tree-preview",
      render: () => <FileTreePreviewFixture />,
    },
  ],
};
