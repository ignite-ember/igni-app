import { describe, expect, it, vi } from "vitest";

import { Notifier } from "./notifier";
import { ToastTone } from "./toastTone";
import { RECOVERED_MS, RetryStatus, type RetryAttempt } from "./retryStatus";

const attempt = (o: Partial<RetryAttempt> = {}): RetryAttempt => ({
  attempt: 2,
  delayMs: 4000,
  dismissAfterMs: 5000,
  ...o,
});

describe("RetryStatus", () => {
  it("says what did not answer, the countdown and the attempt", () => {
    const s = RetryStatus.retrying(attempt({ url: "https://api.github.com/repos?x=1" }), 1000);
    expect(s.phase).toBe("retrying");
    expect(s.title).toBe("api.github.com didn't answer");
    expect(s.body(1000)).toBe("Trying again in 4 s · attempt 2");
    expect(s.body(1001)).toBe("Trying again in 4 s · attempt 2");
    expect(s.body(2000)).toBe("Trying again in 3 s · attempt 2");
    expect(s.body(4999)).toBe("Trying again in 1 s · attempt 2");
    expect(s.body(5000)).toBe("Trying again now · attempt 2");
    expect(s.body(9000)).toBe("Trying again now · attempt 2");
  });

  it("names a web page when there is no address to read", () => {
    expect(RetryStatus.retrying(attempt(), 0).who).toBe("A web page");
    expect(RetryStatus.retrying(attempt({ url: "not a url" }), 0).who).toBe("A web page");
    expect(RetryStatus.retrying(attempt({ url: "" }), 0).title).toBe("A web page didn't answer");
  });

  it("counts against the last attempt when it is known", () => {
    const s = RetryStatus.retrying(attempt({ attempt: 3, maxAttempts: 5 }), 0);
    expect(s.attemptText).toBe("attempt 3 of 5");
    expect(s.body(0)).toBe("Trying again in 4 s · attempt 3 of 5");
    expect(s.spokenBody).toBe("Trying again shortly, attempt 3 of 5.");
  });

  it("keeps the spoken line still while the seconds tick", () => {
    const s = RetryStatus.retrying(attempt(), 0);
    expect(s.spokenBody).toBe("Trying again shortly, attempt 2.");
    expect(s.spokenBody).not.toMatch(/\d s/);
  });

  it("measures the backoff left from when it was shown", () => {
    const s = RetryStatus.retrying(attempt({ delayMs: 2500 }), 100);
    expect(s.msLeft(100)).toBe(2500);
    expect(s.msLeft(1100)).toBe(1500);
    expect(s.msLeft(2600)).toBe(0);
    expect(s.msLeft(9999)).toBe(0);
    expect(s.secondsLeft(1100)).toBe(2);
    expect(s.secondsLeft(1601)).toBe(1);
  });

  it("lives for its backoff and settle while retrying, briefly once answered", () => {
    const s = RetryStatus.retrying(attempt({ dismissAfterMs: 7000 }), 0);
    expect(s.lifetimeMs).toBe(7000);
    const done = s.recovered();
    expect(done.lifetimeMs).toBe(RECOVERED_MS);
    expect(RECOVERED_MS).toBe(2500);
  });

  it("turns to answered on the attempt that went through", () => {
    const done = RetryStatus.retrying(attempt({ attempt: 3, url: "https://x.dev/a" }), 0).recovered();
    expect(done.phase).toBe("recovered");
    expect(done.title).toBe("x.dev answered");
    expect(done.body(0)).toBe("Went through on attempt 3.");
    expect(done.spokenBody).toBe("Went through on attempt 3.");
    expect(done.shownAt).toBe(0);
  });

  it("wears the connection badge while retrying and the finished one once answered", () => {
    const s = RetryStatus.retrying(attempt({ url: "https://x.dev" }), 0);
    const card = s.card();
    expect(card.category.key).toBe("connection");
    expect(card.title).toBe("x.dev didn't answer");
    expect(card.body).toBe("");
    expect(card.source).toBe("igni");
    expect(card.action).toBeNull();
    expect(card.button).toBe(false);
    expect(card.unread).toBe(false);
    expect(card.when).toBe("");
    expect(card.hue).toBe("var(--notify-hue-connection)");
    expect(s.recovered().card().category.key).toBe("done");
  });

  it("becomes an ordinary error toast when the retries run out", () => {
    const toast = RetryStatus.retrying(attempt({ attempt: 11, url: "https://x.dev" }), 0).gaveUpToast();
    expect(toast).toEqual({ title: "x.dev didn't answer", body: "Gave up after 11 attempts.", category: "failed" });
    expect(RetryStatus.retrying(attempt({ attempt: 1 }), 0).gaveUpToast().body).toBe("Gave up after 1 attempt.");
  });

  it("is shown by the notifier as an error toast, which interrupts", () => {
    const windowModel = { toast: vi.fn(), dismissToast: vi.fn() };
    const notifier = new Notifier(windowModel, { notify: vi.fn(async () => false) });
    notifier.toast(RetryStatus.retrying(attempt({ attempt: 4 }), 0).gaveUpToast());
    expect(windowModel.toast).toHaveBeenCalledWith({
      text: "A web page didn't answer",
      kind: "error",
      body: "Gave up after 4 attempts.",
      target: null,
      category: "failed",
    });
    expect(ToastTone.of("error").role).toBe("alert");
  });
});
