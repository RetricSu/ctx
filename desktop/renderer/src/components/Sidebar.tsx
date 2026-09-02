import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Activity, Bell, Check, ChevronDown, ChevronRight, Ellipsis, Folder, Gauge, Inbox, Network, PanelLeft, Plus, Search, ShieldCheck, SquareArrowOutUpRight, SquarePen, Trash2 } from "lucide-react";
import {
  isInboxProject,
  taskOccupiesPrimaryCheckout,
  type AgentDefinition,
  type RuntimeInventory,
  type SavedProject,
  type TaskRecord,
  type UsageProviderId,
  type UsageSnapshot,
} from "../../../shared/ipc.js";
import ctxLogoUrl from "../assets/ctx-logo.png";
import { agentGlyph, agentTileStyle } from "./agent-glyphs.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { UsagePanel } from "./UsagePanel.js";

interface SidebarProps {
  projects: SavedProject[];
  tasks: TaskRecord[];
  activeRepoId: string | null;
  selectedTaskId: string | null;
  runtime: { status: "checking" | "ready" | "blocked"; inspection: RuntimeInventory | null };
  agents: AgentDefinition[];
  defaultAgentId: string | null;
  collapsed: boolean;
  onToggle(): void;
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
  onStartWithAgent(agentId: string): void;
  onSetDefaultAgent(agentId: string): void;
  onManageAgents(): void;
  onManageWorkflows(): void;
  usage: UsageSnapshot | null;
  usageLoading: boolean;
  experimentalUsageEnabled: boolean;
  onOpenUsage(): void;
  onRefreshUsage(): void;
  onToggleExperimentalUsage(): void;
  onConnectUsage(providerId: UsageProviderId, secret: string): void;
}

const SIDEBAR_TASK_PREVIEW_COUNT = 6;
const SEEN_REMINDERS_KEY = "ctx-desktop:seen-reminders";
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

function waitingTaskLabel(status: TaskRecord["status"]): string {
  if (status === "needs_permission") return "Waiting for permission";
  if (status === "needs_input") return "Waiting for an answer";
  if (status === "delivery_review") return "Ready for delivery review";
  if (status === "needs_attention") return "Needs attention";
  return status;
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
      detail: [waitingTaskLabel(task.status), project?.name, task.issue].filter(Boolean).join(" · "),
      action: () => props.onSelectTask(task),
    });
  }
  return reminders;
}

export function Sidebar(props: SidebarProps): ReactElement {
  const agentDockRef = useRef<HTMLDetailsElement>(null);
  const remindersRef = useRef<HTMLDetailsElement>(null);
  const [expandedTaskLists, setExpandedTaskLists] = useState<string[]>([]);
  const [openProjectMenu, setOpenProjectMenu] = useState<string | null>(null);
  const [editingAcceptCheck, setEditingAcceptCheck] = useState<string | null>(null);
  const [acceptCheckDraft, setAcceptCheckDraft] = useState("");
  const [acceptCheckTimeoutSeconds, setAcceptCheckTimeoutSeconds] = useState("120");
  const [agentDockPane, setAgentDockPane] = useState<"team" | "usage">("team");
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
  const defaultAgent = props.agents.find((agent) => agent.id === props.defaultAgentId) ?? activeAgents[0] ?? null;
  const DefaultAgentGlyph = agentGlyph(defaultAgent?.icon);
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
    <aside className={`sidebar${props.collapsed ? " is-collapsed" : ""}`} aria-label="Workspace navigation">
      <div className="sidebar-inner">
        <div className="sidebar-titlebar">
          <button className="icon-button sidebar-toggle" type="button" onClick={props.onToggle} aria-label="Hide sidebar">
            <PanelLeft size={16} />
          </button>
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
              const allProjectTasks = props.tasks.filter((task) => task.repoId === project.repoId);
              const expanded = expandedTaskLists.includes(project.repoId)
                || allProjectTasks.slice(SIDEBAR_TASK_PREVIEW_COUNT).some((task) => task.id === props.selectedTaskId);
              const projectTasks = expanded ? allProjectTasks : allProjectTasks.slice(0, SIDEBAR_TASK_PREVIEW_COUNT);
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
                              setEditingAcceptCheck((current) => current === project.repoId ? null : current);
                            }
                          }}
                        >
                          <summary className="icon-button compact" aria-label={`More actions for ${project.name}`}>
                            <Ellipsis size={15} />
                          </summary>
                          <div className="project-menu-panel">
                            {editingAcceptCheck === project.repoId ? (
                              <form
                                className="accept-check-form"
                                aria-label={`Acceptance check for ${project.name}`}
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  props.onUpdateAcceptCheck(project.repoId, acceptCheckDraft, Number(acceptCheckTimeoutSeconds) * 1_000);
                                  setEditingAcceptCheck(null);
                                  setOpenProjectMenu(null);
                                }}
                              >
                                <small>Acceptance check</small>
                                <textarea
                                  rows={3}
                                  maxLength={2000}
                                  autoFocus
                                  placeholder={"e.g. cargo fmt --check && cargo clippy"}
                                  value={acceptCheckDraft}
                                  onChange={(event) => setAcceptCheckDraft(event.target.value)}
                                />
                                <label className="accept-check-timeout">
                                  <span>Timeout</span>
                                  <input
                                    type="number"
                                    min="1"
                                    max="86400"
                                    step="1"
                                    required
                                    value={acceptCheckTimeoutSeconds}
                                    onChange={(event) => setAcceptCheckTimeoutSeconds(event.target.value)}
                                  />
                                  <span>seconds</span>
                                </label>
                                <small className="accept-check-hint">Runs in the task worktree when you accept delivery, with <code>CTX_WORKTREE</code> and <code>CTX_BRANCH</code>. A non-zero exit or timeout fails Accept; leave the command empty to disable.</small>
                                <div className="accept-check-actions">
                                  <button className="button-primary" type="submit">Save</button>
                                  <button className="button-quiet" type="button" onClick={() => setEditingAcceptCheck(null)}>Cancel</button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <PrimaryTaskMenuButton
                                  project={project}
                                  tasks={allProjectTasks}
                                  onSelect={() => { setOpenProjectMenu(null); props.onNewPrimaryTask(project.repoId); }}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAcceptCheckDraft(project.acceptCheck);
                                    setAcceptCheckTimeoutSeconds(String(project.acceptCheckTimeoutMs / 1_000));
                                    setEditingAcceptCheck(project.repoId);
                                  }}
                                >
                                  <ShieldCheck size={14} />
                                  <span>Acceptance check{project.acceptCheck ? " · on" : ""}</span>
                                </button>
                                <div className="project-menu-separator" />
                                <button type="button" onClick={() => { setOpenProjectMenu(null); props.onRemoveProject(project.repoId); }}>
                                  <Trash2 size={14} />
                                  <span>Remove from sidebar</span>
                                </button>
                              </>
                            )}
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
                          onClick={() => props.onSelectTask(task)}
                        >
                          <span title={task.title}>{task.title}</span>
                          <i className={`task-state state-${task.status}`} aria-hidden="true" />
                        </button>
                      ))}
                      {hiddenCount > 0 ? (
                        <button
                          className="task-show-more"
                          type="button"
                          onClick={() => setExpandedTaskLists((current) => current.includes(project.repoId) ? current : [...current, project.repoId])}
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
            <summary>
              <span className="agent-dock-avatar" style={defaultAgent ? agentTileStyle(defaultAgent.color) : undefined}><DefaultAgentGlyph size={15} /></span>
              <span className="runtime-copy">
                <strong>{defaultAgent?.name ?? "Agent team"}</strong>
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
              ) : (
                <>
              <div className="agent-dock-heading">
                <strong>Agent team</strong>
                <button className="agent-dock-manage" type="button" aria-label="Manage Agents" onClick={() => { closeAgentDock(); props.onManageAgents(); }}>Manage</button>
              </div>
              <div className="agent-dock-roster">
                {activeAgents.map((agent) => {
                  const AgentGlyph = agentGlyph(agent.icon);
                  return (
                  <div className="agent-dock-entry" key={agent.id}>
                    <button type="button" onClick={() => { closeAgentDock(); props.onStartWithAgent(agent.id); }} title={`Start a new task with ${agent.name}`}>
                      <i style={agentTileStyle(agent.color)}><AgentGlyph size={14} /></i>
                      <span><strong>{agent.name}</strong><small>{agent.workspaceMode === "read_only" ? "Read only" : "Read/write"}</small></span>
                    </button>
                    <button
                      className={`agent-default-action${agent.id === props.defaultAgentId ? " is-default" : ""}`}
                      type="button"
                      aria-label={agent.id === props.defaultAgentId ? `${agent.name} is the default Agent` : `Make ${agent.name} the default Agent`}
                      aria-pressed={agent.id === props.defaultAgentId}
                      onClick={() => props.onSetDefaultAgent(agent.id)}
                    >
                      {agent.id === props.defaultAgentId ? <><Check size={12} /> Default</> : "Set default"}
                    </button>
                  </div>
                  );
                })}
              </div>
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
                  <span className="agent-dock-tool-icon is-primary"><Gauge size={15} /></span>
                  <span className="agent-dock-tool-copy"><strong>Usage</strong><small>{usageSummary(props.usage)}</small></span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
                <button
                  className="agent-dock-tool"
                  type="button"
                  onClick={() => { closeAgentDock(); props.onInspectRuntime(); }}
                  aria-label={`Check runtimes, ${runtimeSummary}`}
                >
                  <span className="agent-dock-tool-icon"><Activity size={15} /></span>
                  <span className="agent-dock-tool-copy">
                    <strong>Runtimes</strong>
                    <span className="runtime-status-line">
                      <span className="runtime-status-list" aria-hidden="true">
                        {runtimes.length > 0 ? runtimes.map((runtime) => (
                          <span
                            className="runtime-status-dot"
                            key={runtime.id}
                            title={`${runtime.label}: ${props.runtime.status === "checking" ? "Checking" : runtime.compatible ? "Ready" : runtime.issue ?? "Unavailable"}`}
                          >
                            <span className={`runtime-dot ${props.runtime.status === "checking" ? "checking" : runtime.compatible ? "ready" : "blocked"}`} />
                          </span>
                        )) : (
                          <span className="runtime-status-dot" title={runtimeSummary}>
                            <span className={`runtime-dot ${props.runtime.status === "checking" ? "checking" : "blocked"}`} />
                          </span>
                        )}
                      </span>
                      <small>{runtimeSummary}</small>
                    </span>
                  </span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
                <button className="agent-dock-tool" type="button" aria-label="Manage playbooks" onClick={() => { closeAgentDock(); props.onManageWorkflows(); }}>
                  <span className="agent-dock-tool-icon"><Network size={15} /></span>
                  <span className="agent-dock-tool-copy"><strong>Playbooks</strong><small>Protected workflows</small></span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
                </>
              )}
            </div>
          </details>
        </div>
      </div>
    </aside>
  );
}

function usageSummary(snapshot: UsageSnapshot | null): string {
  if (!snapshot) return "Check subscription limits";
  const ready = snapshot.providers.filter((provider) => provider.status === "ready").length;
  return ready > 0
    ? String(ready) + " provider" + (ready === 1 ? "" : "s") + " live"
    : "No providers connected";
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
