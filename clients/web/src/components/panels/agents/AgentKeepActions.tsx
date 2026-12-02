/** What can be done to an agent made during this session: keep it for
 *  the team, keep it for yourself, or discard it. Small labelled buttons
 *  on a card, as in v1.0.7; full buttons on the agent's own page. */

import { Button } from "../../page/Button";
import { CardButton } from "../../page/CardButton";

/** What the panel does when one is picked. */
export type KeepChoice = "project" | "personal" | "discard";

const CHOICES: { key: KeepChoice; label: string; title: string }[] = [
  {
    key: "project",
    label: "Keep",
    title: "Keep it for the project: .igni/agents/, committed and shared with the team"
  },
  {
    key: "personal",
    label: "Keep for me",
    title: "Keep it for yourself: .igni/agents.local/, not in git"
  },
  { key: "discard", label: "Discard", title: "Discard this agent" },
];

export function AgentKeepActions({
  variant,
  busy,
  onPick,
}: {
  variant: "card" | "buttons";
  busy: boolean;
  onPick: (choice: KeepChoice) => void;
}) {
  if (variant === "card") {
    // On a card: labelled buttons that never open the agent.
    return (
      <span className="agent-card-actions">
        {CHOICES.map((c) => (
          <CardButton
            key={c.key}
            label={c.label}
            title={c.title}
            tone={c.key === "discard" ? "danger" : "default"}
            disabled={busy}
            onClick={() => onPick(c.key)}
          >
            {c.label}
          </CardButton>
        ))}
      </span>
    );
  }
  return (
    <>
      {CHOICES.map((c) => (
        <Button
          key={c.key}
          variant={c.key === "discard" ? "danger" : c.key === "project" ? "primary" : "secondary"}
          title={c.title}
          disabled={busy}
          onClick={() => onPick(c.key)}
        >
          {c.label}
        </Button>
      ))}
    </>
  );
}
