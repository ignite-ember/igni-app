import type { IgniClient } from "../protocol/client";
import { useProcessTable } from "./panels/watcher/useProcessTable";

/** Header status chip for the watcher: shown only while a background
 *  process runs, with their count; click opens it. It keeps its own
 *  count-only table (no output buffered, since the chip is always
 *  mounted), seeded and pushed the same way as the panel's.
 *
 *  The chip says what the v1.0.7 pill said: a green dot and "2
 *  running", plain text with no badge. The screen reader hears the
 *  whole sentence — "2 running background processes". */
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
      <span className="chip-label">{count} running</span>{" "}
      <span className="ui-visually-hidden">{processes}</span>
    </button>
  );
}
