/** What can be done to an agent made during this session: keep it for
 *  the team, keep it for yourself, or discard it. Small buttons in the
 *  list's row, larger ones on the agent's own page. */

import { Button } from "../../page/Button";

/** What the panel does when one is picked. */
export type KeepChoice = "project" | "personal" | "discard";

const CHOICES: { key: KeepChoice; label: string; title: string }[] = [
  {
    key: "project",
    label: "Keep",
    title: "Keep it for the project: .igni/agents/, committed and shared with the team",
  },
  {
    key: "personal",
    label: "Keep for me",
    title: "Keep it for yourself: .igni/agents.local/, not in git",
  },
  { key: "discard", label: "Discard", title: "Discard this agent" },
];

export function AgentKeepActions({
  variant,
  busy,
  onPick,
}: {
  /** `row`: small buttons in a list row, whose clicks never open the
   *  agent; `buttons`: the agent's own page. */
  variant: "row" | "buttons";
  busy: boolean;
  onPick: (choice: KeepChoice) => void;
}) {
  if (variant === "row") {
    return (
      <span className="agent-head-actions" onClick={(e) => e.stopPropagation()}>
        {CHOICES.map((c) => (
          <Button
            key={c.key}
            size="sm"
            variant={c.key === "discard" ? "danger" : "secondary"}
            title={c.title}
            disabled={busy}
            onClick={() => onPick(c.key)}
          >
            {c.label}
          </Button>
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
