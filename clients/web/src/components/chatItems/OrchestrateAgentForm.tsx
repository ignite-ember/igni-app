/**
 * One sub-agent's form in the team panel: the group the conversation
 * draws for one agent's turn, with that agent's name on it.
 *
 * The form is the shared one — ``ActivityGroupView`` — so a team reads
 * as a list of the same thing the chat shows for the main agent.
 */

import { useLayoutEffect, useMemo } from "react";

import { ActivityDisclosure } from "../../chat/activityDisclosure";
import type { AgentCard } from "../../chat/orchestratePanel";
import { RetryIcon, StopSquareIcon } from "../Icons";
import { Button } from "../page/Button";
import { ActivityGroupView } from "./ActivityGroupView";
import type { TeamHandlers } from "./handlers";
import { RetryEditor } from "./RetryEditor";
import { useRetryDraft } from "./useRetryDraft";

/** The team panel's own disclosure store: which sub-agent's form is
 *  open. The conversation's groups live in the app's store; these are
 *  the card's own. */
const teamDisclosure = new ActivityDisclosure(null);

export function OrchestrateAgentForm({
  card,
  handlers,
}: {
  card: AgentCard;
  handlers?: TeamHandlers;
}) {
  const group = card.group;
  const retry = useRetryDraft(card.agent);
  const clock = useMemo(
    () => teamDisclosure.clock(group.key, card.running, Date.now()),
    [group.key, card.running],
  );
  // A team run is watched, not read: the form is open when its agent
  // appears, and stays open until the person closes it.
  useLayoutEffect(() => {
    teamDisclosure.set(group.key, true);
  }, [group.key]);

  const stopAgent = handlers?.stopAgent;
  const retryAgent = handlers?.retryAgent;
  const trailing = card.status === "error" && retryAgent ? (
    <Button
      size="sm"
      icon={<RetryIcon />}
      className="activity-action"
      title={`Retry ${card.name} — tweak the prompt and try again`}
      onClick={retry.toggle}
    >
      Retry
    </Button>
  ) : card.running && stopAgent && card.agent.runId ? (
    <Button
      variant="danger"
      size="sm"
      icon={<StopSquareIcon />}
      className="activity-action"
      title={`Stop ${card.name} — siblings keep running`}
      onClick={() => stopAgent(card.agent.runId)}
    >
      Stop
    </Button>
  ) : undefined;

  return (
    <section className={`orch-agent-form status-${card.status}`}>
      <ActivityGroupView
        group={group}
        running={card.running}
        label={card.name}
        tokens={card.tokens}
        trailing={trailing}
        startedAt={clock?.start ?? null}
        endedAt={clock?.end ?? null}
        handlers={handlers ? { team: handlers } : undefined}
        store={teamDisclosure}
      />
      {retry.open && retryAgent && (
        <RetryEditor agent={card.agent} retry={retry} onRetry={retryAgent} />
      )}
    </section>
  );
}
