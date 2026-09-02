import { createRoot } from "react-dom/client";
import type { ReactElement } from "react";
import "./app.css";
import "./fixtures.css";
import type {
  AgentDefinition,
  AgentRun,
  AgentRunStatus,
  AgentSnapshot,
  CheckResult,
  DeliveryReview,
  RuntimeTarget,
  TaskRecord,
  TaskRunEvent,
  TaskStatus,
} from "../../shared/ipc.js";
import { Composer } from "./components/Composer.js";
import type { QueuedFollowupPreview } from "./components/Composer.js";
import { AgentControlPanel } from "./components/WorkflowRail.js";
import { SideChatDrawer } from "./components/SideChatDrawer.js";
import type { TaskTimelineItem } from "./task-timeline.js";

// ---------------------------------------------------------------------------
// Fixture data. Hand-built states rendered with the real components and the
// real app.css, so any UI state can be viewed without driving the desktop app.
// ---------------------------------------------------------------------------

const now = "2026-09-02T10:00:00.000Z";

const runtimeTarget: RuntimeTarget = {
  runtimeId: "opencode",
  profileId: null,
  model: { providerId: "github", modelId: "gpt-5.2" },
  reasoningEffort: "high",
};

const generalist: AgentDefinition = {
  id: "agent-generalist",
  name: "Generalist",
  description: "Pragmatic generalist Agent.",
  role: "generalist",
  instructions: "",
  outputContract: "",
  icon: "bot",
  color: "#5b6ee1",
  status: "active",
  workspaceMode: "read_write",
  accessCeiling: "full",
  runtimeDefaults: null,
  createdAt: now,
  updatedAt: now,
};

const reviewer: AgentDefinition = {
  ...generalist,
  id: "agent-reviewer",
  name: "Reviewer",
  role: "reviewer",
  color: "#26835d",
};

const agentSnapshot: AgentSnapshot = {
  agentId: generalist.id,
  name: generalist.name,
  role: generalist.role,
  instructions: "",
  outputContract: "",
  workspaceMode: "read_write",
  accessCeiling: "full",
  continuity: [],
  capturedAt: now,
};

function makeTask(status: TaskStatus): TaskRecord {
  return {
    id: "task-fixture",
    repoId: "repo-fixture",
    title: "Review the delivery check UI",
    checkCommand: "pnpm test",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: generalist.id,
    workflowRunId: null,
    agentSnapshot: null,
    status,
    ctxInit: "initialized",
    branchName: "ctx/task-fixture",
    baseHead: "6259768",
    worktreePath: "/tmp/ctx-fixture-worktree",
    createdAt: now,
    updatedAt: now,
    issue: null,
  };
}

function makeRun(attempt: number, status: AgentRunStatus, overrides: Partial<AgentRun> = {}): AgentRun {
  const done = ["completed", "failed", "stopped", "stale", "needs_attention"].includes(status);
  return {
    id: `run-${attempt}`,
    taskId: "task-fixture",
    workflowRunId: null,
    stepId: null,
    attempt,
    purpose: "implement",
    lane: "main",
    agent: agentSnapshot,
    runtimeTarget,
    effectiveAccessMode: "full",
    status,
    sessionId: null,
    baseHead: "6259768",
    inputFingerprint: "in",
    outputFingerprint: done ? "out" : null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: `2026-09-02T09:0${attempt}:00.000Z`,
    updatedAt: now,
    completedAt: done ? `2026-09-02T09:1${attempt}:30.000Z` : null,
    issue: null,
    ...overrides,
  };
}

const defaultRun = makeRun(1, "completed");

const noCheck: CheckResult = {
  command: "",
  exitCode: 0,
  stdout: "",
  stderr: "",
  durationMs: 0,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const passedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 0,
  stdout: "ℹ tests 330\nℹ pass 330\nℹ fail 0",
  stderr: "",
  durationMs: 63_654,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const failedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 1,
  stdout: "ℹ tests 330\nℹ pass 327\nℹ fail 3",
  stderr: "✖ core › validates context (12.4ms)\n  AssertionError: expected 0, got 1\n    at src/core.test.ts:42:9",
  durationMs: 31_240,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const pendingCheck: CheckResult = { ...passedCheck, ran: false };

const changedFiles = [
  "desktop/renderer/src/components/WorkflowRail.tsx",
  "desktop/renderer/src/app.css",
  "desktop/renderer/src/fixtures.tsx",
  "desktop/renderer/src/fixtures.css",
  "package.json",
].map((path) => ({ path, status: "modified", tracked: true, binary: false, bytes: 1_024, large: false }));

function makeReview(check: CheckResult, overrides: Partial<DeliveryReview> = {}): DeliveryReview {
  return {
    id: "review-fixture",
    taskId: "task-fixture",
    baseHead: "6259768",
    worktreePath: "/tmp/ctx-fixture-worktree",
    check,
    changedFiles,
    diffStat: "",
    diffText: "",
    impacts: [],
    ctxDiagnostics: [],
    worktreeFingerprint: "fp",
    snapshotStable: true,
    resolutions: [],
    provisionalDecision: null,
    canAccept: true,
    acceptBlockers: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const failedReview = makeReview(failedCheck, {
  changedFiles: changedFiles.slice(0, 3),
  canAccept: false,
  acceptBlockers: ["The acceptance check failed (exit 1)."],
});

const impactReview = makeReview(noCheck, {
  changedFiles: changedFiles.slice(0, 2),
  canAccept: false,
  acceptBlockers: ["A blocking Context claim needs your verification."],
  impacts: [
    {
      claimId: "claim-deterministic-core",
      policy: "blocking",
      claim: "The ctx core must not call an LLM.",
      why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
      causes: [
        { reason: "Evidence file changed in this delivery", anchor: "src/core.ts", via: null },
        { reason: "Evidence file changed in this delivery", anchor: "package.json", via: null },
      ],
    },
  ],
});

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const noop = () => undefined;
const noopAsync = async () => true;

// ---------------------------------------------------------------------------
// Side chat fixtures
// ---------------------------------------------------------------------------

const reviewerSnapshot: AgentSnapshot = {
  ...agentSnapshot,
  agentId: reviewer.id,
  name: reviewer.name,
  role: reviewer.role,
};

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

function SideChatFixture(props: { title: string; note?: string; status: AgentRunStatus; live?: boolean }): ReactElement {
  return (
    <figure className="fixture">
      <figcaption>
        {props.title}
        {props.note ? <span>{props.note}</span> : null}
      </figcaption>
      <div className="fixture-frame fixture-frame-side-chat">
        <SideChatDrawer
          run={makeRun(1, props.status, { id: "run-side-1", lane: "side", purpose: "review", agent: reviewerSnapshot })}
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
      </div>
    </figure>
  );
}

function ComposerFixture(props: {
  title: string;
  note?: string;
  width?: number;
  queuedFollowups: QueuedFollowupPreview[];
}): ReactElement {
  return (
    <figure className="fixture">
      <figcaption>
        {props.title}
        {props.note ? <span>{props.note}</span> : null}
      </figcaption>
      <div className="fixture-frame fixture-frame-composer" style={{ width: props.width ?? 520 }}>
        <div className="composer-dock">
          <Composer
            projectName="ctx"
            branch="ctx/task-fixture"
            value=""
            placeholder="Ask for a change or send a follow-up"
            busy={false}
            canStop={true}
            accessMode="full"
            agents={[generalist]}
            agentId={generalist.id}
            runtimeInventory={null}
            runtimeTarget={runtimeTarget}
            modelCatalog={null}
            voiceStatus="idle"
            voiceElapsedSeconds={0}
            imageAttachments={[]}
            queuedFollowups={props.queuedFollowups}
            onSteerQueuedFollowup={noop}
            onDiscardQueuedFollowup={noop}
            onEditQueuedFollowup={noop}
            onChange={noop}
            onPasteImages={noop}
            onRemoveImageAttachment={noop}
            onSubmit={noop}
            onStop={noop}
            onOpenProject={noop}
            onAccessModeChange={noop}
            onAgentChange={noop}
            onRuntimeTargetChange={noop}
            onUseInheritedRuntime={noop}
            onVoiceClick={noop}
          />
        </div>
      </div>
    </figure>
  );
}

interface PanelFixtureProps {
  title: string;
  note?: string;
  width?: number;
  status: TaskStatus;
  runs?: AgentRun[];
  focusedRunId?: string | null;
  review?: DeliveryReview | null;
  live?: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
}

function PanelFixture(props: PanelFixtureProps): ReactElement {
  return (
    <figure className="fixture">
      <figcaption>
        {props.title}
        {props.note ? <span>{props.note}</span> : null}
      </figcaption>
      <div className="fixture-frame" style={props.width ? { width: props.width } : undefined}>
        <AgentControlPanel
          task={makeTask(props.status)}
          agent={generalist}
          agents={[generalist, reviewer]}
          workflows={[]}
          workflow={null}
          runs={props.runs ?? [defaultRun]}
          liveSessions={[]}
          deliveryReview={props.review ?? null}
          liveDeliveryCheck={props.live ?? null}
          busy={false}
          deliveryAccepting={false}
          canResolveDelivery={true}
          runtimeInventory={null}
          open={true}
          focusedRunId={props.focusedRunId ?? null}
          onOpenChange={noop}
          onStartSideChat={noop}
          onCreateHandoffTask={noop}
          onOpenSideChat={noop}
          onOpenRun={noop}
          onSelectLinkedTask={noop}
          onStartWorkflow={noop}
          onGate={noop}
          onRetry={noop}
          onStop={noop}
          onAbandon={noop}
          onVerifyImpact={noop}
          onFinish={noop}
          onRerunReview={noop}
          onSendDeliveryFeedback={noop}
        />
      </div>
    </figure>
  );
}

function FixturesApp(): ReactElement {
  return (
    <>
      <header className="fixtures-header">
        <h1>ctx Desktop · UI fixtures</h1>
        <p>Real components + real app.css, rendered in the browser with HMR. Edit a component or stylesheet and this page updates instantly.</p>
      </header>
      <main className="fixture-grid">
        <PanelFixture title="Delivery · no check" note="empty state" status="delivery_review" review={makeReview(noCheck)} />
        <PanelFixture title="Delivery · check passed" status="delivery_review" review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })} />
        <PanelFixture title="Delivery · check failed" status="delivery_review" review={failedReview} />
        <PanelFixture title="Delivery · runs on accept" note="check not run yet" status="delivery_review" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} />
        <PanelFixture
          title="Delivery · check running"
          note="live output"
          status="delivery_review"
          review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
          live={{ command: "pnpm test", timeoutMs: 120_000, startedAt: Date.now() - 74_000, output: "> ctx@0.1.0 test\n> node --test\n\n▶ core\n  ✔ validates context (4.2ms)\n  ✔ pins claims (1.1ms)\n…" }}
        />
        <PanelFixture title="Delivery · context impacts" note="blocking claim" status="delivery_review" review={impactReview} />
        <PanelFixture title="Accepted · task complete" status="accepted" review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })} />
        <PanelFixture
          title="Run history · failed attempt"
          note="retry / abandon"
          status="delivery_review"
          review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })}
          focusedRunId="run-2"
          runs={[
            makeRun(1, "failed", { issue: "Provider request failed: rate limited." }),
            makeRun(2, "failed", { issue: "The Agent stopped responding for 5 minutes." }),
            makeRun(3, "completed"),
          ]}
        />
        <PanelFixture title="Delivery · check failed" note="narrow 340px" width={340} status="delivery_review" review={failedReview} />
        <SideChatFixture title="Side chat · ready" note="long thread sticks to bottom" status="idle" />
        <SideChatFixture title="Side chat · responding" note="working state" status="running" />
        <ComposerFixture
          title="Composer · queued follow-up"
          note="long message keeps Steer in view"
          queuedFollowups={[
            {
              messageId: "queued-1",
              message: "然后我觉得这个 pnpm run test:desktop 是否也可以考虑分层拆分，因为很多agent日常开发工作还是会习惯去跑这个大的测试。可能没必要每次都跑全量。",
              attachments: [],
            },
          ]}
        />
        <ComposerFixture
          title="Composer · two queued follow-ups"
          note="narrow 360px"
          width={360}
          queuedFollowups={[
            {
              messageId: "queued-1",
              message: "然后我觉得这个 pnpm run test:desktop 是否也可以考虑分层拆分，因为很多agent日常开发工作还是会习惯去跑这个大的测试。可能没必要每次都跑全量。",
              attachments: [],
            },
            {
              messageId: "queued-2",
              message: "第二条排队消息也要能看到 Steer，不能把按钮顶出画面。",
              attachments: [],
            },
          ]}
        />
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<FixturesApp />);
