import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Clock3, Hand, ListTodo, Play, Search, Shield, ShieldAlert } from "lucide-react";
import type { AgentDefinition, AgentSquad, RosterOwner, TaskAccessMode, TaskStartMode } from "../../../shared/ipc.js";
import { rosterOwnersEqual } from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { AgentAvatarMark, agentGlyph, agentTileStyle } from "./agent-glyphs.js";
import type { ComposerAvailability } from "../composer-availability.js";

/**
 * The composer's control row of <details> pickers (access approval, Start now /
 * Todo, responsible agent), colocated so their shared shell, dim-when-locked
 * behavior and dismissal hook live in one place instead of being inlined three
 * times in Composer. The runtime picker stays in the composer because it
 * renders its own field grid.
 */
export interface ComposerControlsProps {
  availability: ComposerAvailability;
  accessMode: TaskAccessMode;
  onAccessModeChange(mode: TaskAccessMode): void;
  /** New-task mode only: undefined hides the Start now / Todo picker. */
  startNow?: boolean;
  onStartNowChange?(value: boolean): void;
  /** New-task mode only: controls the first run after a task is queued. */
  todoStartMode?: TaskStartMode;
  onTodoStartModeChange?(value: TaskStartMode): void;
  /** Local datetime-local value used by the one-shot scheduled mode. */
  scheduledAt?: string;
  onScheduledAtChange?(value: string): void;
  agents: AgentDefinition[];
  squads?: AgentSquad[];
  owner: RosterOwner | null;
  agentId?: string | null;
  onOwnerChange?(owner: RosterOwner): void;
  onAgentChange?(agentId: string): void;
}

function localDateTimeInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ComposerControls(props: ComposerControlsProps): ReactElement {
  const accessMenuRef = useRef<HTMLDetailsElement>(null);
  const startNowMenuRef = useRef<HTMLDetailsElement>(null);
  const agentMenuRef = useRef<HTMLDetailsElement>(null);
  const ownerSearchRef = useRef<HTMLInputElement>(null);
  const [ownerQuery, setOwnerQuery] = useState("");
  useDismissibleDetails(accessMenuRef, startNowMenuRef, agentMenuRef);

  const activeSquads = (props.squads ?? []).filter((squad) => squad.status === "active");
  const ownerFilter = ownerQuery.trim().toLowerCase();
  const visibleAgents = props.agents.filter((agent) => agent.status === "active" && matchesOwnerFilter(ownerFilter, agent.name, agent.description, agent.workspaceMode));
  const visibleSquads = activeSquads.filter((squad) => {
    const leader = props.agents.find((agent) => agent.id === squad.leaderAgentId);
    return matchesOwnerFilter(ownerFilter, squad.name, squad.description, leader?.name);
  });
  const selectedOwner = props.owner ?? (props.agentId ? { type: "agent" as const, id: props.agentId } : null);
  const selectedSquad = selectedOwner?.type === "squad" ? activeSquads.find((squad) => squad.id === selectedOwner.id) ?? null : null;
  const selectedAgent = selectedSquad
    ? props.agents.find((agent) => agent.id === selectedSquad.leaderAgentId) ?? null
    : props.agents.find((agent) => agent.id === selectedOwner?.id) ?? null;
  const selectedOwnerName = selectedSquad?.name ?? selectedAgent?.name ?? "Choose Agent";
  const todoStartMode = props.todoStartMode ?? "manual";
  const chooseOwner = (owner: RosterOwner) => {
    if (props.onOwnerChange) props.onOwnerChange(owner);
    else if (owner.type === "agent") props.onAgentChange?.(owner.id);
    agentMenuRef.current?.removeAttribute("open");
  };

  return (
    <>
      <details
        className={`access-picker access-${props.accessMode}${props.availability.accessLocked ? " is-disabled" : ""}`}
        ref={accessMenuRef}
      >
        <summary
          aria-label="Agent access permissions"
          title={accessLabel(props.accessMode)}
          onClick={(event) => { if (props.availability.accessLocked) event.preventDefault(); }}
        >
          {accessIcon(props.accessMode)}
          <span className="access-picker-label">{accessLabel(props.accessMode)}</span>
          <ChevronDown size={14} />
        </summary>
        <div className="access-menu menu-panel" role="menu" aria-label="How should agent actions be approved?">
          <MenuOptions
            heading="How should agent actions be approved?"
            selectedValue={props.accessMode}
            onSelect={(value) => {
              props.onAccessModeChange(value as TaskAccessMode);
              accessMenuRef.current?.removeAttribute("open");
            }}
            options={ACCESS_OPTIONS.map((option) => ({ value: option.value, icon: accessIcon(option.value), label: option.label, detail: option.detail }))}
          />
        </div>
      </details>

      {props.startNow !== undefined ? (
        <details
          className={`start-now-picker${props.startNow ? " is-start-now" : " is-todo"}${props.availability.startNowLocked ? " is-disabled" : ""}`}
          ref={startNowMenuRef}
        >
          <summary
            aria-label="Choose when this new task should start"
            onClick={(event) => { if (props.availability.startNowLocked) event.preventDefault(); }}
          >
            {props.startNow ? <Play size={14} /> : todoStartMode === "scheduled" ? <Clock3 size={14} /> : <ListTodo size={14} />}
            <span className="start-now-picker-label">{todoStartMode === "scheduled" && !props.startNow ? "Scheduled" : props.startNow ? "Start now" : "Todo"}</span>
            <ChevronDown size={14} />
          </summary>
          <div className="start-now-menu menu-panel" role="menu" aria-label="When should this new task start?">
            <div className="access-menu-heading">When should this new task start?</div>
            <button
              className={`menu-item${props.startNow ? " is-selected" : ""}`}
              type="button"
              role="menuitemradio"
              aria-checked={props.startNow}
              onClick={() => {
                props.onStartNowChange?.(true);
                props.onTodoStartModeChange?.("manual");
                props.onScheduledAtChange?.("");
                startNowMenuRef.current?.removeAttribute("open");
              }}
            >
              <Play size={15} />
              <span><strong>Start now</strong><small>Run the agent immediately</small></span>
              {props.startNow ? <Check size={17} /> : null}
            </button>
            {props.startNow ? (
              <button
                className="menu-item todo-entry"
                type="button"
                onClick={() => {
                  props.onStartNowChange?.(false);
                  props.onTodoStartModeChange?.("manual");
                  props.onScheduledAtChange?.("");
                }}
              >
                <ListTodo size={15} />
                <span><strong>Todo</strong><small>Choose when it should run</small></span>
                <ChevronRight size={16} />
              </button>
            ) : (
              <div className="todo-start-options" role="group" aria-label="Todo start mode">
                <div className="todo-start-heading">Todo</div>
                <button
                  className={`menu-item${todoStartMode === "manual" ? " is-selected" : ""}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={todoStartMode === "manual"}
                  onClick={() => {
                    props.onTodoStartModeChange?.("manual");
                    props.onScheduledAtChange?.("");
                    startNowMenuRef.current?.removeAttribute("open");
                  }}
                >
                  <ListTodo size={15} />
                  <span><strong>Run when I start it</strong><small>Keep it on the board until you start it</small></span>
                  {todoStartMode === "manual" ? <Check size={17} /> : null}
                </button>
                <div className={`todo-schedule-option${todoStartMode === "scheduled" ? " is-selected" : ""}`}>
                  <button
                    className="menu-item"
                    type="button"
                    role="menuitemradio"
                    aria-checked={todoStartMode === "scheduled"}
                    onClick={() => props.onTodoStartModeChange?.("scheduled")}
                  >
                    <Clock3 size={15} />
                    <span><strong>Run at a scheduled time</strong><small>Start the agent automatically once</small></span>
                    {todoStartMode === "scheduled" ? <Check size={17} /> : null}
                  </button>
                  {todoStartMode === "scheduled" ? (
                    <label className="todo-schedule-field">
                      <span>Start at</span>
                      <input
                        aria-label="Schedule task for"
                        type="datetime-local"
                        value={props.scheduledAt ?? ""}
                        min={localDateTimeInputValue(new Date())}
                        onChange={(event) => props.onScheduledAtChange?.(event.target.value)}
                      />
                    </label>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </details>
      ) : null}

      <details
        className={`agent-picker${props.availability.ownerLocked ? " is-disabled" : ""}`}
        ref={agentMenuRef}
        onToggle={(event) => {
          if (!event.currentTarget.open) {
            setOwnerQuery("");
            return;
          }
          ownerSearchRef.current?.focus({ preventScroll: true });
          event.currentTarget.querySelector<HTMLElement>("button.is-selected")?.scrollIntoView({ block: "nearest" });
        }}
      >
        <summary
          aria-label="Responsible Agent"
          title={selectedOwnerName}
          onClick={(event) => { if (props.availability.ownerLocked) event.preventDefault(); }}
        >
          <span className="agent-picker-label">{selectedOwnerName}</span>
          <ChevronDown size={14} />
        </summary>
        <div className="agent-picker-menu menu-panel">
          <label className="agent-picker-search">
            <Search size={14} />
            <input
              ref={ownerSearchRef}
              type="search"
              aria-label="Filter agents and squads"
              placeholder="Filter"
              value={ownerQuery}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setOwnerQuery(event.target.value)}
            />
          </label>
          <div className="agent-picker-menu-scroller" role="menu" aria-label="Choose the Agent or squad for this new task">
            {visibleAgents.length > 0 ? <div className="access-menu-heading">Responsible Agent</div> : null}
            {visibleAgents.map((agent) => {
              const selected = rosterOwnersEqual(selectedOwner, { type: "agent", id: agent.id });
              return (
                <button
                  className={`menu-item${selected ? " is-selected" : ""}`}
                  key={agent.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => chooseOwner({ type: "agent", id: agent.id })}
                >
                  <AgentAvatarMark agent={agent} glyphSize={14} />
                  <span><strong>{agent.name}</strong><small>{agent.description || (agent.workspaceMode === "read_only" ? "Read only" : "Read and write")}</small></span>
                  {selected ? <Check size={17} /> : null}
                </button>
              );
            })}
            {visibleSquads.length > 0 ? <div className="access-menu-heading">Squads</div> : null}
            {visibleSquads.map((squad) => {
              const SquadGlyph = agentGlyph(squad.icon);
              const selected = rosterOwnersEqual(selectedOwner, { type: "squad", id: squad.id });
              const leader = props.agents.find((agent) => agent.id === squad.leaderAgentId);
              return (
                <button
                  className={`menu-item${selected ? " is-selected" : ""}`}
                  key={squad.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => chooseOwner({ type: "squad", id: squad.id })}
                >
                  <i style={agentTileStyle(squad.color)}><SquadGlyph size={14} /></i>
                  <span><strong>{squad.name}</strong><small>Leader {leader?.name ?? "unknown"} · {squad.memberAgentIds.length} members</small></span>
                  {selected ? <Check size={17} /> : null}
                </button>
              );
            })}
            {ownerFilter && visibleAgents.length === 0 && visibleSquads.length === 0 ? (
              <p className="agent-picker-empty">No matching agents</p>
            ) : null}
          </div>
        </div>
      </details>
    </>
  );
}

/** The option radio body that the access and Start now / Todo menus share. */
function MenuOptions(props: {
  heading: string;
  selectedValue: string;
  onSelect(value: string): void;
  options: Array<{ value: string; icon: ReactElement; label: string; detail: string }>;
}): ReactElement {
  return (
    <>
      <div className="access-menu-heading">{props.heading}</div>
      {props.options.map((option) => {
        const selected = props.selectedValue === option.value;
        return (
          <button
            className={`menu-item${selected ? " is-selected" : ""}`}
            key={option.value}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            onClick={() => props.onSelect(option.value)}
          >
            {option.icon}
            <span><strong>{option.label}</strong><small>{option.detail}</small></span>
            {selected ? <Check size={17} /> : null}
          </button>
        );
      })}
    </>
  );
}

const ACCESS_OPTIONS: Array<{ value: TaskAccessMode; label: string; detail: string }> = [
  { value: "ask", label: "Ask for approval", detail: "Ask before edits, commands, internet, and external files" },
  { value: "auto", label: "Approve for me", detail: "Allow project work; ask for external files or unsafe loops" },
  { value: "full", label: "Full access", detail: "Unrestricted access to the internet and any file" },
];

function matchesOwnerFilter(query: string, ...parts: Array<string | null | undefined>): boolean {
  if (!query) return true;
  return parts.some((part) => part?.toLowerCase().includes(query));
}

function accessLabel(mode: TaskAccessMode): string {
  return ACCESS_OPTIONS.find((option) => option.value === mode)?.label ?? "Ask for approval";
}

function accessIcon(mode: TaskAccessMode): ReactElement {
  if (mode === "ask") return <Hand size={16} />;
  if (mode === "auto") return <Shield size={16} />;
  return <ShieldAlert size={16} />;
}
