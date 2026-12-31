/**
 * A light tap under the finger when a key control does what it says:
 * sending, stopping, answering an approval, switching tabs, flipping a
 * switch. Sparingly, as iOS and Android use them: most buttons stay
 * silent, and a tab that is already open gives none.
 *
 * The native side is igni's own small plugin (IgniHaptics): iOS's
 * feedback generators, and Android's performHapticFeedback on the web
 * view, which needs no vibrate permission. Both follow the phone's own
 * setting (System Haptics, Touch feedback). In a browser there are none.
 *
 * Controls igni mobile draws itself (the approval screen) call `haptic`
 * where they act; the shared ones the desktop draws too are recognised
 * from one listener (`hapticFor`), so nothing outside src/mobile changes.
 */
import { isMobileApp } from "./mobileApp";

/** What happened, not how it feels: each platform plays its own for it. */
export type Haptic =
  /** A primary action: Send, Continue, New chat. */
  | "tap"
  /** A selection moved: another tab, another segment. */
  | "select"
  /** A switch turned on, or off. */
  | "on"
  | "off"
  /** An approval given. */
  | "allow"
  /** An approval refused. */
  | "reject"
  /** A run stopped. */
  | "stop"
  /** A held finger opened a menu or a message's actions. */
  | "press";

interface HapticsPlugin {
  play(options: { kind: Haptic }): Promise<void>;
}

declare global {
  interface Window {
    /** Set by a test to see which haptics played (e2e/phone/haptics.spec.ts). */
    __igniHaptics?: Haptic[];
  }
}

// Boxed: Capacitor's plugin answers every property, `then` too, so a
// promise of the plugin itself would wait on it forever.
let plugin: Promise<{ haptics: HapticsPlugin }> | null = null;

function native(): boolean {
  return Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
}

/** Play `kind`, if this is the phone app. Never waits, never throws. */
export function haptic(kind: Haptic): void {
  if (!isMobileApp()) return;
  window.__igniHaptics?.push(kind);
  if (!native()) return;
  plugin ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    haptics: registerPlugin<HapticsPlugin>("IgniHaptics"),
  }));
  plugin.then(({ haptics }) => haptics.play({ kind })).catch(() => {});
}

/** The shared controls that tap, by what they are. */
const TAPS: [selector: string, kind: Haptic][] = [
  [".send-btn.stop", "stop"],
  [".send-btn", "tap"],
  [".mic-btn", "tap"],
  [".sidebar-foot-new-chat", "tap"],
  [".phone-sign-in-continue", "tap"],
  [".plan-card-btn--approve", "allow"],
  [".plan-card-btn--reject", "tap"],
];

/** The haptic a click on `target` plays, or null for none. Read before the
 *  click changes anything: a switch's state, which tab is open. */
export function hapticFor(target: EventTarget | null): Haptic | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest("button, [role='tab'], [role='switch']");
  if (!control || control.matches(":disabled, [aria-disabled='true']")) return null;
  if (control.matches("[role='switch']")) return control.getAttribute("aria-checked") === "true" ? "off" : "on";
  if (control.matches("[role='tab'], .phone-tab")) {
    return control.matches("[aria-selected='true'], [aria-current='page'], .is-selected, .phone-tab--active") ? null : "select";
  }
  for (const [selector, kind] of TAPS) if (control.matches(selector)) return kind;
  return null;
}

/** Tap for the shared controls on `doc`. Returns the stop. */
export function watchHaptics(doc: Document): () => void {
  // Capture, so the state is read before the control's own handler
  // changes it. Added after longPress.ts's listener: the click that ends
  // a hold comes here already cancelled, and taps nothing.
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    const kind = hapticFor(e.target);
    if (kind) haptic(kind);
  };
  doc.addEventListener("click", onClick, true);
  return () => doc.removeEventListener("click", onClick, true);
}
