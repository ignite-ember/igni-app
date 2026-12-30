// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOLD_MS, watchLongPress } from "./longPress";

/** A touch on `el` at (x, y): jsdom has no Touch, so a touch-shaped point. */
function touch(el: Element, type: string, x = 10, y = 10): void {
  const down = type === "touchend" ? [] : [{ clientX: x, clientY: y, target: el }];
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(e, { touches: { value: down }, changedTouches: { value: [{ clientX: x, clientY: y }] } });
  el.dispatchEvent(e);
}

describe("watchLongPress", () => {
  let stop: () => void;
  let message: HTMLElement;
  let text: HTMLElement;
  let elsewhere: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<div class="msg-user"><p>Why does the build fail?</p><button>Edit</button></div><p id="reply">The tests pass.</p>';
    message = document.querySelector(".msg-user")!;
    text = message.querySelector("p")!;
    elsewhere = document.getElementById("reply")!;
  });

  afterEach(() => {
    stop?.();
    vi.useRealTimers();
  });

  it("marks a held message, and a touch elsewhere puts its actions away", () => {
    stop = watchLongPress(document, { sendContextMenu: false });
    touch(text, "touchstart");
    vi.advanceTimersByTime(HOLD_MS);
    touch(text, "touchend");
    expect(message.hasAttribute("data-held")).toBe(true);

    // Its own actions stay while they are used.
    touch(message.querySelector("button")!, "touchstart");
    expect(message.hasAttribute("data-held")).toBe(true);

    touch(elsewhere, "touchstart");
    expect(message.hasAttribute("data-held")).toBe(false);
  });

  it("a tap, or a finger that moves, is not a hold", () => {
    stop = watchLongPress(document, { sendContextMenu: false });
    touch(text, "touchstart");
    vi.advanceTimersByTime(HOLD_MS - 100);
    touch(text, "touchend");
    vi.advanceTimersByTime(200);
    expect(message.hasAttribute("data-held")).toBe(false);

    touch(text, "touchstart", 10, 10);
    touch(text, "touchmove", 10, 40);
    vi.advanceTimersByTime(HOLD_MS);
    expect(message.hasAttribute("data-held")).toBe(false);
  });

  it("on iOS sends the right-click's contextmenu where the finger is", () => {
    const menus: MouseEvent[] = [];
    elsewhere.addEventListener("contextmenu", (e) => menus.push(e));
    stop = watchLongPress(document, { sendContextMenu: true });
    touch(elsewhere, "touchstart", 30, 70);
    vi.advanceTimersByTime(HOLD_MS);
    expect(menus).toHaveLength(1);
    expect([menus[0].clientX, menus[0].clientY]).toEqual([30, 70]);
  });

  it("sends none where the system sends its own (Android)", () => {
    const menus: Event[] = [];
    elsewhere.addEventListener("contextmenu", (e) => menus.push(e));
    stop = watchLongPress(document, { sendContextMenu: false });
    touch(elsewhere, "touchstart");
    vi.advanceTimersByTime(HOLD_MS);
    expect(menus).toHaveLength(0);
  });

  it("letting go of a hold doesn't also tap what was held", () => {
    const clicks = vi.fn();
    elsewhere.addEventListener("click", clicks);
    stop = watchLongPress(document, { sendContextMenu: false });
    touch(elsewhere, "touchstart");
    vi.advanceTimersByTime(HOLD_MS);
    touch(elsewhere, "touchend");
    elsewhere.click();
    expect(clicks).not.toHaveBeenCalled();

    // The next tap is a tap.
    elsewhere.click();
    expect(clicks).toHaveBeenCalledTimes(1);
  });
});
