/** One agent in the list: its name and tags (unsaved, orchestrates, its
 *  model) over what it says, keep and discard for an agent made this
 *  session, and a chevron. The row opens the agent's own page. */

import type { KeyboardEvent } from "react";

import { ChevronIcon } from "../../Icons";
import { AgentKeepActions, type KeepChoice } from "./AgentKeepActions";
import type { AgentRow } from "./agentRecord";

export function AgentListRow({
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
  const name = agent.name || "Agent";
  // Only keys aimed at the row itself: Enter on a keep button is that
  // button's, not a request to open the agent.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(agent);
    }
  };
  return (
    <div
      className="agent-head"
      role="button"
      tabIndex={0}
      aria-label={name}
      onClick={() => onOpen(agent)}
      onKeyDown={onKeyDown}
    >
      <div className="agent-head-body">
        <div className="agent-head-name">
          {name}
          {agent.is_ephemeral && <span className="mini-tag ephemeral">ephemeral</span>}
          {agent.can_orchestrate && <span className="mini-tag">orchestrates</span>}
          {agent.model && <span className="mini-tag">{agent.model}</span>}
        </div>
        {agent.description && <div className="agent-head-desc">{agent.description}</div>}
      </div>
      {agent.is_ephemeral && (
        <AgentKeepActions variant="row" busy={busy} onPick={(choice) => onKeep(agent, choice)} />
      )}
      <span className="agent-open-chevron" aria-hidden="true">
        <ChevronIcon size={11} />
      </span>
    </div>
  );
}
