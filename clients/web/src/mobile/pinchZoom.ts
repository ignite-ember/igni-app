/**
 * Two fingers on a picture zoom it, as in Photos: it grows and shrinks
 * under them, follows them as they move, and springs back to fit when it
 * is let go smaller than that. One finger scrolls it, which the web view
 * does by itself.
 */

import { useEffect, useRef, type RefObject } from "react";

import type { ImageZoom, Point, ZoomOutcome } from "../components/pages/files/ImageZoom";

export function usePinchZoom(
  pane: RefObject<HTMLElement | null>,
  zoom: ImageZoom,
  /** Draw it now, under the fingers. */
  onPinch: (outcome: ZoomOutcome) => void,
  /** Glide back to the size that fits. */
  onFit: () => void,
): void {
  const live = useRef({ onPinch, onFit });
  useEffect(() => {
    live.current = { onPinch, onFit };
  });
  useEffect(() => {
    const el = pane.current;
    if (!el) return undefined;
    let held: { apart: number; mid: Point } | null = null;

    const read = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]];
      const box = el.getBoundingClientRect();
      return {
        apart: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        mid: { x: (a.clientX + b.clientX) / 2 - box.left, y: (a.clientY + b.clientY) / 2 - box.top },
      };
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      held = read(e);
      // Neither the page's own zoom nor a swipe back.
      e.preventDefault();
      e.stopPropagation();
    };
    const onMove = (e: TouchEvent) => {
      if (!held || e.touches.length !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      const now = read(e);
      // About where the fingers were, then carried to where they are.
      const outcome = zoom.zoomBy(now.apart / held.apart, held.mid, { x: el.scrollLeft, y: el.scrollTop });
      live.current.onPinch({
        view: outcome.view,
        scroll: { x: outcome.scroll.x - (now.mid.x - held.mid.x), y: outcome.scroll.y - (now.mid.y - held.mid.y) },
      });
      held = now;
    };
    const onEnd = (e: TouchEvent) => {
      if (!held || e.touches.length >= 2) return;
      held = null;
      if (zoom.view.scale < zoom.fitScale()) live.current.onFit();
    };
    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [pane, zoom]);
}
