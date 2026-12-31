/**
 * The chat riding on iOS's keyboard, at the screen's own rate.
 *
 * iOS moves the keyboard itself, at up to 120 frames a second. Easing the
 * room it takes (`--keyboard-inset`) lays the chat out again for each of
 * the page's frames, of which there are 60, and none while the page is
 * busy: the composer then trails the keyboard. So here the chat is laid
 * out once and only moved, with transforms, which iOS runs without the
 * page: on the way up it moves first and takes its new layout as it
 * lands, on the way down the layout comes first. Either way what moves
 * holds all it needs to show.
 *
 * The keyboard comes from under the screen's edge, the composer from above
 * the tab bar: it stays until the keyboard's top edge reaches it, and goes
 * on with it from there, the two as one ({@link path}).
 *
 * The composer, and what is under the conversation, move by all of it.
 * The messages move by as much as they scroll: all of it at the end of a
 * chat, nothing in one that is too short to scroll or read further up.
 */

/** iOS's keyboard slides for 0.25 s on a curve of its own (UIKit's curve
 *  7), which this bezier follows closely. */
export const RIDE_MS = 250;
export const RIDE_CURVE = "cubic-bezier(0.38, 0.7, 0.125, 1)";

/** How far along {@link RIDE_CURVE} the keyboard is at `x` of its time. */
export function along(x: number): number {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (at(0.38, 0.125, mid) < x) low = mid;
    else high = mid;
  }
  return at(0.7, 1, (low + high) / 2);
}

/** A step for each frame of a 120 Hz screen. */
const STEPS = 30;

/**
 * How far up something is, at each step of a keyboard coming up `keyboard`
 * px, or going, when it is `by` px up with the keyboard in place: all but
 * the last `by` px of the keyboard's way it stays at rest.
 */
export function path(by: number, keyboard: number, up: boolean): number[] {
  const way = Math.max(keyboard, by);
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const gone = i === STEPS ? 1 : along(i / STEPS);
    return Math.max(0, way * (up ? gone : 1 - gone) - (way - by));
  });
}

interface Places {
  scroller: HTMLElement;
  /** Move with the composer. */
  under: HTMLElement[];
  cat: HTMLElement | null;
}

/** What rides, if the chat is what shows and the keyboard is its own. */
function places(doc: Document): Places | null {
  const main = doc.querySelector<HTMLElement>(".main:not(.main--paged)");
  const frame = main?.querySelector<HTMLElement>(":scope > .conversation-frame");
  const scroller = frame?.querySelector<HTMLElement>(".conversation");
  if (!main || !frame || !scroller || !main.querySelector(".composer")) return null;
  const all = Array.from(main.children) as HTMLElement[];
  const under = [
    ...all.slice(all.indexOf(frame) + 1),
    ...(Array.from(frame.children) as HTMLElement[]).filter((el) => el !== scroller && !el.matches(".sr-only")),
  ];
  return { scroller, under, cat: main.querySelector<HTMLElement>(".phone-cat") };
}

/** Where things are, in the layout as it is now. */
function measure({ scroller }: Places) {
  const composer = scroller.closest(".main")!.querySelector(".composer")!;
  const spot = scroller.querySelector(".welcome-cat-spot");
  return {
    composer: composer.getBoundingClientRect().top,
    spot: spot ? spot.getBoundingClientRect().top : null,
    end: scroller.scrollHeight - scroller.clientHeight,
  };
}

/** How long the layers wait for a keyboard that may not come. */
const READY_MS = 800;
let putBack: (() => void) | null = null;

/**
 * The keyboard is about to come or go: the caret has just moved in or out
 * of the composer. What will ride gets its own layer now, so that it is
 * painted by the time it moves.
 */
export function ready(doc: Document = document): void {
  if (landing || putBack) return;
  const what = places(doc);
  if (!what) return;
  const all = [...what.under, ...(what.cat ? [what.cat] : [])];
  all.forEach((el) => el.style.setProperty("will-change", "transform"));
  const timer = setTimeout(() => putBack?.(), READY_MS);
  putBack = () => {
    putBack = null;
    clearTimeout(timer);
    all.forEach((el) => el.style.removeProperty("will-change"));
  };
}

let landing: (() => void) | null = null;

/** Finish the ride under way at once. */
export function land(): void {
  landing?.();
}

/**
 * Take the chat to the layout `apply` makes, back to the one `undo`
 * makes, as the keyboard's top edge moves by `keyboard` px. `false` when
 * nothing here can ride: the caller then applies it.
 */
export function ride(keyboard: number, apply: () => void, undo: () => void, doc: Document = document): boolean {
  land();
  const view = doc.defaultView ?? window;
  if (view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  const what = places(doc);
  if (!what || typeof what.scroller.animate !== "function") return false;
  const { scroller, under, cat } = what;

  const at = scroller.scrollTop;
  const before = measure(what);
  apply();
  const after = measure(what);
  const lift = before.composer - after.composer;
  if (Math.abs(lift) < 1) return true;
  const up = lift > 0;
  const scroll = up
    ? // From the end, or near enough that the end would be left behind.
      before.end - at < NEAR_END
      ? Math.max(0, after.end - at)
      : 0
    : Math.min(0, after.end - at);
  const messages = before.spot !== null && after.spot !== null ? before.spot - after.spot : scroll;
  const withCat = before.spot === null ? lift : messages;
  if (up) undo();
  else if (scroll) scroller.scrollTop = at + scroll;

  const moves: Animation[] = [];
  const move = (el: HTMLElement, by: number) => {
    if (Math.abs(by) < 0.5) return;
    // Added to a transform it already has (the button back to the end is
    // centred by one).
    const own = view.getComputedStyle(el).transform;
    const rest = own === "none" ? "" : ` ${own}`;
    const frames = path(Math.abs(by), Math.abs(keyboard), up).map((px) => ({
      transform: `translateY(${-px.toFixed(2)}px)${rest}`,
    }));
    moves.push(el.animate(frames, { duration: RIDE_MS, easing: "linear", fill: "both" }));
  };
  under.forEach((el) => move(el, lift));
  move(scroller, messages);
  if (cat) move(cat, withCat);
  if (moves.length === 0) {
    if (up) apply();
    return true;
  }

  // iOS draws the caret itself, and leaves it behind on the way up.
  const field = up && doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  field?.style.setProperty("caret-color", "transparent");

  const done = () => {
    if (landing !== done) return;
    landing = null;
    field?.style.removeProperty("caret-color");
    if (up) {
      apply();
      if (scroll && scroller.isConnected) scroller.scrollTop += scroll;
    }
    moves.forEach((m) => m.cancel());
    putBack?.();
  };
  landing = done;
  moves[0].finished.then(done, () => undefined);
  return true;
}

/** As the chat's list has it (`AT_BOTTOM_THRESHOLD`). */
const NEAR_END = 50;
