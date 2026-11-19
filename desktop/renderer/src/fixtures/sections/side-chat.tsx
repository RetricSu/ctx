import type { ReactElement } from "react";
import type { AgentRunStatus, TaskRunEvent } from "../../../../shared/ipc.js";
import { SideChatDrawer, SideChatLaunchingDrawer } from "../../components/SideChatDrawer.js";
import type { TaskTimelineItem } from "../../task-timeline.js";
import type { FixtureSection } from "../types.js";
import { now, reviewer, makeRun, noop, reviewerSnapshot } from "../shared.js";

const noopAsync = async () => true;

let sideSequence = 0;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

type SideEventInput = DistributiveOmit<TaskRunEvent, "taskId" | "runId" | "lane" | "occurredAt">;

function sideItem(event: SideEventInput): TaskTimelineItem {
  sideSequence += 1;
  return {
    id: `side-${sideSequence}`,
    kind: "run",
    taskId: "task-fixture",
    event: { taskId: "task-fixture", runId: "run-side-1", lane: "side", occurredAt: now, ...event } as TaskRunEvent,
    sequence: sideSequence,
    createdAt: now,
    updatedAt: now,
  };
}

const sideReplyOne = [
  "「随机成片」是对的，但长视频在 process 阶段崩了，默认会重跑处理（分析缓存帮不上）。PRODUCT.md 仍强调 cancel/resume 可恢复。要么失败后自动建议打开续跑，要么中断后默认续跑、全新渲染才需要显式关掉。",
  "",
  "---",
  "",
  "**P2 — 问题 2 的「新中间文件夹」还在**",
  "",
  "workdir 仍是 `hash(recipe.text, input)`。改参数照样出现新的 `<stem>.obf-work/<hash>/`。分析文件搬走了，用户截图里的现象还在；旧 hash 目录不会清。不解释、不收敛的话，用户会认为没修。",
  "",
  "---",
  "",
  "**P2 — 测试没覆盖用户场景**",
  "",
  "`input_analysis_cache_reuses_prepare_and_analyze_across_workdirs` 只改了 `name =`，输入是 mp3（无 mezzanine），ASR 走 `artifacts_dir`。",
].join("\n");

const sideReplyTwo = [
  "收敛成两条改动：",
  "",
  "1. process 失败时默认从最近的 success marker 续跑，只有输入指纹变化才全量重跑；",
  "2. workdir 在成功后只保留 manifest，中间产物统一进输入分析缓存。",
  "",
  "这样 PRODUCT.md 的 cancel/resume 承诺和缓存复用的是同一套 marker 校验，不用额外解释目录残留。",
].join("\n");

const sideTimelineBase: TaskTimelineItem[] = [
  sideItem({ kind: "followup", messageId: "m1", message: "长视频 process 崩了之后的行为现在到底符不符合 PRODUCT.md？", status: "sent", source: "followup" }),
  sideItem({ kind: "text", sessionId: "s-side", text: sideReplyOne }),
  sideItem({ kind: "followup", messageId: "m2", message: "那把续跑和目录收敛一起修掉，别留尾巴。", status: "sent", source: "followup" }),
  sideItem({ kind: "text", sessionId: "s-side", text: sideReplyTwo }),
];

function SideChatPanel(props: { status: AgentRunStatus; live?: boolean }): ReactElement {
  return (
    <SideChatDrawer
      run={makeRun(1, props.status, { id: "run-side-1", lane: "side", agent: reviewerSnapshot, ...(props.status === "running" ? { promptStartedAt: new Date(Date.now() - 14_000).toISOString() } : {}) })}
      live={props.live ?? true}
      agent={reviewer}
      timeline={sideTimelineBase}
      busy={false}
      repliedPermissionIds={new Set<string>()}
      repliedQuestionIds={new Set<string>()}
      onClose={noop}
      onFollowup={noopAsync}
      onSendToMain={noop}
      onStop={noop}
      onPermission={noop}
      onQuestion={noop}
    />
  );
}

export const section: FixtureSection = {
  id: "side-chat",
  title: "Side chat",
  component: "SideChatDrawer",
  files: ["SideChatDrawer.tsx"],
  fixtures: [
    { id: "ready", title: "Ready", note: "long thread sticks to bottom", frame: "side-chat", render: () => <SideChatPanel status="idle" /> },
    { id: "responding", title: "Responding", note: "composer stays open to queue a follow-up", frame: "side-chat", render: () => <SideChatPanel status="running" /> },
    { id: "resume", title: "Resume", note: "session ended, next message continues", frame: "side-chat", render: () => <SideChatPanel status="stopped" live={false} /> },
    { id: "stale", title: "Stale", note: "worktree changed", frame: "side-chat", render: () => <SideChatPanel status="stale" live={false} /> },
    {
      id: "launching",
      title: "Starting",
      note: "opening a new chat",
      frame: "side-chat",
      render: () => <SideChatLaunchingDrawer agentName="Reviewer" agent={reviewer} message="长视频 process 崩了之后的行为现在到底符不符合 PRODUCT.md？" onClose={noop} />,
    },
  ],
};
