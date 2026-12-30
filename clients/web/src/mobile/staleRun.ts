/**
 * A run the backend no longer has stops showing as working once the
 * socket is back.
 *
 * A restarted backend has no runs, and it says nothing about the ones it
 * lost: no `stream_end`, no `run_completed`. A phone that was following
 * one kept "igni is working" and its Stop button after the reconnect, as
 * nothing told it the run was over. On every reconnect (not the first
 * connect) this asks the backend which chats are running; when the chat
 * on screen is idle there while the view still follows a run, the view
 * settles to idle. A run the backend still has keeps its phase, so a
 * dropped network that comes back mid-run changes nothing.
 *
 * A run waiting on an approval is left alone: its card is the person's
 * to answer or dismiss, and the backend shows it again on attach when it
 * still waits.
 */
import { useEffect, useRef } from "react";

import type { IgniClient } from "../protocol/client";
import type { ChatActivity } from "../chat/sessionStates";
import { SessionStates } from "../chat/sessionStates";
import type { RunControls } from "../chat/useRunPhase";
import type { RunPhase } from "../chat/runPhase";

/** Phases that only a live run moves on from: streaming, or about to. */
const FOLLOWING: ReadonlySet<RunPhase> = new Set<RunPhase>(["starting", "streaming", "finalizing"]);

/** The phase a view settles to once the backend says what the chat is
 *  doing after a reconnect; `null` leaves the phase as it is. */
export function settledAfterReconnect(phase: RunPhase, activity: ChatActivity): RunPhase | null {
  return FOLLOWING.has(phase) && activity === "idle" ? "idle" : null;
}

/** Settles a run the backend lost, on each reconnect; nothing when
 *  `enabled` is false. */
export function useStaleRunSettles(
  client: Pick<IgniClient, "rpc">,
  connected: boolean,
  sessionId: string,
  controls: Pick<RunControls, "runPhaseRef" | "setRunPhase">,
  enabled: boolean,
): void {
  const connectedBefore = useRef(false);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;

  useEffect(() => {
    if (!enabled || !connected) return;
    // The first connect has nothing stale to settle.
    if (!connectedBefore.current) {
      connectedBefore.current = true;
      return;
    }
    let alive = true;
    const asked = sessionRef.current;
    void client
      .rpc<unknown>("list_session_states")
      .then((answer) => {
        const states = SessionStates.parse(answer);
        if (!alive || !states || !asked || sessionRef.current !== asked) return;
        const next = settledAfterReconnect(controls.runPhaseRef.current, states.of(asked).activity);
        if (next) controls.setRunPhase(next);
      })
      .catch(() => {
        // An older backend without the method: the phase stays as it is.
      });
    return () => {
      alive = false;
    };
  }, [client, connected, controls, enabled]);
}
