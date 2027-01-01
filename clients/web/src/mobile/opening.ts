/**
 * igni mobile's opening. iOS shows the launch screen, a still picture,
 * in igni's background (`LaunchBackground` in clients/mobile/ios), and
 * the page comes up on the same colour with nothing on it, so there is
 * no white. Then the cat pops in, in the middle of the screen, goes again
 * there, and the chat fades in with the cat in its place. It is never seen
 * on the way from one to the other.
 *
 * The phases, on the root as `data-opening` (mobile.css):
 * - `cover`: the page is up; all but the cat is hidden.
 * - `cat`: the cat pops in, in the middle (`PhoneCat` holds it there).
 * - `leave`: it shrinks away there.
 * - `in`: the rest fades in, then the cat in its place.
 * Then the attribute goes. With the cat switched off, igni's mark takes
 * its part (`OpeningMark.tsx`). If neither comes (the app opens on a
 * page, a tab or signing in), the rest fades in after a moment all the
 * same.
 * With reduced motion the cat sits in its place and the rest fades in.
 */

export type OpeningPhase = "cover" | "cat" | "leave" | "in" | "done";

/** How long the cat takes to pop in, then waits before it goes:
 *  theme in mobile.css (`phone-cat-pop`). */
export const POP_MS = 520;
const HOLD_MS = 180;
/** How long it takes to go (`phone-cat-leave`, mobile.css). */
export const LEAVE_MS = 220;
/** How long the rest takes to fade in, the cat coming last. */
export const IN_MS = 650;
/** When, as the rest fades in, the cat starts to. */
export const CAT_IN_MS = 300;
/** How long the cover waits for a cat before it lifts without one. */
const NO_CAT_MS = 1400;

let phase: OpeningPhase = "done";
let reduced = false;
let root: HTMLElement | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
const watchers = new Set<() => void>();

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

/** Lift the cover: the rest fades in, and the cat in its place. */
function lift(): void {
  timers.forEach(clearTimeout);
  timers = [];
  enter("in");
  later(IN_MS, "done");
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

/** The cat is drawn and held in the middle: it pops in, then goes. */
export function catReady(): void {
  if (phase !== "cover") return;
  if (reduced) {
    lift();
    return;
  }
  timers.forEach(clearTimeout);
  timers = [];
  enter("cat");
  later(POP_MS + HOLD_MS, "leave");
  timers.push(setTimeout(lift, POP_MS + HOLD_MS + LEAVE_MS));
}

/** Whether the cat should wait in the middle of the screen. */
export function holdsCat(): boolean {
  return !reduced && (phase === "cover" || phase === "cat" || phase === "leave");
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

/** For tests: back to an app that has opened. */
export function resetOpening(): void {
  timers.forEach(clearTimeout);
  timers = [];
  if (root) delete root.dataset.opening;
  root = null;
  reduced = false;
  phase = "done";
}
