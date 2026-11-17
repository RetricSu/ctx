import { AcceptanceCheckDialog } from "../../components/AcceptanceCheckDialog.js";
import type { FixtureSection } from "../types.js";
import { sidebarProject } from "../shared.js";

export const section: FixtureSection = {
  id: "acceptance-check",
  title: "Acceptance check",
  component: "AcceptanceCheckDialog",
  files: ["AcceptanceCheckDialog.tsx", "app.css", "fixtures.css"],
  fixtures: [
    {
      id: "accept-only",
      title: "New project · accept only",
      note: "settings opened from the first acceptance reminder",
      width: 720,
      render: () => (
        <AcceptanceCheckDialog
          project={{ ...sidebarProject, acceptCheck: "" }}
          onClose={() => undefined}
          onSave={() => undefined}
        />
      ),
    },
    {
      id: "merge",
      title: "Merge commit preset",
      note: "project checks plus the built-in merge action",
      width: 720,
      render: () => (
        <AcceptanceCheckDialog
          project={{ ...sidebarProject, acceptCheck: 'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --merge' }}
          onClose={() => undefined}
          onSave={() => undefined}
        />
      ),
    },
    {
      id: "squash-dark",
      title: "Squash merge · dark",
      note: "the same preset and focus treatment under dark theme",
      width: 720,
      theme: "dark",
      render: () => (
        <AcceptanceCheckDialog
          project={{ ...sidebarProject, acceptCheck: 'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --squash' }}
          onClose={() => undefined}
          onSave={() => undefined}
        />
      ),
    },
  ],
};
