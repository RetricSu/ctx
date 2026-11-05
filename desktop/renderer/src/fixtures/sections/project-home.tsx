import { useLayoutEffect } from "react";
import type { ReactElement } from "react";
import { EmptyProject, ProjectHome } from "../../components/ProjectHome.js";
import { CreateProjectDialog } from "../../components/CreateProjectDialog.js";
import { GitInitConfirmDialog } from "../../components/GitInitConfirmDialog.js";
import type { FixtureSection } from "../types.js";
import { makeTask, noop, noopAsyncVoid, sidebarProject, contextFixtureSnapshot } from "../shared.js";

function ProjectHomeFixture(props: { dark?: boolean } = {}): ReactElement {
  useLayoutEffect(() => {
    if (!props.dark) return;
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => {
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    };
  }, [props.dark]);
  return (
    <div className="workspace-main" style={{ height: 520 }}>
      <div className="main-scroll">
        <ProjectHome
          project={{ ...sidebarProject, name: "context control workspace" }}
          tasks={[makeTask("accepted")]}
          runtime={{ status: "ready", message: "" }}
          context={contextFixtureSnapshot}
          kickoffDisabled={false}
          onStartKickoff={noop}
          onUsePrompt={noop}
          onSelectTask={noop}
          onOpenContext={noop}
        />
      </div>
    </div>
  );
}

function ProjectHomeNoCommitsFixture(): ReactElement {
  return (
    <div className="workspace-main" style={{ height: 520 }}>
      <div className="main-scroll">
        <ProjectHome
          project={{
            ...sidebarProject,
            name: "brand-new-project",
            hasCommit: false,
            canCreateTask: false,
            canStartKickoff: false,
            issue: "Repository must have at least one commit before creating a task.",
          }}
          tasks={[]}
          runtime={{ status: "ready", message: "" }}
          context={null}
          kickoffDisabled={false}
          onStartKickoff={noop}
          onUsePrompt={noop}
          onSelectTask={noop}
          onOpenContext={noop}
          onCreateInitialCommit={noop}
        />
      </div>
    </div>
  );
}

function EmptyProjectFixture(): ReactElement {
  return (
    <div className="workspace-main" style={{ height: 520 }}>
      <EmptyProject busy={false} onNew={noop} onOpen={noop} />
    </div>
  );
}

function CreateProjectDialogFixture(props: { dark?: boolean }): ReactElement {
  return (
    <CreateProjectDialog
      open
      defaultParentPath="/Users/ctx-user/Projects"
      onClose={noop}
      onCreate={noopAsyncVoid}
      onChooseDirectory={async () => null}
    />
  );
}

function GitInitConfirmDialogFixture(props: { dark?: boolean }): ReactElement {
  return (
    <GitInitConfirmDialog
      open
      directoryPath="/Users/ctx-user/Projects/untracked-app"
      onClose={noop}
      onConfirm={noopAsyncVoid}
    />
  );
}

export const section: FixtureSection = {
  id: "project-home",
  title: "Project home",
  component: "ProjectHome",
  files: ["ProjectHome.tsx", "app.css"],
  fixtures: [
    { id: "default", title: "Project home", note: "project kickoff entry point", width: 720, render: () => <ProjectHomeFixture /> },
    { id: "default-dark", title: "Project home · dark", note: "same hierarchy with dark theme roles", width: 720, theme: "dark", render: () => <ProjectHomeFixture dark /> },
    { id: "no-commits", title: "Project with 0 commits", note: "actionable button to create initial commit", width: 720, render: () => <ProjectHomeNoCommitsFixture /> },
    { id: "empty", title: "No project open", note: "shared display heading and primary open action", width: 720, render: () => <EmptyProjectFixture /> },
    { id: "create-dialog", title: "New project dialog", note: "modal to create a new project and initialize git", width: 560, frame: "create-project", render: () => <CreateProjectDialogFixture /> },
    { id: "create-dialog-dark", title: "New project dialog · dark", note: "modal in dark theme", width: 560, frame: "create-project", theme: "dark", render: () => <CreateProjectDialogFixture dark /> },
    { id: "git-init-confirm", title: "Initialize Git dialog", note: "modal prompt when opening non-git directory", width: 560, frame: "create-project", render: () => <GitInitConfirmDialogFixture /> },
  ],
};
