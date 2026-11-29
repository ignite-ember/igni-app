/**
 * One agent's card in the team panel: who it is, how it is doing, what
 * it is doing right now, and how far it has got.
 *
 * The card is a view over ``AgentCard``: it draws the model and wires
 * the buttons. It holds no state of its own.
 */

import { CheckIcon, ClockIcon, RetryIcon, StopSquareIcon, XIcon } from "../Icons";
import { Button } from "../page/Button";
import { formatTokenCount } from "../statsLine";
import type { AgentCard, ToolMark } from "../../chat/orchestratePanel";

/** The mark that says how the agent is doing. */
function StatusMark({ status }: { status: AgentCard["status"] }) {
  if (status === "running") {
    return <span className="orch-agent-mark status-running" aria-hidden="true" />;
  }
  if (status === "done") {
    return <CheckIcon size={11} />;
  }
  if (status === "error") {
    return <XIcon size={11} />;
  }
  return <ClockIcon size={11} />;
}

/** One mark per tool call: done, running, or failed. */
function ProgressMarks({ marks }: { marks: readonly ToolMark[] }) {
  return (
    <span className="orch-card-marks" aria-hidden="true">
      {marks.map((mark, index) => (
        <span key={index} className={`orch-card-mark state-${mark.state}`} title={mark.tool} />
      ))}
    </span>
  );
}

/** One agent's card in the team panel. */
export function OrchestrateAgentCard({
  card,
  selected,
  onSelect,
  onStop,
  onRetryRequest,
}: {
  card: AgentCard;
  /** The card whose tool calls the panel is showing. */
  selected: boolean;
  onSelect: (path: string) => void;
  onStop?: (runId: string) => void;
  /** The card's Retry was pressed: open its retry editor. */
  onRetryRequest?: (path: string) => void;
}) {
  const { agent, status, summary } = card;
  const tool = card.currentTool ?? card.lastTool;
  const live = card.currentTool !== null;
  const canRetry = summary.isRetriable && onRetryRequest;
  return (
    <section className={`orch-agent card status-${status}${selected ? " selected" : ""}`}>
      <div className="orch-agent-head" title={`${agent.path} — ${status}`}>
        <button
          type="button"
          className="orch-card-open"
          aria-expanded={selected}
          onClick={() => onSelect(agent.path)}
          title={selected ? "Hide this agent's tool calls" : "Show this agent's tool calls"}
        >
          <span className={`orch-card-glyph status-${status}`}>
            <StatusMark status={status} />
          </span>
          <span className="orch-agent-name">{card.name}</span>
        </button>
        <span className={`orch-agent-status status-${status}`}>{status}</span>
        {summary.isActive && onStop && agent.runId && (
          <Button
            variant="icon"
            size="sm"
            icon={<StopSquareIcon />}
            className="orch-stop-btn orch-stop-agent"
            label={`Stop ${card.name} — siblings keep running`}
            title={`Stop ${card.name} — siblings keep running`}
            onClick={() => onStop(agent.runId)}
          />
        )}
        {canRetry && (
          <Button
            size="sm"
            icon={<RetryIcon />}
            className="orch-retry-btn"
            title={`Retry ${card.name} — tweak the prompt and try again`}
            onClick={() => onRetryRequest?.(agent.path)}
          >
            Retry
          </Button>
        )}
      </div>
      <div className="orch-card-now">
        {tool ? (
          <>
            <span className={`orch-card-tool${live ? "" : " settled"}`}>{tool.tool}</span>
            <span className="orch-card-args">{tool.args}</span>
          </>
        ) : (
          <span className="orch-card-idle">
            {status === "running" ? "starting…" : status === "error" ? "failed" : "idle"}
          </span>
        )}
      </div>
      {card.preview && <p className="orch-card-preview">{card.preview}</p>}
      <div className="orch-card-foot">
        <ProgressMarks marks={card.visibleMarks} />
        {card.hiddenMarks > 0 && <span className="orch-card-more">+{card.hiddenMarks}</span>}
        <span className="orch-card-tokens">
          ↓ {formatTokenCount(summary.tokens.input)} · ↑ {formatTokenCount(summary.tokens.output)}
        </span>
      </div>
    </section>
  );
}
