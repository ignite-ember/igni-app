/** A retried request, drawn as a toast that updates in place: the
 *  connection badge, what did not answer, the countdown and attempt, a
 *  hairline that runs down with the backoff, and the buttons when there
 *  is something to reach. A status, so it never interrupts. */

import { useEffect, useMemo, useState } from "react";

import type { RetryStatus } from "../../notifications/retryStatus";
import { NotificationCard } from "../NotificationCard";
import { Button } from "../page/Button";
import type { ToastHoldHandlers } from "./useToastLifecycle";

/** How often the seconds left are redrawn, in ms. */
const TICK_MS = 250;

const NO_HOLD: ToastHoldHandlers = {
  onMouseEnter: () => {},
  onMouseLeave: () => {},
  onFocus: () => {},
  onBlur: () => {},
};

export function RetryStatusCard({
  status,
  hold = NO_HOLD,
  onTryNow,
  onStop,
}: {
  status: RetryStatus;
  hold?: ToastHoldHandlers;
  /** Make the next attempt at once; no button without it. */
  onTryNow?: () => void;
  /** Stop retrying; no button without it. */
  onStop?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const retrying = status.phase === "retrying";
  // Where the hairline starts, fixed per attempt so a redraw never moves it.
  const elapsed = useMemo(() => Math.max(0, Date.now() - status.shownAt), [status]);

  useEffect(() => {
    setNow(Date.now());
    if (!retrying) return;
    const tick = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (status.msLeft(at) === 0) window.clearInterval(tick);
    }, TICK_MS);
    return () => window.clearInterval(tick);
  }, [status, retrying]);

  const buttons = retrying && (onTryNow || onStop) && (
    <div className="ncard-actions retry-status-actions">
      {onStop && (
        <Button size="sm" onClick={onStop}>
          Stop
        </Button>
      )}
      {onTryNow && (
        <Button size="sm" onClick={onTryNow}>
          Try now
        </Button>
      )}
    </div>
  );
  const progress = retrying && status.attempt.delayMs > 0 && (
    <span className="retry-status-progress" aria-hidden="true">
      <span
        key={status.shownAt}
        style={{ animationDuration: `${status.attempt.delayMs}ms`, animationDelay: `-${elapsed}ms` }}
      />
    </span>
  );

  return (
    <NotificationCard
      card={status.card()}
      variant="toast"
      onFollow={() => {}}
      detail={
        <>
          <span aria-hidden="true">{status.body(now)}</span>
          <span className="sr-only">{status.spokenBody}</span>
        </>
      }
      extra={
        <>
          {buttons}
          {progress}
        </>
      }
      rootProps={{
        className: `toast retry-status retry-status--${status.phase}`,
        role: "status",
        "aria-atomic": "true",
        ...hold,
      }}
    />
  );
}
