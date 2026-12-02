/** One source's agents: a plain heading — the source and how many
 *  agents it holds — over the agents' rows, one under the other. */

import { AgentListRow } from "./AgentListRow";
import type { KeepChoice } from "./AgentKeepActions";
import type { AgentGroup } from "./agentGroups";
import type { AgentRow } from "./agentRecord";

export function AgentSection({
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
  const headingId = `agent-section-${group.source}`;
  return (
    <section className="agent-section" aria-labelledby={headingId}>
      <h2 className="agent-section-title" id={headingId}>
        {group.label}
        <span className="agent-section-count">
          {group.count} agent{group.count === 1 ? "" : "s"}
        </span>
      </h2>
      {group.agents.map((a, i) => (
        <AgentListRow
          key={a.name || `${group.source}-${i}`}
          agent={a}
          busy={busy === a.name}
          onOpen={onOpen}
          onKeep={onKeep}
        />
      ))}
    </section>
  );
}
