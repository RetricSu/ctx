import type { ReactElement } from "react";
import { FolderOpen, FolderPlus, RefreshCw, ShieldCheck, Sparkles, TriangleAlert, Waypoints } from "lucide-react";
import {
  isInboxProject,
  type ProjectContextSnapshot,
  type SavedProject,
  type TaskRecord,
} from "../../../shared/ipc.js";
import ctxLogoUrl from "../assets/ctx-logo.png";

export function canStartProjectKickoff(project: SavedProject): boolean {
  return project.canStartKickoff ?? project.canCreateTask;
}

export function projectHomeClaimLabel(project: SavedProject, context: ProjectContextSnapshot | null): string {
  if (!context) return project.ctxSummary;
  const needsReview = context.nodes.filter((node) => node.health === "invalid" || node.health === "impacted").length;
  return `${context.counts.total} claims · ${needsReview} need review`;
}

export function EmptyProject(props: { busy: boolean; onNew?(): void; onOpen(): void }): ReactElement {
  return (
    <section className="empty-project-view">
      <img className="ctx-mark" src={ctxLogoUrl} alt="" aria-hidden="true" />
      <h1>Get started with a project</h1>
      <p>Create a new project or choose an existing Git repository to start a task with an agent runtime.</p>
      <div className="empty-project-actions">
        {props.onNew ? (
          <button className="button-primary" type="button" onClick={props.onNew} disabled={props.busy}>
            <FolderPlus size={16} />
            <span>New project</span>
          </button>
        ) : null}
        <button className={props.onNew ? "button-secondary" : "button-primary"} type="button" onClick={props.onOpen} disabled={props.busy}>
          <FolderOpen size={16} />
          <span>{props.busy ? "Opening…" : "Open project"}</span>
        </button>
      </div>
    </section>
  );
}

export function ProjectHome(props: {
  project: SavedProject;
  tasks: TaskRecord[];
  runtime: { status: "checking" | "ready" | "blocked"; message: string };
  context: ProjectContextSnapshot | null;
  kickoffDisabled: boolean;
  suppressDirtyWarning?: boolean;
  onStartKickoff(): void;
  onUsePrompt(prompt: string): void;
  onSelectTask(task: TaskRecord): void;
  onOpenContext(): void;
  onCreateInitialCommit?(): void;
}): ReactElement {
  if (isInboxProject(props.project)) {
    return (
      <section className="project-home">
        <div className="home-heading">
          <img className="ctx-mark" src={ctxLogoUrl} alt="" aria-hidden="true" />
          <h1>What should we do?</h1>
        </div>
        <p>Tasks here don't belong to a project. Type below to start.</p>
        {props.runtime.status === "blocked" ? (
          <div className="home-warning"><TriangleAlert size={18} /><span>{props.runtime.message}</span></div>
        ) : null}
      </section>
    );
  }
  const recent = props.tasks[0];
  return (
    <section className="project-home">
      <div className="home-heading">
        <img className="ctx-mark" src={ctxLogoUrl} alt="" aria-hidden="true" />
        <h1>What should we build in <span>{props.project.name}</span>?</h1>
      </div>

      <div className="home-suggestions">
        {props.project.ctxStatus !== "uninitialized" ? (
          <button type="button" onClick={props.onOpenContext}>
            <Waypoints size={17} />
            <span>{projectHomeClaimLabel(props.project, props.context)}</span>
          </button>
        ) : null}
        {props.project.ctxStatus === "uninitialized" ? (
          <button type="button" onClick={props.onStartKickoff} disabled={!canStartProjectKickoff(props.project) || props.kickoffDisabled}>
            <ShieldCheck size={17} />
            <span>Start a project kickoff to initialize ctx</span>
          </button>
        ) : (
          <button type="button" onClick={() => props.onUsePrompt("Review the current project context, then suggest the most useful next improvement.")}>
            <Sparkles size={17} />
            <span>Ask an agent for the most useful next improvement</span>
          </button>
        )}
        {recent ? (
          <button type="button" onClick={() => props.onSelectTask(recent)}>
            <RefreshCw size={17} />
            <span>Continue “{recent.title}”</span>
          </button>
        ) : (
          <button type="button" onClick={() => props.onUsePrompt("Inspect the repository and explain the smallest useful change we should make next.")}>
            <Sparkles size={17} />
            <span>Inspect the repository and suggest a small next task</span>
          </button>
        )}
      </div>

      {!props.project.canCreateTask && !(props.suppressDirtyWarning && props.project.dirty && props.project.hasCommit && props.project.ctxStatus !== "needs_attention") ? (
        !props.project.hasCommit && props.onCreateInitialCommit ? (
          <button className="home-warning is-action" type="button" onClick={props.onCreateInitialCommit} disabled={props.kickoffDisabled}>
            <TriangleAlert size={18} />
            <span>Repository needs an initial commit before creating tasks.</span>
            <strong>Create initial commit</strong>
          </button>
        ) : props.project.ctxStatus === "needs_attention" ? (
          <button className="home-warning is-action" type="button" onClick={props.onOpenContext}>
            <TriangleAlert size={18} />
            <span>{props.project.issue ?? props.project.ctxSummary}</span>
            <strong>Open Context to repair</strong>
          </button>
        ) : canStartProjectKickoff(props.project) && props.project.ctxStatus === "uninitialized" ? (
          <button className="home-warning is-action" type="button" onClick={props.onStartKickoff} disabled={props.kickoffDisabled}>
            <TriangleAlert size={18} />
            <span>{props.project.issue ?? props.project.ctxSummary}</span>
            <strong>Start a new kickoff</strong>
          </button>
        ) : (
          <div className="home-warning"><TriangleAlert size={18} /><span>{props.project.issue ?? props.project.ctxSummary}</span></div>
        )
      ) : props.runtime.status === "blocked" ? (
        <div className="home-warning"><TriangleAlert size={18} /><span>{props.runtime.message}</span></div>
      ) : null}
    </section>
  );
}
