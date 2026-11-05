import type { ReactElement } from "react";
import type { FixtureSection } from "../types.js";
import { agentSnapshot, makeRun, noop, makeInsight, DeliveryPanel, reviewerSnapshot } from "../shared.js";

function SideChatHistoryFixture(): ReactElement {
  return (
    <DeliveryPanel
      status="needs_attention"
      runs={[
        makeRun(1, "completed"),
        makeRun(2, "idle", { id: "run-side-1", lane: "side", agent: reviewerSnapshot, startedAt: "2026-09-02T09:20:00.000Z" }),
        makeRun(3, "completed", { id: "run-side-2", lane: "side", agent: reviewerSnapshot, startedAt: "2026-09-02T09:05:00.000Z" }),
        makeRun(4, "stale", { id: "run-side-3", lane: "side", agent: agentSnapshot, startedAt: "2026-09-02T08:40:00.000Z" }),
      ]}
      liveSessions={[{ taskId: "task-fixture", runId: "run-side-1", lane: "side" }]}
      sideChatSnippets={{
        "run-side-1": "长视频 process 崩了之后的行为现在到底符不符合 PRODUCT.md？",
        "run-side-2": "那把续跑和目录收敛一起修掉，别留尾巴。",
        "run-side-3": "workdir 现在为什么还会长出新的中间文件夹？",
      }}
      onSendSideChatToMain={noop}
    />
  );
}

export const section: FixtureSection = {
  id: "run-history",
  title: "Run history",
  component: "AgentControlPanel",
  files: ["WorkflowRail.tsx"],
  fixtures: [
    {
      id: "live-context",
      title: "Live context",
      note: "current occupancy",
      render: () => (
        <DeliveryPanel
          status="running"
          runs={[makeRun(1, "running", {
            runtimeTarget: { runtimeId: "pi", profileId: null, model: { providerId: "xai", modelId: "grok-4.6" }, reasoningEffort: "xhigh" },
            effectiveAccessMode: "full",
            startedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
            completedAt: null,
          })]}
          liveSessions={[{ taskId: "task-fixture", runId: "run-1", lane: "main" }]}
          runInsights={{ "run-1": makeInsight("run-1", 107_088, 256_000, "grok-live") }}
        />
      ),
    },
    {
      id: "previous-models",
      title: "Previous models",
      note: "model / access / context",
      render: () => (
        <DeliveryPanel
          status="needs_attention"
          focusedRunId="run-3"
          runs={[
            makeRun(1, "completed", {
              runtimeTarget: { runtimeId: "pi", profileId: null, model: { providerId: "kimi-coding", modelId: "k3-256k" }, reasoningEffort: "medium" },
              effectiveAccessMode: "ask",
            }),
            makeRun(2, "stopped", {
              runtimeTarget: { runtimeId: "codex", profileId: null, model: { providerId: "tokenapi", modelId: "gpt-5.5" }, reasoningEffort: "high" },
              effectiveAccessMode: "auto",
            }),
            makeRun(3, "running", {
              runtimeTarget: { runtimeId: "pi", profileId: null, model: { providerId: "xai", modelId: "grok-4.6" }, reasoningEffort: "xhigh" },
              effectiveAccessMode: "full",
              startedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
              completedAt: null,
            }),
          ]}
          liveSessions={[{ taskId: "task-fixture", runId: "run-3", lane: "main" }]}
          runInsights={{
            "run-1": makeInsight("run-1", 41_200, 256_000, "k3"),
            "run-2": makeInsight("run-2", 118_239, 258_400, "gpt"),
            "run-3": makeInsight("run-3", 186_400, 256_000, "grok"),
          }}
        />
      ),
    },
    {
      id: "side-chats",
      title: "Side chats",
      note: "rows under run history",
      render: () => <SideChatHistoryFixture />,
    },
    {
      id: "todo-delete-task",
      title: "Delete todo task",
      note: "unstarted task shows Delete this task in Agent actions",
      render: () => <DeliveryPanel status="ready_to_run" runs={[]} />,
    },
    {
      id: "todo-delete-confirm",
      title: "Delete todo confirm",
      note: "two-step confirmation before deleting the task and worktree",
      render: () => <DeliveryPanel status="ready_to_run" runs={[]} deleteConfirming />,
    },
  ],
};
