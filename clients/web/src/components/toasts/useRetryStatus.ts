/** The live retry status, from the window events in
 *  `chat/httpRetryEvents.ts`: one status updated in place per attempt,
 *  a short confirmation on success, and gone on its own once its backoff
 *  has had time to land. A pointer or focus on it holds it. */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  HTTP_RETRY_ATTEMPT_EVENT,
  HTTP_RETRY_SUCCEEDED_EVENT,
  HttpRetryAttemptEvent,
} from "../../chat/httpRetryEvents";
import { RetryStatus } from "../../notifications/retryStatus";
import { ToastTimer } from "../../notifications/toastTimer";
import type { ToastHoldHandlers } from "./useToastLifecycle";

export interface RetryStatusState {
  status: RetryStatus | null;
  hold: ToastHoldHandlers;
}

export function useRetryStatus(): RetryStatusState {
  const [status, setStatus] = useState<RetryStatus | null>(null);
  const shown = useRef<RetryStatus | null>(null);
  const timer = useRef<ToastTimer | null>(null);
  const holds = useRef({ hovered: false, focused: false });

  const put = useCallback((next: RetryStatus | null) => {
    shown.current = next;
    setStatus(next);
  }, []);

  const showFor = useCallback(
    (next: RetryStatus) => {
      timer.current?.cancel();
      const countdown = new ToastTimer(next.lifetimeMs, () => put(null));
      timer.current = countdown;
      if (holds.current.hovered) countdown.pause();
      if (holds.current.focused) countdown.pause();
      countdown.start();
      put(next);
    },
    [put],
  );

  useEffect(() => {
    const onAttempt = (e: Event) => {
      if (!(e instanceof HttpRetryAttemptEvent)) return;
      const attempt = { attempt: e.attempt, delayMs: e.delayMs, dismissAfterMs: e.dismissAfterMs, url: e.url };
      showFor(RetryStatus.retrying(attempt, Date.now()));
    };
    const onSucceeded = () => {
      const now = shown.current;
      if (now?.phase === "retrying") showFor(now.recovered());
    };
    window.addEventListener(HTTP_RETRY_ATTEMPT_EVENT, onAttempt);
    window.addEventListener(HTTP_RETRY_SUCCEEDED_EVENT, onSucceeded);
    return () => {
      window.removeEventListener(HTTP_RETRY_ATTEMPT_EVENT, onAttempt);
      window.removeEventListener(HTTP_RETRY_SUCCEEDED_EVENT, onSucceeded);
      timer.current?.cancel();
    };
  }, [showFor]);

  const holdWhile = (flag: "hovered" | "focused", on: boolean) => {
    if (holds.current[flag] === on) return;
    holds.current[flag] = on;
    if (on) timer.current?.pause();
    else timer.current?.resume();
  };

  return {
    status,
    hold: {
      onMouseEnter: () => holdWhile("hovered", true),
      onMouseLeave: () => holdWhile("hovered", false),
      onFocus: () => holdWhile("focused", true),
      onBlur: () => holdWhile("focused", false),
    },
  };
}
