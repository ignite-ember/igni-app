// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { focusScrollingCode } from "./codeFocus";

function pre(scroll: number, client: number, tabindex?: string): HTMLElement {
  const el = document.createElement("pre");
  if (tabindex !== undefined) el.setAttribute("tabindex", tabindex);
  vi.spyOn(el, "scrollWidth", "get").mockReturnValue(scroll);
  vi.spyOn(el, "clientWidth", "get").mockReturnValue(client);
  return el;
}

describe("focusScrollingCode", () => {
  it("gives a block that scrolls sideways a tab stop, and takes it back once it fits", () => {
    const root = document.createElement("div");
    const wide = pre(600, 345);
    root.append(wide);
    focusScrollingCode(root);
    expect(wide.getAttribute("tabindex")).toBe("0");

    vi.spyOn(wide, "scrollWidth", "get").mockReturnValue(345);
    focusScrollingCode(root);
    expect(wide.hasAttribute("tabindex")).toBe(false);
  });

  it("finds the highlighted block's <code>, which is what scrolls", () => {
    const root = document.createElement("div");
    const outer = pre(345, 345);
    const code = document.createElement("code");
    vi.spyOn(code, "scrollWidth", "get").mockReturnValue(700);
    vi.spyOn(code, "clientWidth", "get").mockReturnValue(345);
    outer.append(code);
    root.append(outer);
    focusScrollingCode(root);
    expect(code.getAttribute("tabindex")).toBe("0");
    expect(outer.hasAttribute("tabindex")).toBe(false);
  });

  it("leaves blocks that fit, and a tabindex it did not set, alone", () => {
    const root = document.createElement("div");
    const fits = pre(300, 345);
    const owned = pre(300, 345, "-1");
    root.append(fits, owned);
    focusScrollingCode(root);
    expect(fits.hasAttribute("tabindex")).toBe(false);
    expect(owned.getAttribute("tabindex")).toBe("-1");
  });
});
