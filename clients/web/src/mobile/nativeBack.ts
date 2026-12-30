/**
 * Android's back button and gesture in igni mobile (clients/mobile): it
 * closes what is open, topmost first, and leaves the app only when nothing
 * is. The steps are the window's own closers, so back does what the
 * visible controls do.
 *
 * Only inside the Android app: Capacitor's bridge puts `window.Capacitor`
 * there, and the App plugin is loaded then and nowhere else, so a desktop
 * or browser window never fetches it. A listener replaces the plugin's own
 * handling, which would step back through the web view's history.
 */
import { useEffect, useRef } from "react";
import { takeInnerBack } from "@ignite-ember/ui-phone";

/** One thing back can close: whether it is open, and how it closes. */
export interface BackStep {
  open: boolean;
  close: () => void;
}

/** The closer for what back should close now, or `null` to leave. */
export function nextBack(steps: BackStep[]): (() => void) | null {
  return steps.find((step) => step.open)?.close ?? null;
}

interface CapacitorBridge {
  getPlatform?: () => string;
}

function onAndroid(): boolean {
  const cap = (window as { Capacitor?: CapacitorBridge }).Capacitor;
  return cap?.getPlatform?.() === "android";
}

// Screens inside an open sheet that step back before the sheet closes
// (a folder in Files, a folder in the folder picker) register with
// igni-sdk's phone controls, which a pushed page in their stack uses too.
export { takeInnerBack, useInnerBack } from "@ignite-ember/ui-phone";

/** `steps`, topmost first. */
export function useNativeBack(steps: BackStep[]): void {
  const latest = useRef(steps);
  useEffect(() => {
    latest.current = steps;
  });

  useEffect(() => {
    if (!onAndroid()) return;
    let alive = true;
    let remove: (() => void) | null = null;
    void import("@capacitor/app").then(async ({ App }) => {
      const handle = await App.addListener("backButton", () => {
        if (takeInnerBack()) return;
        const close = nextBack(latest.current);
        // Leaving moves the app to the background, as Android's own back does at its root.
        if (close) close();
        else void App.minimizeApp();
      });
      if (alive) remove = () => void handle.remove();
      else void handle.remove();
    });
    return () => {
      alive = false;
      remove?.();
    };
  }, []);
}
