/**
 * igni mobile: the web UI inside the Capacitor shell (`clients/mobile`).
 * The phone design (the tab bar, the chats under the chat, the safe areas,
 * the keyboard) belongs to the app alone. It is built on its own
 * (`vite --mode mobile`, `npm run build:mobile`); the desktop and web
 * builds swap this whole folder for `desktop.ts` (`build.ts`), so they
 * hold none of it. The document is marked `data-app="mobile"`, which
 * `mobile.css` keys off as well.
 *
 * To preview the app in a browser, open the mobile dev server
 * (`npm run dev:mobile`) at a phone's width.
 */

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

/** Whether this window is igni mobile: always, in the mobile build (the
 *  only build this file is in, outside tests); in a test, when it stands
 *  in for the Capacitor shell. */
export function isMobileApp(): boolean {
  if (import.meta.env.MODE === "mobile") return true;
  if (typeof window === "undefined") return false;
  const cap = (window as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap?.isNativePlatform?.() ?? false;
}

/** True inside the iOS or the Android app, not a browser previewing it. */
export function isNativeApp(w: Window = window): boolean {
  return (w as { Capacitor?: CapacitorGlobal }).Capacitor?.isNativePlatform?.() === true;
}

/** True inside the iOS app: where Quick Look is. */
export function isIosApp(w: Window = window): boolean {
  const cap = (w as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap?.isNativePlatform?.() === true && cap.getPlatform?.() === "ios";
}

/** The app draws under the status bar and the home indicator, keeping
 *  clear of them itself (`viewport-fit=cover`); a browser previewing it
 *  shrinks the page for the keyboard, as Android's window does. */
const APP_VIEWPORT =
  "width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content";

/** The phone's system, for what differs between them, such as the least
 *  a finger can hit (44 pt on iOS, 48 dp on Android): the native app's
 *  own, or in a browser the user agent's. iOS when it can't tell, the
 *  look igni mobile follows. */
export function phonePlatform(w: Window = window): "ios" | "android" {
  const cap = (w as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (cap?.isNativePlatform?.()) return cap.getPlatform?.() === "android" ? "android" : "ios";
  return /Android/i.test(w.navigator.userAgent) ? "android" : "ios";
}

/** Mark the document as igni mobile's, before the first render. */
export function stampMobileApp(doc: Document = document): void {
  if (!isMobileApp()) return;
  doc.documentElement.dataset.app = "mobile";
  // What igni-sdk's phone controls key off (ui-phone/src/phone.css).
  doc.documentElement.dataset.ui = "phone";
  doc.documentElement.dataset.platform = phonePlatform(doc.defaultView ?? window);
  doc.querySelector('meta[name="viewport"]')?.setAttribute("content", APP_VIEWPORT);
}
