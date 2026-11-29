// @vitest-environment jsdom
/**
 * The zoomable image: the controls over the picture, the keys that zoom
 * it, the wheel that zooms it about the pointer, and the drag that
 * carries it across the pane.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ImageZoomView } from "./ImageZoomView";

const PANEL = { width: 800, height: 600 };
const NATURAL = { width: 1600, height: 1000 };

/** The image as the viewer sees it: a pane of a known size, a picture
 *  of a known size, and a scroll the test can read. */
function viewer() {
  const utils = render(<ImageZoomView src="data:image/png;base64,AAAA" alt="photo.png" />);
  const pane = utils.container.querySelector(".files-zoom-pane") as HTMLElement;
  const canvas = utils.container.querySelector(".files-zoom-canvas") as HTMLElement;
  const img = utils.container.querySelector("img") as HTMLImageElement;
  let top = 0;
  let left = 0;
  Object.defineProperty(pane, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = value;
    },
  });
  Object.defineProperty(pane, "scrollLeft", {
    configurable: true,
    get: () => left,
    set: (value: number) => {
      left = value;
    },
  });
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: NATURAL.width });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: NATURAL.height });
  fireEvent.load(img);
  return {
    ...utils,
    pane,
    canvas,
    img,
    scroll: () => ({ top, left }),
    level: () => screen.getByRole("button", { name: /fitted|click to fit/i }).textContent,
  };
}

/** A browser that says the person asked for less motion. */
function prefersReducedMotion(on: boolean): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: on && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

describe("ImageZoomView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: PANEL.width });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      value: PANEL.height,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("shows the picture fitted to the panel", () => {
    const { canvas, level } = viewer();
    expect(level()).toBe("Fit");
    expect(canvas.style.width).toBe("800px");
    expect(canvas.style.height).toBe("500px");
  });

  it("zooms in and out with the buttons", () => {
    const { level } = viewer();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(level()).toBe("100%");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(level()).toBe("150%");
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(level()).toBe("100%");
  });

  it("goes back to fitting the panel from the level", () => {
    const { level } = viewer();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(level()).toBe("100%");
    fireEvent.click(screen.getByRole("button", { name: /click to fit/i }));
    expect(level()).toBe("Fit");
  });

  it("fits the picture with the fit button", () => {
    const { level } = viewer();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Fit the image to the panel" }));
    expect(level()).toBe("Fit");
  });

  it("zooms with the command and control keys", () => {
    const { level } = viewer();
    fireEvent.keyDown(document, { key: "+", ctrlKey: true });
    expect(level()).toBe("100%");
    fireEvent.keyDown(document, { key: "-", ctrlKey: true });
    expect(level()).toBe("75%");
    fireEvent.keyDown(document, { key: "0", ctrlKey: true });
    expect(level()).toBe("Fit");
  });

  it("zooms with the plain plus and minus when nothing is being typed into", () => {
    const { level } = viewer();
    fireEvent.keyDown(document.body, { key: "+" });
    expect(level()).toBe("100%");
    fireEvent.keyDown(document.body, { key: "-" });
    expect(level()).toBe("75%");
  });

  it("leaves the keys alone while something is being typed into", () => {
    const { level } = viewer();
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "+" });
    expect(level()).toBe("Fit");
    input.remove();
  });

  it("zooms about the pointer with the wheel", () => {
    const { pane, level, scroll } = viewer();
    fireEvent.wheel(pane, { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 100 });
    expect(level()).not.toBe("Fit");
    expect(scroll().left).toBeGreaterThan(0);
  });

  it("moves the picture at once when the wheel zooms", () => {
    const { pane, img, level, scroll } = viewer();
    const before = scroll();
    fireEvent.wheel(pane, { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 100 });
    // The picture and the pane are where the wheel put them at once:
    // no timer advanced, no glide to wait for.
    expect(level()).not.toBe("Fit");
    expect(scroll().left).toBeGreaterThan(before.left);
    expect(img.style.transform).not.toBe("scale(0.5)");
  });

  it("keeps the point under the pointer while the wheel zooms", () => {
    const { pane, img, scroll } = viewer();
    fireEvent.wheel(pane, { ctrlKey: true, deltaY: -100, clientX: 400, clientY: 300 });
    const scale = Number(/scale\(([\d.]+)\)/.exec(img.style.transform)?.[1]);
    // The picture's own point under the pointer, in the picture's pixels.
    const natural = { x: 400 / 0.5, y: (300 - 50) / 0.5 };
    expect(natural.x * scale - scroll().left).toBeCloseTo(400);
    expect(natural.y * scale - scroll().top).toBeCloseTo(300);
  });

  it("does not glide the picture while the wheel zooms", () => {
    const { pane, img } = viewer();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(img.className).toContain("is-gliding");
    fireEvent.wheel(pane, { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 100 });
    expect(img.className).not.toContain("is-gliding");
  });

  it("scrolls the pane with a plain wheel", () => {
    const { pane, level } = viewer();
    fireEvent.wheel(pane, { deltaY: -400 });
    expect(level()).toBe("Fit");
  });

  it("toggles between fitting and the picture's own size on a double click", () => {
    const { pane, level } = viewer();
    fireEvent.doubleClick(pane);
    expect(level()).toBe("100%");
    fireEvent.doubleClick(pane);
    expect(level()).toBe("Fit");
  });

  it("drags the picture across the pane when it is bigger than the pane", () => {
    const { pane, scroll } = viewer();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.pointerDown(pane, { button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(pane, { clientX: 250, clientY: 270 });
    expect(scroll()).toEqual({ top: 30, left: 50 });
    fireEvent.pointerUp(pane, { clientX: 250, clientY: 270 });
    fireEvent.pointerMove(pane, { clientX: 100, clientY: 100 });
    expect(scroll()).toEqual({ top: 30, left: 50 });
  });

  it("does not drag the picture while it fits the pane", () => {
    const { pane, scroll } = viewer();
    fireEvent.pointerDown(pane, { button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(pane, { clientX: 250, clientY: 270 });
    expect(scroll()).toEqual({ top: 0, left: 0 });
  });

  it("puts the pane where the zoom goes at once when there is no motion wanted", () => {
    const restore = prefersReducedMotion(true);
    try {
      const { scroll } = viewer();
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      // The pane is where the zoom put it, without a glide.
      expect(scroll()).toEqual({ top: 200, left: 400 });
    } finally {
      restore();
    }
  });
});
