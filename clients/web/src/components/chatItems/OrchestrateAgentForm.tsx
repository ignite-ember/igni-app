/**
 * One sub-agent's form in a team run: the conversation's own activity
 * group, fed that agent's steps, drawn exactly as the chat draws one —
 * under the v1.0.7 controls and figures: its status word, its tool
 * counts and tokens, Stop while it works, and Retry with its prompt
 * editor once it has failed or been stopped.
 */

import { useMemo } from "react";

import { activityDisclosure } from "../../chat/activityDisclosure";
import type { AgentCard } from "../../chat/orchestratePanel";
import { AgentSummary } from "../../chat/orchestrateSummary";
import { RetryIcon, StopSquareIcon } from "../Icons";
import { formatTokenCount } from "../statsLine";
import { ActivityGroupView } from "./ActivityGroupView";
import { RetryEditor } from "./RetryEditor";
import { useRetryDraft } from "./useRetryDraft";

function ToolCountChips({ summary }: { summary: AgentSummary }) {
  const counts = summary.toolCounts;
  const tokens = summary.tokens;
  return (
    <span className="orch-agent-counts">
      {counts.running > 0 && (
        <span className="orch-count count-running" title={`${counts.running} running`}>
          {counts.running}
          <span className="orch-count-icon" aria-hidden="true">●</span>
        </span>
      )}
      {counts.done > 0 && (
        <span className="orch-count count-done" title={`${counts.done} done`}>
          {counts.done}
          <span className="orch-count-icon" aria-hidden="true">✓</span>
        </span>
      )}
      {counts.error > 0 && (
        <span className="orch-count count-error" title={`${counts.error} errored`}>
          {counts.error}
          <span className="orch-count-icon" aria-hidden="true">✗</span>
        </span>
      )}
      {(tokens.input > 0 || tokens.output > 0) && (
        <span
          className="orch-count count-tokens"
          title={`${tokens.input.toLocaleString()} in · ${tokens.output.toLocaleString()} out${tokens.reasoning ? ` · ${tokens.reasoning.toLocaleString()} reasoning` : ""}`}
        >
          ↓ {formatTokenCount(tokens.input)} · ↑ {formatTokenCount(tokens.output)}
        </span>
      )}
    </span>
  );
}

export function OrchestrateAgentForm({
  card,
  onStop,
  onRetry,
}: {
  card: AgentCard;
  onStop?: (runId: string) => void;
  onRetry?: (agentName: string, newTask: string) => void;
}) {
  const agent = card.agent;
  const group = card.group;
  const summary = AgentSummary.of(agent);
  const retry = useRetryDraft(agent);
  const canRetry = summary.isRetriable && onRetry;
  const clock = useMemo(
    () => activityDisclosure.clock(group.key, card.running, Date.now()),
    [group.key, card.running],
  );
  return (
    <div className={`orch-agent-form status-${card.status}`}>
      <div className="orch-agent-bar" title={`${agent.path} — ${agent.status}`}>
        <span className={`orch-agent-dot status-${agent.status}`} aria-hidden="true" />
        <span className="orch-agent-name">{agent.name}</span>
        <span className={`orch-agent-status status-${agent.status}`}>{agent.status}</span>
        <ToolCountChips summary={summary} />
        {summary.isActive && onStop && agent.runId && (
          <button
            type="button"
            className="orch-stop-btn orch-stop-agent"
            aria-label={`Stop ${agent.name}`}
            title={`Stop ${agent.name} — siblings keep running`}
            onClick={() => onStop(agent.runId)}
          >
            <StopSquareIcon />
            Stop
          </button>
        )}
        {canRetry && (
          <button
            type="button"
            className="orch-retry-btn"
            aria-label={`Retry ${agent.name}`}
            aria-expanded={retry.open}
            title={`Retry ${agent.name} — tweak the prompt and try again`}
            onClick={retry.toggle}
          >
            <RetryIcon />
            Retry
          </button>
        )}
      </div>
      {retry.open && canRetry && <RetryEditor agent={agent} retry={retry} onRetry={canRetry} />}
      <ActivityGroupView
        group={group}
        running={card.running}
        startedAt={clock?.start ?? null}
        endedAt={clock?.end ?? null}
      />
    </div>
  );
}
