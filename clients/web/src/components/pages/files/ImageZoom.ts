/**
 * The zoom of an image in the viewer: the scale it is drawn at, whether
 * that scale is the one that fits the panel, and the geometry that
 * decides both. The view draws what this holds and keeps no rules of its
 * own — every zoom goes through here.
 */

/** The smallest and the largest scale the viewer allows: 10% and 1000%. */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 10;

/** A point in the panel, in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/** A size in CSS pixels. */
export interface Size {
  width: number;
  height: number;
}

/** What the viewer draws now: the scale, the size it draws at, and the
 *  label the zoom control shows. */
export interface ImageZoomView {
  /** The scale the image is drawn at; 1 is its natural size. */
  scale: number;
  /** True when the scale is the one that fits the panel. */
  fit: boolean;
  /** "Fit", or the scale as a percentage. */
  label: string;
  /** The size the image is drawn at. */
  width: number;
  height: number;
  /** Whether the image is bigger than the panel, so it can be dragged. */
  pannable: boolean;
}

/** A zoom change: what to draw, and where the panel must be scrolled for
 *  the point the zoom was about to stay under the pointer. */
export interface ZoomOutcome {
  view: ImageZoomView;
  scroll: Point;
}

const EPSILON = 1e-6;

/** The levels the zoom buttons step through: nice percentages, so the
 *  label reads "150%" rather than "63%". */
export const LEVELS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10];

/** How much a wheel notch of 100 zooms by. A pinch sends many small
 *  deltas and a mouse one big, so the gain is small enough for the
 *  pinch and large enough to move the picture at once. */
export const WHEEL_GAIN = 0.005;

/** The most a single wheel event may change the scale by. */
export const WHEEL_LIMIT = 2;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** The zoom of one image in the viewer. */
export class ImageZoom {
  private natural: Size = { width: 0, height: 0 };
  private panel: Size = { width: 0, height: 0 };
  private scale = 1;
  private fitted = true;

  /** The image's natural size, known once it has loaded. */
  setImageSize(width: number, height: number): void {
    this.natural = { width: Math.max(0, width), height: Math.max(0, height) };
    if (this.fitted) this.scale = this.fitScale();
  }

  /** The panel's inner size, measured as the pane is laid out. */
  setPanelSize(width: number, height: number): void {
    this.panel = { width: Math.max(0, width), height: Math.max(0, height) };
    if (this.fitted) this.scale = this.fitScale();
  }

  /** The scale that fits the image in the panel, in both directions. */
  fitScale(): number {
    if (this.natural.width <= 0 || this.natural.height <= 0) return 1;
    if (this.panel.width <= 0 || this.panel.height <= 0) return 1;
    return this.clamp(
      Math.min(this.panel.width / this.natural.width, this.panel.height / this.natural.height),
    );
  }

  /** True when the image is drawn at the scale that fits the panel. */
  isFit(): boolean {
    return this.fitted;
  }

  /** Draw the picture at the scale that fits the panel again, as a new
   *  file does. */
  reset(): void {
    this.scale = this.fitScale();
    this.fitted = true;
  }

  /** The middle of the panel: where a zoom from a button is about. */
  centre(): Point {
    return { x: this.panel.width / 2, y: this.panel.height / 2 };
  }

  /** What the viewer draws now. */
  get view(): ImageZoomView {
    const width = this.natural.width * this.scale;
    const height = this.natural.height * this.scale;
    return {
      scale: this.scale,
      fit: this.fitted,
      label: this.fitted ? "Fit" : `${Math.round(this.scale * 100)}%`,
      width: Math.round(width),
      height: Math.round(height),
      pannable: width > this.panel.width || height > this.panel.height,
    };
  }

  /** Zoom by a factor about a point of the panel, keeping that point
   *  where it is. */
  zoomBy(factor: number, anchor: Point, scroll: Point): ZoomOutcome {
    return this.zoomTo(this.scale * factor, anchor, scroll);
  }

  /** Zoom by what a wheel notch of this much is worth, about a point of
   *  the panel: a trackpad pinch and a mouse wheel both move the
   *  picture quickly. */
  zoomByWheel(deltaY: number, anchor: Point, scroll: Point): ZoomOutcome {
    const factor = Math.exp(-deltaY * WHEEL_GAIN);
    return this.zoomBy(
      Math.min(WHEEL_LIMIT, Math.max(1 / WHEEL_LIMIT, factor)),
      anchor,
      scroll,
    );
  }

  /** The next level up, about a point of the panel. From the fit scale
   *  the first step up is the image's own size. */
  zoomIn(anchor: Point, scroll: Point): ZoomOutcome {
    const next = LEVELS.find((level) => level > this.scale + EPSILON) ?? MAX_SCALE;
    return this.zoomTo(this.fitted ? Math.max(1, next) : next, anchor, scroll);
  }

  /** The next level down, about a point of the panel. */
  zoomOut(anchor: Point, scroll: Point): ZoomOutcome {
    const below = LEVELS.filter((level) => level < this.scale - EPSILON);
    return this.zoomTo(below[below.length - 1] ?? MIN_SCALE, anchor, scroll);
  }

  /** Draw the image at the scale that fits the panel. */
  fit(scroll: Point): ZoomOutcome {
    return this.zoomTo(this.fitScale(), this.centre(), scroll);
  }

  /** Switch between fitting the panel and the image's natural size. */
  toggleFit(scroll: Point): ZoomOutcome {
    if (this.fitted) return this.zoomTo(1, this.centre(), scroll);
    return this.fit(scroll);
  }

  /** Draw the image at a scale, about a point of the panel. */
  private zoomTo(scale: number, anchor: Point, scroll: Point): ZoomOutcome {
    const next = this.clamp(scale);
    if (next === this.scale) return { view: this.view, scroll };
    const natural = this.naturalUnder(anchor, scroll);
    this.scale = next;
    this.fitted = Math.abs(next - this.fitScale()) < EPSILON;
    return { view: this.view, scroll: this.scrollFor(natural, anchor) };
  }

  /** The point of the image, in its own pixels, that is under a point of
   *  the panel. */
  private naturalUnder(anchor: Point, scroll: Point): Point {
    const offset = this.offset(this.view);
    return {
      x: (anchor.x + scroll.x - offset.x) / this.scale,
      y: (anchor.y + scroll.y - offset.y) / this.scale,
    };
  }

  /** Where the panel must be scrolled for that point of the image to be
   *  under the anchor again. */
  private scrollFor(natural: Point, anchor: Point): Point {
    const size = this.view;
    const offset = this.offset(size);
    const most = { x: Math.max(0, size.width - this.panel.width), y: Math.max(0, size.height - this.panel.height) };
    return {
      x: clamp(natural.x * this.scale + offset.x - anchor.x, 0, most.x),
      y: clamp(natural.y * this.scale + offset.y - anchor.y, 0, most.y),
    };
  }

  /** Where the image sits in the panel: centred while it is smaller than
   *  the panel, at the top left once it is larger. */
  private offset(size: Size): Point {
    return {
      x: Math.max(0, (this.panel.width - size.width) / 2),
      y: Math.max(0, (this.panel.height - size.height) / 2),
    };
  }

  /** A scale inside the allowed range; a nonsense one leaves the scale
   *  as it is. */
  private clamp(scale: number): number {
    if (!Number.isFinite(scale) || scale <= 0) return this.scale;
    return clamp(scale, MIN_SCALE, MAX_SCALE);
  }
}
