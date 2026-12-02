import type { IgniClient } from "../protocol/client";
import { useProcessTable } from "./panels/watcher/useProcessTable";

/** Header status chip for the watcher: shown only while a background
 *  process runs, with their count; click opens it. It keeps its own
 *  count-only table (no output buffered, since the chip is always
 *  mounted), seeded and pushed the same way as the panel's.
 *
 *  The chip states a fact: "2 running". The count badge carries the
 *  number, the label the state, and the screen reader hears the whole
 *  sentence — "2 running background processes". */
export function WatcherIndicator({ client, onOpen }: { client: IgniClient; onOpen: () => void }) {
  const count = useProcessTable(client, { logs: false }).table.runningCount;
  if (count === 0) return null;
  const processes = `background process${count === 1 ? "" : "es"}`;
  return (
    <button
      type="button"
      className="chip chip-status chip-watcher"
      title={`${count} ${processes} running — click to open the watcher`}
      onClick={onOpen}
    >
      <span className="chip-watcher-dot" aria-hidden="true" />
      {/* What shows is the fact: the count, then the state. What the
          screen reader adds is what the count counts. */}
      <span className="chip-status-count">{count}</span>{" "}
      <span className="chip-label">running</span>{" "}
      <span className="ui-visually-hidden">{processes}</span>
    </button>
  );
}
