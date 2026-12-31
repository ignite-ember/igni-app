// @vitest-environment jsdom
/** What moves with the keyboard, by how much, and which layout it ends in. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { land, path, ready, ride } from "./keyboardRide";

const KEYBOARD = 300;
let up = false;
let end = 1000;
let moved: Map<Element, Keyframe[]>;
let finish: () => void;

beforeEach(() => {
  up = false;
  end = 1000;
  moved = new Map();
  document.body.innerHTML = `
    <main class="main"><header><span class="phone-cat"></span></header>
      <div class="conversation-frame"><div class="conversation"></div><button class="scroll-to-bottom"></button></div>
      <section id="area"><div class="composer"></div></section></main>`;
  const finished = new Promise<void>((done) => (finish = done));
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    moved.set(this, frames);
    return { finished, cancel: () => moved.delete(this) };
  }) as never;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ top: up ? 700 - KEYBOARD : 700 }) as DOMRect,
  );
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => end + 600);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => (up ? 600 - KEYBOARD : 600));
});

afterEach(() => {
  land();
  vi.restoreAllMocks();
  delete (Element.prototype as { animate?: unknown }).animate;
});

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const show = (keyboard = KEYBOARD) => ride(keyboard, () => (up = true), () => (up = false));
const hide = () => ride(-KEYBOARD, () => (up = false), () => (up = true));
const to = (selector: string) => moved.get($(selector))?.at(-1)?.transform;
const from = (selector: string) => moved.get($(selector))?.[0].transform;

describe("the chat on the keyboard", () => {
  it("waits for the keyboard to reach it, then goes with it", () => {
    // The keyboard comes 328 px up, 90 of them over the tab bar.
    const keyboard = path(328, 328, true);
    const composer = path(238, 328, true);
    expect(composer.filter((px) => px === 0).length).toBeGreaterThan(3);
    keyboard.forEach((px, i) => expect(composer[i]).toBeCloseTo(Math.max(0, px - 90), 6));
    expect(composer.at(-1)).toBe(238);
    const back = path(238, 328, false);
    path(328, 328, false).forEach((px, i) => expect(back[i]).toBeCloseTo(Math.max(0, px - 90), 6));
    expect(back.at(-1)).toBe(0);
  });

  it("has its layers made before it moves, and gives them back as it lands", () => {
    const area = $("#area");
    ready();
    expect(area.style.willChange).toBe("transform");
    show();
    expect(area.style.willChange).toBe("transform");
    land();
    expect(area.style.willChange).toBe("");
  });

  it("gives them back when no keyboard comes", () => {
    vi.useFakeTimers();
    ready();
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();
    expect($("#area").style.willChange).toBe("");
  });

  it("hides the caret, which iOS would leave behind, until it lands", () => {
    const field = $(".composer");
    field.tabIndex = 0;
    field.focus();
    show();
    expect(field.style.caretColor).toBe("transparent");
    land();
    expect(field.style.caretColor).toBe("");
  });

  it("moves up first, and takes the new layout as it lands, at the end of the chat", async () => {
    $(".conversation").scrollTop = 1000;
    expect(show()).toBe(true);
    expect(up).toBe(false);
    for (const part of ["#area", ".conversation", ".scroll-to-bottom", ".phone-cat"])
      expect(to(part), part).toBe("translateY(-300px)");
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(up).toBe(true);
    expect($(".conversation").scrollTop).toBe(1300);
    expect(moved.size).toBe(0);
  });

  it("leaves the messages where they are when reading further up", () => {
    $(".conversation").scrollTop = 200;
    show();
    expect(to("#area")).toBe("translateY(-300px)");
    expect(moved.has($(".conversation"))).toBe(false);
  });

  it("moves a short chat only by what no longer fits", () => {
    end = -250;
    show();
    expect(to(".conversation")).toBe("translateY(-50px)");
  });

  it("takes the layout first on the way down", () => {
    up = true;
    $(".conversation").scrollTop = 1300;
    hide();
    expect(up).toBe(false);
    expect($(".conversation").scrollTop).toBe(1000);
    expect([from("#area"), to("#area")]).toEqual(["translateY(-300px)", "translateY(0px)"]);
    expect(from(".conversation")).toBe("translateY(-300px)");
  });

  it("a ride cut short by another ends in its layout first", () => {
    show();
    hide();
    expect(from("#area")).toBe("translateY(-300px)");
    expect(up).toBe(false);
  });

  it("is left to the page's own easing under a page, or with less motion", () => {
    $(".main").classList.add("main--paged");
    expect(show()).toBe(false);
    $(".main").classList.remove("main--paged");
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(show()).toBe(false);
    vi.unstubAllGlobals();
    expect(up).toBe(false);
  });
});
