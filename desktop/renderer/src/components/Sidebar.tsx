import type { ReactElement } from "react";
import { Bell, ChevronDown, Folder, Network, PanelLeft, Plus, Search, SquarePen } from "lucide-react";
import type { RuntimeInventory, SavedProject, TaskRecord } from "../../../shared/ipc.js";
import otterLogoUrl from "../assets/ctx-otter-logo.png";

interface SidebarProps {
  projects: SavedProject[];
  tasks: TaskRecord[];
  activeRepoId: string | null;
  selectedTaskId: string | null;
  projectView: "home" | "context";
  runtime: { status: "checking" | "ready" | "blocked"; inspection: RuntimeInventory | null };
  collapsed: boolean;
  onToggle(): void;
  onNewTask(): void;
  onOpenProject(): void;
  onSelectProject(repoId: string): void;
  onSelectTask(task: TaskRecord): void;
  onOpenContext(repoId: string): void;
  onOpenCommands(): void;
  onInspectRuntime(): void;
}

export function Sidebar(props: SidebarProps): ReactElement {
  const availableRuntimes = props.runtime.inspection?.runtimes.filter((runtime) => runtime.compatible) ?? [];

  return (
    <aside className={`sidebar${props.collapsed ? " is-collapsed" : ""}`} aria-label="Workspace navigation">
      <div className="sidebar-titlebar">
        <button className="icon-button sidebar-toggle" type="button" onClick={props.onToggle} aria-label="Hide sidebar">
          <PanelLeft size={19} />
        </button>
      </div>

      <div className="sidebar-brand-row">
        <button className="brand-button" type="button" onClick={props.onNewTask}>
          <img className="brand-logo" src={otterLogoUrl} alt="" aria-hidden="true" />
          <span>ctx</span>
          <ChevronDown size={16} />
        </button>
        <div className="sidebar-brand-actions">
          <button className="icon-button" type="button" onClick={props.onOpenCommands} aria-label="Search actions">
            <Search size={20} />
          </button>
          <button className="icon-button" type="button" onClick={props.onInspectRuntime} aria-label="Check agent runtimes">
            <Bell size={20} />
          </button>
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
            const projectTasks = props.tasks.filter((task) => task.repoId === project.repoId).slice(0, 6);
            return (
              <div className="project-group" key={project.repoId}>
                <button
                  className={`project-row${active && props.selectedTaskId === null && props.projectView === "home" ? " is-selected" : ""}`}
                  type="button"
                  onClick={() => props.onSelectProject(project.repoId)}
                >
                  <Folder size={19} />
                  <span>{project.name}</span>
                  {project.ctxStatus === "needs_attention" ? <i className="project-attention" aria-label="ctx needs attention" /> : null}
                </button>
                {active ? (
                  <div className="project-tasks">
                    <button
                      className={`task-link context-link${props.selectedTaskId === null && props.projectView === "context" ? " is-selected" : ""}`}
                      type="button"
                      onClick={() => props.onOpenContext(project.repoId)}
                    >
                      <Network size={14} />
                      <span>Context</span>
                      {project.ctxStatus === "needs_attention" ? <i className="task-state state-needs_attention" aria-hidden="true" /> : null}
                    </button>
                    {projectTasks.map((task) => (
                      <button
                        className={`task-link${props.selectedTaskId === task.id ? " is-selected" : ""}`}
                        key={task.id}
                        type="button"
                        onClick={() => props.onSelectTask(task)}
                      >
                        <span>{task.title}</span>
                        <i className={`task-state state-${task.status}`} aria-hidden="true" />
                      </button>
                    ))}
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
        <button className="runtime-row" type="button" onClick={props.onInspectRuntime}>
          <span className={`runtime-dot ${props.runtime.status}`} aria-hidden="true" />
          <span className="runtime-copy">
            <strong>Runtimes</strong>
            <small>{props.runtime.status === "checking" ? "Checking…" : availableRuntimes.length > 0 ? availableRuntimes.map((runtime) => runtime.label).join(" + ") : "Not found"}</small>
          </span>
          <ChevronDown size={16} />
        </button>
      </div>
    </aside>
  );
}
