import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Check, ChevronDown, Hand, ListTodo, Play, Search, Shield, ShieldAlert } from "lucide-react";
import type { AgentDefinition, AgentSquad, RosterOwner, TaskAccessMode } from "../../../shared/ipc.js";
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
  agents: AgentDefinition[];
  squads?: AgentSquad[];
  owner: RosterOwner | null;
  agentId?: string | null;
  onOwnerChange?(owner: RosterOwner): void;
  onAgentChange?(agentId: string): void;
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
  const selectedOwnerColor = selectedSquad?.color ?? selectedAgent?.color ?? "#5b6ee1";
  const selectedOwnerName = selectedSquad?.name ?? selectedAgent?.name ?? "Choose Agent";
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
          onClick={(event) => { if (props.availability.accessLocked) event.preventDefault(); }}
        >
          {accessIcon(props.accessMode)}
          <span>{accessLabel(props.accessMode)}</span>
          <ChevronDown size={14} />
        </summary>
        <div className="access-menu" role="menu" aria-label="How should agent actions be approved?">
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
            aria-label="Start this new task now or queue it"
            onClick={(event) => { if (props.availability.startNowLocked) event.preventDefault(); }}
          >
            {props.startNow ? <Play size={14} /> : <ListTodo size={14} />}
            <span>{props.startNow ? "Start now" : "Todo"}</span>
            <ChevronDown size={14} />
          </summary>
          <div className="start-now-menu" role="menu" aria-label="When should this new task start?">
            <MenuOptions
              heading="When should this new task start?"
              selectedValue={String(props.startNow)}
              onSelect={(value) => {
                props.onStartNowChange?.(value === "true");
                startNowMenuRef.current?.removeAttribute("open");
              }}
              options={[
                { value: "true", icon: <Play size={15} />, label: "Start now", detail: "Run the agent immediately" },
                { value: "false", icon: <ListTodo size={15} />, label: "Todo", detail: "Queue it on the board to start later" },
              ]}
            />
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
          onClick={(event) => { if (props.availability.ownerLocked) event.preventDefault(); }}
        >
          <span className="agent-picker-dot" style={{ background: selectedOwnerColor }} />
          <span>{selectedOwnerName}</span>
          <ChevronDown size={14} />
        </summary>
        <div className="agent-picker-menu">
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
                  className={selected ? "is-selected" : ""}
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
                  className={selected ? "is-selected" : ""}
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
            className={selected ? "is-selected" : ""}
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
  if (mode === "ask") return <Hand size={17} />;
  if (mode === "auto") return <Shield size={17} />;
  return <ShieldAlert size={17} />;
}
