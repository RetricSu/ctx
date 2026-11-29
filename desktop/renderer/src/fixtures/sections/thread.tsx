import { useLayoutEffect, useState } from "react";
import type { ReactElement } from "react";
import { LoaderCircle, MessagesSquare } from "lucide-react";
import { deliveryCheckFeedback } from "../../delivery-check.js";
import { AgentSharedText, FollowupDelivered, ManagerInterventionNotice, MarkdownMessage, ReconnectNotice, TaskStartNotice, ThreadMessage, ToolEvent } from "../../components/Conversation.js";
import { directForwardMessage } from "../../direct-forward.js";
import { TodoInitialMessage } from "../../components/TodoInitialMessage.js";
import { MarkdownTaskContext } from "../../components/MarkdownResources.js";
import markdownImageUrl from "../../assets/ctx-horizontal-logo.png?inline";
import type { FixtureSection } from "../types.js";
import { now, runtimeTarget, noop, noopAsyncVoid } from "../shared.js";

const markdownTableCopy = [
  "### 3. Created",
  "",
  "| title | owner | access | placement |",
  "|---|---|---|---|",
  "| inspect_usage 只读工具 | squad / `squad_fda5b4d120` | auto | isolated |",
  "| show_text 对话内预览文本 | squad / `squad_fda5b4d120` | auto | isolated |",
].join("\n");

function MarkdownResourcesFixture(): ReactElement {
  const [ready, setReady] = useState(false);
  const [opened, setOpened] = useState("");
  useLayoutEffect(() => {
    const previous = window.ctxDesktop;
    window.ctxDesktop = {
      ...previous,
      readMarkdownImage: async ({ destination }) => {
        if (destination.includes("missing")) throw new Error("File missing");
        const data = Uint8Array.from(atob(markdownImageUrl.split(",")[1]!), (char) => char.charCodeAt(0));
        return { name: "contact card.png", mimeType: "image/png", data };
      },
      openMarkdownLink: async ({ destination }) => { setOpened(destination); },
    } as NonNullable<typeof window.ctxDesktop>;
    setReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, []);
  return <MarkdownTaskContext value="task-markdown-fixture">
    <section className="thread" aria-label="Markdown images and links" style={{ minHeight: 1120 }}>
      {ready ? <>
        <ThreadMessage role="user"><MarkdownMessage text="[销售话术与常见问答](docs/sales-copy-and-faq.md)" /></ThreadMessage>
        <ThreadMessage role="assistant"><MarkdownMessage text={'本地图片（路径含空格）：\n\n![联系卡一](</Users/example/Application Support/task/contact card.png> "联系卡预览")\n\n相对图片：![联系卡二](dist/contact-card.png)\n\n[销售话术与常见问答](docs/sales-copy-and-faq.md) · [产品网站](https://example.com)\n\n![缺失的图片](missing.png)\n\n代码保持原文：`![示例](image.png)`'} /></ThreadMessage>
      </> : null}
      {opened ? <p role="status">Opened: {opened}</p> : null}
    </section>
  </MarkdownTaskContext>;
}

function TodoMessageFixture(props: { editing?: boolean; dark?: boolean; failSave?: boolean }): ReactElement {
  const [message, setMessage] = useState("Design and implement the new desktop layout.\n\nKeep the sidebar compact and check both light and dark themes.");
  const [editing, setEditing] = useState(Boolean(props.editing));
  useLayoutEffect(() => {
    if (!props.dark) return;
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => {
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    };
  }, [props.dark]);
  return (
    <section className="thread" aria-label="Editable todo message">
      <div className="user-message-group">
        <TodoInitialMessage
          message={message}
          editing={Boolean(props.editing)}
          onEditingChange={setEditing}
          onSave={async (next) => {
            if (props.failSave) throw new Error("Could not save the message. Try again.");
            setMessage(next);
          }}
        />
      </div>
      <TaskStartNotice startMode="manual" runtimeName="Claude" disabled={editing} onStartTask={noop} onDeleteTask={noop} onUpdateSchedule={noopAsyncVoid} />
    </section>
  );
}

const markdownNestedListCopy = [
  "已完成 Vim 模式切换卡顿/卡死优化与 `Esc` 快捷切换支持：",
  "",
  "**优化内容**",
  "",
  "1. **保持 Neovim 进程常驻，避免每次切换都杀进程/重启**",
  "   - 之前每次关闭 Vim 模式都会在 UI 线程调用 `vim.shutdown()`，同步执行 kill + 阻塞 `waitpid`。",
  "   - 现在新增 `vim.resetForToggle()`：关闭时仅清空绑定状态，Neovim 保持热启动。",
  "   - 修复 `nvim.Rpc.kill()` 与 `readerMain()`：关闭时先清空 activity 回调。",
  "",
  "2. **支持 Esc 切换 Vim 模式**",
  "   - 普通编辑模式 → Vim 模式：编辑器聚焦时按 `Esc` 直接开启。",
  "   - Vim 模式 → 普通编辑模式：纯 Normal 模式下按 `Esc` 退出。",
  "",
  "**修改文件**",
  "",
  "- `src/nvim.zig`",
  "- `src/vim_view.zig`",
].join("\n");

const markdownCodeCopy = [
  "供用户阅读的 Release Changelog",
  "",
  "你可以直接复制以下内容作为 **v0.2.0-rc.10** 的 Release Notes:",
  "",
  "```markdown",
  "# Audio Obfuscator v0.2.0-rc.10 Release Notes",
  "",
  "感谢使用 Audio Obfuscator! `v0.2.0-rc.10` 带来了大量的桌面端体验升级、音频编排算子能力扩充、性能提升以及跨平台运行环境的稳定性改进。",
  "",
  "---",
  "",
  "### 🚀 核心新特性与改进",
  "",
  "#### 1. 桌面端交互全面顺畅，告别阻断弹窗",
  "- **配方编辑支持自动保存**: 在图形界面修改配方后，系统会在编辑停顿后自动静默保存。在配方之间切换、新建、复制或重命名时无需再处理繁琐的确认弹窗。",
  "- **任务运行状态与配方完全隔离**: 切换配方时，执行日志、进度状态和音频对比面板会自动刷新为当前配方的专属状态，各配方运行互不干扰；任务完成后的输入记忆严格对应启动该任务时的配方。",
  "```",
  "",
  "或者执行以下发版命令：",
  "",
  "```bash",
  "git tag -a v0.2.0-rc.10 -m \"release: v0.2.0-rc.10\"",
  "git push origin v0.2.0-rc.10",
  "```",
  "",
  "```",
  "PLAIN_TEXT_WITHOUT_LANG=1",
  "```",
  "",
  "需要我为你触发自动打 tag 发版吗？",
].join("\n");

function ToolRunningForceEndFixture(): ReactElement {
  const [tool1Status, setTool1Status] = useState<"running" | "error">("running");
  const [tool1Detail, setTool1Detail] = useState("bash -c 'sleep 300'");
  const [tool2Status, setTool2Status] = useState<"running" | "error">("running");
  const [tool2Detail, setTool2Detail] = useState("");

  return (
    <section className="thread" aria-label="Running tool force end">
      <div className="tool-event-stack">
        <ToolEvent
          tool="bash"
          title="sleep 300"
          detail={tool1Detail}
          status={tool1Status}
          abortScope="turn"
          defaultOpen
          onAbort={() => {
            setTool1Status("error");
            setTool1Detail((prev) => `${prev}\n\nForce-ended`);
          }}
        />
        <ToolEvent
          tool="list_context"
          title="Project context"
          detail={tool2Detail}
          status={tool2Status}
          abortScope="tool"
          defaultOpen
          onAbort={() => {
            setTool2Status("error");
            setTool2Detail("Force-ended");
          }}
        />
      </div>
    </section>
  );
}

function ToolStackCompactFixture(props: { dark?: boolean } = {}): ReactElement {
  useLayoutEffect(() => {
    if (!props.dark) return;
    const previous = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => {
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    };
  }, [props.dark]);
  return (
    <section className="thread" aria-label="Tool stack compact">
      <div className="tool-event-stack">
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="read" title="desktop/renderer/src/components/Sidebar.tsx" detail="path: desktop/renderer/src/components/Sidebar.tsx" status="completed" />
        <ToolEvent tool="bash" title='rg "project-row" desktop/renderer/src/' detail='rg "project-row" desktop/renderer/src/' status="completed" />
        <ToolEvent tool="bash" title='rg -n -C 20 "project-row" desktop/renderer/src/app.css' detail='rg -n -C 20 "project-row" desktop/renderer/src/app.css' status="completed" />
        <ToolEvent tool="bash" title='rg "stroke" desktop/renderer/' detail='rg "stroke" desktop/renderer/' status="completed" />
        <ToolEvent tool="bash" title='rg -n -C 5 "stroke-width" desktop/renderer/src/app.css' detail='rg -n -C 5 "stroke-width" desktop/renderer/src/app.css' status="completed" />
        <ToolEvent tool="read" title="docs/desktop-design-language.md" detail="path: docs/desktop-design-language.md" status="completed" />
      </div>
    </section>
  );
}

function ToolCommandCompactFixture(): ReactElement {
  const longOutput = [
    "==> Checking formatting",
    "==> Running Clippy",
    "   Checking paper-shell v0.1.2 (/Users/ctx-user/Library/Application Support/ctx/ctx-desktop-v0/worktrees/task_b43a3d7da9/paper-shell)",
    "   Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.13s",
    "==> Running tests",
    "   Compiling bitflags v2.10.0",
    "   Compiling objc2-encode v4.1.0",
    "   Compiling cfg-if v1.0.4",
    "   Compiling stable_deref_trait v1.2.1",
    "   Compiling libc v0.2.177",
    "   Compiling once_cell v1.21.3",
    "   Compiling smallvec v1.15.1",
    "   Compiling zerofrom v0.1.6",
    "   Compiling unicode-bidi v0.3.18",
    "   Compiling log v0.4.22",
    "   Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.13s",
  ].join("\n");
  return (
    <section className="thread" aria-label="Command output compact">
      <div className="tool-event-stack">
        <ToolEvent
          tool="bash"
          title="bash scripts/acceptance-check.sh"
          detail={`command\nbash scripts/acceptance-check.sh\n\noutput\n${longOutput}`}
          status="completed"
          timing={{ startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:04.000Z", state: "completed" }}
          defaultOpen
        />
      </div>
    </section>
  );
}

function SideChatSourceFixture(): ReactElement {
  return (
    <div className="user-message-group">
      <ThreadMessage role="user">
        <p>
          {[
            "Side chat from Reviewer:",
            "",
            "Treat this as advisory context and incorporate it where appropriate.",
          ].join("\n")}
        </p>
      </ThreadMessage>
      <FollowupDelivered />
      <button type="button" className="chip is-live side-chat-source" title="Open the side chat with Reviewer">
        <MessagesSquare size={11} />
        From Reviewer
      </button>
    </div>
  );
}

function DirectForwardSourceFixture(): ReactElement {
  const reply = "建议只保留任务名和状态点，把 runtime 信息收进 tooltip。我可以先给一版对比稿。";
  const message = directForwardMessage("Designer", reply);
  return (
    <div className="user-message-group">
      <ThreadMessage role="user">
        <MarkdownMessage text={message} />
      </ThreadMessage>
      <FollowupDelivered />
      <button
        type="button"
        className="chip is-live side-chat-source direct-forward-source"
        title="Scroll to conversation with Designer"
      >
        <MessagesSquare size={11} />
        From Designer
      </button>
    </div>
  );
}

export const section: FixtureSection = {
  id: "thread",
  title: "Conversation thread",
  component: "TaskThread",
  files: ["App.tsx", "Conversation.tsx"],
  fixtures: [
    {
      id: "idle-start",
      title: "Idle task start notice",
      note: "never-started task: user bubble followed by a todo status dot + Not started yet + compact Start button",
      width: 720,
      render: () => <TodoMessageFixture />,
    },
    {
      id: "idle-start-dark",
      title: "Editable todo message, dark",
      width: 720,
      render: () => <TodoMessageFixture dark />,
    },
    {
      id: "idle-message-edit",
      title: "Edit first todo message",
      width: 720,
      render: () => <TodoMessageFixture editing />,
    },
    {
      id: "idle-message-edit-dark",
      title: "Edit first todo message, dark",
      width: 720,
      render: () => <TodoMessageFixture editing dark />,
    },
    {
      id: "idle-message-edit-narrow",
      title: "Edit first todo message, narrow",
      width: 390,
      render: () => <TodoMessageFixture editing />,
    },
    {
      id: "idle-message-save-error",
      title: "Edit first todo message, save failure",
      note: "Change the message and save to exercise retry without losing the draft",
      width: 720,
      render: () => <TodoMessageFixture editing failSave />,
    },
    {
      id: "history-loading",
      title: "Conversation history loading",
      note: "the initial task stays visible while persisted replies are restored",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Conversation history loading">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
          </div>
          <p className="thread-history-loading" role="status">
            <LoaderCircle className="spin" size={14} aria-hidden="true" />
            Loading conversation history…
          </p>
        </section>
      ),
    },
    {
      id: "history-loading-dark",
      title: "Conversation history loading · dark",
      note: "history feedback uses the same quiet semantic colors in dark theme",
      width: 720,
      theme: "dark",
      render: () => (
        <section className="thread" aria-label="Conversation history loading in dark theme">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
          </div>
          <p className="thread-history-loading" role="status">
            <LoaderCircle className="spin" size={14} aria-hidden="true" />
            Loading conversation history…
          </p>
        </section>
      ),
    },
    {
      id: "manager-intervention",
      title: "Manager intervention",
      note: "not a user bubble; labeled Manager",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Manager intervention">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Ship the sidebar refresh.</p></ThreadMessage>
          </div>
          <ThreadMessage role="assistant"><p>Working through the layout now.</p></ThreadMessage>
          <ManagerInterventionNotice
            message="Stop the visual restyle. Keep the current tokens and finish the data path only."
            reason="Owner drifted into unrelated UI polish."
          />
        </section>
      ),
    },
    {
      id: "idle-start-scheduled",
      title: "Idle scheduled task start notice",
      note: "never-started scheduled task: user bubble followed by an idle status dot + Scheduled for time + compact Start now button",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Idle scheduled task start notice">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Run the nightly test suite and send the summary.</p></ThreadMessage>
          </div>
          <TaskStartNotice
            startMode="scheduled"
            scheduledAt={new Date(Date.now() + 90 * 60_000).toISOString()}
            runtimeName="Claude"
            onStartTask={noop}
            onDeleteTask={noop}
            onUpdateSchedule={noopAsyncVoid}
          />
        </section>
      ),
    },
    {
      id: "idle-start-schedule-edit",
      title: "Edit scheduled task time",
      note: "inline schedule editor with a path back to a manual Todo",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Edit scheduled task time">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Run the nightly test suite and send the summary.</p></ThreadMessage>
          </div>
          <TaskStartNotice
            startMode="scheduled"
            scheduledAt={new Date(Date.now() + 90 * 60_000).toISOString()}
            runtimeName="Claude"
            editing
            onStartTask={noop}
            onDeleteTask={noop}
            onUpdateSchedule={noopAsyncVoid}
          />
        </section>
      ),
    },
    {
      id: "idle-start-schedule-edit-dark",
      title: "Edit scheduled task time · dark",
      note: "schedule editor uses the same semantic surfaces in dark theme",
      width: 720,
      theme: "dark",
      render: () => (
        <section className="thread" aria-label="Edit scheduled task time in dark theme">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Run the nightly test suite and send the summary.</p></ThreadMessage>
          </div>
          <TaskStartNotice
            startMode="scheduled"
            scheduledAt={new Date(Date.now() + 90 * 60_000).toISOString()}
            runtimeName="Claude"
            editing
            onStartTask={noop}
            onDeleteTask={noop}
            onUpdateSchedule={noopAsyncVoid}
          />
        </section>
      ),
    },
    {
      id: "idle-start-confirm",
      title: "Idle task delete confirm",
      note: "two-step inline confirmation for deleting an unstarted task",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Idle task delete confirm">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Design and implement the new desktop layout.</p></ThreadMessage>
          </div>
          <TaskStartNotice runtimeName="Claude" onStartTask={noop} onDeleteTask={noop} confirming />
        </section>
      ),
    },
    {
      id: "delivered-check",
      title: "Delivered check",
      note: "small tick under the user bubble",
      width: 420,
      render: () => (
        <section className="thread" aria-label="Delivered check">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>好，开始实现</p></ThreadMessage>
            <FollowupDelivered />
          </div>
        </section>
      ),
    },
    {
      id: "user-markdown-check-feedback",
      title: "User markdown: check feedback",
      note: "auto-sent acceptance-check failure message renders as markdown in the user bubble",
      width: 720,
      render: () => (
        <section className="thread" aria-label="User markdown check feedback">
          <div className="user-message-group">
            <ThreadMessage role="user">
              <MarkdownMessage text={deliveryCheckFeedback({
                command: "pnpm install && ./scripts/accept-check-fast.sh",
                exitCode: 1,
                stdout: "✔ task timeline does not duplicate the same record from live and hydration\n✔ task timeline grows streamed text when the same record is rewritten",
                stderr: "ELIFECYCLE Command failed with exit code 1.",
                durationMs: 412_000,
                startedAt: "2026-09-04T09:00:00.000Z",
                completedAt: "2026-09-04T09:06:52.000Z",
                timedOut: false,
                ran: true,
              })} />
            </ThreadMessage>
            <FollowupDelivered />
          </div>
        </section>
      ),
    },
    {
      id: "user-markdown-truncated-log",
      title: "User markdown: truncated log pointer",
      note: "long check output points at read_check_log",
      width: 720,
      render: () => (
        <section className="thread" aria-label="User markdown truncated log">
          <div className="user-message-group">
            <ThreadMessage role="user">
              <MarkdownMessage text={deliveryCheckFeedback({
                command: "pnpm run test:desktop",
                exitCode: 1,
                stdout: `${"passing test output line\n".repeat(60)}FAIL at desktop/renderer/src/App.static.test.ts:527`,
                stderr: "",
                durationMs: 96_000,
                startedAt: "2026-09-04T09:10:00.000Z",
                completedAt: "2026-09-04T09:11:36.000Z",
                timedOut: false,
                ran: true,
                logBytes: 80_000,
                logLines: 1_961,
              })} />
            </ThreadMessage>
            <FollowupDelivered />
          </div>
        </section>
      ),
    },
    {
      id: "markdown-images-links",
      title: "Markdown images and links",
      note: "local paths with spaces, relative files, clickable previews and missing image fallback",
      width: 720,
      render: () => <MarkdownResourcesFixture />,
    },
    {
      id: "markdown-images-links-dark",
      title: "Markdown images and links · dark",
      width: 720,
      theme: "dark",
      render: () => <MarkdownResourcesFixture />,
    },
    {
      id: "markdown-table",
      title: "Markdown table",
      note: "GFM pipe tables render as a real table, not raw pipes; hover the assistant avatar for its model",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Markdown table">
          <div className="user-message-group">
            <ThreadMessage role="user">
              <MarkdownMessage text={"Need a compact grid.\n\n| check | result |\n|:--- | ---:|\n| typecheck | pass |\n| fixtures | **yes** |"} />
            </ThreadMessage>
          </div>
          <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownTableCopy}>
            <MarkdownMessage text={markdownTableCopy} />
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "markdown-list-nested",
      title: "Markdown nested list",
      note: "ordered items with indented sub-bullets stay nested; blank lines between items do not restart numbering",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Markdown nested list">
          <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownNestedListCopy}>
            <MarkdownMessage text={markdownNestedListCopy} />
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "markdown-code-block",
      title: "Markdown code block",
      note: "fenced code blocks render with a top header, language tag, and copy button",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Markdown code block">
          <div className="user-message-group">
            <ThreadMessage role="user">
              <MarkdownMessage text={"帮我整理一份 release notes 发版公告，这是之前的草稿：\n\n```\nv0.2.0-rc.9: fix some bugs\n```"} />
            </ThreadMessage>
          </div>
          <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownCodeCopy}>
            <MarkdownMessage text={markdownCodeCopy} />
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "markdown-code-block-dark",
      title: "Markdown code block · dark",
      note: "user bubble, inline code, fenced code, and syntax roles",
      width: 720,
      theme: "dark",
      render: () => (
        <section className="thread" aria-label="Markdown code block in dark theme">
          <div className="user-message-group">
            <ThreadMessage role="user">
              <MarkdownMessage text={"帮我整理一份 release notes 发版公告，这是之前的草稿：\n\n```\nv0.2.0-rc.9: fix some bugs\n```"} />
            </ThreadMessage>
          </div>
          <ThreadMessage role="assistant" model="gpt-5.2" copyText={markdownCodeCopy}>
            <MarkdownMessage text={markdownCodeCopy} />
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "side-source",
      title: "Forwarded side chat",
      note: "compact source chip under the user bubble",
      width: 720,
      render: () => <SideChatSourceFixture />,
    },
    {
      id: "direct-source",
      title: "Forwarded direct reply",
      note: "compact source chip under the user bubble",
      width: 720,
      render: () => <DirectForwardSourceFixture />,
    },
    {
      id: "provider-reconnect",
      title: "Provider reconnect",
      note: "countdown chip",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Provider reconnect">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Fix the flaky test.</p></ThreadMessage>
          </div>
          <ReconnectNotice
            message="Provider connection lost. Reconnecting in 5s (attempt 1/3)… (unexpected status 503 Service Unavailable: 无可用渠道 (distributor))"
            occurredAt={new Date().toISOString()}
            runId="run-1"
            runtimeTarget={runtimeTarget}
          />
        </section>
      ),
    },
    {
      id: "provider-reconnect-runtime",
      title: "Provider reconnect, runtime retry",
      note: "no countdown",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Provider reconnect runtime">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Fix the flaky test.</p></ThreadMessage>
          </div>
          <ReconnectNotice
            message="Provider connection lost. Reconnecting the provider channel — Reconnecting... 1/5 stream disconnected before completion: stream closed before response.completed…"
            occurredAt={now}
            runId="run-1"
            runtimeTarget={{ ...runtimeTarget, runtimeId: "pi", model: { providerId: "xai", modelId: "grok-4.6" } }}
          />
        </section>
      ),
    },
    {
      id: "provider-reconnect-error",
      title: "Provider reconnect, error superseded",
      note: "error warning replaces reconnect notice",
      width: 720,
      render: () => (
        <section className="thread" aria-label="Provider reconnect error">
          <div className="user-message-group">
            <ThreadMessage role="user"><p>Fix the flaky test.</p></ThreadMessage>
          </div>
          <ThreadMessage role="system" icon="warning">
            <p>Connection error.</p>
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "agent-text",
      title: "Agent text preview",
      note: "filename, copy action, caption, monospace body",
      width: 420,
      render: () => (
        <section className="thread" aria-label="Agent text preview">
          <ThreadMessage role="assistant">
            <AgentSharedText
              name="notes.md"
              content={"# Hello\n\nUse show_text for worktree files the human should see."}
              caption="README excerpt"
              truncated={false}
            />
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "agent-text-truncated",
      title: "Agent text preview, truncated",
      note: "long file marks truncated, copy action",
      width: 420,
      render: () => (
        <section className="thread" aria-label="Agent text preview truncated">
          <ThreadMessage role="assistant">
            <AgentSharedText
              name="accept-check.log"
              content={`${"passing test output line\n".repeat(24)}FAIL desktop/renderer/src/App.static.test.ts`}
              caption={null}
              truncated
            />
          </ThreadMessage>
        </section>
      ),
    },
    {
      id: "tool-running-force-end",
      title: "Running tool: cancellation scope",
      note: "runtime tools disclose turn interruption; ctx-hosted tools disclose precise cancellation",
      width: 720,
      render: () => <ToolRunningForceEndFixture />,
    },
    {
      id: "tools-compact",
      title: "Compact tool stack",
      note: "completed tool call logs in a tight compact stack",
      width: 720,
      render: () => <ToolStackCompactFixture />,
    },
    {
      id: "tools-compact-dark",
      title: "Compact tool stack · dark",
      note: "completed tool call logs in a tight compact stack, dark theme",
      width: 720,
      render: () => <ToolStackCompactFixture dark />,
    },
    {
      id: "command-compact",
      title: "Command output · compact",
      note: "long command output folds to the last meaningful line with a line count and duration",
      width: 720,
      render: () => <ToolCommandCompactFixture />,
    },
  ],
};
