/** The agents as panels: one per source, each a quiet heading and a
 *  row of cards. Each card opens the agent's own page, and an agent
 *  made this session carries its keep and discard actions. */

import { PageEmpty } from "../../page/PageEmpty";
import { AgentGroupPanel } from "./AgentGroupPanel";
import { AgentGroupsSkeleton } from "./AgentGroupsSkeleton";
import type { KeepChoice } from "./AgentKeepActions";
import type { AgentGroups } from "./agentGroups";
import type { AgentRow } from "./agentRecord";

export function AgentsList({
  agents,
  groups,
  busy,
  onOpen,
  onKeep,
}: {
  /** Every agent, or `null` while the first read is in flight. */
  agents: AgentRow[] | null;
  /** The same agents, grouped and searched. */
  groups: AgentGroups;
  /** The agent an action is running on, or "". */
  busy: string;
  onOpen: (agent: AgentRow) => void;
  onKeep: (agent: AgentRow, choice: KeepChoice) => void;
}) {
  if (agents === null) return <AgentGroupsSkeleton />;
  if (agents.length === 0) {
    return (
      <PageEmpty
        title="No agents yet"
        hint="Add a Markdown definition under .igni/agents/ in your project, or install a plugin that ships agents."
      />
    );
  }
  if (groups.total === 0) {
    return <PageEmpty title="No agents match" hint="Try another search." />;
  }
  return (
    <div className="agent-groups">
      {groups.list.map((group) => (
        <AgentGroupPanel
          key={group.source}
          group={group}
          busy={busy}
          onOpen={onOpen}
          onKeep={onKeep}
        />
      ))}
    </div>
  );
}
