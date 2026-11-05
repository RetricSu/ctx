import { useState } from "react";
import type { ReactElement } from "react";
import { ContextWorkspace } from "../../components/ContextWorkspace.js";
import type { FixtureSection } from "../types.js";
import { noop, noopAsyncVoid, contextFixtureSnapshot } from "../shared.js";

function ProjectContextFixture(props: { initialView?: "list" | "graph" } = {}): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <div className="context-fixture-stage">
      <div className="context-fixture-titlebar">Project context card opened from the project menu</div>
      <ContextWorkspace
        showTrigger={false}
        {...(props.initialView ? { initialView: props.initialView } : {})}
        open={open}
        onOpenChange={(next) => setOpen(next)}
        snapshot={contextFixtureSnapshot}
        loading={false}
        busy={false}
        readOnly={false}
        projectName="ctx"
        needsAttention={false}
        onReload={noop}
        onSave={noopAsyncVoid}
        onDelete={noopAsyncVoid}
        onVerify={noopAsyncVoid}
      />
    </div>
  );
}

export const section: FixtureSection = {
  id: "project-context",
  title: "Project context",
  component: "ContextWorkspace",
  files: ["ContextWorkspace.tsx", "app.css"],
  fixtures: [
    {
      id: "menu-open",
      title: "Opened from project menu",
      note: "context card keeps its existing presentation",
      width: 520,
      frame: "context",
      render: () => <ProjectContextFixture />,
    },
    {
      id: "menu-open-dark",
      title: "Opened from project menu · dark",
      note: "graph, diagnostics, and inspector use theme roles",
      width: 520,
      frame: "context",
      theme: "dark",
      render: () => <ProjectContextFixture />,
    },
    {
      id: "graph",
      title: "Graph view",
      note: "relationship labels and node copy at the actual viewBox scale",
      width: 520,
      frame: "context",
      render: () => <ProjectContextFixture initialView="graph" />,
    },
    {
      id: "graph-dark",
      title: "Graph view · dark",
      note: "relationship labels and node copy at the actual viewBox scale",
      width: 520,
      frame: "context",
      theme: "dark",
      render: () => <ProjectContextFixture initialView="graph" />,
    },
  ],
};
