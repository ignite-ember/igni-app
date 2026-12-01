/** One group of agents: a quiet heading — the source and how many
 *  agents it holds — and the group's agents laid out in a horizontal
 *  row beneath it, the row scrolling sideways when the group is wider
 *  than the pane. */

import { AgentCard } from "./AgentCard";
import type { KeepChoice } from "./AgentKeepActions";
import type { AgentGroup } from "./agentGroups";
import type { AgentRow } from "./agentRecord";

export function AgentGroupPanel({
  group,
  busy,
  onOpen,
  onKeep,
}: {
  group: AgentGroup;
  /** The agent an action is running on, or "". */
  busy: string;
  onOpen: (agent: AgentRow) => void;
  onKeep: (agent: AgentRow, choice: KeepChoice) => void;
}) {
  const headingId = `agent-group-${group.source}`;
  return (
    <section className="agent-group" aria-labelledby={headingId}>
      <header className="agent-group-head">
        <h2 className="agent-group-title" id={headingId}>
          {group.label}
        </h2>
        <span className="agent-group-count">
          {group.count} agent{group.count === 1 ? "" : "s"}
        </span>
      </header>
      <div
        className="agent-group-row"
        role="region"
        aria-label={`${group.label} agents`}
        // The row scrolls sideways, so it has to be reachable by the
        // keyboard as well as by the pointer.
        tabIndex={0}
      >
        {group.agents.map((a, i) => (
          <AgentCard
            key={a.name || `${group.source}-${i}`}
            agent={a}
            busy={busy === a.name}
            onOpen={onOpen}
            onKeep={onKeep}
          />
        ))}
      </div>
    </section>
  );
}
