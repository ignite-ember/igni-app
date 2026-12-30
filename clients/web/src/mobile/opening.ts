/**
 * igni mobile's opening. iOS shows the launch screen, a still picture,
 * in igni's background (`LaunchBackground` in clients/mobile/ios), and
 * the page comes up on the same colour with nothing on it, so there is
 * no white. Then the cat pops in, in the middle of the screen, and
 * glides to its place in the chat as the chat fades in around it,
 * turning into its three "thinking" dots on the way and back into the
 * cat as it lands.
 *
 * The phases, on the root as `data-opening` (mobile.css):
 * - `cover`: the page is up; all but the cat is hidden.
 * - `cat`: the cat pops in, in the middle (`PhoneCat` holds it there).
 * - `in`: the cat glides to its place; the rest fades in.
 * Then the attribute goes. With the cat switched off, igni's mark takes
 * its part (`OpeningMark.tsx`). If neither comes (the app opens on a
 * page, a tab or signing in), the rest fades in after a moment all the
 * same.
 * With reduced motion the cat sits in its place and the rest fades in.
 */

export type OpeningPhase = "cover" | "cat" | "in" | "done";

/** How long the cat takes to pop in, then waits before it glides:
 *  theme in mobile.css (`phone-cat-pop`). */
export const POP_MS = 520;
const HOLD_MS = 180;
/** How long the opening's glide takes (`[data-opening="in"] .phone-cat-fur`,
 *  mobile.css), the rest fading in under it. */
export const GLIDE_IN_MS = 1100;
/** How long into the glide the cat stays its three dots. The avatar takes
 *  420 ms to change shape each way (open-bot-avatar's MOOD_MS), so it is
 *  dots across the middle of the glide and the cat again as it lands. */
export const DOTS_MS = 620;
/** How long the cover waits for a cat before it lifts without one. */
const NO_CAT_MS = 1400;

let phase: OpeningPhase = "done";
let dots = false;
let reduced = false;
let root: HTMLElement | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
const watchers = new Set<() => void>();
const dotWatchers = new Set<() => void>();

function setDots(next: boolean): void {
  if (dots === next) return;
  dots = next;
  dotWatchers.forEach((w) => w());
}

function enter(next: OpeningPhase): void {
  phase = next;
  if (root) {
    if (next === "done") delete root.dataset.opening;
    else root.dataset.opening = next;
  }
  watchers.forEach((w) => w());
}

function later(ms: number, next: OpeningPhase): void {
  timers.push(setTimeout(() => enter(next), ms));
}

/** Lift the cover: the rest fades in, and the cat, if held, glides,
 *  as its three dots for the first part of the way. */
function lift(): void {
  timers.forEach(clearTimeout);
  timers = [];
  if (phase === "cat") {
    setDots(true);
    timers.push(setTimeout(() => setDots(false), DOTS_MS));
  }
  enter("in");
  later(GLIDE_IN_MS, "done");
}

/** Cover the page as it comes up, before the first render. */
export function startOpening(doc: Document = document): void {
  root = doc.documentElement;
  reduced = doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  timers.forEach(clearTimeout);
  timers = [];
  enter("cover");
  timers.push(setTimeout(lift, NO_CAT_MS));
}

/** The cat is drawn and held in the middle: it pops in, then glides. */
export function catReady(): void {
  if (phase !== "cover") return;
  if (reduced) {
    lift();
    return;
  }
  timers.forEach(clearTimeout);
  timers = [];
  enter("cat");
  timers.push(setTimeout(lift, POP_MS + HOLD_MS));
}

/** Whether the cat should wait in the middle of the screen. */
export function holdsCat(): boolean {
  return !reduced && (phase === "cover" || phase === "cat");
}

export function openingPhase(): OpeningPhase {
  return phase;
}

export function watchOpening(w: () => void): () => void {
  watchers.add(w);
  return () => {
    watchers.delete(w);
  };
}

/** Whether the gliding cat is its three dots just now. */
export function openingDots(): boolean {
  return dots;
}

export function watchOpeningDots(w: () => void): () => void {
  dotWatchers.add(w);
  return () => {
    dotWatchers.delete(w);
  };
}

/** For tests: back to an app that has opened. */
export function resetOpening(): void {
  timers.forEach(clearTimeout);
  timers = [];
  if (root) delete root.dataset.opening;
  root = null;
  reduced = false;
  dots = false;
  phase = "done";
}
