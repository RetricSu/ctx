import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import type { AgentDefinition, AppSettings, PhoneBridgeStatus, UsageProviderSnapshot, UsageSnapshot, UsageWindow, SavedProject, TaskRecord } from "../../../../shared/ipc.js";
import { DEFAULT_APP_SETTINGS } from "../../../../shared/ipc.js";
import { Sidebar } from "../../components/Sidebar.js";
import type { FixtureSection } from "../types.js";
import { generalist, reviewer, makeTask, makeFloorTask, noop, now, qa, teamAgents, forge, maestro, sidebarProject, sidebarProjects, makeRuntimeInventory } from "../shared.js";

const multiSidebarProjects: SavedProject[] = [
  { ...sidebarProject, repoId: "repo-inbox", name: "Inbox", kind: "inbox" },
  { ...sidebarProject, repoId: "repo-icam", name: "icam" },
  sidebarProject,
  { ...sidebarProject, repoId: "repo-obfuscate", name: "obfuscate-player" },
  { ...sidebarProject, repoId: "repo-ckb", name: "ckb-on-ramp" },
  { ...sidebarProject, repoId: "repo-builder", name: "builderPulse" },
];

const sidebarTasks: TaskRecord[] = [
  makeTask("running"),
  { ...makeTask("delivery_review"), id: "task-fixture-2", title: "Polish the agent dock panel" },
];

const sidebarStatusTasks: TaskRecord[] = [
  makeFloorTask("sidebar-todo", "ready_to_run", "Write the release notes"),
  makeFloorTask("sidebar-running", "running", "Refine the task floor"),
  makeFloorTask("sidebar-review", "delivery_review", "Review the delivery check"),
  makeFloorTask("sidebar-completed", "accepted", "Ship the accepted change"),
  makeFloorTask("sidebar-abandoned", "abandoned", "Drop the old approach"),
];

function AgentDockFixture(props: {
  agents?: AgentDefinition[];
  defaultAgentId?: string | null;
  blocked?: boolean;
  checking?: boolean;
  usage?: UsageSnapshot | null;
  openUsage?: boolean;
  usageLoading?: boolean;
  openSettings?: boolean;
  deleteWorktreeOnAccept?: boolean;
  appSettings?: AppSettings;
  phoneBridge?: PhoneBridgeStatus;
  tasks?: TaskRecord[];
  projects?: SavedProject[];
  openDock?: boolean;
  openProjectMenu?: boolean;
  openAddProjectMenu?: boolean;
  /** Task id whose right-click context menu should be open. */
  openTaskMenu?: string | null;
  narrowSidebar?: boolean;
  selectedTaskId?: string | null;
  /** Dispatch synthetic drag events so the project drop indicator is visible. */
  simulateProjectDrag?: { dragIndex: number; targetIndex: number };
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(props.appSettings ?? DEFAULT_APP_SETTINGS);
  const [fixtureTasks, setFixtureTasks] = useState<TaskRecord[]>(() => props.tasks ?? sidebarTasks);
  const [phoneBridge, setPhoneBridge] = useState<PhoneBridgeStatus | null>(props.phoneBridge ?? null);
  const [projectOrder, setProjectOrder] = useState<string[] | null>(null);
  const fixtureProjects = projectOrder
    ? [...(props.projects ?? sidebarProjects)].sort((left, right) => {
        const leftInbox = left.kind === "inbox";
        const rightInbox = right.kind === "inbox";
        if (leftInbox !== rightInbox) return leftInbox ? -1 : 1;
        return (projectOrder.indexOf(left.repoId) + 1 || Number.MAX_SAFE_INTEGER)
          - (projectOrder.indexOf(right.repoId) + 1 || Number.MAX_SAFE_INTEGER);
      })
    : props.projects ?? sidebarProjects;
  // Dispatch synchronously after mount so screenshots capture the open menu.
  useLayoutEffect(() => {
    if (!props.openTaskMenu) return;
    const title = fixtureTasks.find((task) => task.id === props.openTaskMenu)?.title;
    const row = [...(hostRef.current?.querySelectorAll<HTMLButtonElement>(".task-link") ?? [])]
      .find((element) => title && element.getAttribute("aria-label")?.startsWith(title));
    if (!row) return;
    const rect = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + 12,
      clientY: rect.top + rect.height / 2,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (props.openDock !== false) {
      hostRef.current?.querySelector("details.agent-dock")?.setAttribute("open", "");
    }
    if (props.openUsage) {
      hostRef.current?.querySelector<HTMLButtonElement>('button[aria-label="View agent usage"]')?.click();
    }
    if (props.openSettings) {
      hostRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Open settings"]')?.click();
    }
    if (props.openAddProjectMenu) {
      hostRef.current?.querySelector("details.project-add-menu")?.setAttribute("open", "");
    }
    if (props.simulateProjectDrag) {
      const rows = [...(hostRef.current?.querySelectorAll(".project-row") ?? [])];
      const dragRow = rows[props.simulateProjectDrag.dragIndex];
      const targetRow = rows[props.simulateProjectDrag.targetIndex];
      if (dragRow && targetRow) {
        const dataTransfer = new DataTransfer();
        dragRow.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
        // Wait a frame so React applies the drag state before the dragover lands.
        requestAnimationFrame(() => {
          const rect = targetRow.getBoundingClientRect();
          targetRow.dispatchEvent(new DragEvent("dragover", { bubbles: true, dataTransfer, clientY: rect.top + rect.height / 4 }));
        });
      }
    }
  }, []);
  useEffect(() => {
    const theme = appSettings.theme;
    if (!theme) return;
    const root = document.documentElement;
    const previousTheme = root.dataset.theme ?? null;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    return () => {
      if (previousTheme) {
        root.dataset.theme = previousTheme;
      } else {
        root.removeAttribute("data-theme");
      }
      root.style.colorScheme = "";
    };
  }, [appSettings.theme]);
  return (
    <div
      ref={hostRef}
      className="fixture-sidebar-host"
      data-phone-line={props.phoneBridge ? "" : undefined}
      style={props.narrowSidebar ? { "--sidebar-width": "230px" } as CSSProperties : undefined}
    >
      <Sidebar
        projects={fixtureProjects}
        tasks={fixtureTasks}
        initialOpenProjectMenu={props.openProjectMenu ? "repo-fixture" : null}
        activeRepoId="repo-fixture"
        selectedTaskId={props.selectedTaskId !== undefined ? props.selectedTaskId : null}
        runtime={props.checking
          ? { status: "checking", inspection: null }
          : props.blocked
          ? { status: "blocked", inspection: makeRuntimeInventory(false) }
          : { status: "ready", inspection: makeRuntimeInventory(true) }}
        appVersion="0.1.0"
        appCommit="709a074"
        appSettings={appSettings}
        onUpdateAppSettings={setAppSettings}
        phoneBridge={phoneBridge}
        onUpdatePhoneBridge={(input) => setPhoneBridge((current) => current ? {
          ...current,
          ...(input.enabled !== undefined ? { enabled: input.enabled, listening: input.enabled } : {}),
          ...(input.port !== undefined ? { port: input.port, localUrl: `http://127.0.0.1:${input.port}`, lanUrls: current.lanUrls.map((url) => { const next = new URL(url); next.port = String(input.port); return next.origin; }) } : {}),
          ...(input.resetPin ? { pin: "731905" } : {}),
        } : current)}
        onStartPhoneTunnel={() => setPhoneBridge((current) => current ? { ...current, tunnel: { ...current.tunnel, state: "running", publicUrl: "https://amber-orbit-ctx.trycloudflare.com", detail: "Temporary HTTPS address is live." } } : current)}
        onStopPhoneTunnel={() => setPhoneBridge((current) => current ? { ...current, tunnel: { ...current.tunnel, state: "stopped", publicUrl: null, detail: "Remote phone address is off." } } : current)}
        agents={props.agents ?? teamAgents}
        defaultAgentId={props.defaultAgentId === undefined ? generalist.id : props.defaultAgentId}
        collapsed={false}
        onNewProject={noop}
        onOpenProject={noop}
        onSelectProject={noop}
        onRevealProject={noop}
        onRemoveProject={noop}
        onReorderProjects={setProjectOrder}
        onUpdateAcceptCheck={noop}
        onNewPrimaryTask={noop}
        onSelectTask={noop}
        onToggleTaskPin={(task) => setFixtureTasks((current) => current.map((entry) => entry.id === task.id ? { ...entry, pinnedAt: entry.pinnedAt ? null : now } : entry))}
        onDeleteTask={(task) => setFixtureTasks((current) => current.filter((entry) => entry.id !== task.id))}
        onOpenTaskSearch={noop}
        onOpenCommands={noop}
        onOpenContext={noop}
        onInspectRuntime={noop}
        onSetDefaultAgent={noop}
        onManageAgents={noop}
        onManageWorktrees={noop}
        usage={props.usage === undefined ? null : props.usage}
        usageLoading={props.usageLoading ?? false}
        onOpenUsage={noop}
        onRefreshUsage={noop}
        onConnectUsage={noop}
      />
    </div>
  );
}

function makeUsageWindow(id: string, label: string, usedPercent: number, extra: Partial<UsageWindow> = {}): UsageWindow {
  return { id, label, usedPercent, resetsAt: null, windowDurationMinutes: null, ...extra };
}

function makeUsageProvider(overrides: Partial<UsageProviderSnapshot> & Pick<UsageProviderSnapshot, "id" | "label">): UsageProviderSnapshot {
  return {
    mark: overrides.label.slice(0, 1),
    status: "ready",
    plan: null,
    windows: [],
    consumption: null,
    balance: null,
    source: "official-api",
    confidence: "reported",
    fetchedAt: "2026-09-02T09:30:00.000Z",
    message: "",
    experimental: false,
    stale: false,
    ...overrides,
  };
}

const usageSnapshot: UsageSnapshot = {
  fetchedAt: "2026-09-02T09:30:00.000Z",
  providers: [
    makeUsageProvider({
      id: "grok",
      label: "Grok",
      windows: [makeUsageWindow("grok-week", "Weekly window", 82, { resetsAt: Date.parse("2026-09-03T02:30:00.000Z") / 1_000 })],
    }),
    makeUsageProvider({
      id: "kimi",
      label: "Kimi",
      plan: "Intermediate",
      windows: [
        makeUsageWindow("kimi-5h", "5-hour window", 0, { resetsAt: Date.parse("2026-09-02T11:30:00.000Z") / 1_000 }),
        makeUsageWindow("kimi-week", "Weekly window", 91, { resetsAt: Date.parse("2026-09-03T01:30:00.000Z") / 1_000 }),
      ],
    }),
    makeUsageProvider({
      id: "deepseek",
      label: "DeepSeek",
      balance: { amount: 28.57, currency: "CNY" },
    }),
    makeUsageProvider({
      id: "opencode",
      label: "OpenCode",
      plan: "Go",
      windows: [
        makeUsageWindow("oc-5h", "5-hour window", 0, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
        makeUsageWindow("oc-week", "Weekly window", 6, { resetsAt: Date.parse("2026-09-07T09:30:00.000Z") / 1_000 }),
        makeUsageWindow("oc-month", "Monthly window", 44, { resetsAt: Date.parse("2026-09-20T09:30:00.000Z") / 1_000 }),
      ],
    }),
    makeUsageProvider({
      id: "codex",
      label: "Codex",
      plan: "plus",
      windows: [
        makeUsageWindow("codex-5h", "5-hour window", 24, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
        makeUsageWindow("codex-week", "Weekly window", 41, { resetsAt: Date.parse("2026-09-05T09:30:00.000Z") / 1_000 }),
      ],
      profiles: [
        {
          id: "",
          label: "Default",
          scope: "chatgpt",
          status: "ready",
          message: "ChatGPT account limits are shown above.",
          providerName: null,
        },
        {
          id: "work",
          label: "work",
          scope: "chatgpt",
          status: "ready",
          message: "Shares the default ChatGPT account limits.",
          providerName: null,
        },
        {
          id: "relay",
          label: "relay",
          scope: "api",
          status: "unsupported",
          message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
          providerName: "Token API",
        },
      ],
    }),
    makeUsageProvider({
      id: "claude",
      label: "Claude",
      windows: [
        makeUsageWindow("claude-5h", "5-hour window", 12, { resetsAt: Date.parse("2026-09-02T13:30:00.000Z") / 1_000 }),
        makeUsageWindow("claude-week", "Weekly window", 34, { resetsAt: Date.parse("2026-09-05T09:30:00.000Z") / 1_000 }),
      ],
    }),
    makeUsageProvider({
      id: "gemini",
      label: "Gemini",
      plan: "Google AI Pro",
      windows: [
        makeUsageWindow("gemini-pro", "Gemini Pro", 25, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
        makeUsageWindow("gemini-flash", "Gemini Flash", 5, { resetsAt: Date.parse("2026-09-02T14:30:00.000Z") / 1_000 }),
      ],
    }),
  ],
};

const usageSnapshotApiDefault: UsageSnapshot = {
  fetchedAt: "2026-09-02T09:30:00.000Z",
  providers: [
    makeUsageProvider({
      id: "codex",
      label: "Codex",
      status: "unsupported",
      message: "Default Codex profile uses an API provider; no remaining-quota API is available.",
      source: null,
      confidence: "unavailable",
      fetchedAt: null,
      profiles: [
        {
          id: "",
          label: "Default",
          scope: "api",
          status: "unsupported",
          message: "Default Codex profile uses an API provider; no remaining-quota API is available.",
          providerName: "OpenAI",
        },
        {
          id: "relay",
          label: "relay",
          scope: "api",
          status: "unsupported",
          message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
          providerName: "Token API",
        },
      ],
    }),
  ],
};

const usageSnapshotCodexFailed: UsageSnapshot = {
  fetchedAt: "2026-09-02T09:30:00.000Z",
  providers: [
    makeUsageProvider({
      id: "codex",
      label: "Codex",
      status: "network-error",
      message: "Could not refresh this provider.",
      source: null,
      confidence: "unavailable",
      fetchedAt: null,
      profiles: [
        {
          id: "",
          label: "Default",
          scope: "chatgpt",
          status: "network-error",
          message: "ChatGPT account limits are currently unavailable.",
          providerName: null,
        },
        {
          id: "work",
          label: "work",
          scope: "chatgpt",
          status: "network-error",
          message: "ChatGPT account limits are currently unavailable.",
          providerName: null,
        },
        {
          id: "relay",
          label: "relay",
          scope: "api",
          status: "unsupported",
          message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
          providerName: "Token API",
        },
      ],
    }),
  ],
};

export const section: FixtureSection = {
  id: "agent-dock",
  title: "Agent dock",
  component: "Sidebar",
  files: ["Sidebar.tsx"],
  fixtures: [
    { id: "open", title: "Open", note: "4 agents ready", frame: "sidebar", render: () => <AgentDockFixture /> },
    { id: "projects", title: "Sidebar projects", note: "compact project rows with selection", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} narrowSidebar projects={multiSidebarProjects} selectedTaskId={null} /> },
    {
      id: "projects-dark",
      title: "Sidebar projects · dark theme",
      note: "compact project rows with selection in dark theme",
      width: 230,
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          narrowSidebar
          projects={multiSidebarProjects}
          selectedTaskId={null}
          appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }}
        />
      ),
    },
    { id: "project-menu", title: "Project menu", note: "menu stays inside a narrow sidebar", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} openProjectMenu narrowSidebar projects={multiSidebarProjects} /> },
    {
      id: "task-menu",
      title: "Task context menu",
      note: "right-click on a task row shows pin, copy, and delete",
      width: 230,
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          narrowSidebar
          openTaskMenu="sidebar-running"
          tasks={sidebarStatusTasks.map((task) => task.id === "sidebar-review" ? { ...task, pinnedAt: now } : task)}
        />
      ),
    },
    {
      id: "project-attention",
      title: "Sidebar projects · pending review",
      note: "inactive project displays attention dot when it contains tasks in delivery review",
      width: 230,
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          narrowSidebar
          projects={multiSidebarProjects}
          selectedTaskId={null}
          tasks={[
            makeTask("running"),
            { ...makeTask("delivery_review"), id: "task-icam-1", repoId: "repo-icam", title: "Review icam changes" },
          ]}
        />
      ),
    },
    {
      id: "project-status-dots",
      title: "Sidebar projects · status dots",
      note: "Projects distinguish attention (red), working (green), todo (blue), and idle (no dot)",
      width: 230,
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          narrowSidebar
          projects={multiSidebarProjects}
          selectedTaskId={null}
          tasks={[
            makeTask("running"),
            { ...makeTask("delivery_review"), id: "task-icam-1", repoId: "repo-icam", title: "Review icam changes" },
            { ...makeTask("running"), id: "task-obf-1", repoId: "repo-obfuscate", title: "Run player test suite" },
            { ...makeTask("ready_to_run"), id: "task-ckb-1", repoId: "repo-ckb", title: "Prepare ckb deployment" },
          ]}
        />
      ),
    },
    {
      id: "project-status-dots-dark",
      title: "Sidebar projects · status dots (dark)",
      note: "Projects distinguish attention (red), working (green), todo (blue), and idle (no dot) in dark theme",
      width: 230,
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          narrowSidebar
          projects={multiSidebarProjects}
          selectedTaskId={null}
          appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }}
          tasks={[
            makeTask("running"),
            { ...makeTask("delivery_review"), id: "task-icam-1", repoId: "repo-icam", title: "Review icam changes" },
            { ...makeTask("running"), id: "task-obf-1", repoId: "repo-obfuscate", title: "Run player test suite" },
            { ...makeTask("ready_to_run"), id: "task-ckb-1", repoId: "repo-ckb", title: "Prepare ckb deployment" },
          ]}
        />
      ),
    },
    { id: "project-drag", title: "Project drag reorder", note: "drop indicator while dragging a project row", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} narrowSidebar projects={multiSidebarProjects} selectedTaskId={null} simulateProjectDrag={{ dragIndex: 4, targetIndex: 1 }} /> },
    { id: "project-add-menu", title: "Project add menu", note: "menu on plus icon with new and open options", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} openAddProjectMenu narrowSidebar /> },
    { id: "project-menu-active-check", title: "Project menu · active check", note: "menu shows green status dot for active acceptance check", width: 230, frame: "sidebar", render: () => <AgentDockFixture openDock={false} openProjectMenu narrowSidebar projects={[{ ...sidebarProject, acceptCheck: "pnpm test" }]} /> },
    { id: "avatar", title: "Default avatar", note: "custom avatar mark in the dock", frame: "sidebar", render: () => <AgentDockFixture agents={[maestro, generalist, forge, qa, reviewer]} defaultAgentId={maestro.id} /> },
    { id: "checking", title: "Runtime checking", frame: "sidebar", render: () => <AgentDockFixture checking /> },
    { id: "long-name", title: "Long agent name", frame: "sidebar", render: () => <AgentDockFixture agents={[{ ...generalist, name: "Generalist with a very long agent name" }]} /> },
    { id: "blocked", title: "Runtime blocked", note: "dock flags attention", frame: "sidebar", render: () => <AgentDockFixture blocked /> },
    { id: "no-agents", title: "No agents", note: "empty roster", frame: "sidebar", render: () => <AgentDockFixture agents={[]} defaultAgentId={null} /> },
    { id: "settings", title: "Settings · About", note: "dark theme switch, version + commit, manage worktrees button", frame: "sidebar", render: () => <AgentDockFixture openSettings /> },
    { id: "settings-dark", title: "Settings · dark theme", note: "dark theme applied from the settings switch", frame: "sidebar", render: () => <AgentDockFixture openSettings appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }} /> },
    { id: "settings-phone", title: "Settings · phone line", note: "public address, install QR, PIN and tunnel control", frame: "sidebar", render: () => <AgentDockFixture openSettings phoneBridge={{ enabled: true, listening: true, port: 4100, localUrl: "http://127.0.0.1:4100", lanUrls: ["http://192.168.1.24:4100"], pin: "528104", activeCall: false, error: null, tunnel: { state: "running", publicUrl: "https://amber-orbit-ctx.trycloudflare.com", detail: "Temporary HTTPS address is live.", installCommand: "brew install cloudflared" } }} /> },
    { id: "settings-phone-lan", title: "Settings · same Wi-Fi", note: "LAN connection without Cloudflare", frame: "sidebar", render: () => <AgentDockFixture openSettings phoneBridge={{ enabled: true, listening: true, port: 4100, localUrl: "http://127.0.0.1:4100", lanUrls: ["http://192.168.1.24:4100", "http://10.0.0.24:4100"], pin: "528104", activeCall: false, error: null, tunnel: { state: "failed", publicUrl: null, detail: "Cloudflare request failed. Retrying automatically in 30s.", installCommand: "brew install cloudflared" } }} /> },
    { id: "settings-phone-lan-dark", title: "Settings · same Wi-Fi", note: "LAN connection without Cloudflare", frame: "sidebar", render: () => <AgentDockFixture openSettings appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }} phoneBridge={{ enabled: true, listening: true, port: 4100, localUrl: "http://127.0.0.1:4100", lanUrls: ["http://192.168.1.24:4100", "http://10.0.0.24:4100"], pin: "528104", activeCall: false, error: null, tunnel: { state: "failed", publicUrl: null, detail: "Cloudflare request failed. Retrying automatically in 30s.", installCommand: "brew install cloudflared" } }} /> },
    { id: "settings-phone-install", title: "Settings · install cloudflared", note: "copyable installation guidance when the helper is missing", frame: "sidebar", render: () => <AgentDockFixture openSettings phoneBridge={{ enabled: true, listening: true, port: 4100, localUrl: "http://127.0.0.1:4100", lanUrls: ["http://192.168.1.24:4100"], pin: "528104", activeCall: false, error: null, tunnel: { state: "unavailable", publicUrl: null, detail: "Install cloudflared to create the secure phone address.", installCommand: "brew install cloudflared" } }} /> },
    { id: "usage-connect", title: "Usage · sign in", frame: "sidebar", render: () => <AgentDockFixture openUsage usage={{ fetchedAt: usageSnapshot.fetchedAt, providers: [makeUsageProvider({ id: "grok", label: "Grok", status: "auth-expired", message: "Sign in again." }), makeUsageProvider({ id: "gemini", label: "Gemini", status: "no-credentials", message: "No Antigravity Tools account found." }), makeUsageProvider({ id: "kimi", label: "Kimi", status: "no-credentials" })] }} /> },
    { id: "usage-empty", title: "Usage · empty", frame: "sidebar", render: () => <AgentDockFixture openUsage /> },
    { id: "usage-loading", title: "Usage · loading", frame: "sidebar", render: () => <AgentDockFixture openUsage usageLoading /> },
    { id: "usage-refreshing", title: "Usage · refreshing", frame: "sidebar", render: () => <AgentDockFixture openUsage usage={usageSnapshot} usageLoading /> },
    { id: "usage-stale", title: "Usage · stale", note: "stale numbers preserved with muted tone", frame: "sidebar", render: () => <AgentDockFixture openUsage usage={{ fetchedAt: usageSnapshot.fetchedAt, providers: [makeUsageProvider({ id: "grok", label: "Grok", stale: true, windows: [makeUsageWindow("grok-week", "Weekly window", 82, { resetsAt: Date.parse("2026-09-03T02:30:00.000Z") / 1_000 })] })] }} /> },
    { id: "usage", title: "Usage pane", note: "scrollable provider list", frame: "sidebar", render: () => <AgentDockFixture usage={usageSnapshot} openUsage /> },
    {
      id: "usage-api-default",
      title: "Usage · API default",
      note: "Codex default is API; no ChatGPT windows",
      frame: "sidebar",
      render: () => <AgentDockFixture usage={usageSnapshotApiDefault} openUsage />,
    },
    {
      id: "usage-parent-failed",
      title: "Usage · parent failed",
      note: "Codex card offline; ChatGPT profiles downgraded",
      frame: "sidebar",
      render: () => <AgentDockFixture usage={usageSnapshotCodexFailed} openUsage />,
    },
    {
      id: "handoff-badges",
      title: "Handoff badges",
      note: "in/out widths align",
      width: 360,
      render: () => (
        <AgentDockFixture
          openDock={false}
          tasks={[
            { ...makeFloorTask("in-1", "running", "Review the terminal migration plan and the handoff notes"), handedOffFromTaskId: "task-other" },
            { ...makeFloorTask("out-1", "running", "Two tasks need triage before continuing the delivery review"), handedOffToTaskId: "task-other" },
          ]}
        />
      ),
    },
    {
      id: "status-colors",
      title: "Task status colors",
      note: "Todo, waiting, completed, and abandoned dots",
      frame: "sidebar",
      render: () => <AgentDockFixture openDock={false} tasks={sidebarStatusTasks} />,
    },
    {
      id: "task-labels",
      title: "Task labels",
      note: "Structured label chips with short titles, mixed with unlabeled rows",
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          projects={multiSidebarProjects}
          selectedTaskId="label-3"
          tasks={[
            { ...makeFloorTask("label-1", "running", "Add GitHub-style labels to tasks"), label: "feat" },
            { ...makeFloorTask("label-2", "ready_to_run", "Fix sidebar label wrap on narrow windows"), label: "bug" },
            { ...makeFloorTask("label-3", "delivery_review", "Explore structured metadata for task floor"), label: "idea" },
            { ...makeFloorTask("label-4", "accepted", "Document task categorization guidelines"), label: "docs" },
            { ...makeFloorTask("label-5", "ready_to_run", "Refactor task title parser and adapters"), label: "chore" },
            { ...makeFloorTask("label-6", "running", "Legacy unlabeled task without category chip") },
          ]}
        />
      ),
    },
    {
      id: "task-labels-dark",
      title: "Task labels · dark",
      note: "Structured label chips with short titles, dark theme",
      frame: "sidebar",
      render: () => (
        <AgentDockFixture
          openDock={false}
          projects={multiSidebarProjects}
          selectedTaskId="label-3"
          appSettings={{ ...DEFAULT_APP_SETTINGS, theme: "dark" }}
          tasks={[
            { ...makeFloorTask("label-1", "running", "Add GitHub-style labels to tasks"), label: "feat" },
            { ...makeFloorTask("label-2", "ready_to_run", "Fix sidebar label wrap on narrow windows"), label: "bug" },
            { ...makeFloorTask("label-3", "delivery_review", "Explore structured metadata for task floor"), label: "idea" },
            { ...makeFloorTask("label-4", "accepted", "Document task categorization guidelines"), label: "docs" },
            { ...makeFloorTask("label-5", "ready_to_run", "Refactor task title parser and adapters"), label: "chore" },
            { ...makeFloorTask("label-6", "running", "Legacy unlabeled task without category chip") },
          ]}
        />
      ),
    },
  ],
};
