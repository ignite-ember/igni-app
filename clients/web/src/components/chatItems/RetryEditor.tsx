/** The inline editor that retries a failed sub-agent with a tweaked task. */

import type { OrchestrateAgent } from "../../chat/orchestrateAgentTree";
import { Button } from "../page/Button";
import type { RetryDraft } from "./useRetryDraft";

export function RetryEditor({
  agent,
  retry,
  onRetry,
}: {
  agent: OrchestrateAgent;
  retry: RetryDraft;
  onRetry: (agentName: string, newTask: string) => void;
}) {
  return (
    <div className="orch-agent-retry">
      <label className="orch-retry-label">
        Retry <strong>{agent.name}</strong> with a tweaked prompt:
        <textarea
          className="orch-retry-textarea"
          value={retry.draft}
          placeholder={
            agent.task
              ? "Edit the original task above…"
              : "Describe what you want this agent to do instead…"
          }
          rows={Math.min(8, Math.max(3, retry.draft.split("\n").length))}
          autoFocus
          onChange={(e) => retry.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              retry.cancel();
            } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              retry.submit(onRetry);
            }
          }}
        />
      </label>
      <div className="orch-retry-bar">
        <span className="orch-retry-hint">
          ⌘↵ to send · Esc to cancel — the main agent decides how to act on this.
        </span>
        <Button size="sm" onClick={retry.cancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          label={`Retry ${agent.name} with this prompt`}
          disabled={!retry.draft.trim()}
          onClick={() => retry.submit(onRetry)}
        >
          Retry
        </Button>
      </div>
    </div>
  );
}
