import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Bell, ChevronDown, ChevronLeft, ChevronRight, Cog, Ellipsis, Folder, Gauge, Inbox, Plus, Search, ShieldCheck, SquareArrowOutUpRight, SquarePen, Trash2 } from "lucide-react";
import {
  isInboxProject,
  taskOccupiesPrimaryCheckout,
  type AgentDefinition,
  type AgentSquad,
  type RosterOwner,
  type RuntimeInventory,
  type SavedProject,
  type TaskRecord,
  type UsageProviderId,
  type UsageSnapshot,
} from "../../../shared/ipc.js";
import ctxLogoUrl from "../assets/ctx-logo.png";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { isAcceptanceCheckIssue } from "../delivery-check.js";
import { nextSidebarTaskCount, orderSidebarTasks, SIDEBAR_TASK_PAGE_SIZE } from "../task-list.js";
import { taskStatusLabel, taskStatusTone } from "../task-status.js";
import { AcceptanceCheckDialog } from "./AcceptanceCheckDialog.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";
import { UsagePanel } from "./UsagePanel.js";

interface SidebarProps {
  projects: SavedProject[];
  tasks: TaskRecord[];
  activeRepoId: string | null;
  selectedTaskId: string | null;
  runtime: { status: "checking" | "ready" | "blocked"; inspection: RuntimeInventory | null };
  agents: AgentDefinition[];
  defaultAgentId: string | null;
  squads?: AgentSquad[];
  defaultOwner?: RosterOwner | null;
  appVersion: string | null;
  collapsed: boolean;
  onNewTask(): void;
  onOpenProject(): void;
  onSelectProject(repoId: string): void;
  onRevealProject(repoId: string): void;
  onRemoveProject(repoId: string): void;
  onUpdateAcceptCheck(repoId: string, acceptCheck: string, acceptCheckTimeoutMs: number): void;
  onNewPrimaryTask(repoId: string): void;
  onSelectTask(task: TaskRecord): void;
  onOpenCommands(): void;
  onOpenContext(): void;
  onInspectRuntime(): void;
  onSetDefaultAgent(agentId: string): void;
  onSetDefaultOwner?(owner: RosterOwner): void;
  onManageAgents(): void;
  usage: UsageSnapshot | null;
  usageLoading: boolean;
  experimentalUsageEnabled: boolean;
  onOpenUsage(): void;
  onRefreshUsage(): void;
  onToggleExperimentalUsage(): void;
  onConnectUsage(providerId: UsageProviderId, secret: string): void;
}

const SEEN_REMINDERS_KEY = "ctx-desktop:seen-reminders";
const SIDEBAR_TASK_PREVIEW_COUNT = SIDEBAR_TASK_PAGE_SIZE;
const WAITING_TASK_STATUSES: TaskRecord["status"][] = [
  "needs_permission",
  "needs_input",
  "delivery_review",
  "needs_attention",
];

interface ReminderItem {
  id: string;
  title: string;
  detail: string;
  action(): void;
}

function waitingTaskLabel(task: TaskRecord): string {
  if (task.status === "needs_permission") return "Waiting for permission";
  if (task.status === "needs_input") return "Waiting for an answer";
  if (task.status === "delivery_review") {
    return isAcceptanceCheckIssue(task.issue) ? "Acceptance check failed" : "Ready for delivery review";
  }
  if (task.status === "needs_attention") return "Needs attention";
  return task.status;
}

function taskHandoffLabel(task: TaskRecord): string | null {
  if (task.handedOffFromTaskId) return "Handoff in";
  if (task.handedOffToTaskId) return "Handoff out";
  return null;
}

/** Live inbox of work that still needs a human. The bell badge is unseen-only and clears when the panel opens. */
function buildReminders(props: SidebarProps): ReminderItem[] {
  const reminders: ReminderItem[] = [];
  if (props.runtime.status === "blocked") {
    const issue = props.runtime.inspection?.runtimes.map((runtime) => runtime.issue).filter(Boolean).join(" ");
    reminders.push({
      id: "runtime",
      title: "Runtime needs attention",
      detail: issue || "No compatible agent runtime was found.",
      action: props.onInspectRuntime,
    });
  }
  for (const project of props.projects) {
    if (project.ctxStatus !== "needs_attention") continue;
    reminders.push({
      id: `ctx:${project.repoId}`,
      title: `${project.name} needs review`,
      detail: project.ctxSummary || "Protected context may be impacted.",
      action: () => {
        props.onSelectProject(project.repoId);
        props.onOpenContext();
      },
    });
  }
  const waitingTasks = props.tasks
    .filter((task) => WAITING_TASK_STATUSES.includes(task.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const task of waitingTasks) {
    const project = props.projects.find((candidate) => candidate.repoId === task.repoId);
    reminders.push({
      id: `task:${task.id}`,
      title: task.title,
      detail: [waitingTaskLabel(task), project?.name, task.issue].filter(Boolean).join(" · "),
      action: () => props.onSelectTask(task),
    });
  }
  return reminders;
}

export function Sidebar(props: SidebarProps): ReactElement {
  const agentDockRef = useRef<HTMLDetailsElement>(null);
  const remindersRef = useRef<HTMLDetailsElement>(null);
  const [visibleTaskCounts, setVisibleTaskCounts] = useState<Record<string, number>>({});
  const [openProjectMenu, setOpenProjectMenu] = useState<string | null>(null);
  const [acceptCheckProject, setAcceptCheckProject] = useState<SavedProject | null>(null);
  const [agentDockPane, setAgentDockPane] = useState<"team" | "usage" | "settings">("team");
  const [seenReminderIds, setSeenReminderIds] = useState<string[]>(() => loadSeenReminderIds());
  const projectMenuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(agentDockRef, remindersRef, projectMenuRef);
  const closeAgentDock = () => agentDockRef.current?.removeAttribute("open");
  const closeReminders = () => remindersRef.current?.removeAttribute("open");
  const runtimes = props.runtime.inspection?.runtimes ?? [];
  const readyRuntimeCount = runtimes.filter((runtime) => runtime.compatible).length;
  const runtimeSummary = props.runtime.status === "checking"
    ? "Checking status"
    : runtimes.length === 0
      ? "No runtimes found"
      : readyRuntimeCount === runtimes.length
        ? `${readyRuntimeCount} ready`
        : `${readyRuntimeCount} of ${runtimes.length} ready`;
  const activeAgents = props.agents.filter((agent) => agent.status === "active");
  const activeSquads = (props.squads ?? []).filter((squad) => squad.status === "active");
  const defaultOwner = props.defaultOwner ?? (props.defaultAgentId ? { type: "agent" as const, id: props.defaultAgentId } : null);
  const defaultSquad = defaultOwner?.type === "squad" ? activeSquads.find((squad) => squad.id === defaultOwner.id) ?? null : null;
  const defaultAgent = defaultSquad
    ? activeAgents.find((agent) => agent.id === defaultSquad.leaderAgentId) ?? activeAgents[0] ?? null
    : activeAgents.find((agent) => agent.id === (defaultOwner?.id ?? props.defaultAgentId)) ?? activeAgents[0] ?? null;
  const defaultLabel = defaultSquad?.name ?? defaultAgent?.name ?? "Agent team";
  const defaultMark: AgentMarkSource | null = defaultSquad ?? defaultAgent ?? null;
  const activeRuns = props.tasks.filter((task) => ["running", "needs_permission", "needs_input", "checking"].includes(task.status)).length;
  const waitingRuns = props.tasks.filter((task) => task.status === "delivery_review").length;
  const reminders = buildReminders(props);
  const reminderIds = reminders.map((reminder) => reminder.id);
  const reminderIdKey = reminderIds.join("\n");
  const unseenCount = reminderIds.filter((id) => !seenReminderIds.includes(id)).length;

  useEffect(() => {
    const live = new Set(reminderIdKey === "" ? [] : reminderIdKey.split("\n"));
    const next = seenReminderIds.filter((id) => live.has(id));
    if (next.length === seenReminderIds.length) return;
    setSeenReminderIds(next);
    persistSeenReminderIds(next);
  }, [reminderIdKey, seenReminderIds]);

  const markCurrentRemindersSeen = () => {
    const live = new Set(reminderIds);
    const next = [...new Set([...seenReminderIds, ...reminderIds])].filter((id) => live.has(id));
    if (next.length === seenReminderIds.length && next.every((id, index) => id === seenReminderIds[index])) return;
    setSeenReminderIds(next);
    persistSeenReminderIds(next);
  };

  return (
    <>
      <aside className={`sidebar${props.collapsed ? " is-collapsed" : ""}`} aria-label="Workspace navigation">
      <div className="sidebar-inner">
        <div className="sidebar-titlebar" aria-hidden="true">
          <span className="sidebar-toggle-slot" />
        </div>

        <div className="sidebar-brand-row">
          <div className="brand">
            <img className="brand-logo" src={ctxLogoUrl} alt="" aria-hidden="true" />
            <span>CTX</span>
          </div>
          <div className="sidebar-brand-actions">
            <button className="icon-button" type="button" onClick={props.onOpenCommands} aria-label="Search actions">
              <Search size={15} />
            </button>
            <details className="reminders-control" ref={remindersRef} onToggle={(event) => { if (event.currentTarget.open) markCurrentRemindersSeen(); }}>
              <summary
                aria-label={unseenCount > 0 ? `Reminders, ${unseenCount} unseen` : reminders.length > 0 ? `Reminders, ${reminders.length} waiting` : "Reminders"}
                title={unseenCount > 0 ? `${unseenCount} new reminder${unseenCount === 1 ? "" : "s"}` : "Reminders"}
              >
                <Bell size={15} />
                {unseenCount > 0 ? <i aria-hidden="true" /> : null}
              </summary>
              <section className="reminders-panel" aria-label="Reminders">
                <header>
                  <strong>Reminders</strong>
                  <small>{reminders.length > 0 ? `${reminders.length} waiting` : "You're caught up"}</small>
                </header>
                {reminders.length > 0 ? (
                  <div className="reminders-list">
                    {reminders.map((reminder) => (
                      <button
                        key={reminder.id}
                        type="button"
                        onClick={() => { closeReminders(); reminder.action(); }}
                      >
                        <strong>{reminder.title}</strong>
                        <small>{reminder.detail}</small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="reminders-empty">Nothing needs you right now.</p>
                )}
              </section>
            </details>
          </div>
        </div>

        <nav className="sidebar-scroll">
          <button className="sidebar-action" type="button" onClick={props.onNewTask}>
            <SquarePen size={19} />
            <span>New task</span>
          </button>

          <div className="sidebar-section-heading">
            <span>Projects</span>
            <button className="icon-button compact" type="button" onClick={props.onOpenProject} aria-label="Open project">
              <Plus size={16} />
            </button>
          </div>

          <div className="project-list">
            {props.projects.map((project) => {
              const active = project.repoId === props.activeRepoId;
              const allProjectTasks = orderSidebarTasks(props.tasks.filter((task) => task.repoId === project.repoId));
              const selectedTaskIndex = allProjectTasks.findIndex((task) => task.id === props.selectedTaskId);
              const requestedVisibleCount = visibleTaskCounts[project.repoId] ?? SIDEBAR_TASK_PREVIEW_COUNT;
              const visibleTaskCount = selectedTaskIndex >= requestedVisibleCount
                ? selectedTaskIndex + 1
                : requestedVisibleCount;
              const projectTasks = allProjectTasks.slice(0, visibleTaskCount);
              const hiddenCount = allProjectTasks.length - projectTasks.length;
              return (
                <div className="project-group" key={project.repoId}>
                  <div className={`project-row${active && props.selectedTaskId === null ? " is-selected" : ""}`}>
                    <button className="project-row-main" type="button" onClick={() => props.onSelectProject(project.repoId)}>
                      {isInboxProject(project) ? <Inbox size={19} /> : <Folder size={19} />}
                      <span>{project.name}</span>
                      {project.ctxStatus === "needs_attention" ? <i className="project-attention" aria-label="ctx needs attention" /> : null}
                    </button>
                    <div className="project-row-actions">
                      {isInboxProject(project) ? null : (
                        <details
                          className="project-menu"
                          ref={openProjectMenu === project.repoId ? projectMenuRef : undefined}
                          open={openProjectMenu === project.repoId}
                          onToggle={(event) => {
                            if (event.currentTarget.open) setOpenProjectMenu(project.repoId);
                            else {
                              setOpenProjectMenu((current) => current === project.repoId ? null : current);
                            }
                          }}
                        >
                          <summary className="icon-button compact" aria-label={`More actions for ${project.name}`}>
                            <Ellipsis size={15} />
                          </summary>
                          <div className="project-menu-panel">
                            <div className="project-menu-group">
                              <PrimaryTaskMenuButton
                                project={project}
                                tasks={allProjectTasks}
                                onSelect={() => { setOpenProjectMenu(null); props.onNewPrimaryTask(project.repoId); }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenProjectMenu(null);
                                  setAcceptCheckProject(project);
                                }}
                              >
                                <ShieldCheck size={14} />
                                <span>Acceptance check{project.acceptCheck ? " · on" : ""}</span>
                              </button>
                            </div>
                            <div className="project-menu-separator" role="separator" />
                            <div className="project-menu-group">
                              <button className="is-destructive" type="button" onClick={() => { setOpenProjectMenu(null); props.onRemoveProject(project.repoId); }}>
                                <Trash2 size={14} />
                                <span>Remove from sidebar</span>
                              </button>
                            </div>
                          </div>
                        </details>
                      )}
                      <button
                        className="icon-button compact"
                        type="button"
                        onClick={() => props.onRevealProject(project.repoId)}
                        aria-label={`Open ${project.name} in Finder`}
                      >
                        <SquareArrowOutUpRight size={15} />
                      </button>
                    </div>
                  </div>
                  {active ? (
                    <div className="project-tasks">
                      {projectTasks.map((task) => (
                        <button
                          className={`task-link${props.selectedTaskId === task.id ? " is-selected" : ""}`}
                          key={task.id}
                          type="button"
                          aria-label={`${task.title}, ${taskStatusLabel(task.status)}${taskHandoffLabel(task) ? `, ${taskHandoffLabel(task)}` : ""}`}
                          title={`${taskStatusLabel(task.status)}${taskHandoffLabel(task) ? ` · ${taskHandoffLabel(task)}` : ""}`}
                          onClick={() => props.onSelectTask(task)}
                        >
                          <span title={task.title}>{task.title}</span>
                          {taskHandoffLabel(task) ? <small className="task-link-handoff">{taskHandoffLabel(task)}</small> : null}
                          <i className={`task-state state-${taskStatusTone(task.status)}`} aria-hidden="true" />
                        </button>
                      ))}
                      {hiddenCount > 0 ? (
                        <button
                          className="task-show-more"
                          type="button"
                          onClick={() => setVisibleTaskCounts((current) => ({
                            ...current,
                            [project.repoId]: nextSidebarTaskCount(current[project.repoId], allProjectTasks.length),
                          }))}
                        >
                          Show more
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {props.projects.length === 0 ? (
              <button className="project-row empty-project" type="button" onClick={props.onOpenProject}>
                <Folder size={19} />
                <span>Open a project</span>
              </button>
            ) : null}
          </div>
        </nav>

        <div className="sidebar-footer">
          <details className={`agent-dock runtime-${props.runtime.status}`} ref={agentDockRef}>
            <summary className={defaultMark ? "has-mark" : undefined}>
              {defaultMark ? <AgentAvatarMark agent={defaultMark} glyphSize={16} /> : null}
              <span className="runtime-copy">
                <strong>{defaultLabel}</strong>
                <small>{props.runtime.status === "blocked" ? "Runtime needs attention" : activeRuns || waitingRuns ? `${activeRuns} active · ${waitingRuns} waiting` : "Default for new tasks"}</small>
              </span>
              <ChevronDown size={16} />
            </summary>
            <div className="agent-dock-panel">
              {agentDockPane === "usage" ? (
                <UsagePanel
                  snapshot={props.usage}
                  loading={props.usageLoading}
                  experimentalEnabled={props.experimentalUsageEnabled}
                  onRefresh={props.onRefreshUsage}
                  onBack={() => setAgentDockPane("team")}
                  onToggleExperimental={props.onToggleExperimentalUsage}
                  onConnect={props.onConnectUsage}
                />
              ) : agentDockPane === "settings" ? (
                <section className="agent-settings-pane" aria-label="Settings">
                  <header className="agent-dock-subpage-heading">
                    <button
                      className="icon-button compact"
                      type="button"
                      aria-label="Back to Agent team"
                      title="Back to Agent team"
                      onClick={() => setAgentDockPane("team")}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span>
                      <strong>Settings</strong>
                      <small>About Ctx Desktop</small>
                    </span>
                  </header>
                  <div className="agent-about">
                    <img src={ctxLogoUrl} alt="" aria-hidden="true" />
                    <span>
                      <strong>Ctx Desktop</strong>
                      <small>Version {props.appVersion ?? "…"}</small>
                    </span>
                  </div>
                </section>
              ) : (
                <div className="agent-dock-team">
                  <div className="agent-dock-heading">
                    <strong>Agent team</strong>
                    <button className="agent-dock-manage" type="button" aria-label="Manage Agents" onClick={() => { closeAgentDock(); props.onManageAgents(); }}>Manage</button>
                  </div>
                  <label className="agent-default-select">
                    <span>Default for new tasks</span>
                    <span className="agent-default-select-control">
                      <select
                        aria-label="Default agent or squad"
                        disabled={activeAgents.length === 0}
                        value={defaultOwner ? `${defaultOwner.type}:${defaultOwner.id}` : defaultAgent ? `agent:${defaultAgent.id}` : ""}
                        onChange={(event) => {
                          const next = parseOwnerSelectValue(event.target.value);
                          if (!next) return;
                          if (props.onSetDefaultOwner) props.onSetDefaultOwner(next);
                          else if (next.type === "agent") props.onSetDefaultAgent(next.id);
                        }}
                      >
                        {activeAgents.length === 0 ? <option value="">No active agents</option> : (
                          <>
                            {activeAgents.map((agent) => <option key={agent.id} value={`agent:${agent.id}`}>{agent.name}</option>)}
                            {activeSquads.map((squad) => <option key={squad.id} value={`squad:${squad.id}`}>{squad.name} (squad)</option>)}
                          </>
                        )}
                      </select>
                      <ChevronDown size={14} aria-hidden="true" />
                    </span>
                  </label>
                  <div className="agent-dock-tools">
                    <button
                      className="agent-dock-tool"
                      type="button"
                      aria-label="View agent usage"
                      onClick={() => {
                        setAgentDockPane("usage");
                        props.onOpenUsage();
                      }}
                    >
                      <Gauge size={15} />
                      <span className="agent-dock-tool-copy"><strong>Usage</strong><small>{usageSummary(props.usage)}</small></span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                    <button
                      className="agent-dock-tool"
                      type="button"
                      aria-label="Open settings"
                      onClick={() => setAgentDockPane("settings")}
                    >
                      <Cog size={15} />
                      <span className="agent-dock-tool-copy"><strong>Settings</strong></span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="agent-dock-footer">
                    <button
                      className="agent-dock-runtime"
                      type="button"
                      onClick={() => { closeAgentDock(); props.onInspectRuntime(); }}
                      aria-label={`Check runtimes, ${runtimeSummary}`}
                    >
                      <span className="runtime-status-list">
                        {runtimes.length > 0 ? runtimes.map((runtime) => {
                          const status = props.runtime.status === "checking"
                            ? "Checking"
                            : runtime.compatible
                              ? "Ready"
                              : runtime.issue ?? "Unavailable";
                          return (
                            <span
                              className="runtime-status-dot"
                              key={runtime.id}
                              role="img"
                              aria-label={`${runtime.label}: ${status}`}
                              title={`${runtime.label}: ${status}`}
                            >
                              <span className={`runtime-dot ${props.runtime.status === "checking" ? "checking" : runtime.compatible ? "ready" : "blocked"}`} />
                            </span>
                          );
                        }) : (
                          <span className="runtime-status-dot" role="img" aria-label={runtimeSummary} title={runtimeSummary}>
                            <span className={`runtime-dot ${props.runtime.status === "checking" ? "checking" : "blocked"}`} />
                          </span>
                        )}
                      </span>
                      <span className="sr-only">Runtimes</span>
                    </button>
                    <span className="agent-dock-version" aria-label={`App version ${props.appVersion ?? "unavailable"}`}>
                      v{props.appVersion ?? "…"}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </details>
        </div>
        </div>
      </aside>
      <AcceptanceCheckDialog
        project={acceptCheckProject}
        onClose={() => setAcceptCheckProject(null)}
        onSave={props.onUpdateAcceptCheck}
      />
    </>
  );
}

function usageSummary(snapshot: UsageSnapshot | null): string {
  if (!snapshot) return "Check subscription limits";
  const ready = snapshot.providers.filter((provider) => provider.status === "ready").length;
  return ready > 0
    ? String(ready) + " provider" + (ready === 1 ? "" : "s") + " live"
    : "No providers connected";
}

function parseOwnerSelectValue(value: string): RosterOwner | null {
  const split = value.indexOf(":");
  if (split <= 0) return null;
  const type = value.slice(0, split);
  const id = value.slice(split + 1);
  if ((type !== "agent" && type !== "squad") || !id) return null;
  return { type, id };
}

function PrimaryTaskMenuButton(props: {
  project: SavedProject;
  tasks: TaskRecord[];
  onSelect(): void;
}): ReactElement {
  const label = "New task in project";
  const occupant = props.tasks.find((task) => taskOccupiesPrimaryCheckout(task));
  const reason = !props.project.hasCommit
    ? "Repository must have at least one commit."
    : props.project.ctxStatus === "needs_attention"
      ? props.project.ctxSummary || "Protected context needs review."
      : occupant
        ? `“${occupant.title}” is already using this checkout.`
        : null;
  return (
    <button type="button" disabled={reason !== null} title={reason ?? label} onClick={props.onSelect}>
      <Folder size={14} />
      <span>{label}</span>
    </button>
  );
}

function loadSeenReminderIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function persistSeenReminderIds(ids: string[]): void {
  window.localStorage.setItem(SEEN_REMINDERS_KEY, JSON.stringify(ids));
}
