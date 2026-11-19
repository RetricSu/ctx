import { RunActivity } from "../../components/RunActivity.js";
import { ThreadMessage } from "../../components/Conversation.js";
import type { FixtureSection } from "../types.js";
import { makeRun } from "../shared.js";
import type { TaskTimelineItem } from "../../task-timeline.js";

function ActivitySample({ dark = false }: { dark?: boolean }) {
  const start = new Date(Date.now() - 14_000).toISOString();
  const run = makeRun(1, "running", { promptStartedAt: start, startedAt: start, updatedAt: start });
  const tools: Extract<TaskTimelineItem, { kind: "run" }>[] = [{ id: "tool", taskId: run.taskId, kind: "run", createdAt: start, updatedAt: start,
    event: { kind: "tool", taskId: run.taskId, runId: run.id, sessionId: "s", tool: "exec_command", status: "running", title: "pnpm run test:desktop", callId: "a", detail: null } }];
  return <div data-theme={dark ? "dark" : undefined} style={{ background: "var(--surface-main)", color: "var(--text-primary)", padding: "var(--space-6)" }}>
    <ThreadMessage role="user"><p>检查消息发送后的等待过程</p></ThreadMessage>
    <RunActivity runs={[]} timeline={[]} sending />
    <RunActivity runs={[{ ...run, status: "starting" }]} timeline={[]} />
    <RunActivity runs={[run]} timeline={[]} />
    <RunActivity runs={[run]} timeline={[{ ...tools[0]!, event: { ...tools[0]!.event, kind: "tool", sessionId: "s", tool: "exec_command", status: "pending", title: "exec_command", callId: "a", detail: null } }]} />
    <RunActivity runs={[run]} timeline={tools} />
    <RunActivity runs={[run]} timeline={[{ ...tools[0]!, event: { kind: "text", taskId: run.taskId, runId: run.id, sessionId: "s", text: "正在检查…" } }]} />
  </div>;
}

export const section: FixtureSection = {
  id: "run-activity",
  title: "Run phases",
  component: "RunActivity",
  files: ["RunActivity.tsx", "run-activity.ts"],
  fixtures: [
    { id: "light", title: "Quiet phase hints", render: () => <ActivitySample /> },
    { id: "dark", title: "Quiet phase hints · dark", render: () => <ActivitySample dark /> },
  ],
};
