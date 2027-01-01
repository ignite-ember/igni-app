import { useEffect, type RefObject } from "react";

/** Further than this (px), or faster than this (px/ms), puts it away. */
const FAR = 110;
const FAST = 0.6;

/** A drag down on a sheet's grabber or bar puts it away, as on iOS; a
 *  shorter one lets it come back. Its rows scroll as they do. */
export function useSheetDrag(sheet: RefObject<HTMLElement | null>, onAway: () => void): void {
  useEffect(() => {
    const el = sheet.current;
    if (!el) return undefined;
    let y0: number | null = null;
    let last = 0;
    let lastT = 0;
    let vy = 0;
    const onStart = (e: TouchEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest(".ios-sheet-grabber, .ios-nav") || target.closest("button")) return;
      y0 = e.touches[0].clientY;
      last = y0;
      lastT = e.timeStamp;
      vy = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (y0 === null) return;
      const y = e.touches[0].clientY;
      const dt = e.timeStamp - lastT;
      if (dt > 0) vy = (y - last) / dt;
      last = y;
      lastT = e.timeStamp;
      e.preventDefault();
      el.style.transition = "none";
      el.style.transform = `translateY(${Math.max(0, y - y0)}px)`;
    };
    const onEnd = () => {
      if (y0 === null) return;
      const dy = Math.max(0, last - y0);
      y0 = null;
      el.style.transition = "";
      el.style.transform = "";
      if (dy > FAR || vy > FAST) onAway();
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  });
}
