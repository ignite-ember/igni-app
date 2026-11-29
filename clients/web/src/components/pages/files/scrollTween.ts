/**
 * A scroll that moves over a fixed time: the pane glides to where a zoom
 * put it instead of jumping there, so the picture grows under the pointer
 * rather than snapping to it.
 */

import type { Point } from "./ImageZoom";

/** The easing the zoom's CSS transition uses, so both move together:
 *  the same curve as ``cubic-bezier(0.65, 0, 0.35, 1)``. */
function easeInOutCubic(progress: number): number {
  return progress < 0.5 ? 4 * progress * progress * progress : 1 - (-2 * progress + 2) ** 3 / 2;
}

/** A pane's scroll on its way to a new place. */
export class ScrollTween {
  private frame = 0;
  private from: Point = { x: 0, y: 0 };
  private to: Point = { x: 0, y: 0 };
  private started = 0;

  /** Scroll ``el`` to ``to`` over ``durationMs``; a duration of zero
   *  puts it there at once. */
  start(el: HTMLElement, to: Point, durationMs: number, now: number = performance.now()): void {
    this.cancel();
    this.from = { x: el.scrollLeft, y: el.scrollTop };
    this.to = to;
    this.started = now;
    if (durationMs <= 0) {
      el.scrollLeft = to.x;
      el.scrollTop = to.y;
      return;
    }
    const step = (at: number) => {
      const progress = Math.min(1, (at - this.started) / durationMs);
      const eased = easeInOutCubic(progress);
      el.scrollLeft = this.from.x + (this.to.x - this.from.x) * eased;
      el.scrollTop = this.from.y + (this.to.y - this.from.y) * eased;
      if (progress < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** Stop the tween where it is. */
  cancel(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
}
