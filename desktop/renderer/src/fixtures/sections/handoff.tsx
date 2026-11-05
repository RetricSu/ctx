import type { ReactElement } from "react";
import type { HandoffProgressPhase } from "../../../../shared/ipc.js";
import { HandoffProgress } from "../../components/Conversation.js";
import type { HandoffProgressState } from "../../components/Conversation.js";
import type { FixtureSection } from "../types.js";
import { noop } from "../shared.js";

function HandoffProgressPanel(props: { phase: HandoffProgressPhase; message: string }): ReactElement {
  const progress: HandoffProgressState = {
    taskId: "task-fixture",
    phase: props.phase,
    message: props.message,
    startedAt: Date.now() - 18_000,
    ...(props.phase === "failed" ? { previousPhase: "copying" as const } : {}),
  };
  return <HandoffProgress progress={progress} onOpenControls={noop} />;
}

export const section: FixtureSection = {
  id: "handoff",
  title: "Handoff transfer",
  component: "HandoffProgress",
  files: ["Conversation.tsx", "App.tsx", "run-service.ts"],
  fixtures: [
    { id: "capturing", title: "Capturing", note: "stage and elapsed time", render: () => <HandoffProgressPanel phase="capturing" message="Checking the current worktree snapshot…" /> },
    { id: "failed", title: "Failed", note: "safe recovery message", render: () => <HandoffProgressPanel phase="failed" message="Handoff stopped: the worktree changed during capture." /> },
    { id: "completed", title: "Completed", note: "ready for successor task", render: () => <HandoffProgressPanel phase="completed" message="Handoff ready. Opening the new task…" /> },
  ],
};
