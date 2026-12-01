/** A retried request as a live status in the toast stack: what is being
 *  retried and why, the attempt, how long until the next one, and the
 *  short confirmation once it goes through. Transient: it never enters
 *  the notifications history, and a request that runs out of retries
 *  becomes an ordinary error toast ({@link RetryStatus.gaveUpToast}). */

import { NotificationCategories } from "./categories";
import { IGNI_SOURCE, NotificationCard } from "./notificationCard";
import type { ToastInput } from "./notifier";

/** How long the "answered" confirmation stays, in ms. */
export const RECOVERED_MS = 2500;

/** What a retry attempt says about itself. */
export interface RetryAttempt {
  attempt: number;
  delayMs: number;
  /** When the status should go away with no news, from when it is shown. */
  dismissAfterMs: number;
  url?: string;
  /** The last attempt that will be made, when it is known. */
  maxAttempts?: number;
}

export type RetryPhase = "retrying" | "recovered";

export class RetryStatus {
  private constructor(
    readonly phase: RetryPhase,
    readonly attempt: RetryAttempt,
    /** When this attempt was shown, in ms. */
    readonly shownAt: number,
  ) {}

  /** The status for an attempt shown at `now`. */
  static retrying(attempt: RetryAttempt, now: number): RetryStatus {
    return new RetryStatus("retrying", attempt, now);
  }

  /** The same request, gone through. */
  recovered(): RetryStatus {
    return new RetryStatus("recovered", this.attempt, this.shownAt);
  }

  /** How long until it leaves on its own, from when it was shown. */
  get lifetimeMs(): number {
    return this.phase === "retrying" ? this.attempt.dismissAfterMs : RECOVERED_MS;
  }

  /** The backoff left at `now`, in ms. */
  msLeft(now: number): number {
    return Math.max(0, this.attempt.delayMs - (now - this.shownAt));
  }

  /** The backoff left at `now`, in whole seconds rounded up. */
  secondsLeft(now: number): number {
    return Math.ceil(this.msLeft(now) / 1000);
  }

  /** Who is not answering, in words. */
  get who(): string {
    const host = hostOf(this.attempt.url);
    return host || "A web page";
  }

  get title(): string {
    return this.phase === "retrying" ? `${this.who} didn't answer` : `${this.who} answered`;
  }

  /** Which attempt, and of how many when that is known. */
  get attemptText(): string {
    const max = this.attempt.maxAttempts;
    return max ? `attempt ${this.attempt.attempt} of ${max}` : `attempt ${this.attempt.attempt}`;
  }

  /** The line under the title at `now`. */
  body(now: number): string {
    if (this.phase === "recovered") return `Went through on attempt ${this.attempt.attempt}.`;
    const seconds = this.secondsLeft(now);
    const when = seconds > 0 ? `Trying again in ${seconds} s` : "Trying again now";
    return `${when} · ${this.attemptText}`;
  }

  /** The same line without the ticking seconds, for a screen reader. */
  get spokenBody(): string {
    if (this.phase === "recovered") return this.body(0);
    return `Trying again shortly, ${this.attemptText}.`;
  }

  /** The card it is drawn as. */
  card(): NotificationCard {
    const category = NotificationCategories.of(this.phase === "retrying" ? "connection" : "done");
    return new NotificationCard(
      category,
      category.severity,
      this.title,
      "",
      IGNI_SOURCE,
      "",
      "",
      "",
      false,
      null,
      false,
    );
  }

  /** The error toast it becomes when the retries run out. */
  gaveUpToast(): ToastInput {
    const tries = this.attempt.attempt;
    return {
      title: `${this.who} didn't answer`,
      body: `Gave up after ${tries} ${tries === 1 ? "attempt" : "attempts"}.`,
      category: "failed",
    };
  }
}

/** The host name of `url`; empty when there is none to read. */
function hostOf(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
