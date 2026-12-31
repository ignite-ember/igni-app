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
 * so in igni mobile on iOS what it lifts rides on the keyboard's top edge
 * over the keyboard's own duration and curve, instead of jumping ahead of
 * it: the chat by `keyboardRide.ts`, and a page or a sheet by easing the
 * inset itself ({@link RIDE}).
 */
import { useEffect } from "react";

import { RIDE_CURVE, RIDE_MS, land, ready, ride } from "./keyboardRide";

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

/** The ride of what is not the chat. */
export const RIDE = `${RIDE_MS / 1000}s ${RIDE_CURVE}`;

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
    const ios = onIos();
    let native = 0;
    let now = 0;
    const update = () => {
      const measured = view ? keyboardInset(window.innerHeight, view) : 0;
      const inset = Math.max(measured, native);
      if (inset === now && root.style.getPropertyValue("--keyboard-inset")) return;
      const was = now;
      now = inset;
      const ease = `--keyboard-inset ${RIDE}`;
      const to = (px: number, transition: string) => {
        root.style.setProperty("transition", transition);
        root.style.setProperty("--keyboard-inset", `${px}px`);
      };
      const rides =
        ios &&
        ride(
          inset - was,
          () => to(inset, "none"),
          () => to(was, "none"),
        );
      if (!rides) to(inset, ios ? ease : "");
      // iOS also scrolls the page to show the field; the layout has lifted it already.
      if (inset > 0 && window.scrollY !== 0) window.scrollTo(0, 0);
    };
    const shown = (e: Event) => {
      native = Math.max(0, Math.round(Number((e as Event & { keyboardHeight?: number }).keyboardHeight) || 0));
      update();
    };
    const near = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest(".composer")) ready();
    };
    const hidden = () => {
      native = 0;
      update();
    };
    if (ios) registerInset();
    update();
    view?.addEventListener("resize", update);
    view?.addEventListener("scroll", update);
    if (ios) {
      window.addEventListener("keyboardWillShow", shown);
      window.addEventListener("keyboardWillHide", hidden);
      document.addEventListener("focusin", near);
      document.addEventListener("focusout", near);
    }
    return () => {
      view?.removeEventListener("resize", update);
      view?.removeEventListener("scroll", update);
      if (ios) {
        window.removeEventListener("keyboardWillShow", shown);
        window.removeEventListener("keyboardWillHide", hidden);
        document.removeEventListener("focusin", near);
        document.removeEventListener("focusout", near);
      }
      land();
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("transition");
    };
  }, [enabled]);
}
