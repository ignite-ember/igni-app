// @vitest-environment jsdom
/** The live retry status: one card in the toast stack that updates in
 *  place per attempt, counts down, turns to "answered" on success, leaves
 *  on its own, and never becomes one of the toasts. */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpRetryAttemptEvent, HttpRetrySucceededEvent } from "../../chat/httpRetryEvents";
import type { ModelToast } from "../../clientState";
import { RetryStatus } from "../../notifications/retryStatus";
import { Toasts } from "../Toasts";
import { RetryStatusCard } from "./RetryStatusCard";
import { useRetryStatus } from "./useRetryStatus";

/** The overlay's wiring: the window model's toasts, with the status at their foot. */
function Stack({ toasts = [], onDismiss = () => {} }: { toasts?: ModelToast[]; onDismiss?: (id: string) => void }) {
  const [items] = useState(toasts);
  const retry = useRetryStatus();
  return (
    <Toasts
      items={items}
      onDismiss={onDismiss}
      status={retry.status && <RetryStatusCard status={retry.status} hold={retry.hold} />}
    />
  );
}

function attempt(push: { attempt?: number; delaySeconds?: number; url?: string }) {
  act(() => {
    window.dispatchEvent(new HttpRetryAttemptEvent(push));
  });
}

function succeed() {
  act(() => {
    window.dispatchEvent(new HttpRetrySucceededEvent());
  });
}

const card = () => document.querySelector<HTMLElement>(".retry-status");
const cards = () => document.querySelectorAll(".retry-status");
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the live retry status", () => {
  it("draws nothing until a request is retried", () => {
    const { container } = render(<Stack />);
    expect(container.innerHTML).toBe("");
  });

  it("shows what did not answer, the countdown and the attempt, as a status", () => {
    render(<Stack />);
    attempt({ attempt: 3, delaySeconds: 4, url: "https://api.github.com/repos" });
    const status = screen.getByRole("status");
    expect(status.classList.contains("retry-status")).toBe(true);
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(status.dataset.category).toBe("connection");
    expect(screen.getByText("api.github.com didn't answer")).toBeTruthy();
    expect(screen.getByText("Trying again in 4 s · attempt 3")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // Inside the toast stack, bottom right, not a slab of its own.
    expect(status.closest(".toasts")).toBeTruthy();
    expect(status.classList.contains("toast")).toBe(true);
  });

  it("counts the seconds down, and says now once the backoff is out", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 3 });
    expect(screen.getByText("Trying again in 3 s · attempt 2")).toBeTruthy();
    advance(1000);
    expect(screen.getByText("Trying again in 2 s · attempt 2")).toBeTruthy();
    advance(1000);
    expect(screen.getByText("Trying again in 1 s · attempt 2")).toBeTruthy();
    advance(1000);
    expect(screen.getByText("Trying again now · attempt 2")).toBeTruthy();
  });

  it("speaks a steady line, and keeps the ticking seconds from the screen reader", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 3 });
    const ticking = screen.getByText("Trying again in 3 s · attempt 2");
    expect(ticking.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText("Trying again shortly, attempt 2.").classList.contains("sr-only")).toBe(true);
  });

  it("runs a hairline down over the backoff", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 4 });
    const line = card()!.querySelector<HTMLElement>(".retry-status-progress > span")!;
    expect(line.style.animationDuration).toBe("4000ms");
    expect(line.style.animationDelay).toBe("0ms");
    expect(card()!.querySelector(".retry-status-progress")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("updates in place per attempt instead of stacking", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 5 });
    const first = card();
    attempt({ attempt: 3, delaySeconds: 5 });
    expect(cards()).toHaveLength(1);
    expect(card()).toBe(first);
    expect(screen.getByText("Trying again in 5 s · attempt 3")).toBeTruthy();
    expect(screen.queryByText(/attempt 2/)).toBeNull();
  });

  it("restarts its life with each attempt", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 2 });
    advance(2500);
    attempt({ attempt: 3, delaySeconds: 2 });
    advance(2500);
    expect(card()).toBeTruthy();
    advance(600);
    expect(card()).toBeNull();
  });

  it("leaves on its own once its backoff and a settle second are out", () => {
    render(<Stack />);
    attempt({ attempt: 3, delaySeconds: 2 });
    advance(2900);
    expect(card()).toBeTruthy();
    advance(200);
    expect(card()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("defaults a missing attempt and backoff instead of leaving at once", () => {
    render(<Stack />);
    attempt({});
    expect(screen.getByText(/attempt 2$/)).toBeTruthy();
    advance(1000);
    expect(card()).toBeTruthy();
    advance(200);
    expect(card()).toBeNull();
  });

  it("turns to answered on success, then leaves", () => {
    render(<Stack />);
    attempt({ attempt: 3, delaySeconds: 5, url: "https://x.dev/a" });
    const before = card();
    succeed();
    expect(card()).toBe(before);
    expect(card()!.classList.contains("retry-status--recovered")).toBe(true);
    expect(card()!.dataset.category).toBe("done");
    expect(screen.getByText("x.dev answered")).toBeTruthy();
    expect(screen.getAllByText("Went through on attempt 3.").length).toBeGreaterThan(0);
    expect(card()!.querySelector(".retry-status-progress")).toBeNull();
    expect(screen.getByRole("status")).toBe(card());
    advance(2400);
    expect(card()).toBeTruthy();
    advance(200);
    expect(card()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores a success with nothing shown, and a second success", () => {
    const { container } = render(<Stack />);
    succeed();
    expect(container.innerHTML).toBe("");
    attempt({ attempt: 2, delaySeconds: 1 });
    succeed();
    advance(2000);
    succeed();
    advance(1000);
    expect(card()).toBeNull();
  });

  it("is held while a pointer or focus is on it, and goes once let go", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 1 });
    fireEvent.mouseEnter(card()!);
    advance(5000);
    expect(card()).toBeTruthy();
    fireEvent.focus(card()!);
    fireEvent.mouseLeave(card()!);
    advance(5000);
    expect(card()).toBeTruthy();
    fireEvent.blur(card()!);
    advance(1900);
    expect(card()).toBeTruthy();
    advance(200);
    expect(card()).toBeNull();
  });

  it("starts an attempt held when the pointer is already on it", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 1 });
    fireEvent.mouseEnter(card()!);
    attempt({ attempt: 3, delaySeconds: 1 });
    advance(5000);
    expect(card()).toBeTruthy();
    fireEvent.mouseLeave(card()!);
    advance(2100);
    expect(card()).toBeNull();
  });

  it("starts an attempt held when focus is already in it", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 1 });
    fireEvent.focus(card()!);
    attempt({ attempt: 3, delaySeconds: 1 });
    advance(5000);
    expect(card()).toBeTruthy();
    fireEvent.blur(card()!);
    advance(2100);
    expect(card()).toBeNull();
  });

  it("counts a repeated hover once, so one leave lets it go", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 1 });
    fireEvent.mouseEnter(card()!);
    fireEvent.mouseEnter(card()!);
    fireEvent.mouseLeave(card()!);
    advance(2100);
    expect(card()).toBeNull();
  });

  it("never becomes one of the toasts or a notification", () => {
    const onDismiss = vi.fn();
    const toast: ModelToast = { id: "t1", text: "Export ready", kind: "success" };
    render(<Stack toasts={[toast]} onDismiss={onDismiss} />);
    attempt({ attempt: 2, delaySeconds: 1 });
    succeed();
    advance(3000);
    expect(onDismiss).not.toHaveBeenCalledWith(expect.stringMatching(/retry/));
    expect(screen.getByText("Export ready")).toBeTruthy();
    expect(document.querySelectorAll(".toast")).toHaveLength(1);
  });

  it("sits at the foot of the stack, under the toasts", () => {
    const toast: ModelToast = { id: "t1", text: "Export ready", kind: "success" };
    render(<Stack toasts={[toast]} />);
    attempt({ attempt: 2, delaySeconds: 1 });
    const stack = document.querySelector(".toasts")!;
    expect(stack.lastElementChild).toBe(card());
    expect(stack.children).toHaveLength(2);
  });

  it("offers no button live: nothing on the wire answers one", () => {
    render(<Stack />);
    attempt({ attempt: 2, delaySeconds: 1 });
    expect(card()!.querySelectorAll("button")).toHaveLength(0);
  });

  it("leaves no timer running when unmounted", () => {
    const { unmount } = render(<Stack />);
    attempt({ delaySeconds: 5 });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops listening once unmounted", () => {
    const { unmount } = render(<Stack />);
    unmount();
    attempt({ delaySeconds: 5 });
    expect(card()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("RetryStatusCard", () => {
  const retrying = (o: { maxAttempts?: number } = {}) =>
    RetryStatus.retrying({ attempt: 3, delayMs: 8000, dismissAfterMs: 9000, ...o }, Date.now());

  it("offers Try now and Stop when given them, and they reach their handlers", () => {
    const onTryNow = vi.fn();
    const onStop = vi.fn();
    render(<RetryStatusCard status={retrying({ maxAttempts: 5 })} onTryNow={onTryNow} onStop={onStop} />);
    expect(screen.getByText("Trying again in 8 s · attempt 3 of 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try now" }));
    expect(onTryNow).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onTryNow).toHaveBeenCalledTimes(1);
    const buttons = screen.getAllByRole("button");
    expect(buttons.every((b) => b.classList.contains("button"))).toBe(true);
  });

  it("offers only the button it is given", () => {
    render(<RetryStatusCard status={retrying()} onTryNow={() => {}} />);
    expect(screen.getByRole("button", { name: "Try now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    cleanup();
    render(<RetryStatusCard status={retrying()} onStop={() => {}} />);
    expect(screen.queryByRole("button", { name: "Try now" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("drops its buttons once answered", () => {
    render(<RetryStatusCard status={retrying().recovered()} onTryNow={() => {}} onStop={() => {}} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("does nothing when its words are clicked: there is nothing to open", () => {
    render(<RetryStatusCard status={retrying()} />);
    fireEvent.click(document.querySelector(".ncard-open")!);
    expect(card()).toBeTruthy();
  });

  it("stops ticking once the backoff is out", () => {
    render(<RetryStatusCard status={RetryStatus.retrying({ attempt: 2, delayMs: 1000, dismissAfterMs: 2000 }, Date.now())} />);
    expect(vi.getTimerCount()).toBe(1);
    advance(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not tick once answered", () => {
    render(<RetryStatusCard status={retrying().recovered()} />);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts the hairline part-way for a status shown earlier", () => {
    render(<RetryStatusCard status={RetryStatus.retrying({ attempt: 2, delayMs: 4000, dismissAfterMs: 5000 }, Date.now() - 1500)} />);
    expect(document.querySelector<HTMLElement>(".retry-status-progress > span")!.style.animationDelay).toBe("-1500ms");
    expect(screen.getByText("Trying again in 3 s · attempt 2")).toBeTruthy();
  });
});

describe("the retry status and backend banner styles", () => {
  const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "theme.css"), "utf8");
  /** Every rule whose selector names one of `prefixes`, with its body. */
  const rules = (...prefixes: string[]) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) => prefixes.some((p) => selector.includes(p)))
      .map(([, selector, body]) => `${selector.trim()} { ${body.trim()} }`);

  it("uses theme tokens only: no hex, no stripe, no gradient, no uppercase", () => {
    const ours = rules(".retry-status", ".backend-banner");
    expect(ours.length).toBeGreaterThan(8);
    for (const rule of ours) {
      /* A literal inside a token's own fallback is the token's value, not a colour chosen here. */
      expect(rule.replace(/var\(--[\w-]+,\s*#[0-9a-f]{3,8}\b/gi, "var(--token")).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(rule).not.toMatch(/border-left/);
      expect(rule).not.toMatch(/gradient/);
      expect(rule).not.toMatch(/uppercase/);
    }
  });

  it("answers the app's theme switch, never the OS's dark query alone", () => {
    expect(css).not.toMatch(/prefers-color-scheme:\s*dark\)[^@]*retry-status/);
    expect(css).not.toMatch(/retry-banner/);
  });

  it("hides the running hairline when motion is reduced", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.retry-status-progress\s*\{\s*display: none;/);
  });
});
