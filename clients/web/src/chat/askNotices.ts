/**
 * A new approval tells the OS while igni is not in front (APP-11).
 *
 * The dialog shows every open approval while the window is in front, so
 * an OS notification is raised only for those that open while it is
 * hidden or another app has the focus: once each, by ``requirement_id``.
 * One only the phone may allow ({@link PhoneSignature}) says so. Where
 * the host has no native bridge, the notifier falls back to a toast.
 */

import { useEffect, useRef } from "react";

import type { NotifyInput, Notifier } from "../notifications/notifier";
import type { HITLRequest } from "../protocol/messages";
import type { OpenApprovals } from "./hitlRequests";
import { PhoneSignature } from "./phoneSignature";

export class AskNotices {
  /** The window is shown and has the focus. */
  static inFront(doc: Pick<Document, "visibilityState" | "hasFocus"> | undefined = globalThis.document): boolean {
    if (!doc) return true;
    return doc.visibilityState === "visible" && doc.hasFocus();
  }

  /** The OS notification for ``request``. */
  static notice(request: HITLRequest): NotifyInput {
    const what = request.friendly_name || request.tool_name;
    if (PhoneSignature.needed(request)) {
      return {
        title: `Approve ${what} on your phone`,
        body: request.details || "igni is waiting, and this call needs your phone's signature.",
        category: "approval",
        data: { requirement_id: request.requirement_id },
      };
    }
    return {
      title: `Allow ${what}?`,
      body: request.details || "igni is waiting for your answer.",
      category: "approval",
      data: { requirement_id: request.requirement_id },
    };
  }

  /** What to raise now, and the requests told about from here on: every
   *  open one, so one told about while hidden is not told again. While
   *  igni is in front nothing is raised, and what opened is counted as told. */
  static step(
    told: ReadonlySet<string>,
    open: OpenApprovals,
    inFront: boolean,
  ): { raise: HITLRequest[]; told: Set<string> } {
    const requests = open ?? [];
    const raise = inFront ? [] : requests.filter((r) => !told.has(r.requirement_id));
    return { raise, told: new Set(requests.map((r) => r.requirement_id)) };
  }
}

/** Raises an OS notification for each approval that opens while igni is not in front. */
export function useAskNotices(notifier: Pick<Notifier, "notify">, open: OpenApprovals): void {
  const told = useRef<Set<string>>(new Set());
  useEffect(() => {
    const next = AskNotices.step(told.current, open, AskNotices.inFront());
    told.current = next.told;
    for (const request of next.raise) void notifier.notify(AskNotices.notice(request));
  }, [notifier, open]);
}
