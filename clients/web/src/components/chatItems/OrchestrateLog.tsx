/** A team run in the transcript: one sub-agent's form after another,
 *  stacked the way consecutive activity groups are, under a header with
 *  the team's totals and, while it runs, Stop team (as in v1.0.7). */

import { memo } from "react";

import type { OrchestrateItem } from "../../chat/chatItem";
import { TeamPanel } from "../../chat/orchestratePanel";
import { TeamSummary } from "../../chat/orchestrateSummary";
import { StopSquareIcon } from "../Icons";
import { formatTokenCount } from "../statsLine";
import type { TeamHandlers } from "./handlers";
import { OrchestrateAgentForm } from "./OrchestrateAgentForm";

function TeamTotals({ team }: { team: TeamSummary }) {
  const { agentCount, runningCount, totalTools, tokens } = team;
  return (
    <span className="orch-totals">
      {agentCount} {agentCount === 1 ? "agent" : "agents"}
      {runningCount > 0 && <span className="orch-totals-running"> · {runningCount} running</span>}
      {totalTools > 0 && (
        <span className="orch-totals-tools">
          {" · "}
          {totalTools} {totalTools === 1 ? "tool" : "tools"}
        </span>
      )}
      {(tokens.input > 0 || tokens.output > 0) && (
        <span className="orch-totals-tokens">
          {" · "}↓ {formatTokenCount(tokens.input)} · ↑ {formatTokenCount(tokens.output)}
        </span>
      )}
    </span>
  );
}

export const OrchestrateLog = memo(function OrchestrateLog({
  item,
  handlers,
}: {
  item: OrchestrateItem;
  handlers?: TeamHandlers;
}) {
  const panel = TeamPanel.of(item);
  if (panel.cards.length === 0) return null;
  const team = TeamSummary.of(item);
  const streaming = team.isStreaming;
  const stopTeam = handlers?.stopTeam;
  return (
    <div className="orchestrate-stack">
      <div className="orchestrate-head orch-team-head">
        <span className="orchestrate-title">Team progress</span>
        {/* ``role="img"``: an aria-label on a bare span has nothing to
            attach to, and axe calls it prohibited. */}
        {streaming && <span className="orchestrate-spinner" role="img" aria-label="Running" />}
        <span className="orchestrate-meta">
          <TeamTotals team={team} />
        </span>
        {streaming && stopTeam && (
          <button
            type="button"
            className="orch-stop-btn orch-stop-team"
            title="Stop the team — cancels all running agents"
            onClick={stopTeam}
          >
            <StopSquareIcon />
            Stop team
          </button>
        )}
      </div>
      {panel.cards.map((card) => (
        <OrchestrateAgentForm
          key={card.agent.path}
          card={card}
          onStop={handlers?.stopAgent}
          onRetry={handlers?.retryAgent}
        />
      ))}
    </div>
  );
});
