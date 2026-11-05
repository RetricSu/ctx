import type { ReactElement } from "react";
import { Folder, LayoutGrid, PanelBottom, PanelRight } from "lucide-react";
import { TaskTitleMenu } from "../../components/TaskTitleMenu.js";
import type { FixtureSection } from "../types.js";
import { noop } from "../shared.js";

function TitlebarFixture(props: { title?: string }): ReactElement {
  return (
    <div className="desktop-shell fixture-titlebar-host">
      <main className="main-surface">
        <header className="main-titlebar">
          {props.title ? (
            <TaskTitleMenu title={props.title} icon={<Folder size={16} />} locked={false} onCommit={noop} />
          ) : (
            <div className="main-titlebar-task is-placeholder">
              <span className="main-titlebar-task-icon" aria-hidden="true"><Folder size={16} /></span>
              <span className="main-titlebar-title is-placeholder">New task</span>
            </div>
          )}
          <div className="main-titlebar-actions">
            <button className="workspace-tool" type="button" aria-label="Floor"><LayoutGrid size={16} /></button>
            <button className="workspace-tool" type="button" aria-label="Terminal"><PanelBottom size={16} /></button>
            <button className="workspace-tool" type="button" aria-label="File tree"><PanelRight size={16} /></button>
          </div>
        </header>
      </main>
    </div>
  );
}

export const section: FixtureSection = {
  id: "titlebar",
  title: "Titlebar",
  component: "TaskTitleMenu / workspace tools",
  files: ["TaskTitleMenu.tsx", "App.tsx", "app.css"],
  fixtures: [
    { id: "new-task", title: "New task", width: 900, render: () => <TitlebarFixture /> },
    { id: "new-task-dark", title: "New task · dark", width: 900, theme: "dark", render: () => <TitlebarFixture /> },
    { id: "long-title-narrow", title: "Long title · narrow", width: 360, render: () => <TitlebarFixture title="统一桌面各处的间距并复用 design token · A long task title" /> },
    { id: "long-title-narrow-dark", title: "Long title · narrow · dark", width: 360, theme: "dark", render: () => <TitlebarFixture title="统一桌面各处的间距并复用 design token · A long task title" /> },
  ],
};
