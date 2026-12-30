/**
 * How much of the window a phone's keyboard covers, kept on the document as
 * `--keyboard-inset`, so the composer and the sheets stay above it.
 *
 * - In a phone's browser the keyboard shortens the visual viewport, not the
 *   layout: the gap is read from `visualViewport`.
 * - In igni mobile on iOS the web view keeps its size and its visual
 *   viewport too; the Capacitor Keyboard plugin says how tall the keyboard
 *   is, as `keyboardWillShow` / `keyboardWillHide` on the window.
 * - On Android the window itself shrinks for the keyboard (`adjustResize`),
 *   so the two viewports agree and the inset is 0.
 *
 * iOS says the keyboard's height as it starts to slide in, not as it moves,
 * so in igni mobile on iOS the inset eases to it over the keyboard's own
 * duration and curve ({@link RIDE}), and what it lifts rides on the
 * keyboard's top edge instead of jumping ahead of it.
 */
import { useEffect } from "react";

interface View {
  height: number;
  offsetTop: number;
  scale: number;
}

/** The px of the layout under the keyboard, by the visual viewport; 0 when
 *  pinch-zoomed, where the visual viewport is small for another reason. */
export function keyboardInset(layoutHeight: number, view: View): number {
  if (view.scale > 1.01) return 0;
  return Math.max(0, Math.round(layoutHeight - view.height - view.offsetTop));
}

/** iOS's keyboard slides for 0.25 s on a curve of its own (UIKit's curve
 *  7), which this bezier follows closely. */
export const RIDE = "0.25s cubic-bezier(0.38, 0.7, 0.125, 1)";

/** Lets `--keyboard-inset` ease: a custom property only transitions once
 *  it is registered as a length. */
function registerInset(): void {
  try {
    CSS.registerProperty({ name: "--keyboard-inset", syntax: "<length>", inherits: true, initialValue: "0px" });
  } catch {
    // Registered already, or a browser without it: the inset then steps.
  }
}

/** In igni mobile on iOS: the window events carry the keyboard's height. */
function onIos(): boolean {
  const cap = (window as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  return cap?.getPlatform?.() === "ios";
}

export function useKeyboardInset(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const view = window.visualViewport;
    const root = document.documentElement;
    let native = 0;
    const update = () => {
      const measured = view ? keyboardInset(window.innerHeight, view) : 0;
      const inset = Math.max(measured, native);
      root.style.setProperty("--keyboard-inset", `${inset}px`);
      // iOS also scrolls the page to show the field; the layout has lifted it already.
      if (inset > 0 && window.scrollY !== 0) window.scrollTo(0, 0);
    };
    const shown = (e: Event) => {
      native = Math.max(0, Math.round(Number((e as Event & { keyboardHeight?: number }).keyboardHeight) || 0));
      update();
    };
    const hidden = () => {
      native = 0;
      update();
    };
    const ios = onIos();
    if (ios) {
      registerInset();
      root.style.setProperty("transition", `--keyboard-inset ${RIDE}`);
    }
    update();
    view?.addEventListener("resize", update);
    view?.addEventListener("scroll", update);
    if (ios) {
      window.addEventListener("keyboardWillShow", shown);
      window.addEventListener("keyboardWillHide", hidden);
    }
    return () => {
      view?.removeEventListener("resize", update);
      view?.removeEventListener("scroll", update);
      if (ios) {
        window.removeEventListener("keyboardWillShow", shown);
        window.removeEventListener("keyboardWillHide", hidden);
      }
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("transition");
    };
  }, [enabled]);
}
