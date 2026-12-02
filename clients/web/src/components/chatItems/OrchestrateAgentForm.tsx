/**
 * One sub-agent's form in a team run: the conversation's own activity
 * group, fed that agent's steps, drawn exactly as the chat draws one.
 */

import { useMemo } from "react";

import { activityDisclosure } from "../../chat/activityDisclosure";
import type { AgentCard } from "../../chat/orchestratePanel";
import { ActivityGroupView } from "./ActivityGroupView";

export function OrchestrateAgentForm({ card }: { card: AgentCard }) {
  const group = card.group;
  const clock = useMemo(
    () => activityDisclosure.clock(group.key, card.running, Date.now()),
    [group.key, card.running],
  );
  return (
    <div className={`orch-agent-form status-${card.status}`}>
      <ActivityGroupView
        group={group}
        running={card.running}
        startedAt={clock?.start ?? null}
        endedAt={clock?.end ?? null}
      />
    </div>
  );
}
