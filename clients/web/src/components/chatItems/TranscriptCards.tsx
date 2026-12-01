/**
 * The small transcript cards: compaction, loop passes, thinking, shell.
 *
 * The first three are one family — a quiet card with a header row that
 * says what it is and how it went, and a body behind a chevron — the
 * same shape the activity form draws.
 */

import { memo, useId, useState, type ReactNode } from "react";

import type { CompactItem, LoopItem, ShellItem } from "../../chat/chatItem";
import { ChevronIcon, CommandIcon, RefreshIcon } from "../Icons";
import { PlainMarkdown } from "../markdown/PlainMarkdown";
import "./TranscriptCards.css";

/** How a card's status is coloured: the hue, never a wall of colour. */
type CardTone = "ok" | "fail" | "live" | "quiet";

/**
 * A card's header row: what it is on the left, its state on the right,
 * and the chevron that opens the body. The whole row is the button, as
 * in the activity form — unless the card has no body to open.
 */
function CardHead({
  icon,
  label,
  meta,
  tone = "quiet",
  open,
  onToggle,
  bodyId,
  labelClass,
  labelTitle,
  expandable = true,
}: {
  icon?: ReactNode;
  label: ReactNode;
  /** The state: a duration, an exit code, the backend's own words. */
  meta?: string;
  tone?: CardTone;
  open: boolean;
  onToggle: () => void;
  bodyId: string;
  /** The label wears its own class when it is not the default one. */
  labelClass?: string;
  /** The label's own tooltip — for a command that is cut short. */
  labelTitle?: string;
  expandable?: boolean;
}) {
  const row = (
    <>
      {icon ? (
        <span className="xcard-kind" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span
        className={`xcard-label${labelClass ? ` ${labelClass}` : ""}`}
        title={labelTitle}
      >
        {label}
      </span>
      {meta ? (
        <span className={`xcard-chip xcard-chip--${tone}`} title={meta}>
          {meta}
        </span>
      ) : null}
      {expandable ? (
        <span className="xcard-chevron" aria-hidden="true">
          <ChevronIcon size={10} down={open} />
        </span>
      ) : null}
    </>
  );
  if (!expandable) {
    return <div className="xcard-head xcard-head--static">{row}</div>;
  }
  return (
    <button
      type="button"
      className="xcard-head"
      aria-expanded={open}
      aria-controls={bodyId}
      onClick={onToggle}
    >
      {row}
    </button>
  );
}

export const CompactCard = memo(function CompactCard({ item }: { item: CompactItem }) {
  const [compactOpen, setCompactOpen] = useState(false);
  const bodyId = useId();
  const hasSummary = !!item.summary.trim();
  return (
    <div className="compact-card xcard">
      <CardHead
        label="Context compacted"
        meta={item.status || undefined}
        open={compactOpen}
        onToggle={() => setCompactOpen(!compactOpen)}
        bodyId={bodyId}
        expandable={hasSummary}
      />
      <div
        className="xcard-body compact-card-body"
        id={bodyId}
        hidden={!compactOpen || !hasSummary}
      >
        {hasSummary ? <PlainMarkdown text={item.summary} /> : null}
      </div>
    </div>
  );
});

/**
 * One ``/loop`` pass. No iteration number: the loop's pass count and the
 * agent's own task counter diverge for good reasons, and showing one
 * invites comparing them. The agent's text owns that narrative.
 */
export const LoopIterationCard = memo(function LoopIterationCard({ item }: { item: LoopItem }) {
  const [loopOpen, setLoopOpen] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="loop-iteration xcard">
      <CardHead
        icon={<RefreshIcon size={12} />}
        label="Loop"
        open={loopOpen}
        onToggle={() => setLoopOpen(!loopOpen)}
        bodyId={bodyId}
      />
      <div className="xcard-body" id={bodyId} hidden={!loopOpen}>
        <div className="loop-iteration-body">
          <span className="loop-iteration-slash">/loop</span> {item.body}
        </div>
        <button
          type="button"
          className="loop-iteration-toggle xcard-more"
          title={rawOpen ? "Hide the full wrapped prompt" : "Show what the model actually received"}
          onClick={() => setRawOpen((v) => !v)}
        >
          <ChevronIcon size={9} down={rawOpen} />
          {rawOpen ? "hide prompt" : "show prompt"}
        </button>
        {rawOpen ? <pre className="loop-iteration-raw">{item.raw}</pre> : null}
      </div>
    </div>
  );
});

export const ThinkingBlock = memo(function ThinkingBlock({ text }: { text: string }) {
  const [thinkingOpen, setThinkingOpen] = useState(false);
  return (
    <div>
      <div className="thinking-toggle" onClick={() => setThinkingOpen(!thinkingOpen)}>
        <ChevronIcon size={9} down={thinkingOpen} /> thinking…
      </div>
      {thinkingOpen && <div className="msg-thinking">{text}</div>}
    </div>
  );
});

export const ShellBlock = memo(function ShellBlock({ item }: { item: ShellItem }) {
  const [shellOpen, setShellOpen] = useState(false);
  const bodyId = useId();
  // A command that is still running has no exit code yet; one that
  // failed says so in the chip, in the failure hue — never a red wall.
  const running = item.exitCode === null;
  const failed = item.exitCode !== null && item.exitCode !== 0;
  const status = running ? "running" : `exit ${item.exitCode}`;
  const tone: CardTone = running ? "live" : failed ? "fail" : "ok";
  return (
    <div className="shell-output xcard">
      <CardHead
        icon={<CommandIcon size={12} />}
        label={item.command}
        labelClass="xcard-command prompt-line"
        labelTitle={item.command}
        meta={status}
        tone={tone}
        open={shellOpen}
        onToggle={() => setShellOpen(!shellOpen)}
        bodyId={bodyId}
      />
      {/* The command is said once, in the header row; the body is the
          output it produced. */}
      <div className="xcard-body" id={bodyId} hidden={!shellOpen}>
        <pre className="xcard-output">{item.output ? item.output : running ? "(running…)" : ""}</pre>
      </div>
    </div>
  );
});
