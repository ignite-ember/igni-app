/** The transcript rows that are one line of text. */

import { CopyButton } from "../CopyButton";
import { CategoryIcon } from "../Icons";
import { formatStats } from "../statsLine";
import type { ItemRendererProps } from "./handlers";
import "./SimpleItems.css";

export function AgentLine({ item }: ItemRendererProps<"agent">) {
  return <div className="agent-dispatch">{item.text}</div>;
}

/** A note; one of several lines (an approval allowed with changes, one
 *  line per argument) keeps its lines. */
export function InfoLine({ item }: ItemRendererProps<"info">) {
  const lines = item.text.includes("\n");
  return <div className={lines ? "msg-info msg-info--lines" : "msg-info"}>{item.text}</div>;
}

/** A failure, softly: the mark that says it went wrong and the words
 *  that say what. No wall of red — the hue is in the mark. */
export function ErrorLine({ item }: ItemRendererProps<"error">) {
  return (
    <div className="msg-error error-line">
      <span className="error-line-glyph" aria-hidden="true">
        <CategoryIcon category="failed" size={12} />
      </span>
      <span className="error-line-text">{item.text}</span>
    </div>
  );
}

/** A legacy item: attached files render as pills inside the user bubble. */
export function AttachmentsLine(_props: ItemRendererProps<"attachments">) {
  return null;
}

/** A run's token and time totals, with a button that copies the reply
 *  the run produced when the caller found one. */
export function StatsLine({ item, copyResponseText }: ItemRendererProps<"stats">) {
  return (
    <div className={`agent-dispatch${copyResponseText ? " agent-dispatch--with-copy" : ""}`}>
      <span>{formatStats(item)}</span>
      {copyResponseText ? (
        <CopyButton className="msg-stats-copy" idleLabel="Copy response" text={copyResponseText} />
      ) : null}
    </div>
  );
}
