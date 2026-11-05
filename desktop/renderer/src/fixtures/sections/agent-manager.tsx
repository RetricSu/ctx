import type { ReactElement } from "react";
import type { AgentDefinition, AgentSquad, RuntimeTarget } from "../../../../shared/ipc.js";
import { AgentManager } from "../../components/AgentManager.js";
import type { FixtureSection } from "../types.js";
import { runtimeTarget, generalist, reviewer, noop, builder, qa, teamAgents, FixtureAgent, forge, deliverySquad, composerRosterAgents, makeRuntimeInventory } from "../shared.js";

const ignoreAgentWrite = async (): Promise<void> => undefined;

const clearedAvatarAgent: FixtureAgent = {
  ...builder,
  id: "agent-avatar-cleared",
  name: "Cleared",
  description: "Had a custom avatar, cleared back to the glyph mark.",
  avatar: null,
};

const archivedReviewer: AgentDefinition = {
  ...reviewer,
  id: "agent-reviewer-old",
  name: "Old Reviewer",
  status: "archived",
};

const archivedSquad: AgentSquad = {
  ...deliverySquad,
  id: "squad-old",
  name: "Old Delivery",
  status: "archived",
};

function AgentManagerPanel(props: {
  runtimeDefaults?: RuntimeTarget | null;
  squads?: AgentSquad[];
  agents?: AgentDefinition[];
  startOn?: { kind: "agent" | "squad"; id: string | null };
}): ReactElement {
  const agents = (props.agents ?? teamAgents).map((agent, index) => (
    index === 0 && props.runtimeDefaults !== undefined
      ? { ...agent, runtimeDefaults: props.runtimeDefaults }
      : agent
  ));
  return (
    <AgentManager
      open
      agents={agents}
      defaultAgentId={generalist.id}
      squads={props.squads ?? []}
      defaultOwner={{ type: "agent", id: generalist.id }}
      repoId="repo-fixture"
      runtimeInventory={makeRuntimeInventory(true)}
      onClose={noop}
      onCreate={ignoreAgentWrite}
      onUpdate={ignoreAgentWrite}
      onArchive={ignoreAgentWrite}
      onSetDefault={ignoreAgentWrite}
      onCreateSquad={ignoreAgentWrite}
      onUpdateSquad={ignoreAgentWrite}
      onArchiveSquad={ignoreAgentWrite}
      onSetDefaultOwner={ignoreAgentWrite}
      {...(props.startOn ? { startOn: props.startOn } : {})}
    />
  );
}

export const section: FixtureSection = {
  id: "agent-manager",
  title: "Agent manager",
  component: "AgentManager",
  files: ["AgentManager.tsx"],
  fixtures: [
    {
      id: "no-preference",
      title: "No runtime preference",
      note: "falls back to Composer, then app default",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel />,
    },
    {
      id: "runtime-default",
      title: "Runtime default set",
      note: "full runtime + model",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel runtimeDefaults={runtimeTarget} />,
    },
    {
      id: "with-squad",
      title: "Squad in the roster",
      note: "Agents then Squads, quiet section create",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel squads={[deliverySquad]} />,
    },
    {
      id: "with-squad-dark",
      title: "Squad in the roster · dark",
      note: "modal, roster, editor, and semantic borders",
      width: 900,
      frame: "agent-manager",
      theme: "dark",
      render: () => <AgentManagerPanel squads={[deliverySquad]} />,
    },
    {
      id: "squad-editor",
      title: "Squad members",
      note: "added members plus remaining Agents in Add",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel squads={[deliverySquad]} startOn={{ kind: "squad", id: deliverySquad.id }} />,
    },
    {
      id: "archived",
      title: "Archived last",
      note: "archived Agents and Squads sit at the end of their group",
      width: 900,
      frame: "agent-manager",
      render: () => (
        <AgentManagerPanel
          agents={[...teamAgents, archivedReviewer]}
          squads={[deliverySquad, archivedSquad]}
        />
      ),
    },
    {
      id: "empty",
      title: "Empty roster",
      note: "empty line, selected create control, no avatar chrome",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel agents={[]} />,
    },
    {
      id: "long-roster",
      title: "Long roster",
      note: "quiet type-to-filter over a longer team",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel agents={composerRosterAgents} squads={[deliverySquad]} />,
    },
    {
      id: "avatar-default",
      title: "Avatar: default",
      note: "no custom image, glyph tile and Set",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel agents={[generalist, forge, qa]} squads={[deliverySquad]} />,
    },
    {
      id: "avatar-custom",
      title: "Avatar: custom",
      note: "custom image with Change and Clear",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel agents={[forge, generalist, qa]} squads={[deliverySquad]} />,
    },
    {
      id: "avatar-clear",
      title: "Avatar: cleared",
      note: "after Clear the glyph mark returns",
      width: 900,
      frame: "agent-manager",
      render: () => <AgentManagerPanel agents={[clearedAvatarAgent, forge, generalist]} squads={[deliverySquad]} />,
    },
  ],
};
