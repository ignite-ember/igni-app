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
 * The composer, and what is under the conversation, move by all of it.
 * The messages move by as much as they scroll: all of it at the end of a
 * chat, nothing in one that is too short to scroll or read further up.
 */

/** iOS's keyboard slides for 0.25 s on a curve of its own (UIKit's curve
 *  7), which this bezier follows closely. */
export const RIDE_MS = 250;
export const RIDE_CURVE = "cubic-bezier(0.38, 0.7, 0.125, 1)";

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

let landing: (() => void) | null = null;

/** Finish the ride under way at once. */
export function land(): void {
  landing?.();
}

/**
 * Take the chat to the layout `apply` makes, back to the one `undo`
 * makes. `false` when nothing here can ride: the caller then applies it.
 */
export function ride(apply: () => void, undo: () => void, doc: Document = document): boolean {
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
    const [from, to] = up ? [0, -by] : [by, 0];
    moves.push(
      el.animate(
        [{ transform: `translateY(${from}px)${rest}` }, { transform: `translateY(${to}px)${rest}` }],
        { duration: RIDE_MS, easing: RIDE_CURVE, fill: "both" },
      ),
    );
  };
  under.forEach((el) => move(el, lift));
  move(scroller, messages);
  if (cat) move(cat, withCat);
  if (moves.length === 0) {
    if (up) apply();
    return true;
  }

  const done = () => {
    if (landing !== done) return;
    landing = null;
    if (up) {
      apply();
      if (scroll && scroller.isConnected) scroller.scrollTop += scroll;
    }
    moves.forEach((m) => m.cancel());
  };
  landing = done;
  moves[0].finished.then(done, () => undefined);
  return true;
}

/** As the chat's list has it (`AT_BOTTOM_THRESHOLD`). */
const NEAR_END = 50;
