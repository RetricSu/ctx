import type { ReactElement } from "react";
import type { RuntimeInspection, SavedProject, TaskRecord } from "../../../shared/ipc.js";
import {
  BellIcon,
  ChevronDownIcon,
  EditIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  SidebarIcon,
} from "./Icons.js";

interface SidebarProps {
  projects: SavedProject[];
  tasks: TaskRecord[];
  activeRepoId: string | null;
  selectedTaskId: string | null;
  runtime: { status: "checking" | "ready" | "blocked"; inspection: RuntimeInspection | null };
  collapsed: boolean;
  onToggle(): void;
  onNewTask(): void;
  onOpenProject(): void;
  onSelectProject(repoId: string): void;
  onSelectTask(task: TaskRecord): void;
  onOpenCommands(): void;
  onInspectRuntime(): void;
}

export function Sidebar(props: SidebarProps): ReactElement {
  const inspection = props.runtime.inspection;

  return (
    <aside className={`sidebar${props.collapsed ? " is-collapsed" : ""}`} aria-label="Workspace navigation">
      <div className="sidebar-titlebar">
        <button className="icon-button sidebar-toggle" type="button" onClick={props.onToggle} aria-label="Hide sidebar">
          <SidebarIcon size={19} />
        </button>
      </div>

      <div className="sidebar-brand-row">
        <button className="brand-button" type="button" onClick={props.onNewTask}>
          <span>ctx</span>
          <ChevronDownIcon size={16} />
        </button>
        <div className="sidebar-brand-actions">
          <button className="icon-button" type="button" onClick={props.onOpenCommands} aria-label="Search actions">
            <SearchIcon size={20} />
          </button>
          <button className="icon-button" type="button" onClick={props.onInspectRuntime} aria-label="Check OpenCode runtime">
            <BellIcon size={20} />
          </button>
        </div>
      </div>

      <nav className="sidebar-scroll">
        <button className="sidebar-action" type="button" onClick={props.onNewTask}>
          <EditIcon size={19} />
          <span>New task</span>
        </button>

        <div className="sidebar-section-heading">
          <span>Projects</span>
          <button className="icon-button compact" type="button" onClick={props.onOpenProject} aria-label="Open project">
            <PlusIcon size={16} />
          </button>
        </div>

        <div className="project-list">
          {props.projects.map((project) => {
            const active = project.repoId === props.activeRepoId;
            const projectTasks = props.tasks.filter((task) => task.repoId === project.repoId).slice(0, 6);
            return (
              <div className="project-group" key={project.repoId}>
                <button
                  className={`project-row${active && props.selectedTaskId === null ? " is-selected" : ""}`}
                  type="button"
                  onClick={() => props.onSelectProject(project.repoId)}
                >
                  <FolderIcon size={19} />
                  <span>{project.name}</span>
                  {project.ctxStatus === "needs_attention" ? <i className="project-attention" aria-label="ctx needs attention" /> : null}
                </button>
                {active && projectTasks.length > 0 ? (
                  <div className="project-tasks">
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
              <FolderIcon size={19} />
              <span>Open a project</span>
            </button>
          ) : null}
        </div>
      </nav>

      <div className="sidebar-footer">
        <button className="runtime-row" type="button" onClick={props.onInspectRuntime}>
          <span className={`runtime-dot ${props.runtime.status}`} aria-hidden="true" />
          <span className="runtime-copy">
            <strong>OpenCode</strong>
            <small>{props.runtime.status === "checking" ? "Checking…" : inspection?.version ?? inspection?.expectedVersion ?? "Not found"}</small>
          </span>
          <ChevronDownIcon size={16} />
        </button>
      </div>
    </aside>
  );
}
