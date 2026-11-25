import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent, ReactElement } from "react";
import QRCode from "qrcode";
import { Bell, ChevronDown, ChevronLeft, ChevronRight, Copy, Ellipsis, FileDiff, Folder, FolderGit2, FolderOpen, FolderPlus, Gauge, GitBranch, Inbox, LoaderCircle, Moon, Phone, Pin, Plus, Radio, RotateCcw, Search, Settings, ShieldCheck, SquareArrowOutUpRight, Trash2, Users, Waypoints } from "lucide-react";
import {
  isInboxProject,
  taskOccupiesPrimaryCheckout,
  type AgentDefinition,
  type AgentSquad,
  type AppSettings,
  type PhoneBridgeStatus,
  type UpdatePhoneBridgeInput,
  type RosterOwner,
  type RuntimeInventory,
  type SavedProject,
  type TaskRecord,
  type UsageProviderId,
  type UsageSnapshot,
} from "../../../shared/ipc.js";
import { SEEN_REMINDERS_KEY } from "../../../shared/reminders.js";
import ctxLogoUrl from "../assets/ctx-logo.png";
import ctxHorizontalLogoUrl from "../assets/ctx-horizontal-logo.png";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { buildReminders } from "../reminders.js";
import { nextSidebarTaskCount, orderSidebarTasks, SIDEBAR_TASK_PAGE_SIZE } from "../task-list.js";
import { moveProjectId, projectAttentionLabel, projectStatusSummary } from "../project-list.js";
import { taskStatusLabel, taskStatusTone } from "../task-status.js";
import { AcceptanceCheckDialog } from "./AcceptanceCheckDialog.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";
import { UsagePanel } from "./UsagePanel.js";
import { NotificationListItem } from "./Notification.js";
import { TaskContextMenu, type TaskContextMenuAnchor } from "./TaskContextMenu.js";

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
  appCommit: string | null;
  appSettings?: AppSettings | null;
  phoneBridge?: PhoneBridgeStatus | null;
  collapsed: boolean;
  onNewProject?(): void;
  onOpenProject(): void;
  onSelectProject(repoId: string): void;
  onRevealProject(repoId: string): void;
  onRemoveProject(repoId: string): void;
  /** Persist a manual sidebar order for the non-inbox projects. */
  onReorderProjects?(repoIds: string[]): void;
  onUpdateAcceptCheck(repoId: string, acceptCheck: string, acceptCheckTimeoutMs: number): void;
  onUpdateAppSettings?(settings: AppSettings): void;
  onUpdatePhoneBridge?(input: UpdatePhoneBridgeInput): void;
  onStartPhoneTunnel?(): void;
  onStopPhoneTunnel?(): void;
  onNewPrimaryTask(repoId: string): void;
  onSelectTask(task: TaskRecord): void;
  /** Toggle pinning a task to the top of its sidebar list. */
  onToggleTaskPin?(task: TaskRecord): void;
  /** Delete an unstarted todo task from the task context menu. */
  onDeleteTask?(task: TaskRecord): void;
  onOpenTaskSearch?(): void;
  onOpenCommands?(): void;
  onOpenContext(): void;
  onInspectRuntime(): void;
  onSetDefaultAgent(agentId: string): void;
  onSetDefaultOwner?(owner: RosterOwner): void;
  onManageAgents(): void;
  onManageWorktrees(): void;
  onOpenTaskFromNotice?(taskId: string): void;
  onOpenProjectContext?(repoId: string): void;
  onOpenProjectReview?(repoId: string): void;
  usage: UsageSnapshot | null;
  usageLoading: boolean;
  onOpenUsage(): void;
  onRefreshUsage(): void;
  onConnectUsage(providerId: UsageProviderId, secret: string): void;
  initialOpenProjectMenu?: string | null;
}

const SIDEBAR_TASK_PREVIEW_COUNT = SIDEBAR_TASK_PAGE_SIZE;

function taskHandoffLabel(task: TaskRecord): string | null {
  if (task.handedOffFromTaskId) return "Handoff in";
  if (task.handedOffToTaskId) return "Handoff out";
  return null;
}

export const Sidebar = memo(function Sidebar(props: SidebarProps): ReactElement {
  const agentDockRef = useRef<HTMLDetailsElement>(null);
  const remindersRef = useRef<HTMLDetailsElement>(null);
  const [visibleTaskCounts, setVisibleTaskCounts] = useState<Record<string, number>>({});
  const [openProjectMenu, setOpenProjectMenu] = useState<string | null>(props.initialOpenProjectMenu ?? null);
  const [taskMenu, setTaskMenu] = useState<TaskContextMenuAnchor | null>(null);
  const [openAddMenu, setOpenAddMenu] = useState(false);
  const [acceptCheckProject, setAcceptCheckProject] = useState<SavedProject | null>(null);
  const [dragProjectId, setDragProjectId] = useState<string | null>(null);
  const [projectDropTarget, setProjectDropTarget] = useState<{ repoId: string; position: "before" | "after" } | null>(null);
  const [agentDockPane, setAgentDockPane] = useState<"team" | "usage" | "settings">("team");
  const [seenReminderIds, setSeenReminderIds] = useState<string[]>(() => loadSeenReminderIds());
  const projectMenuRef = useRef<HTMLDetailsElement>(null);
  const addMenuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(agentDockRef, remindersRef, projectMenuRef);
  useDismissibleDetails(addMenuRef);
  const closeAgentDock = () => agentDockRef.current?.removeAttribute("open");
  const openAgentDock = () => agentDockRef.current?.setAttribute("open", "");
  const closeReminders = () => remindersRef.current?.removeAttribute("open");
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
    const taskIds = reminders.map((r) => r.id.startsWith("task:") ? r.id.slice("task:".length) : r.id);
    void window.ctxDesktop?.markRemindersSeen?.(taskIds).catch(() => undefined);
  };

  const markTaskReminderSeen = useCallback((taskId: string) => {
    const taskReminderId = `task:${taskId}`;
    setSeenReminderIds((current) => {
      if (current.includes(taskReminderId)) return current;
      const next = [...current, taskReminderId];
      persistSeenReminderIds(next);
      return next;
    });
    void window.ctxDesktop?.markRemindersSeen?.([taskId]).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!props.selectedTaskId) return;
    const taskReminderId = `task:${props.selectedTaskId}`;
    if (!reminderIds.includes(taskReminderId) || seenReminderIds.includes(taskReminderId)) return;
    markTaskReminderSeen(props.selectedTaskId);
  }, [props.selectedTaskId, reminderIds, seenReminderIds, markTaskReminderSeen]);

  const projectsReorderable = typeof props.onReorderProjects === "function";
  const taskMenuTask = taskMenu ? props.tasks.find((task) => task.id === taskMenu.taskId) ?? null : null;

  const handleProjectDragOver = (event: DragEvent<HTMLElement>, project: SavedProject) => {
    if (!dragProjectId || dragProjectId === project.repoId || isInboxProject(project)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const row = event.currentTarget.querySelector(".project-row");
    const rect = (row ?? event.currentTarget).getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    setProjectDropTarget((current) =>
      current?.repoId === project.repoId && current.position === position ? current : { repoId: project.repoId, position });
  };

  const handleProjectDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const dragId = dragProjectId;
    const target = projectDropTarget;
    setDragProjectId(null);
    setProjectDropTarget(null);
    if (!dragId || !target || !props.onReorderProjects) return;
    const ids = props.projects.filter((project) => !isInboxProject(project)).map((project) => project.repoId);
    const next = moveProjectId(ids, dragId, target.repoId, target.position);
    if (next) props.onReorderProjects(next);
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
            <img className="brand-logo" src={ctxHorizontalLogoUrl} alt="Ctx" />
          </div>
          <div className="sidebar-brand-actions">
            <button
              className="icon-button"
              type="button"
              onClick={props.onOpenTaskSearch ?? props.onOpenCommands}
              aria-label="Search tasks"
              title="Search tasks (Cmd+K)"
            >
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
                      <NotificationListItem
                        key={reminder.id}
                        title={reminder.title}
                        detail={reminder.detail}
                        tone={reminder.tone}
                        onClick={() => {
                          closeReminders();
                          const destination = reminder.destination;
                          if (destination.kind === "runtime") {
                            openAgentDock();
                            props.onInspectRuntime();
                          } else if (destination.kind === "context") {
                            if (props.onOpenProjectContext) {
                              props.onOpenProjectContext(destination.repoId);
                            } else {
                              props.onSelectProject(destination.repoId);
                              props.onOpenContext();
                            }
                          } else if (destination.kind === "task") {
                            if (props.onOpenTaskFromNotice) {
                              props.onOpenTaskFromNotice(destination.taskId);
                            } else {
                              const task = props.tasks.find((candidate) => candidate.id === destination.taskId);
                              if (task) props.onSelectTask(task);
                            }
                          }
                        }}
                      />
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
          <div className="sidebar-section-heading">
            <span>Projects</span>
            {props.onNewProject ? (
              <details
                className="project-menu project-add-menu"
                ref={addMenuRef}
                open={openAddMenu}
                onToggle={(event) => setOpenAddMenu(event.currentTarget.open)}
              >
                <summary className="icon-button compact" aria-label="Add project">
                  <Plus size={15} />
                </summary>
                <div className="menu-panel project-add-menu-panel">
                  <button
                    className="menu-item project-menu-tool"
                    type="button"
                    onClick={() => {
                      setOpenAddMenu(false);
                      props.onNewProject?.();
                    }}
                  >
                    <FolderPlus size={16} aria-hidden="true" />
                    <span>New project…</span>
                  </button>
                  <button
                    className="menu-item project-menu-tool"
                    type="button"
                    onClick={() => {
                      setOpenAddMenu(false);
                      props.onOpenProject();
                    }}
                  >
                    <FolderOpen size={16} aria-hidden="true" />
                    <span>Open existing project…</span>
                  </button>
                </div>
              </details>
            ) : (
              <button className="icon-button compact" type="button" onClick={props.onOpenProject} aria-label="Open project">
                <Plus size={15} />
              </button>
            )}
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
              const projectDraggable = projectsReorderable && !isInboxProject(project);
              const statusInfo = projectStatusSummary(project, allProjectTasks);
              return (
                <div
                  className={`project-group${dragProjectId === project.repoId ? " is-drag-source" : ""}${projectDropTarget?.repoId === project.repoId ? ` is-drop-${projectDropTarget.position}` : ""}`}
                  key={project.repoId}
                  onDragOver={(event) => handleProjectDragOver(event, project)}
                  onDrop={handleProjectDrop}
                >
                  <div
                    className={`project-row${active && props.selectedTaskId === null ? " is-selected" : ""}`}
                    draggable={projectDraggable}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", project.repoId);
                      setDragProjectId(project.repoId);
                    }}
                    onDragEnd={() => {
                      setDragProjectId(null);
                      setProjectDropTarget(null);
                    }}
                  >
                    <button className="project-row-main" type="button" onClick={() => props.onSelectProject(project.repoId)}>
                      {isInboxProject(project) ? <Inbox size={16} /> : <Folder size={16} />}
                      <span>{project.name}</span>
                      {statusInfo ? (
                        <i
                          className={`project-status state-${statusInfo.tone}${statusInfo.tone === "attention" ? " project-attention" : ""}`}
                          aria-label={statusInfo.label}
                          title={statusInfo.label}
                        />
                      ) : null}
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
                          <div className="menu-panel project-menu-panel">
                            <div className="project-menu-group">
                              <PrimaryTaskMenuButton
                                project={project}
                                tasks={allProjectTasks}
                                onSelect={() => { setOpenProjectMenu(null); props.onNewPrimaryTask(project.repoId); }}
                              />
                              <button
                                className="menu-item project-menu-tool"
                                type="button"
                                onClick={() => {
                                  setOpenProjectMenu(null);
                                  if (props.onOpenProjectReview) {
                                    props.onOpenProjectReview(project.repoId);
                                  } else {
                                    props.onSelectProject(project.repoId);
                                  }
                                }}
                                aria-label={`Review changes for ${project.name}`}
                              >
                                <FileDiff size={16} aria-hidden="true" />
                                <span>Review changes</span>
                              </button>
                              <button
                                className="menu-item project-menu-tool"
                                type="button"
                                onClick={() => {
                                  setOpenProjectMenu(null);
                                  if (props.onOpenProjectContext) {
                                    props.onOpenProjectContext(project.repoId);
                                  } else {
                                    props.onSelectProject(project.repoId);
                                    props.onOpenContext();
                                  }
                                }}
                                aria-label={`Open context for ${project.name}`}
                              >
                                <Waypoints size={16} aria-hidden="true" />
                                <span>Context</span>
                              </button>
                              <button
                                className="menu-item project-menu-tool"
                                type="button"
                                onClick={() => {
                                  setOpenProjectMenu(null);
                                  setAcceptCheckProject(project);
                                }}
                              >
                                <ShieldCheck size={16} aria-hidden="true" />
                                <span>Acceptance check</span>
                                {project.acceptCheck ? (
                                  <span
                                    className="status-dot is-ready project-menu-status"
                                    aria-label="Acceptance check active"
                                    title="Acceptance check active"
                                  />
                                ) : null}
                              </button>
                            </div>
                            <div className="menu-separator" role="separator" />
                            <div className="project-menu-group">
                              <button className="menu-item project-menu-tool is-destructive" type="button" onClick={() => { setOpenProjectMenu(null); props.onRemoveProject(project.repoId); }}>
                                <Trash2 size={16} aria-hidden="true" />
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
                          aria-label={`${task.title}, ${taskStatusLabel(task.status)}${task.pinnedAt ? ", Pinned" : ""}${taskHandoffLabel(task) ? `, ${taskHandoffLabel(task)}` : ""}`}
                          title={`${taskStatusLabel(task.status)}${task.pinnedAt ? " · Pinned" : ""}${taskHandoffLabel(task) ? ` · ${taskHandoffLabel(task)}` : ""}`}
                          onClick={() => {
                            markTaskReminderSeen(task.id);
                            props.onSelectTask(task);
                          }}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            setTaskMenu({ taskId: task.id, x: event.clientX, y: event.clientY });
                          }}
                        >
                          {task.label ? (
                            <span className="task-link-main">
                              <span className="chip task-label-chip">{task.label}</span>
                              <span title={task.title}>{task.title}</span>
                            </span>
                          ) : (
                            <span title={task.title}>{task.title}</span>
                          )}
                          {taskHandoffLabel(task) ? <small className="task-link-handoff">{taskHandoffLabel(task)}</small> : null}
                          {task.pinnedAt ? <Pin className="task-link-pin" size={11} aria-hidden="true" /> : null}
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
              <div className="sidebar-empty-project-actions">
                {props.onNewProject ? (
                  <button className="project-row empty-project" type="button" onClick={props.onNewProject}>
                    <FolderPlus size={16} />
                    <span>New project</span>
                  </button>
                ) : null}
                <button className="project-row empty-project" type="button" onClick={props.onOpenProject}>
                  <Folder size={16} />
                  <span>Open a project</span>
                </button>
              </div>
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
            <div className={"menu-panel agent-dock-panel" + (agentDockPane === "usage" ? " is-usage" : "")}>
              {agentDockPane === "usage" ? (
                <UsagePanel
                  snapshot={props.usage}
                  loading={props.usageLoading}
                  onRefresh={props.onRefreshUsage}
                  onBack={() => setAgentDockPane("team")}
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
                      <ChevronLeft size={16} />
                    </button>
                    <span>
                      <strong>Settings</strong>
                    </span>
                  </header>
                  <div className="agent-about">
                    <img src={ctxLogoUrl} alt="" aria-hidden="true" />
                    <span>
                      <strong>Ctx Desktop</strong>
                      <small className="agent-version-line">
                        Version {props.appVersion ?? "…"}
                        {props.appCommit ? <> · <span className="agent-version-commit">{props.appCommit}</span></> : null}
                      </small>
                    </span>
                  </div>
                  <div className="agent-settings-list">
                    {props.appSettings && props.onUpdateAppSettings ? (
                      <button
                        className="menu-item agent-dock-tool"
                        type="button"
                        role="switch"
                        aria-checked={props.appSettings.theme === "dark"}
                        aria-label="Dark theme"
                        title="Dark theme"
                        onClick={() => {
                          const appSettings = props.appSettings;
                          if (!appSettings) return;
                          props.onUpdateAppSettings?.({ ...appSettings, theme: appSettings.theme === "dark" ? "light" : "dark" });
                        }}
                      >
                        <Moon size={16} aria-hidden="true" />
                        <span>Dark theme</span>
                        <span className={`settings-switch${props.appSettings.theme === "dark" ? " is-on" : ""}`} aria-hidden="true">
                          <span />
                        </span>
                      </button>
                    ) : null}
                    {props.phoneBridge && props.onUpdatePhoneBridge ? (
                      <PhoneBridgeSettings
                        status={props.phoneBridge}
                        repoId={props.activeRepoId}
                        onUpdate={props.onUpdatePhoneBridge}
                        {...(props.onStartPhoneTunnel ? { onStartTunnel: props.onStartPhoneTunnel } : {})}
                        {...(props.onStopPhoneTunnel ? { onStopTunnel: props.onStopPhoneTunnel } : {})}
                      />
                    ) : null}
                    <button
                      className="menu-item agent-dock-tool"
                      type="button"
                      onClick={() => {
                        closeAgentDock();
                        props.onManageWorktrees();
                      }}
                      aria-label="Manage worktrees"
                      title="Manage worktrees"
                    >
                      <FolderGit2 size={16} aria-hidden="true" />
                      <span>Manage worktrees</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                </section>
              ) : (
                <div className="agent-dock-team">
                  <div className="agent-dock-tools">
                    <button
                      className="menu-item agent-dock-tool"
                      type="button"
                      aria-label="Manage Agents"
                      onClick={() => { closeAgentDock(); props.onManageAgents(); }}
                    >
                      <Users size={16} aria-hidden="true" />
                      <span>Agents</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                    <button
                      className="menu-item agent-dock-tool"
                      type="button"
                      aria-label="View agent usage"
                      onClick={() => {
                        setAgentDockPane("usage");
                        props.onOpenUsage();
                      }}
                    >
                      <Gauge size={16} aria-hidden="true" />
                      <span>Usage</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                    <button
                      className="menu-item agent-dock-tool"
                      type="button"
                      aria-label="Open settings"
                      onClick={() => setAgentDockPane("settings")}
                    >
                      <Settings size={16} aria-hidden="true" />
                      <span>Settings</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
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
      {taskMenu && taskMenuTask ? (
        <TaskContextMenu
          task={taskMenuTask}
          x={taskMenu.x}
          y={taskMenu.y}
          onClose={() => setTaskMenu(null)}
          {...(props.onToggleTaskPin ? { onTogglePin: props.onToggleTaskPin } : {})}
          {...(props.onDeleteTask ? { onDelete: props.onDeleteTask } : {})}
        />
      ) : null}
    </>
  );
});

function PhoneBridgeSettings(props: {
  status: PhoneBridgeStatus;
  repoId: string | null;
  onUpdate(input: UpdatePhoneBridgeInput): void;
  onStartTunnel?(): void;
  onStopTunnel?(): void;
}): ReactElement {
  const [port, setPort] = useState(String(props.status.port));
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [qrAddress, setQrAddress] = useState("");
  const publicUrl = phoneInstallUrl(props.status.tunnel.publicUrl, props.repoId);
  const addresses = [
    ...(publicUrl ? [{ url: publicUrl, label: "Remote · HTTPS" }] : []),
    ...props.status.lanUrls.map((url) => ({ url: phoneInstallUrl(url, props.repoId)!, label: `Same Wi-Fi · ${new URL(url).hostname}` })),
  ];
  const installUrl = addresses.find(({ url }) => url === qrAddress)?.url ?? addresses[0]?.url ?? null;
  const isLan = Boolean(installUrl && new URL(installUrl).protocol === "http:");
  useEffect(() => setPort(String(props.status.port)), [props.status.port]);
  useEffect(() => {
    let active = true;
    setQrCode(null);
    if (!installUrl) { setQrCode(null); return () => { active = false; }; }
    void QRCode.toDataURL(installUrl, { width: 176, margin: 1, errorCorrectionLevel: "M" })
      .then((value) => { if (active) setQrCode(value); })
      .catch(() => { if (active) setQrCode(null); });
    return () => { active = false; };
  }, [installUrl]);
  const commitPort = () => {
    const next = Number(port);
    if (Number.isInteger(next) && next !== props.status.port) props.onUpdate({ port: next });
  };
  return (
    <section className="phone-settings" aria-label="Manager phone line">
      <button
        className="menu-item agent-dock-tool"
        type="button"
        role="switch"
        aria-checked={props.status.enabled}
        onClick={() => props.onUpdate({ enabled: !props.status.enabled })}
      >
        <Phone size={16} aria-hidden="true" />
        <span>Phone Call line</span>
        <span className={`settings-switch${props.status.enabled ? " is-on" : ""}`} aria-hidden="true"><span /></span>
      </button>
      {props.status.enabled ? (
        <div className="phone-settings-details">
          <label><span>Port</span><input value={port} inputMode="numeric" onChange={(event) => setPort(event.target.value)} onBlur={commitPort} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
          <div className="phone-setting-value"><span>This Mac</span><code>{props.status.localUrl}</code><button className="icon-button compact" type="button" aria-label="Copy phone line address" title="Copy address" onClick={() => void navigator.clipboard.writeText(props.status.localUrl)}><Copy size={14} /></button></div>
          <div className="phone-setting-value"><span>PIN</span><code className="phone-pin">{props.status.pin}</code><button className="icon-button compact" type="button" aria-label="Reset phone line PIN" title="Reset PIN" onClick={() => props.onUpdate({ resetPin: true })}><RotateCcw size={14} /></button></div>
          <small className={props.status.error ? "phone-setting-error" : undefined}>{props.status.error ?? (props.status.activeCall ? "Call in progress" : "Ready for a secure connection")}</small>
          <div className="phone-tunnel-divider" />
          {props.status.lanUrls.map((url) => (
            <div className="phone-setting-value phone-lan-address" key={url}><span>LAN</span><code>{url}</code><button className="icon-button compact" type="button" aria-label={`Copy LAN phone address ${url}`} title="Copy LAN address" onClick={() => void navigator.clipboard.writeText(phoneInstallUrl(url, props.repoId)!)}><Copy size={14} /></button></div>
          ))}
          <small>{props.status.lanUrls.length ? "Use the same local network. HTTP opens the page, but microphone access requires trusted HTTPS." : "No local network address found. Connect this Mac to Wi-Fi or Ethernet."}</small>
          {addresses.length ? (
            <label><span>QR code</span><select aria-label="Phone QR connection" value={installUrl ?? ""} onChange={(event) => setQrAddress(event.target.value)}>{addresses.map(({ url, label }) => <option value={url} key={url}>{label}</option>)}</select></label>
          ) : null}
          {installUrl && qrCode ? (
            <div className="phone-install">
              <img src={qrCode} alt="QR code for the Manager phone line" />
              <strong>{isLan ? "Scan on the same Wi-Fi" : "Scan to install"}</strong>
              <span>{isLan ? "Open the local page in Safari or Chrome and enter the PIN. Voice calls require HTTPS." : "Open in Safari or Chrome, enter the PIN, then add Manager to the Home Screen."}</span>
            </div>
          ) : null}
          {publicUrl ? (
            <div className="phone-setting-value"><span>Public</span><code>{publicUrl}</code><button className="icon-button compact" type="button" aria-label="Copy public phone address" title="Copy public address" onClick={() => void navigator.clipboard.writeText(publicUrl)}><Copy size={14} /></button></div>
          ) : null}
          {props.status.tunnel.state === "unavailable" ? (
            <div className="phone-install-help">
              <span>Install Cloudflare Tunnel first</span>
              <code>{props.status.tunnel.installCommand}</code>
              <button className="button-secondary compact" type="button" onClick={() => void navigator.clipboard.writeText(props.status.tunnel.installCommand)}><Copy size={14} /> Copy install info</button>
            </div>
          ) : null}
          <button
            className="button-secondary phone-tunnel-action"
            type="button"
            disabled={props.status.tunnel.state === "starting"}
            onClick={props.status.tunnel.state === "running" ? props.onStopTunnel : props.onStartTunnel}
          >
            {props.status.tunnel.state === "starting" ? <LoaderCircle className="spin" size={15} /> : <Radio size={15} />}
            {phoneTunnelActionLabel(props.status.tunnel.state)}
          </button>
          <small className={props.status.tunnel.state === "failed" ? "phone-setting-error" : undefined}>{props.status.tunnel.detail}</small>
          {props.status.tunnel.state === "running" ? <small>Quick Tunnel is temporary. Its address changes after restart.</small> : null}
        </div>
      ) : null}
    </section>
  );
}

function phoneInstallUrl(publicUrl: string | null, repoId: string | null): string | null {
  if (!publicUrl) return null;
  try {
    const url = new URL(publicUrl);
    if (repoId) url.searchParams.set("repoId", repoId);
    return url.toString();
  } catch { return null; }
}

function phoneTunnelActionLabel(state: PhoneBridgeStatus["tunnel"]["state"]): string {
  if (state === "running") return "Stop remote access";
  if (state === "starting") return "Creating secure address…";
  if (state === "unavailable") return "Check again and connect";
  if (state === "failed") return "Try again";
  return "Create secure phone address";
}

function PrimaryTaskMenuButton(props: {
  project: SavedProject;
  tasks: TaskRecord[];
  onSelect(): void;
}): ReactElement {
  const label = "New task from default branch";
  const occupant = props.tasks.find((task) => taskOccupiesPrimaryCheckout(task));
  const reason = !props.project.hasCommit
    ? "Repository must have at least one commit."
    : props.project.ctxStatus === "needs_attention"
      ? props.project.ctxSummary || "Protected context needs review."
      : occupant
        ? `“${occupant.title}” is already using this checkout.`
        : null;
  return (
    <button className="menu-item project-menu-tool" type="button" disabled={reason !== null} title={reason ?? label} onClick={props.onSelect}>
      <GitBranch size={16} aria-hidden="true" />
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
