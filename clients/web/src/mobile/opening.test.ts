// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OPENING_MARK, markTransform } from "./OpeningMark";
import { BIG_CAT, catTransform, centreTransform } from "../components/ChatCat";
import {
  DOTS_MS,
  GLIDE_IN_MS,
  POP_MS,
  catReady,
  holdsCat,
  openingDots,
  openingPhase,
  resetOpening,
  startOpening,
  watchOpening,
} from "./opening";

/** The document's reduced-motion setting. */
function motion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: reduce && query.includes("reduced-motion"), media: query })),
  );
  window.matchMedia = globalThis.matchMedia;
}

const phase = () => document.documentElement.dataset.opening;

describe("the opening", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    motion(false);
  });

  afterEach(() => {
    resetOpening();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("covers the page as it comes up and holds the cat in the middle", () => {
    startOpening();
    expect(phase()).toBe("cover");
    expect(holdsCat()).toBe(true);
  });

  it("pops the cat in once it is drawn, then lets it go as the rest fades in", () => {
    startOpening();
    catReady();
    expect(phase()).toBe("cat");
    expect(holdsCat()).toBe(true);

    vi.advanceTimersByTime(POP_MS);
    expect(phase()).toBe("cat");
    vi.advanceTimersByTime(400);
    expect(phase()).toBe("in");
    expect(holdsCat()).toBe(false);

    vi.advanceTimersByTime(GLIDE_IN_MS);
    expect(phase()).toBeUndefined();
    expect(openingPhase()).toBe("done");
  });

  it("turns the gliding cat into its dots for the first part of the way", () => {
    startOpening();
    catReady();
    expect(openingDots()).toBe(false);
    vi.advanceTimersByTime(POP_MS + 200);
    expect(phase()).toBe("in");
    expect(openingDots()).toBe(true);
    vi.advanceTimersByTime(DOTS_MS);
    expect(openingDots()).toBe(false);
    expect(phase()).toBe("in");
  });

  it("has no dots when no cat glides", () => {
    startOpening();
    vi.advanceTimersByTime(2000);
    expect(phase()).toBe("in");
    expect(openingDots()).toBe(false);
  });

  it("tells the cat when to glide", () => {
    const seen: string[] = [];
    const stop = watchOpening(() => seen.push(openingPhase()));
    startOpening();
    catReady();
    vi.runAllTimers();
    stop();
    expect(seen).toEqual(["cover", "cat", "in", "done"]);
  });

  it("lifts without a cat when none comes, as on a page or signing in", () => {
    startOpening();
    vi.advanceTimersByTime(1000);
    expect(phase()).toBe("cover");
    vi.advanceTimersByTime(1000);
    expect(phase()).toBe("in");
    vi.runAllTimers();
    expect(phase()).toBeUndefined();
  });

  it("takes a late cat as a cat in its place, with no pop", () => {
    startOpening();
    vi.runAllTimers();
    catReady();
    expect(openingPhase()).toBe("done");
    expect(holdsCat()).toBe(false);
  });

  it("with reduced motion, leaves the cat in its place and only fades the rest in", () => {
    motion(true);
    startOpening();
    expect(holdsCat()).toBe(false);
    catReady();
    expect(phase()).toBe("in");
    expect(openingDots()).toBe(false);
  });
});

describe("markTransform", () => {
  it("takes the mark from the middle of the screen onto the empty chat's mark", () => {
    const target = { left: 167, top: 300, width: 56, height: 56 };
    expect(markTransform(390, 844, target)).toBe(
      `translate(0px, ${300 + 28 - 422}px) scale(${56 / OPENING_MARK})`,
    );
  });

  it("grows it a little in its place with no mark to land on, or one off the screen", () => {
    expect(markTransform(390, 844, null)).toBe("translate(0px, 0px) scale(1.15)");
    expect(markTransform(390, 844, { left: 420, top: 300, width: 56, height: 56 })).toBe(
      "translate(0px, 0px) scale(1.15)",
    );
    expect(markTransform(390, 844, { left: 0, top: 0, width: 0, height: 0 })).toBe(
      "translate(0px, 0px) scale(1.15)",
    );
  });
});

describe("centreTransform", () => {
  it("takes the cat, at its big size, to the middle of the screen", () => {
    const box = { left: 58, top: 13 };
    const left = (402 - BIG_CAT) / 2 - 58;
    const top = (874 - BIG_CAT) / 2 - 13;
    expect(centreTransform(box, 402, 874)).toBe(`translate(${left}px, ${top}px) scale(1)`);
  });

  it("is the empty chat's spot when that spot is the middle of the screen", () => {
    const box = { left: 58, top: 13 };
    const spot = { left: (402 - BIG_CAT) / 2, top: (874 - BIG_CAT) / 2 };
    expect(centreTransform(box, 402, 874)).toBe(catTransform(box, spot, null));
  });
});
