// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { scaledText } from "./build";
import { applyTextSize, textSize, watchTextSize } from "./textSize";

const root = document.documentElement;

afterEach(() => {
  root.removeAttribute("style");
  delete root.dataset.type;
});

describe("the iPhone's text size", () => {
  it("changes nothing at the size a phone comes with", () => {
    expect(textSize(17)).toEqual({ text: 1, title: 1, bar: 1, large: false });
  });

  it("grows the text in full, titles less and the bars least", () => {
    expect(textSize(23)).toEqual({ text: 1.353, title: 1.141, bar: 1.2, large: true });
  });

  it("stops at twice the size, and at iOS's smallest", () => {
    expect(textSize(53)).toEqual({ text: 2, title: 1.4, bar: 1.2, large: true });
    expect(textSize(10)).toEqual({ text: 0.824, title: 0.824, bar: 1, large: false });
  });

  it("keeps the styles' own sizes when the phone does not say", () => {
    expect(textSize(NaN).text).toBe(1);
  });

  it("marks the page, and unmarks it", () => {
    applyTextSize(root, textSize(28));
    expect(root.dataset.type).toBe("large");
    expect(root.style.getPropertyValue("--type-bar")).toBe("1.2");
    applyTextSize(root, textSize(17));
    expect(root.dataset.type).toBeUndefined();
    expect(root.style.getPropertyValue("--type-text")).toBe("1");
  });

  it("reads the size from a line it takes away again", () => {
    const before = root.children.length;
    const stop = watchTextSize();
    expect(root.children.length).toBe(before + 1);
    stop();
    expect(root.children.length).toBe(before);
  });
});

describe("the mobile build's stylesheets", () => {
  it("scale what is given in pixels or by a step", () => {
    expect(scaledText("font-size", "17px")).toBe("calc(17px * var(--type, 1))");
    expect(scaledText("font-size", "var(--text-sm)")).toBe("calc(var(--text-sm) * var(--type, 1))");
    expect(scaledText("line-height", "22px")).toBe("calc(22px * var(--type, 1))");
  });

  it("leave what follows something else, and what is not text", () => {
    for (const v of ["0.86em", "inherit", "100%"]) expect(scaledText("font-size", v)).toBeNull();
    expect(scaledText("line-height", "1.4")).toBeNull();
    expect(scaledText("width", "17px")).toBeNull();
    expect(scaledText("font-size", "calc(17px * var(--type, 1))")).toBeNull();
  });
});
