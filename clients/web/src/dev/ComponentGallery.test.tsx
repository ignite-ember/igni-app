// @vitest-environment jsdom
/**
 * The component gallery draws every one of its sections, each with its
 * items, and no item falls back to its "could not render" box.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ComponentGallery, GALLERY_SECTIONS } from "./ComponentGallery";

/** jsdom has no `matchMedia`; the theme toggle asks it in `auto`. */
if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }),
  });
}

/** Nor `ResizeObserver`, which the sidebar and the conversation list use. */
if (!("ResizeObserver" in globalThis)) {
  class NoResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: NoResizeObserver });
}

/** The whole page is ~200 items: a slow CI runner takes several seconds
 *  to mount it, past vitest's 5 s default. */
const RENDER_TIMEOUT_MS = 60_000;

describe("the component gallery", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders every section with its items and no render failures", async () => {
    const warn = vi.spyOn(console, "warn");
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<ComponentGallery />));
    });

    for (const { id, title } of GALLERY_SECTIONS) {
      const section = container.querySelector(`[data-gallery-section="${id}"]`);
      expect(section, `section ${id}`).not.toBeNull();
      expect(section!.querySelectorAll("[data-gallery-item]").length, `${id} items`).toBeGreaterThan(0);
      const link = container.querySelector(`.gallery-toc a[href="#${id}"]`);
      expect(link?.textContent).toContain(title);
    }
    const failed = [...container.querySelectorAll(".gallery-render-error")].map((e) => e.textContent);
    expect(failed).toEqual([]);
    expect(warn.mock.calls.filter((c) => String(c[0]).startsWith("[gallery]"))).toEqual([]);
  }, RENDER_TIMEOUT_MS);

  it("captions every item with its file", async () => {
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<ComponentGallery />));
    });
    const items = [...container.querySelectorAll("[data-gallery-item]")];
    expect(items.length).toBeGreaterThan(50);
    for (const item of items) {
      expect(item.querySelector(".gallery-caption-path")?.textContent, item.getAttribute("data-gallery-item") ?? "").toBeTruthy();
    }
  }, RENDER_TIMEOUT_MS);
});
