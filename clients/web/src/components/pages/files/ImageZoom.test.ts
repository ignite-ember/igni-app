// @vitest-environment node
/**
 * The zoom of an image: the scale that fits the panel, the levels the
 * buttons step through, and the scroll that keeps the point a zoom was
 * about under the pointer.
 */

import { describe, expect, it } from "vitest";

import { ImageZoom, MAX_SCALE, MIN_SCALE } from "./ImageZoom";

/** A zoom of a 1600x1000 picture in an 800x600 panel. */
function zoomed(): ImageZoom {
  const zoom = new ImageZoom();
  zoom.setImageSize(1600, 1000);
  zoom.setPanelSize(800, 600);
  return zoom;
}

describe("ImageZoom", () => {
  it("fits the picture to the panel", () => {
    const zoom = zoomed();
    expect(zoom.fitScale()).toBe(0.5);
    expect(zoom.isFit()).toBe(true);
    expect(zoom.view.label).toBe("Fit");
    expect(zoom.view.width).toBe(800);
    expect(zoom.view.height).toBe(500);
    expect(zoom.view.pannable).toBe(false);
  });

  it("fits on the longer side, so a picture never overflows the panel", () => {
    const zoom = new ImageZoom();
    zoom.setImageSize(1600, 400);
    zoom.setPanelSize(800, 600);
    expect(zoom.fitScale()).toBe(0.5);
    expect(zoom.view.height).toBe(200);
  });

  it("enlarges a small picture to fill the panel", () => {
    const zoom = new ImageZoom();
    zoom.setImageSize(100, 100);
    zoom.setPanelSize(800, 600);
    expect(zoom.fitScale()).toBe(6);
  });

  it("keeps the scale of a fitted picture when the panel changes", () => {
    const zoom = zoomed();
    zoom.setPanelSize(400, 300);
    expect(zoom.fitScale()).toBe(0.25);
    expect(zoom.view.label).toBe("Fit");
  });

  it("keeps the scale of a picture that was zoomed when the panel changes", () => {
    const zoom = zoomed();
    zoom.zoomIn(zoom.centre(), { x: 0, y: 0 });
    zoom.setPanelSize(400, 300);
    expect(zoom.view.scale).toBe(1);
    expect(zoom.isFit()).toBe(false);
  });

  it("steps up to nice levels, and from the fit scale to the picture's own size", () => {
    const zoom = zoomed();
    expect(zoom.zoomIn(zoom.centre(), { x: 0, y: 0 }).view.label).toBe("100%");
    expect(zoom.zoomIn(zoom.centre(), { x: 0, y: 0 }).view.label).toBe("150%");
    expect(zoom.zoomIn(zoom.centre(), { x: 0, y: 0 }).view.label).toBe("200%");
  });

  it("steps down to nice levels", () => {
    const zoom = zoomed();
    zoom.zoomIn(zoom.centre(), { x: 0, y: 0 });
    expect(zoom.zoomOut(zoom.centre(), { x: 0, y: 0 }).view.label).toBe("75%");
    // The fit scale is one of the levels, and is called "Fit".
    expect(zoom.zoomOut(zoom.centre(), { x: 0, y: 0 }).view.label).toBe("Fit");
    expect(zoom.zoomOut(zoom.centre(), { x: 0, y: 0 }).view.label).toBe("25%");
  });

  it("holds the zoom between the smallest and the largest scale", () => {
    const zoom = zoomed();
    for (let i = 0; i < 40; i++) zoom.zoomIn(zoom.centre(), { x: 0, y: 0 });
    expect(zoom.view.scale).toBe(MAX_SCALE);
    expect(zoom.view.label).toBe("1000%");
    for (let i = 0; i < 40; i++) zoom.zoomOut(zoom.centre(), { x: 0, y: 0 });
    expect(zoom.view.scale).toBe(MIN_SCALE);
    expect(zoom.view.label).toBe("10%");
  });

  it("clamps a wheel zoom to the same range", () => {
    const zoom = zoomed();
    expect(zoom.zoomBy(1000, zoom.centre(), { x: 0, y: 0 }).view.scale).toBe(MAX_SCALE);
    expect(zoom.zoomBy(0.00001, zoom.centre(), { x: 0, y: 0 }).view.scale).toBe(MIN_SCALE);
    expect(zoom.zoomBy(-1, zoom.centre(), { x: 0, y: 0 }).view.scale).toBe(MIN_SCALE);
  });

  it("zooms at least three times as fast as the wheel used to", () => {
    const zoom = zoomed();
    const before = zoom.view.scale;
    zoom.zoomByWheel(-100, zoom.centre(), { x: 0, y: 0 });
    const factor = zoom.view.scale / before;
    // The gain the wheel had before: a notch of 100 moved the scale by
    // this much, and the wheel now moves at least three times as fast.
    const was = Math.exp(-100 * 0.0015);
    expect(factor).toBeGreaterThanOrEqual(was ** 3);
  });

  it("keeps one wheel event from jumping the scale", () => {
    const zoom = zoomed();
    const before = zoom.view.scale;
    zoom.zoomByWheel(-1000, zoom.centre(), { x: 0, y: 0 });
    expect(zoom.view.scale / before).toBeLessThanOrEqual(2);
  });

  it("keeps the point the wheel was about under the pointer", () => {
    const zoom = zoomed();
    const anchor = { x: 200, y: 150 };
    const outcome = zoom.zoomByWheel(-100, anchor, { x: 0, y: 0 });
    const natural = { x: 200 / 0.5, y: (150 - 50) / 0.5 };
    expect(natural.x * outcome.view.scale - outcome.scroll.x).toBeCloseTo(anchor.x);
    expect(natural.y * outcome.view.scale - outcome.scroll.y).toBeCloseTo(anchor.y);
  });

  it("keeps the point the zoom was about under the pointer", () => {
    const zoom = zoomed();
    const anchor = { x: 200, y: 150 };
    const outcome = zoom.zoomIn(anchor, { x: 0, y: 0 });
    // The picture's own point under the anchor: the fitted picture sits
    // 50px below the top of the panel, so the point is that much higher.
    const natural = { x: 200 / 0.5, y: (150 - 50) / 0.5 };
    expect(outcome.scroll.x).toBeCloseTo(natural.x * 1 - anchor.x);
    expect(outcome.scroll.y).toBeCloseTo(natural.y * 1 - anchor.y);
    // Which is the anchor again: the picture's point minus the scroll.
    expect(natural.x * outcome.view.scale - outcome.scroll.x).toBeCloseTo(anchor.x);
    expect(natural.y * outcome.view.scale - outcome.scroll.y).toBeCloseTo(anchor.y);
  });

  it("keeps the point under the pointer when the picture is centred", () => {
    const zoom = zoomed();
    const anchor = { x: 400, y: 300 };
    const outcome = zoom.zoomIn(anchor, { x: 0, y: 0 });
    const natural = { x: 400 / 0.5, y: (300 - 50) / 0.5 };
    expect(outcome.scroll.x).toBeCloseTo(natural.x * 1 - anchor.x);
    expect(outcome.scroll.y).toBeCloseTo(natural.y * 1 - anchor.y);
  });

  it("scrolls no further than the picture reaches", () => {
    const zoom = zoomed();
    const outcome = zoom.zoomIn({ x: 0, y: 0 }, { x: 0, y: 0 });
    expect(outcome.scroll.x).toBe(0);
    expect(outcome.scroll.y).toBe(0);
  });

  it("toggles between fitting the panel and the picture's own size", () => {
    const zoom = zoomed();
    const toggled = zoom.toggleFit({ x: 0, y: 0 });
    expect(toggled.view.scale).toBe(1);
    expect(toggled.view.label).toBe("100%");
    expect(toggled.view.fit).toBe(false);
    const back = zoom.toggleFit({ x: 0, y: 0 });
    expect(back.view.scale).toBe(0.5);
    expect(back.view.label).toBe("Fit");
    expect(back.view.fit).toBe(true);
  });

  it("goes back to fitting the panel", () => {
    const zoom = zoomed();
    zoom.zoomIn(zoom.centre(), { x: 0, y: 0 });
    const outcome = zoom.fit({ x: 400, y: 200 });
    expect(outcome.view.label).toBe("Fit");
    expect(outcome.scroll.x).toBe(0);
    expect(outcome.scroll.y).toBe(0);
  });

  it("says the picture can be dragged once it is bigger than the panel", () => {
    const zoom = zoomed();
    expect(zoom.view.pannable).toBe(false);
    zoom.zoomIn(zoom.centre(), { x: 0, y: 0 });
    expect(zoom.view.pannable).toBe(true);
  });

  it("starts again at the fit scale when it is reset", () => {
    const zoom = zoomed();
    zoom.zoomIn(zoom.centre(), { x: 0, y: 0 });
    zoom.reset();
    expect(zoom.view.label).toBe("Fit");
    expect(zoom.view.scale).toBe(0.5);
  });

  it("has no scale to fit before the picture has loaded", () => {
    const zoom = new ImageZoom();
    expect(zoom.fitScale()).toBe(1);
    expect(zoom.view.width).toBe(0);
    zoom.setPanelSize(800, 600);
    expect(zoom.view.label).toBe("Fit");
  });
});
