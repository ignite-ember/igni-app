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
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => frames.push(next));
  document.body.innerHTML = `
    <main class="main"><header><span class="phone-cat"></span></header>
      <div class="conversation-frame"><div class="conversation"></div><button class="scroll-to-bottom"></button></div>
      <section id="area"><div class="composer"></div></section></main>`;
  const finished = new Promise<void>((done) => (finish = done));
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    moved.set(this, frames);
    return { finished, cancel: () => moved.get(this) === frames && moved.delete(this) };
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
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
});

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
/** The page's own frames, by hand: the ride starts on the second. */
let frames: FrameRequestCallback[] = [];
const start = () => {
  while (frames.length) frames.shift()!(0);
};
const show = (keyboard = KEYBOARD) => ride(keyboard, () => (up = true), () => (up = false));
const hide = () => ride(-KEYBOARD, () => (up = false), () => (up = true));
const to = (selector: string) => moved.get($(selector))?.at(-1)?.transform;
const from = (selector: string) => moved.get($(selector))?.[0].transform;

describe("the chat on the keyboard", () => {
  it("waits for the keyboard to reach it, then goes with it", () => {
    // The keyboard comes 328 px up, 90 of them over the tab bar.
    const keyboard = path(328, 328, true, 0);
    const composer = path(238, 328, true, 0);
    expect(composer.filter((px) => px === 0).length).toBeGreaterThan(3);
    keyboard.forEach((px, i) => expect(composer[i]).toBeCloseTo(Math.max(0, px - 90), 6));
    expect(composer.at(-1)).toBe(238);
  });

  it.each([true, false])("starts from where it is, however late, and never steps (up: %s)", (rising) => {
    for (const late of [0, 40, 80, 120]) {
      const px = path(238, 328, rising, late);
      expect(px[0]).toBeCloseTo(rising ? 0 : 238, 6);
      expect(px.at(-1)).toBeCloseTo(rising ? 238 : 0, 6);
      const steps = px.slice(1).map((to, i) => (rising ? to - px[i] : px[i] - to));
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-9);
      expect(Math.max(...steps)).toBeLessThan(32);
    }
  });

  it("goes in front of the messages, which may stay where they are, until it lands", () => {
    $(".conversation").scrollTop = 200;
    const area = $("#area");
    show();
    expect(area.classList.contains("phone-ride-over")).toBe(true);
    land();
    expect(area.classList.contains("phone-ride-over")).toBe(false);
  });

  it("draws only the messages near the screen while it rides", () => {
    const list = $(".conversation");
    list.innerHTML = `<div data-item-index="0"></div><div data-item-index="1"></div>`;
    const [far, near] = Array.from(list.children) as HTMLElement[];
    far.getBoundingClientRect = () => ({ top: -5000, bottom: -4000 }) as DOMRect;
    near.getBoundingClientRect = () => ({ top: 100, bottom: 200 }) as DOMRect;
    show();
    expect([far.style.visibility, near.style.visibility]).toEqual(["hidden", ""]);
    land();
    expect(far.style.visibility).toBe("");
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
    start();
    expect(up).toBe(false);
    for (const part of ["#area", ".conversation", ".scroll-to-bottom", ".phone-cat"])
      expect(to(part), part).toBe("translateY(-300.00px)");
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
    start();
    expect(to("#area")).toBe("translateY(-300.00px)");
    expect(moved.has($(".conversation"))).toBe(false);
  });

  it("moves a short chat only by what no longer fits", () => {
    end = -250;
    show();
    start();
    expect(to(".conversation")).toBe("translateY(-50.00px)");
  });

  it("takes the layout first on the way down", () => {
    up = true;
    $(".conversation").scrollTop = 1300;
    hide();
    expect(from("#area")).toBe("translateY(-300.00px)");
    start();
    expect(up).toBe(false);
    expect($(".conversation").scrollTop).toBe(1000);
    expect([from("#area"), to("#area")]).toEqual(["translateY(-300.00px)", "translateY(0.00px)"]);
    expect(from(".conversation")).toBe("translateY(-300.00px)");
  });

  it("a ride cut short by another ends in its layout first", () => {
    show();
    hide();
    start();
    expect(from("#area")).toBe("translateY(-300.00px)");
    expect(up).toBe(false);
  });

  it("is left to the page's own easing under a page, or with less motion", () => {
    $(".main").classList.add("main--paged");
    expect(show()).toBe(false);
    $(".main").classList.remove("main--paged");
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(show()).toBe(false);
    expect(up).toBe(false);
  });
});
