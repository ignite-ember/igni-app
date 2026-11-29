/** The live card of a team run: a row of agent cards side by side, under
 *  a header with the team's totals and a Stop button. */

import { memo, useState } from "react";

import type { OrchestrateItem } from "../../chat/chatItem";
import { TeamPanel } from "../../chat/orchestratePanel";
import { TeamSummary } from "../../chat/orchestrateSummary";
import { ChevronIcon, StopSquareIcon } from "../Icons";
import { Button } from "../page/Button";
import { formatTokenCount } from "../statsLine";
import type { TeamHandlers } from "./handlers";
import { OrchestrateAgentCard } from "./OrchestrateAgentCard";
import { RetryEditor } from "./RetryEditor";
import { ToolCardView } from "./ToolCardView";
import { useRetryDraft } from "./useRetryDraft";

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
  const [open, setOpen] = useState(true);
  /** The agent whose tool calls the panel is showing. */
  const [selected, setSelected] = useState<string | null>(null);
  const team = TeamSummary.of(item);
  const panel = TeamPanel.of(item);
  const streaming = team.isStreaming;
  const lastPreview = team.lastPreview;
  const stopTeam = handlers?.stopTeam;
  const retryAgent = handlers?.retryAgent;
  const shown = selected === null ? null : panel.cardAt(selected);
  const retry = useRetryDraft(shown?.agent ?? null);

  /** The card whose tool calls are shown: picking the shown one again
   *  puts them away. */
  const select = (path: string): void => {
    retry.cancel();
    setSelected((current) => (current === path ? null : path));
  };

  /** The card's Retry was pressed: pick it out and open its editor. */
  const requestRetry = (path: string): void => {
    retry.cancel();
    setSelected(path);
    retry.toggle();
  };

  return (
    <div className={`orchestrate-log${open ? " open" : " collapsed"}${streaming ? " streaming" : ""}`}>
      <div className="orchestrate-head" title={open ? "Collapse team progress" : "Expand team progress"}>
        <button
          type="button"
          className={`orchestrate-head-toggle${open ? " open" : ""}`}
          onClick={() => setOpen((v) => !v)}
          title={open ? "Collapse" : "Expand"}
          aria-label={open ? "Collapse" : "Expand"}
        >
          <ChevronIcon size={14} />
        </button>
        <span className="orchestrate-title">Team progress</span>
        {/* ``role="img"``: an aria-label on a bare span has nothing to
            attach to, and axe calls it prohibited. */}
        {streaming && <span className="orchestrate-spinner" role="img" aria-label="Running" />}
        <span className="orchestrate-meta" onClick={() => setOpen((v) => !v)} role="button" tabIndex={0}>
          <TeamTotals team={team} />
          {!open && lastPreview && (
            <span className="orch-totals-preview"> · {lastPreview.slice(0, 60)}</span>
          )}
        </span>
        {streaming && stopTeam && (
          <Button
            variant="danger"
            size="sm"
            icon={<StopSquareIcon />}
            className="orch-stop-btn orch-stop-team"
            title="Stop the team — cancels all running agents"
            onClick={(e) => {
              e.stopPropagation();
              stopTeam();
            }}
          >
            Stop team
          </Button>
        )}
      </div>
      {open && (
        <>
          {team.agentCount === 0 ? (
            <div className="orchestrate-empty">Waiting for the team to spin up…</div>
          ) : (
            <div className="orchestrate-panel" role="list" aria-label="Sub-agents">
              {panel.cards.map((card) => (
                <OrchestrateAgentCard
                  key={card.agent.path}
                  card={card}
                  selected={card.agent.path === selected}
                  onSelect={select}
                  onStop={handlers?.stopAgent}
                  onRetryRequest={retryAgent ? requestRetry : undefined}
                />
              ))}
            </div>
          )}
          {shown && (
            <div className="orchestrate-detail">
              <div className="orchestrate-detail-head">
                <span className="orchestrate-detail-name">{shown.name}</span>
                <span className="orchestrate-detail-meta">
                  {shown.tools.length} {shown.tools.length === 1 ? "tool call" : "tool calls"}
                </span>
              </div>
              {retry.open ? (
                <RetryEditor
                  agent={shown.agent}
                  retry={retry}
                  onRetry={(name, task) => retryAgent?.(name, task)}
                />
              ) : shown.tools.length === 0 ? (
                <div className="orchestrate-detail-empty">No tool calls yet.</div>
              ) : (
                <div className="orch-agent-body" tabIndex={0} role="group" aria-label="Tool calls">
                  {shown.tools.map((tool) => (
                    <ToolCardView
                      key={tool.id}
                      name={tool.tool}
                      args={tool.args}
                      status={tool.status}
                      result={tool.result}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
});
