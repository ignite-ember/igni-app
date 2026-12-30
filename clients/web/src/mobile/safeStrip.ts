/**
 * A status strip down one side of the screen.
 *
 * The iPhone Duo runs its camera, clock and Wi-Fi down the right edge, in
 * the top corner only, and iOS reports that as a right safe-area inset for
 * the whole edge, with none on the left. Padding the page by it would push
 * everything off the right for the full height of the screen, though the
 * strip is only in the corner, and leave the two sides' margins unequal.
 * So on such a screen the page keeps equal margins on both sides, and only
 * what sits at the top keeps clear of the strip (mobile.css, "Status
 * strip").
 *
 * A pair of side insets is something else: an iPhone on its side, whose
 * Dynamic Island sits mid-edge and whose other side iOS insets to match.
 * The page keeps both of those, the full height.
 */

export type StripSide = "left" | "right";

/** The side a status strip is on, from the side insets: one side only. */
export function stripSide(left: number, right: number): StripSide | null {
  if (right > 0 && left <= 0) return "right";
  if (left > 0 && right <= 0) return "left";
  return null;
}

/** Marks the root `data-safe-strip` with the strip's side while there is
 *  one, as the screen folds, unfolds and turns. Returns the stop. */
export function watchSafeStrip(doc: Document = document): () => void {
  const root = doc.documentElement;
  const gauge = doc.createElement("div");
  gauge.setAttribute("aria-hidden", "true");
  gauge.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding-left:var(--safe-area-inset-left, env(safe-area-inset-left, 0px));" +
    "padding-right:var(--safe-area-inset-right, env(safe-area-inset-right, 0px))";
  root.append(gauge);
  const view = doc.defaultView ?? window;
  const update = () => {
    const s = view.getComputedStyle(gauge);
    const side = stripSide(parseFloat(s.paddingLeft) || 0, parseFloat(s.paddingRight) || 0);
    if (side) root.dataset.safeStrip = side;
    else delete root.dataset.safeStrip;
  };
  update();
  // iOS fills the insets in after the first layout, and changes them as
  // the screen folds, without always a resize: the gauge's padding is the
  // insets, so its box changes with them.
  const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
  seen?.observe(gauge, { box: "border-box" });
  view.addEventListener("resize", update);
  view.addEventListener("orientationchange", update);
  return () => {
    seen?.disconnect();
    view.removeEventListener("resize", update);
    view.removeEventListener("orientationchange", update);
    gauge.remove();
    delete root.dataset.safeStrip;
  };
}
