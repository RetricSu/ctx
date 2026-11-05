import type { CSSProperties, ReactElement } from "react";
import type { AgentRunStatus } from "../../../../shared/ipc.js";
import { MarkdownMessage, SquadAssignmentResult, ThreadMessage, ToolEvent } from "../../components/Conversation.js";
import { SquadMemberCard } from "../../components/SquadMemberCard.js";
import type { TaskTimelineItem, PairNail } from "../../task-timeline.js";
import type { FixtureSection } from "../types.js";
import { now, reviewer, agentSnapshot, makeRun, noop, forge } from "../shared.js";

const longSquadGoal = "Fix vowel-nucleus reuse badge stuck on Pending (\u201c\u7b49\u5f85\u540e\u7aef\u9884\u5224\u201d) after a successful GUI run. Verified root cause: three merged PRs already work (backend preflight, shared workdir, ASR marker). Prepare/ASR/analyze artifacts and the vowel donor bank exist for test-1min.mp3. The badge stays Pending because vowel_nucleus_reuse_preview in src/recipe_api.rs returns Pending when edl_interval_seed is missing and timeline.Fillers is non-empty. GUI plan compile never has a seed. User recipe has process_unit_seconds=300 + 5 fillers, so it always hits this branch. The regression tests/reuse_preflight_after_run_test.rs omitted process_unit_seconds, short-circuiting to rebuild before the seed check. For this recipe (vowel-nucleus only, cut_prob=1.0) the EditPlan is seed-invariant; lookup with seed 0 would hit. Pending blocks a real cache hit. Edit_plan dump has Seed: 3721027631039576588. Change vowel_nucleus_reuse_preview: never Pending for missing seed.";

function SquadMemberCardPanel(props: {
  status: AgentRunStatus;
  live?: boolean;
  goal?: string;
}): ReactElement {
  const run = makeRun(2, props.status, {
    id: "run-member-forge",
    lane: "member",
    agent: { ...agentSnapshot, agentId: "agent-forge", name: "Forge" },
  });
  const timeline: TaskTimelineItem[] = [
    {
      id: "member-text",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "text",
        sessionId: "session-member",
        text: "\u5148\u8bfb\u4efb\u52a1\u76f8\u5173\u4ee3\u7801\u548c\u6d4b\u8bd5\uff0c\u5b9a\u4f4d vowel_nucleus_reuse_preview \u4e3a\u4f55\u5728\u7f3a seed \u65f6\u4e00\u76f4 Pending\u3002",
      },
    },
    {
      id: "member-tool",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "tool",
        sessionId: "session-member",
        tool: "bash",
        status: "completed",
        title: "ls src && rg -n \"vowel_nucleus_reuse_preview\" --type rust",
        detail: "command\nls src && rg -n \"vowel_nucleus_reuse_preview\" --type rust\n\noutput\nsrc/recipe_api.rs:184: fn vowel_nucleus_reuse_preview",
      },
    },
  ];
  return (
    <SquadMemberCard
      run={run}
      goal={props.goal ?? longSquadGoal}
      memberMark={forge}
      liveSessions={props.live ? [{ taskId: run.taskId, runId: run.id, lane: "member" }] : []}
      timeline={timeline}
      busyAction={null}
      repliedPermissionIds={new Set()}
      repliedQuestionIds={new Set()}
      onPermission={noop}
      onQuestion={noop}
      onStop={noop}
    />
  );
}

function DirectMentionCardPanel(props: {
  status: AgentRunStatus;
  live?: boolean;
  invitedBy?: string;
  defaultOpen?: boolean;
  sent?: boolean;
  ownerName?: string;
}): ReactElement {
  const run = makeRun(3, props.status, {
    id: "run-direct-designer",
    lane: "direct",
    agent: { ...agentSnapshot, agentId: "agent-designer", name: "Designer" },
    ...(props.invitedBy ? { invitedBy: props.invitedBy } : {}),
  });
  const timeline: TaskTimelineItem[] = [
    {
      id: "direct-question",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "followup",
        messageId: "followup-direct-1",
        message: "@Designer 标题栏现在太吵了，你建议怎么收敛？",
        status: "sent",
        source: "direct-mention",
      },
    },
    {
      id: "direct-text",
      kind: "run",
      taskId: run.taskId,
      createdAt: now,
      updatedAt: now,
      event: {
        taskId: run.taskId,
        runId: run.id,
        kind: "text",
        sessionId: "session-direct",
        text: "建议只保留任务名和状态点，把 runtime 信息收进 tooltip。我可以先给一版对比稿。",
      },
    },
  ];
  return (
    <SquadMemberCard
      run={run}
      goal={null}
      memberMark={reviewer}
      {...(props.invitedBy ? { inviter: props.invitedBy } : {})}
      ownerName={props.ownerName ?? "Generalist"}
      onFollowup={async () => undefined}
      onSendToOwner={async () => undefined}
      sentToOwner={Boolean(props.sent)}
      defaultOpen={props.defaultOpen ?? props.status === "idle"}
      liveSessions={props.live ? [{ taskId: run.taskId, runId: run.id, lane: "direct" }] : []}
      timeline={timeline}
      busyAction={null}
      repliedPermissionIds={new Set()}
      repliedQuestionIds={new Set()}
      onPermission={noop}
      onQuestion={noop}
      onStop={noop}
    />
  );
}

function PairCardPanel(props: {
  status: AgentRunStatus;
  live?: boolean;
  isMainAnswering?: boolean;
  isMainNeedsPermission?: boolean;
  nails?: PairNail[];
  notes?: string;
}): ReactElement {
  const run = makeRun(4, props.status, {
    id: "run-pair-reviewer",
    lane: "pair",
    agent: { ...agentSnapshot, agentId: "agent-reviewer", name: "Reviewer" },
  });
  const timeline: TaskTimelineItem[] = props.notes
    ? [{
        id: "pair-note-1",
        kind: "run",
        taskId: run.taskId,
        createdAt: now,
        updatedAt: now,
        event: {
          taskId: run.taskId,
          runId: run.id,
          kind: "text",
          sessionId: "session-pair",
          text: props.notes,
        },
      }]
    : [];
  const defaultNails: PairNail[] = props.nails ?? [
    {
      id: "nail-1",
      question: "Are we preserving backward compatibility for existing lane values in desktop-state-store?",
      answer: "Yes, desktop-state-store allows both existing lanes and the new pair lane.",
      state: "Answered",
    },
    {
      id: "nail-2",
      question: "Should we also verify the loop latch prevents infinite pair<->main loops?",
      answer: null,
      state: "Asked",
    },
  ];
  return (
    <SquadMemberCard
      run={run}
      goal={null}
      memberMark={reviewer}
      ownerName="Generalist"
      {...(props.isMainAnswering ? { isMainAnswering: true } : {})}
      {...(props.isMainNeedsPermission ? { isMainNeedsPermission: true } : {})}
      pairNails={defaultNails}
      liveSessions={props.live ? [{ taskId: run.taskId, runId: run.id, lane: "pair" }] : []}
      timeline={timeline}
      busyAction={null}
      repliedPermissionIds={new Set()}
      repliedQuestionIds={new Set()}
      onPermission={noop}
      onQuestion={noop}
      onStop={noop}
    />
  );
}

const squadAssignmentResultMessage = [
  "Squad assignment result from Forge:",
  "Goal: Fix Sentinel's three nits on the vowel-nucleus reuse badge work. No new product behavior beyond these.",
  [
    "Summary:",
    "Conclusions:",
    "Delete the unused `reuseStatus` export and fix rebuild copy so it does not claim the input changed.",
    "",
    "Evidence:",
    "`gui/src/operator-presentation.ts` `reuseStatus` is unused (`operator.tsx` already does `reuse.find`). In OperatorFields, `reuse === \"rebuild\"` currently shows `t(\"inputChangedRebuild\")`.",
    "",
    "Risks:",
    "Do not add a second lookup helper unless operator.tsx also switches to it. If `inputChangedRebuild` has no callers, delete the key from both locales.",
    "",
    "Next step:",
    "Apply the two nits, then continue as squad leader.",
  ].join("\n"),
  "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.",
].join("\n\n");

function SquadThreadFixture(): ReactElement {
  return (
    <section
      className="thread has-leader-accent"
      style={{ "--thread-leader-accent": "#5b6ee1" } as CSSProperties}
      aria-label="Squad thread"
    >
      <ThreadMessage role="assistant" model="gpt-5.2" copyText="I'll send Forge after the three nits.">
        <MarkdownMessage text="I'll send Forge after the three nits." />
      </ThreadMessage>
      <SquadMemberCardPanel
        status="completed"
        goal="Fix Sentinel's three nits on the vowel-nucleus reuse badge work. No new product behavior beyond these."
      />
      <SquadAssignmentResult message={squadAssignmentResultMessage} member={forge} model="gpt-5.2" />
    </section>
  );
}

export const section: FixtureSection = {
  id: "squad-member",
  title: "Squad member card",
  component: "SquadMemberCard",
  files: ["SquadMemberCard.tsx", "Conversation.tsx"],
  fixtures: [
    {
      id: "working-long-goal",
      title: "Working, long goal",
      note: "header clamps; full brief in the body",
      width: 720,
      render: () => <SquadMemberCardPanel status="running" live />,
    },
    {
      id: "collapsed-long-goal",
      title: "Collapsed, long goal",
      note: "one-line ellipsis, no title-case wall",
      width: 720,
      render: () => <SquadMemberCardPanel status="completed" />,
    },
    {
      id: "assign-tool",
      title: "Assign tool",
      note: "subject is a short goal slice",
      width: 720,
      render: () => (
        <ToolEvent
          tool="assign_agent_work"
          title={null}
          status="completed"
          detail={`Input\n${JSON.stringify({ agentId: "agent-forge", goal: longSquadGoal, successCriteria: "Reuse status is Reuse or Rebuild, never Pending." }, null, 2)}\n\nOutput\nQueued Forge (builder). Writable members start after this turn and run one at a time. You will receive their inspectable result; it is not accepted Context. Goal truncated from 2841 to 2000 characters; rewrite if the cut lost the slice.`}
        />
      ),
    },
    {
      id: "direct-working",
      title: "Direct @ card, working",
      note: "user's @ message in the body; flat follow-up row at the bottom",
      width: 720,
      render: () => <DirectMentionCardPanel status="running" live />,
    },
    {
      id: "direct-invited-by-owner",
      title: "Direct @ card, invited by owner",
      note: "header meta names the inviter before the first reply",
      width: 720,
      render: () => <DirectMentionCardPanel status="pending" invitedBy="Generalist" />,
    },
    {
      id: "direct-returned",
      title: "Direct @ card, returned",
      note: "success tone with the follow-up row ready",
      width: 720,
      render: () => <DirectMentionCardPanel status="idle" defaultOpen />,
    },
    {
      id: "direct-sent",
      title: "Direct @ card, sent to owner",
      note: "quiet button transitions to Sent to {owner} once forwarded",
      width: 720,
      render: () => <DirectMentionCardPanel status="idle" defaultOpen sent />,
    },
    {
      id: "pair-card-watching",
      title: "Pair card, watching",
      note: "read-only observer, Watching state with boundary copy",
      width: 720,
      render: () => <PairCardPanel status="idle" live nails={[]} />,
    },
    {
      id: "pair-card-notes",
      title: "Pair card, watching with notes",
      note: "shows the watcher's own narration when it has not raised a question",
      width: 720,
      render: () => <PairCardPanel status="idle" live nails={[]} notes="Read the diff and the updated tests. Nothing worth interrupting the main Agent for yet." />,
    },
    {
      id: "pair-card-nails",
      title: "Pair card with Asked/Answered nails",
      note: "renders Asked and Answered question nails with muted answer excerpts",
      width: 720,
      render: () => <PairCardPanel status="idle" live notes="Lane allow-list and loop-latch test both read clean; one compat question below." />,
    },
    {
      id: "pair-card-discussing",
      title: "Pair card, discussing with owner",
      note: "main agent is answering pair question; header shows Discussing with owner",
      width: 720,
      render: () => <PairCardPanel status="idle" live isMainAnswering />,
    },
    {
      id: "assignment-result",
      title: "Assignment result",
      note: "markdown delivery card with the member's own mark",
      width: 720,
      render: () => <SquadAssignmentResult message={squadAssignmentResultMessage} member={forge} model="gpt-5.2" />,
    },
    {
      id: "assignment-result-open",
      title: "Assignment result, open",
      note: "expanded delivery card with full goal brief and summary",
      width: 720,
      render: () => <SquadAssignmentResult message={squadAssignmentResultMessage} member={forge} model="gpt-5.2" defaultOpen />,
    },
    {
      id: "leader-and-result",
      title: "Leader and result",
      note: "colored leader bot vs the member's own mark",
      width: 720,
      render: () => <SquadThreadFixture />,
    },
  ],
};
