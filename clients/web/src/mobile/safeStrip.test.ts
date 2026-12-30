// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { stripSide, watchSafeStrip } from "./safeStrip";

describe("status strip", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--safe-area-inset-right");
    delete document.documentElement.dataset.safeStrip;
  });

  it("is a side inset on one side only", () => {
    // The iPhone Duo: its clock and camera down the right edge.
    expect(stripSide(0, 84)).toBe("right");
    expect(stripSide(84, 0)).toBe("left");
    // An iPhone on its side: the island's side and its mirror.
    expect(stripSide(62, 62)).toBeNull();
    // An iPhone upright, or an iPad.
    expect(stripSide(0, 0)).toBeNull();
  });

  it("marks the root while there is one, and unmarks it when stopped", () => {
    const view = document.defaultView!;
    const real = view.getComputedStyle.bind(view);
    let right = "84px";
    view.getComputedStyle = ((el: Element) => {
      const s = real(el);
      return el.getAttribute("aria-hidden") === "true"
        ? ({ ...s, paddingLeft: "0px", paddingRight: right } as CSSStyleDeclaration)
        : s;
    }) as typeof view.getComputedStyle;
    try {
      const stop = watchSafeStrip(document);
      expect(document.documentElement.dataset.safeStrip).toBe("right");
      right = "0px";
      view.dispatchEvent(new Event("resize"));
      expect(document.documentElement.dataset.safeStrip).toBeUndefined();
      right = "84px";
      view.dispatchEvent(new Event("resize"));
      stop();
      expect(document.documentElement.dataset.safeStrip).toBeUndefined();
    } finally {
      view.getComputedStyle = real;
    }
  });
});
