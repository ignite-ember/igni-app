/** A team run in the transcript: one sub-agent's form after another,
 *  stacked the way consecutive activity groups are. */

import { memo } from "react";

import type { OrchestrateItem } from "../../chat/chatItem";
import { TeamPanel } from "../../chat/orchestratePanel";
import { OrchestrateAgentForm } from "./OrchestrateAgentForm";

export const OrchestrateLog = memo(function OrchestrateLog({ item }: { item: OrchestrateItem }) {
  const panel = TeamPanel.of(item);
  if (panel.cards.length === 0) return null;
  return (
    <div className="orchestrate-stack">
      {panel.cards.map((card) => (
        <OrchestrateAgentForm key={card.agent.path} card={card} />
      ))}
    </div>
  );
});
