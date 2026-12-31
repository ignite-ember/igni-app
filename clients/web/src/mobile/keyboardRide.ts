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

/** iOS's keyboard slides for 0.38 s on a curve of its own (UIKit's curve
 *  7), which this bezier follows closely, for what the page eases. */
export const RIDE_MS = 383;
export const RIDE_CURVE = "cubic-bezier(0.38, 0.7, 0.125, 1)";

/** The keyboard as measured on an iPhone (iOS 27): a spring that does not
 *  swing, setting off a little after the page hears of it. */
const SPRING = 0.0233;
const SETS_OFF_MS = 10;
/** When less than a px of its way is left. */
const SETTLED_MS = 400;
/** What the composer is behind by as it starts, it makes up in this time. */
const CATCH_UP_MS = 180;
/** A frame of a 120 Hz screen. */
const FRAME_MS = 1000 / 120;
/** From the page starting a ride to iOS showing it, which would go unseen:
 *  the ride stands still for as long. Frames of its own, not a `delay`,
 *  after which WebKit hands it to iOS only then, and as late again. */
const TO_SCREEN = 3;

/** How much of its way the keyboard has gone, `ms` after the page heard. */
export function along(ms: number): number {
  if (ms >= SETTLED_MS) return 1;
  const x = Math.max(0, ms - SETS_OFF_MS) * SPRING;
  return 1 - (1 + x) * Math.exp(-x);
}

/**
 * How far up something is, frame by frame from `late` ms after the page
 * heard of the keyboard, when it is `by` px up with the keyboard in place:
 * all but the last `by` px of the keyboard's way it stays at rest.
 *
 * The page takes some frames to start, and the keyboard does not wait. It
 * starts from where it is all the same, and draws level on the way: a step
 * to where it should be by then would be seen as a move of its own.
 */
export function path(by: number, keyboard: number, up: boolean, late: number): number[] {
  const way = Math.max(keyboard, by);
  const at = (ms: number) => Math.max(0, way * (up ? along(ms) : 1 - along(ms)) - (way - by));
  const behind = (up ? 0 : by) - at(late);
  const steps = Math.ceil(Math.max(SETTLED_MS - late, CATCH_UP_MS) / FRAME_MS);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const x = Math.min(1, (i * FRAME_MS) / CATCH_UP_MS);
    return at(late + i * FRAME_MS) + behind * (1 - x * x * (3 - 2 * x));
  });
}

interface Places {
  scroller: HTMLElement;
  /** Move with the composer. */
  under: HTMLElement[];
  /** Those of them below the messages: the composer, and what is by it. */
  below: HTMLElement[];
  cat: HTMLElement | null;
}

/** What rides, if the chat is what shows and the keyboard is its own. */
function places(doc: Document): Places | null {
  const main = doc.querySelector<HTMLElement>(".main:not(.main--paged)");
  const frame = main?.querySelector<HTMLElement>(":scope > .conversation-frame");
  const scroller = frame?.querySelector<HTMLElement>(".conversation");
  if (!main || !frame || !scroller || !main.querySelector(".composer")) return null;
  const all = Array.from(main.children) as HTMLElement[];
  const below = all.slice(all.indexOf(frame) + 1);
  const under = [
    ...below,
    ...(Array.from(frame.children) as HTMLElement[]).filter((el) => el !== scroller && !el.matches(".sr-only")),
  ];
  return { scroller, under, below, cat: main.querySelector<HTMLElement>(".phone-cat") };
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

/**
 * Takes the messages a screen or more out of sight out of the drawing, and
 * returns what brings them back. iOS paints every wide block (code, a
 * table) inside something it moves, near or not: 38 of them held the ride
 * up by 40 ms.
 */
function lighten(scroller: HTMLElement, screen: number): () => void {
  const far = Array.from(scroller.querySelectorAll<HTMLElement>("[data-item-index]")).filter((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    return bottom < -screen || top > 2 * screen;
  });
  far.forEach((row) => row.style.setProperty("visibility", "hidden"));
  return () => far.forEach((row) => row.style.removeProperty("visibility"));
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
  const heard = performance.now();
  const view = doc.defaultView ?? window;
  if (view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  const what = places(doc);
  if (!what || typeof what.scroller.animate !== "function") return false;
  const { scroller, under, below, cat } = what;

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

  const riders: { el: HTMLElement; by: number; rest: string }[] = [];
  const add = (el: HTMLElement, by: number) => {
    if (Math.abs(by) < 0.5) return;
    // Added to a transform it already has (the button back to the end is
    // centred by one).
    const own = view.getComputedStyle(el).transform;
    riders.push({ el, by: Math.abs(by), rest: own === "none" ? "" : ` ${own}` });
  };
  under.forEach((el) => add(el, lift));
  add(scroller, messages);
  if (cat) add(cat, withCat);
  if (riders.length === 0) {
    if (up) apply();
    return true;
  }
  const bringBack = lighten(scroller, view.innerHeight);
  // Read further up, the messages stay, and the composer goes over them.
  const over = below.filter((el) => view.getComputedStyle(el).position === "static");
  over.forEach((el) => el.classList.add("phone-ride-over"));

  const place = (px: number, rest: string) => ({ transform: `translateY(${(-px).toFixed(2)}px)${rest}` });
  // Where they are now, until all is painted: the ride then starts on time.
  let moves = riders.map(({ el, by, rest }) => {
    const here = place(up ? 0 : by, rest);
    return el.animate([here, here], { duration: SETTLED_MS, fill: "both" });
  });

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
    bringBack();
    over.forEach((el) => el.classList.remove("phone-ride-over"));
    putBack?.();
  };
  landing = done;
  const go = () => {
    if (landing !== done) return;
    const held = moves;
    const late = performance.now() - heard + TO_SCREEN * FRAME_MS;
    moves = riders.map(({ el, by, rest }) => {
      const way = path(by, Math.abs(keyboard), up, late);
      const frames = [...Array<number>(TO_SCREEN).fill(way[0]), ...way].map((px) => place(px, rest));
      return el.animate(frames, { duration: (frames.length - 1) * FRAME_MS, easing: "linear", fill: "both" });
    });
    held.forEach((m) => m.cancel());
    moves[0].finished.then(done, () => undefined);
  };
  view.requestAnimationFrame(() => view.requestAnimationFrame(go));
  return true;
}

/** As the chat's list has it (`AT_BOTTOM_THRESHOLD`). */
const NEAR_END = 50;
