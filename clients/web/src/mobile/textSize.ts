/**
 * igni's text at the size the person picked for the iPhone (Settings ›
 * Display & Brightness › Text Size, Accessibility's larger sizes, or the
 * app's own in Control Center).
 *
 * WebKit draws `font: -apple-system-body` at that size and nothing else,
 * so a hidden line in it says what was picked, at once as it changes.
 * The mobile build multiplies every text size and line height in the
 * stylesheets by `--type` (`textFollowsPhone`, build.ts), so no rule has
 * to know.
 *
 * As on iOS, what is large already grows less, and the bars the least: a
 * title or a tab's name at twice its size leaves no room for the page.
 *
 * iOS alone: Android's WebView scales the page's text by itself.
 */

/** iOS's body text, at the size a phone comes with. */
const BODY_PX = 17;
/** Text grows to twice its size, which is what Apple asks an app for; at
 *  three times a phone's line holds a word or two of a chat. */
const MOST = 2;
/** iOS's smallest (14 pt) for its body. */
const LEAST = 14 / BODY_PX;
/** From here rows put what was side by side under each other. */
const LARGE = 1.3;

export interface TextSize {
  /** Times the sizes the styles give. */
  text: number;
  title: number;
  bar: number;
  large: boolean;
}

export function textSize(bodyPx: number): TextSize {
  const picked = bodyPx > 0 ? bodyPx / BODY_PX : 1;
  const s = Math.min(MOST, Math.max(LEAST, picked));
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    text: round(s),
    title: round(s <= 1 ? s : 1 + (s - 1) * 0.4),
    bar: round(Math.min(1.2, Math.max(1, s))),
    large: s >= LARGE,
  };
}

export function applyTextSize(root: HTMLElement, { text, title, bar, large }: TextSize): void {
  root.style.setProperty("--type-text", String(text));
  root.style.setProperty("--type-title", String(title));
  root.style.setProperty("--type-bar", String(bar));
  if (large) root.dataset.type = "large";
  else delete root.dataset.type;
}

/** Follows the picked size from now on. Returns the stop. */
export function watchTextSize(doc: Document = document): () => void {
  const root = doc.documentElement;
  const view = doc.defaultView ?? window;
  const gauge = doc.createElement("div");
  gauge.setAttribute("aria-hidden", "true");
  gauge.textContent = "x";
  gauge.style.cssText =
    "font:-apple-system-body;position:fixed;top:0;left:0;" +
    "visibility:hidden;pointer-events:none";
  root.append(gauge);
  const update = () => applyTextSize(root, textSize(parseFloat(view.getComputedStyle(gauge).fontSize)));
  update();
  const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
  seen?.observe(gauge);
  return () => {
    seen?.disconnect();
    gauge.remove();
  };
}
