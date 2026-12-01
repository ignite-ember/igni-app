/** One agent on a shelf: its name, its glyph, what it says, the soft
 *  chips it carries and the quiet meta underneath. An agent made this
 *  session keeps its keep and discard actions. */

import { EntityCard } from "../../page/EntityCard";
import { AgentChips } from "./AgentChips";
import { AgentKeepActions, type KeepChoice } from "./AgentKeepActions";
import {
  agentPlugin,
  agentShortName,
  agentSource,
  SOURCE_LABELS,
  toolsSummary,
  type AgentRow,
} from "./agentRecord";

export function AgentCard({
  agent,
  busy,
  onOpen,
  onKeep,
}: {
  agent: AgentRow;
  /** Whether an action on this agent is running. */
  busy: boolean;
  onOpen: (agent: AgentRow) => void;
  onKeep: (agent: AgentRow, choice: KeepChoice) => void;
}) {
  return (
    <EntityCard
      name={agent.name || "Agent"}
      glyph={agentShortName(agent) || "Agent"}
      label={agent.name || "Agent"}
      layout="stacked"
      onOpen={() => onOpen(agent)}
      action={
        agent.is_ephemeral ? (
          <AgentKeepActions
            variant="icons"
            busy={busy}
            onPick={(choice) => onKeep(agent, choice)}
          />
        ) : undefined
      }
      description={agent.description}
      chips={<AgentChips agent={agent} />}
      footer={
        <>
          <span className="entity-meta">{sourceLabel(agent)}</span>
          <span className="entity-meta">{agent.model || "Default model"}</span>
          <span className="entity-meta">{toolsSummary(agent)}</span>
          {!!agent.mcp_servers?.length && (
            <span className="entity-meta">
              {agent.mcp_servers.length} MCP server{agent.mcp_servers.length === 1 ? "" : "s"}
            </span>
          )}
        </>
      }
    />
  );
}

/** Where an agent comes from, in the card's footer words. */
function sourceLabel(a: AgentRow): string {
  const plugin = agentPlugin(a);
  return plugin ? `${SOURCE_LABELS.plugin} · ${plugin}` : SOURCE_LABELS[agentSource(a)];
}
