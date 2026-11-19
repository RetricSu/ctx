import { useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { AgentDefinition, AgentMention, AgentSquad, RosterOwner, TaskStartMode, WorktreeDiffSummary } from "../../../../shared/ipc.js";
import { Composer } from "../../components/Composer.js";
import type { ComposerImageAttachment, QueuedFollowupPreview, ScheduledFollowupPreview } from "../../components/Composer.js";
import type { ComposerAvailability, ComposerModelState } from "../../composer-availability.js";
import type { FixtureSection } from "../types.js";
import { runtimeTarget, generalist, reviewer, noop, FixtureAgent, forge, deliverySquad, composerRosterAgents, makeRuntimeInventory } from "../shared.js";

const diffSummaryClean: WorktreeDiffSummary = {
  repoId: "repo_fixture",
  cwd: "/tmp/ctx-fixture-worktree",
  changed: 0,
  untracked: 0,
  additions: 0,
  deletions: 0,
  dirty: false,
};

const diffSummaryDirty: WorktreeDiffSummary = {
  ...diffSummaryClean,
  changed: 3,
  additions: 42,
  deletions: 8,
  dirty: true,
};

const diffSummaryCommitted: WorktreeDiffSummary = {
  ...diffSummaryClean,
  changed: 3,
  additions: 42,
  deletions: 8,
  dirty: false,
};

const diffSummaryUntracked: WorktreeDiffSummary = {
  ...diffSummaryClean,
  untracked: 2,
  dirty: true,
};

const diffSummaryMixed: WorktreeDiffSummary = {
  ...diffSummaryClean,
  changed: 4,
  untracked: 2,
  additions: 24,
  deletions: 6,
  dirty: true,
};

const diffSummaryFrozen: WorktreeDiffSummary = {
  ...diffSummaryDirty,
  frozen: true,
  capturedAt: "2026-08-23T12:00:00.000Z",
  baseHead: "6259768",
  tipHead: "a1b2c3d",
  dirty: false,
};

const queuedFollowupLong: QueuedFollowupPreview = {
  messageId: "queued-1",
  message: "然后我觉得这个 pnpm run test:desktop 是否也可以考虑分层拆分，因为很多agent日常开发工作还是会习惯去跑这个大的测试。可能没必要每次都跑全量。",
  attachments: [],
};

export function ComposerPanel(props: {
  projectName?: string;
  branch?: string;
  commit?: string | null;
  onOpenCommitHistory?(): void;
  queuedFollowups?: QueuedFollowupPreview[];
  scheduledFollowups?: ScheduledFollowupPreview[];
  sendLaterOpen?: boolean;
  fileAttachments?: Array<{ id: string; name: string; text: string }>;
  imageAttachments?: ComposerImageAttachment[];
  value?: string;
  placeholder?: string;
  canStop?: boolean;
  agents?: AgentDefinition[];
  agentDisabled?: boolean;
  accessMode?: "ask" | "auto" | "full";
  accessDisabled?: boolean;
  startNow?: boolean;
  todoStartMode?: TaskStartMode;
  scheduledAt?: string;
  squads?: AgentSquad[];
  owner?: RosterOwner | null;
  agentMenuOpen?: boolean;
  accessMenuOpen?: boolean;
  startMenuOpen?: boolean;
  mentionModelOpen?: boolean;
  mentionModelCustom?: boolean;
  diffSummary?: WorktreeDiffSummary | null;
  diffLoading?: boolean;
  beforeComposer?: ReactNode;
  showContext?: boolean;
  mentionCandidates?: AgentDefinition[];
  mentions?: AgentMention[];
  onNewConversation?(): void;
  disabled?: boolean;
  runtimeDisabled?: boolean;
  runtimeModelState?: ComposerModelState;
  runtimeInherited?: boolean;
  runtimeMenuOpen?: boolean;
  runtimeDefault?: boolean;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [accessMode, setAccessMode] = useState(props.accessMode ?? "full");
  const [startNow, setStartNow] = useState(props.startNow);
  const [todoStartMode, setTodoStartMode] = useState(props.todoStartMode ?? "manual");
  const [scheduledAt, setScheduledAt] = useState(props.scheduledAt ?? "");
  const [owner, setOwner] = useState(props.owner ?? null);
  const [target, setTarget] = useState(props.runtimeDefault ? { ...runtimeTarget, model: null, reasoningEffort: null } : runtimeTarget);
  const [inherited, setInherited] = useState(props.runtimeInherited);
  useEffect(() => {
    if (props.mentionModelOpen) {
      hostRef.current?.querySelector<HTMLButtonElement>(".composer-mention-item")?.click();
      if (props.mentionModelCustom) requestAnimationFrame(() => {
        const mode = hostRef.current?.querySelector<HTMLSelectElement>(".composer-mention-model select");
        if (mode) { mode.value = "custom"; mode.dispatchEvent(new Event("change", { bubbles: true })); }
      });
    }
    if (props.agentMenuOpen) {
      hostRef.current?.querySelector("details.agent-picker")?.setAttribute("open", "");
    }
    if (props.runtimeMenuOpen) {
      hostRef.current?.querySelector("details.runtime-picker")?.setAttribute("open", "");
    }
    if (props.accessMenuOpen) hostRef.current?.querySelector("details.access-picker")?.setAttribute("open", "");
    if (props.startMenuOpen) hostRef.current?.querySelector("details.start-now-picker")?.setAttribute("open", "");
    if (props.sendLaterOpen) {
      hostRef.current?.querySelector<HTMLButtonElement>(".composer-send-later-toggle")?.click();
      // The menu renders after the click state update; set the datetime on the next frame.
      requestAnimationFrame(() => {
        const input = hostRef.current?.querySelector<HTMLInputElement>(".composer-send-later-menu input");
        if (input) {
          const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setValue?.call(input, "2027-01-12T18:00");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
    }
  }, [props.agentMenuOpen, props.runtimeMenuOpen, props.mentionModelOpen, props.mentionModelCustom, props.accessMenuOpen, props.startMenuOpen, props.sendLaterOpen]);
  const availability: ComposerAvailability = {
    composerLocked: props.disabled === true,
    accessLocked: props.accessDisabled === true,
    ownerLocked: props.agentDisabled === true,
    runtimeLocked: props.runtimeDisabled === true,
    modelLoading: props.runtimeModelState === "loading",
    modelError: props.runtimeModelState === "error",
    startNowLocked: props.disabled === true,
  };
  return (
    <div className="composer-dock" ref={hostRef}>
      {props.beforeComposer}
      <Composer
        projectName={props.projectName ?? "ctx"}
        branch={props.branch ?? "ctx/task-fixture"}
        commit={props.commit !== undefined ? props.commit : (props.diffSummary ? (props.diffSummary.tipHead ?? props.diffSummary.baseHead ?? "59f75f3") : "59f75f3")}
        onOpenCommitHistory={props.onOpenCommitHistory ?? noop}
        {...(props.diffSummary !== undefined
          ? { diffSummary: props.diffSummary, onOpenFileTree: noop }
          : {})}
        {...(props.diffLoading !== undefined ? { diffLoading: props.diffLoading } : {})}
        value={props.value ?? ""}
        placeholder={props.placeholder ?? "Ask for a change or send a follow-up"}
        {...(props.showContext !== undefined ? { showContext: props.showContext } : {})}
        {...(props.onNewConversation ? { onNewConversation: props.onNewConversation } : {})}
        busy={false}
        canStop={props.canStop ?? true}
        accessMode={accessMode}
        availability={availability}
        agents={props.agents ?? [generalist]}
        agentId={owner?.type === "agent" ? owner.id : generalist.id}
        squads={props.squads ?? []}
        owner={owner}
        runtimeInventory={props.mentionModelOpen || props.runtimeMenuOpen ? makeRuntimeInventory(true) : null}
        runtimeTarget={target}
        {...(inherited !== undefined ? { runtimeInherited: inherited } : {})}
        modelCatalog={props.mentionModelOpen || props.runtimeMenuOpen ? {
          runtimeId: "opencode", profileId: null,
          models: ["gpt-5.2", "custom-model"].map((modelId) => ({
            runtimeId: "opencode", profileId: null, providerId: "github", providerName: "GitHub",
            modelId, modelName: modelId, status: "active", variants: [],
            reasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "high", isDefault: modelId === "gpt-5.2",
          })),
        } : null}
        runtimeModelState={props.runtimeModelState ?? "ready"}
        voiceStatus="idle"
        voiceElapsedSeconds={0}
        imageAttachments={props.imageAttachments ?? []}
        fileAttachments={props.fileAttachments ?? []}
        queuedFollowups={props.queuedFollowups ?? []}
        {...(props.scheduledFollowups !== undefined || props.sendLaterOpen ? {
          scheduledFollowups: props.scheduledFollowups ?? [],
          onScheduleSend: noop,
          onDiscardScheduledFollowup: noop,
        } : {})}
        {...(props.mentionCandidates !== undefined ? {
          mentionCandidates: props.mentionCandidates,
          mentions: props.mentions ?? [],
          onMentionsChange: noop,
        } : {})}
        onSteerQueuedFollowup={noop}
        onDiscardQueuedFollowup={noop}
        onEditQueuedFollowup={noop}
        onChange={noop}
        onAddFiles={noop}
        onRemoveImageAttachment={noop}
        onRemoveFileAttachment={noop}
        onSubmit={noop}
        onStop={noop}
        {...(startNow !== undefined ? { startNow, onStartNowChange: setStartNow } : {})}
        {...(props.startNow !== undefined ? {
          todoStartMode,
          scheduledAt,
          onTodoStartModeChange: setTodoStartMode,
          onScheduledAtChange: setScheduledAt,
        } : {})}
        onAccessModeChange={setAccessMode}
        onOwnerChange={setOwner}
        onAgentChange={noop}
        onRuntimeTargetChange={(next) => { setTarget(next); setInherited(false); }}
        onUseInheritedRuntime={() => setInherited(true)}
        onVoiceClick={noop}
      />
    </div>
  );
}

export const section: FixtureSection = {
  id: "composer",
  title: "Composer",
  component: "Composer",
  files: ["Composer.tsx"],
  fixtures: [
    {
      id: "new-task", title: "New task · all controls", width: 900, frame: "composer",
      render: () => <ComposerPanel startNow accessMode="auto" canStop={false} placeholder="Do anything" />,
    },
    {
      id: "new-task-dark", title: "New task · dark", width: 900, frame: "composer", theme: "dark",
      render: () => <ComposerPanel startNow accessMode="auto" canStop={false} placeholder="Do anything" />,
    },
    {
      id: "new-task-narrow", title: "New task · narrow and long owner", width: 360, frame: "composer",
      render: () => <ComposerPanel startNow accessMode="auto" canStop={false} agents={[{ ...generalist, name: "UI 主理人 · Product design engineer with a long name" }]} />,
    },
    {
      id: "new-task-medium", title: "New task · compact toolbar boundary", width: 500, frame: "composer",
      render: () => <ComposerPanel startNow accessMode="auto" canStop={false} />,
    },
    {
      id: "new-task-locked-dark", title: "New task · locked controls", width: 500, frame: "composer", theme: "dark",
      render: () => <ComposerPanel startNow accessMode="auto" canStop={false} disabled accessDisabled agentDisabled runtimeDisabled />,
    },
    {
      id: "access-menu", title: "Approval menu", width: 900, frame: "composer",
      render: () => <div style={{ paddingTop: 280 }}><ComposerPanel startNow accessMode="auto" accessMenuOpen canStop={false} /></div>,
    },
    {
      id: "access-menu-dark", title: "Approval menu · dark", width: 900, frame: "composer", theme: "dark",
      render: () => <div style={{ paddingTop: 280 }}><ComposerPanel startNow accessMode="auto" accessMenuOpen canStop={false} /></div>,
    },
    {
      id: "access-menu-narrow", title: "Approval menu · narrow", width: 360, frame: "composer",
      render: () => <div style={{ paddingTop: 340 }}><ComposerPanel startNow accessMode="auto" accessMenuOpen canStop={false} /></div>,
    },
    {
      id: "start-menu", title: "Start menu", width: 900, frame: "composer",
      render: () => <div style={{ paddingTop: 200 }}><ComposerPanel startNow startMenuOpen canStop={false} /></div>,
    },
    {
      id: "schedule-menu-narrow", title: "Scheduled start · narrow", width: 360, frame: "composer",
      render: () => <div style={{ paddingTop: 360 }}><ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2027-01-12T18:00" startMenuOpen canStop={false} /></div>,
    },
    {
      id: "schedule-menu-dark", title: "Scheduled start · dark", width: 560, frame: "composer", theme: "dark",
      render: () => <div style={{ paddingTop: 360 }}><ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2027-01-12T18:00" startMenuOpen canStop={false} /></div>,
    },
    {
      id: "owner-menu-narrow-dark", title: "Owner menu · narrow and long names", width: 360, frame: "composer", theme: "dark",
      render: () => <div className="composer-owner-menu-fixture"><ComposerPanel startNow agentMenuOpen agents={[{ ...forge, name: "设计师 · Designer with a very long display name" }, generalist, reviewer]} owner={{ type: "agent", id: forge.id }} squads={[deliverySquad]} /></div>,
    },
    {
      id: "runtime-menu-narrow-dark", title: "Runtime menu · narrow and loading", width: 360, frame: "composer", theme: "dark",
      render: () => <div style={{ paddingTop: 300 }}><ComposerPanel startNow runtimeInherited runtimeMenuOpen runtimeDefault runtimeModelState="loading" /></div>,
    },
    {
      id: "runtime-menu-error", title: "Runtime menu · catalog error", width: 560, frame: "composer",
      render: () => <div style={{ paddingTop: 320 }}><ComposerPanel runtimeMenuOpen runtimeModelState="error" /></div>,
    },
    {
      id: "idle",
      title: "Idle",
      note: "plus attaches files",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel />,
    },
    {
      id: "idle-dark",
      title: "Idle · dark",
      note: "raised composer, controls, placeholder, and focus surfaces",
      width: 520,
      frame: "composer",
      theme: "dark",
      render: () => <ComposerPanel />,
    },
    {
      id: "context-long", title: "Long project and branch", width: 900, frame: "composer",
      render: () => <ComposerPanel projectName="ctx-desktop-with-a-long-project-name" branch="ctx/spacing-token-consistency-with-a-long-branch-name" diffSummary={diffSummaryDirty} />,
    },
    {
      id: "context-long-narrow", title: "Long context · narrow", width: 360, frame: "composer",
      render: () => <ComposerPanel projectName="ctx-desktop-with-a-long-project-name" branch="ctx/spacing-token-consistency-with-a-long-branch-name" diffSummary={diffSummaryDirty} />,
    },
    {
      id: "context-long-narrow-dark", title: "Long context · narrow · dark", width: 360, frame: "composer", theme: "dark",
      render: () => <ComposerPanel projectName="ctx-desktop-with-a-long-project-name" branch="ctx/spacing-token-consistency-with-a-long-branch-name" diffSummary={diffSummaryDirty} />,
    },
    {
      id: "multiline",
      title: "Multiline draft",
      note: "textarea grows so every line stays visible",
      width: 720,
      frame: "composer",
      render: () => (
        <ComposerPanel
          value={"composer组件打字多行的话好像有点难受\n你看看\n是不是这么个事"}
        />
      ),
    },
    {
      id: "todo",
      title: "Queued as Todo",
      note: "Start now / Todo picker keeps the task on the board",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel startNow={false} />,
    },
    {
      id: "todo-scheduled",
      title: "Scheduled Todo",
      note: "Todo can run once at a chosen local time",
      width: 560,
      frame: "composer",
      render: () => <ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2026-09-12T18:00" />,
    },
    {
      id: "todo-scheduled-narrow",
      title: "Scheduled Todo · narrow",
      note: "owner and runtime remain readable below the 460px container breakpoint",
      width: 440,
      frame: "composer",
      render: () => <ComposerPanel startNow={false} todoStartMode="scheduled" scheduledAt="2026-09-12T18:00" />,
    },
    {
      id: "multiline-image",
      title: "Multiline with image",
      note: "attachment plus a three-line draft",
      width: 720,
      frame: "composer",
      render: () => (
        <ComposerPanel
          value={"我觉得这个轮询代价好像挺大的。不需要这么实时吧？\n再说一行\n和第三行"}
          imageAttachments={[{
            id: "img-1",
            name: "shot.png",
            previewUrl: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'><rect width='80' height='80' fill='%23f3f3f4'/><text x='12' y='46' font-size='14' fill='%23888'>shot</text></svg>",
          }]}
        />
      ),
    },
    {
      id: "diff-committed",
      title: "Committed worktree",
      note: "green node, all changes committed",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={diffSummaryCommitted} />,
    },
    {
      id: "diff-dirty",
      title: "Dirty worktree",
      note: "+ / − counts",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={diffSummaryDirty} />,
    },
    {
      id: "diff-untracked",
      title: "Untracked files",
      note: "yellow count, hover explains",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={diffSummaryUntracked} />,
    },
    {
      id: "diff-mixed",
      title: "Diff and untracked",
      note: "the glanceable leftover state",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={diffSummaryMixed} />,
    },
    {
      id: "diff-frozen",
      title: "Recorded task changes",
      note: "after accept / worktree gone",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={diffSummaryFrozen} />,
    },
    {
      id: "diff-loading",
      title: "Diff loading",
      note: "spinner while checking git worktree",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={null} diffLoading />,
    },
    {
      id: "diff-refreshing",
      title: "Diff refreshing",
      note: "counts visible with refresh indicator",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel diffSummary={diffSummaryDirty} diffLoading />,
    },
    {
      id: "files",
      title: "File attachments",
      note: "markdown and a script",
      width: 520,
      frame: "composer",
      render: () => (
        <ComposerPanel
          fileAttachments={[
            { id: "f1", name: "notes.md", text: "# Notes" },
            { id: "f2", name: "setup.sh", text: "echo hi" },
          ]}
        />
      ),
    },
    {
      id: "queued-followup",
      title: "Queued follow-up",
      note: "long message keeps Steer in view",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel queuedFollowups={[queuedFollowupLong]} />,
    },
    {
      id: "send-later-menu",
      title: "Send later · hidden clock by the send button",
      note: "hover the composer to reveal the clock; this one message sends at the chosen time, the task is not scheduled",
      width: 520,
      frame: "composer",
      render: () => (
        <div style={{ paddingTop: 260 }}>
          <ComposerPanel value={"这条消息我想晚点再发，帮我把发送时间设在今晚。"} sendLaterOpen />
        </div>
      ),
    },
    {
      id: "send-later-menu-dark",
      title: "Send later · dark",
      note: "hidden clock and menu in dark theme",
      width: 360,
      theme: "dark",
      frame: "composer",
      render: () => (
        <div style={{ paddingTop: 280 }}>
          <ComposerPanel value={"晚点再发这条。"} sendLaterOpen />
        </div>
      ),
    },
    {
      id: "scheduled-send",
      title: "Scheduled send parked",
      note: "parked messages show their send time above the composer and can be cancelled",
      width: 520,
      frame: "composer",
      render: () => (
        <ComposerPanel
          scheduledFollowups={[
            { messageId: "sched-1", message: "今晚 8 点前把 fixtures 截图跑一遍，看看新的 send-later 菜单。", deliverAt: "2027-01-12T18:00:00.000Z", attachments: [] },
            { messageId: "sched-2", message: "Second parked message with a much longer body that has to truncate cleanly before the cancel action, no matter how wide it grows.", deliverAt: "2027-01-13T09:30:00.000Z", attachments: [] },
          ]}
        />
      ),
    },
    {
      id: "scheduled-send-narrow-dark",
      title: "Scheduled send parked · narrow dark",
      note: "clock rows stay readable at 360px",
      width: 360,
      theme: "dark",
      frame: "composer",
      render: () => (
        <ComposerPanel
          scheduledFollowups={[
            { messageId: "sched-1", message: "今晚 8 点前把 fixtures 截图跑一遍。", deliverAt: "2027-01-12T18:00:00.000Z", attachments: [] },
          ]}
        />
      ),
    },
    {
      id: "two-queued",
      title: "Two queued follow-ups",
      note: "narrow 360px",
      width: 360,
      frame: "composer",
      render: () => (
        <ComposerPanel
          queuedFollowups={[
            queuedFollowupLong,
            { messageId: "queued-2", message: "第二条排队消息也要能看到 Steer，不能把按钮顶出画面。", attachments: [] },
          ]}
        />
      ),
    },
    {
      id: "squad-selected",
      title: "Squad selected",
      note: "runtime picker is hidden",
      width: 560,
      frame: "composer",
      render: () => (
        <ComposerPanel
          agents={composerRosterAgents}
          owner={{ type: "squad", id: deliverySquad.id }}
          squads={[deliverySquad]}
        />
      ),
    },
    {
      id: "mention-menu",
      title: "@ mention menu",
      note: "typing @qa filters the roster; every option is a read-only direct reply",
      width: 560,
      frame: "composer",
      render: () => (
        <ComposerPanel
          value={"标题栏这一版先别动，我想先问下 @q"}
          agents={composerRosterAgents}
          owner={{ type: "agent", id: generalist.id }}
          mentionCandidates={composerRosterAgents.filter((agent) => agent.id !== generalist.id)}
        />
      ),
    },
    {
      id: "mention-menu-avatars",
      title: "@ menu · avatars and long names",
      note: "custom image, default glyph, constrained width and scrollable roster",
      width: 560,
      theme: "light",
      frame: "composer",
      render: () => (
        <ComposerPanel
          value="@"
          agents={composerRosterAgents}
          owner={{ type: "agent", id: generalist.id }}
          mentionCandidates={[
            { ...forge, name: "设计师 · Designer with a very long display name", previewUrl: forge.previewUrl!.replace("<svg ", "<svg viewBox='0 0 64 64' ").replace("width='64' height='64'", "width='1024' height='1024'") } as FixtureAgent,
            ...composerRosterAgents.filter((agent) => agent.id !== generalist.id && agent.id !== forge.id),
          ]}
        />
      ),
    },
    {
      id: "mention-menu-avatars-dark",
      title: "@ menu · avatars and long names",
      note: "custom image, default glyph, constrained width and scrollable roster",
      width: 360,
      theme: "dark",
      frame: "composer",
      render: () => (
        <ComposerPanel
          value="@"
          agents={composerRosterAgents}
          owner={{ type: "agent", id: generalist.id }}
          mentionCandidates={[
            { ...forge, name: "设计师 · Designer with a very long display name", previewUrl: forge.previewUrl!.replace("<svg ", "<svg viewBox='0 0 64 64' ").replace("width='64' height='64'", "width='1024' height='1024'") } as FixtureAgent,
            ...composerRosterAgents.filter((agent) => agent.id !== generalist.id && agent.id !== forge.id),
          ]}
        />
      ),
    },
    {
      id: "mention-model",
      title: "@ model confirmation",
      width: 560,
      frame: "composer",
      render: () => <div style={{ paddingTop: 180 }}><ComposerPanel value="@" mentionModelOpen mentionCandidates={[forge]} /></div>,
    },
    {
      id: "mention-model-dark",
      title: "@ model confirmation dark",
      width: 360,
      theme: "dark",
      frame: "composer",
      render: () => <div style={{ paddingTop: 180 }}><ComposerPanel value="@" mentionModelOpen mentionCandidates={[forge]} /></div>,
    },
    {
      id: "mention-model-custom",
      title: "@ custom model",
      width: 560,
      frame: "composer",
      render: () => <div style={{ paddingTop: 340 }}><ComposerPanel value="@" mentionModelOpen mentionModelCustom mentionCandidates={[forge]} /></div>,
    },
    {
      id: "mention-model-custom-dark",
      title: "@ custom model dark",
      width: 360,
      theme: "dark",
      frame: "composer",
      render: () => <div style={{ paddingTop: 340 }}><ComposerPanel value="@" mentionModelOpen mentionModelCustom mentionCandidates={[forge]} /></div>,
    },
    {
      id: "mention-chips",
      title: "@ mention To-chips",
      note: "chips carry structured ids and optional runtime overrides; send goes to the mentions, not the owner",
      width: 560,
      frame: "composer",
      render: () => (
        <ComposerPanel
          value={"帮我把这个方案的边界条件过一遍"}
          agents={composerRosterAgents}
          owner={{ type: "agent", id: generalist.id }}
          mentionCandidates={composerRosterAgents.filter((agent) => agent.id !== generalist.id)}
          mentions={[
            { agentId: "agent-qa", name: "QA" },
            {
              agentId: "agent-sentinel",
              name: "Sentinel",
              runtimeOverride: {
                runtimeId: "pi",
                profileId: null,
                model: { providerId: "xai", modelId: "grok-4.6" },
                reasoningEffort: "high",
              },
            },
          ]}
        />
      ),
    },
    {
      id: "owner-menu",
      title: "Owner menu",
      note: "filter a long roster inside the picker",
      width: 560,
      frame: "composer",
      render: () => (
        <div className="composer-owner-menu-fixture">
          <ComposerPanel
            agentMenuOpen
            agents={composerRosterAgents}
            owner={{ type: "squad", id: deliverySquad.id }}
            squads={[deliverySquad]}
          />
        </div>
      ),
    },
    {
      id: "owner-menu-avatars",
      title: "Owner avatars",
      note: "custom images and glyph marks share one roster",
      width: 560,
      frame: "composer",
      render: () => (
        <div className="composer-owner-menu-fixture">
          <ComposerPanel
            agentMenuOpen
            agents={composerRosterAgents}
            owner={{ type: "agent", id: forge.id }}
            squads={[deliverySquad]}
          />
        </div>
      ),
    },
    {
      id: "runtime-inherited",
      title: "Default runtime",
      note: "blue dot marks inherited default mode",
      width: 520,
      frame: "composer",
      render: () => <ComposerPanel runtimeInherited />,
    },
    {
      id: "runtime-menu-inherited",
      title: "Default runtime menu",
      note: "inherited note offers Customize for this task",
      width: 520,
      frame: "composer",
      render: () => (
        <div style={{ paddingTop: 180, paddingBottom: 60 }}>
          <ComposerPanel runtimeInherited runtimeMenuOpen runtimeDefault />
        </div>
      ),
    },
  ],
};
