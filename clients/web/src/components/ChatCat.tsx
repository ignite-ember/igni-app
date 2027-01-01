/**
 * igni's cat in the chat: big in the middle of an empty chat and, once
 * the chat has a first message, sitting on the right of the composer's
 * top edge, clear of the text scrolling up. It goes from one to the other
 * as its three dots: it turns into them where it is, fades out, moves
 * while unseen, fades in at the other place and turns back into the cat.
 *
 * It is one cat: the fur is live WebGL, so it cannot be copied across.
 * The empty chat leaves a spot for it ({@link WelcomeCatSpot}); while the
 * spot is there the cat sits over it, and when the first message takes
 * the welcome away it goes to its perch on the composer. It is always
 * drawn at its big size and scaled down on the perch, so it is sharp at
 * both: scaled up from the small size the fur would blur.
 *
 * On a phone it is drawn at the perch's own size once it rests there
 * (`drawnAtRest`): the big one is nine times the pixels, drawn twice as
 * often, for as long as a chat is open.
 *
 * igni mobile adds an opening (`src/mobile/PhoneCat.tsx`): the cat waits
 * in the middle of the screen, goes there, and comes in at its place.
 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import type { AvatarLook } from "../chat/botAvatarLook";
import { BotAvatar } from "./BotAvatar";

/** The app's opening, where the cat has a part in it (igni mobile). */
export interface CatOpening {
  /** Whether it keeps the cat in the middle of the screen. */
  holdsCat: () => boolean;
  /** The cat has been drawn there. */
  ready: () => void;
  /** Hears, with what the opening asks of the cat, as it moves on:
   *  returns how to stop. */
  onRelease: (release: () => void) => () => void;
  /** How long after it is let go it starts to come in at its place. */
  comesInMs: number;
}

/** The cat in the bar (where it is laid out), on the composer, and on
 *  the empty chat. */
export const BAR_CAT = 38;
export const PERCH_CAT = 44;
export const BIG_CAT = 136;

/** How far in from the composer's right edge the cat sits. */
const PERCH_INSET = 22;
/** Where the cat's feet are, as a share of its height (its outline ends
 *  at 86 of 100), so it sits on the edge rather than above it. */
const FEET = 0.86;
/** The move between the empty chat's spot and the perch, in steps: the
 *  cat turning into its dots (the avatar takes MOOD_MS, 420 ms, to blend
 *  one look into another: the fade starts as the dots are all but
 *  there), each fade, and the dots seen at the new place before they turn
 *  back into the cat. */
const HOP_DOTS_MS = 360;
const HOP_FADE_MS = 140;
const HOP_SHOW_MS = 120;
/** Drawn at another size, the fur takes a frame or two to follow: until
 *  then it would show at the old one, three times too big or too small. */
const REDRAW_MS = 60;
/** The cat as it moves. */
const THINKING: AvatarLook = { state: "thinking", mood: "neutral" };

// The empty chat's spot: at most one is on screen.
let spot: HTMLElement | null = null;
const watchers = new Set<() => void>();

function placeSpot(el: HTMLElement | null): void {
  if (el === spot) return;
  spot = el;
  watchers.forEach((w) => w());
}

function watch(w: () => void): () => void {
  watchers.add(w);
  return () => {
    watchers.delete(w);
  };
}

/** Where the cat sits while the chat is empty, in place of igni's mark. */
export function WelcomeCatSpot() {
  return <div className="welcome-cat-spot" ref={placeSpot} aria-hidden="true" />;
}

type Spot = { left: number; top: number };
type Perch = { right: number; top: number };

/** The transform that takes the cat, drawn at `drawn` from its box's
 *  top-left corner, over the empty chat's `spot`; else onto the
 *  composer's top edge (`perch`); else, with neither, into its box. */
export function catTransform(box: Spot, spot: Spot | null, perch: Perch | null, drawn = BIG_CAT): string {
  if (spot) return `translate(${spot.left - box.left}px, ${spot.top - box.top}px) scale(${BIG_CAT / drawn})`;
  if (perch) {
    const left = perch.right - PERCH_INSET - PERCH_CAT;
    const top = perch.top - FEET * PERCH_CAT;
    return `translate(${left - box.left}px, ${top - box.top}px) scale(${PERCH_CAT / drawn})`;
  }
  return `translate(0px, 0px) scale(${BAR_CAT / drawn})`;
}

/** The transform that takes the cat, drawn at {@link BIG_CAT} from its
 *  box's top-left corner, to the middle of a `width` by `height` screen,
 *  at its big size: where it waits as the app opens. */
export function centreTransform(box: Spot, width: number, height: number): string {
  const left = (width - BIG_CAT) / 2;
  const top = (height - BIG_CAT) / 2;
  return `translate(${left - box.left}px, ${top - box.top}px) scale(1)`;
}

export function ChatCat({
  look,
  className = "chat-cat",
  opening,
  drawnAtRest = false,
}: {
  look: AvatarLook;
  /** The box's class; the fur's is this with `-fur`. */
  className?: string;
  opening?: CatOpening;
  /** Draw it at the perch's size while it sits there. */
  drawnAtRest?: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const fur = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  /** Until then it is let go but not seen at its place yet. */
  const comesIn = useRef(0);
  /** Until it has faded out, a move leaves it where it is. */
  const staying = useRef(false);
  /** A move it could not make while a page covered the chat: it waits
   *  unseen, and comes in at its place once the chat shows again. */
  const owed = useRef(false);
  /** It moves as its three dots (HOP_*). */
  const [hopping, setHopping] = useState(false);
  const here = useSyncExternalStore(
    watch,
    () => spot,
    () => null,
  );
  const openingRef = useRef(opening);
  const [size, setSize] = useState(BIG_CAT);
  /** `size`, as the moves below know it: they set it and the transform
   *  together. */
  const drawnSize = useRef(BIG_CAT);

  useLayoutEffect(() => {
    const b = box.current;
    const f = fur.current;
    if (!b || !f) return;
    const composer = b.closest(".main")?.querySelector<HTMLElement>(".composer") ?? null;
    const start = openingRef.current;

    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, then: () => void) => timers.push(setTimeout(then, ms));
    const where = () =>
      start?.holdsCat()
        ? centreTransform(b.getBoundingClientRect(), window.innerWidth, window.innerHeight)
        : catTransform(
            b.getBoundingClientRect(),
            here?.getBoundingClientRect() ?? null,
            here ? null : (composer?.getBoundingClientRect() ?? null),
            drawnSize.current,
          );
    /** Draw it at the size of the place it is about to show at, while it is
     *  unseen: returns how long that takes. */
    const fit = (): number => {
      const next = drawnAtRest && !here && composer && !start?.holdsCat() ? PERCH_CAT : BIG_CAT;
      const redrawn = next === drawnSize.current ? 0 : REDRAW_MS;
      drawnSize.current = next;
      setSize(next);
      return redrawn;
    };

    /** The move between the spot and the perch, as the dots: they come
     *  where it is, fade out, move unseen, fade in at the other place,
     *  and turn back into the cat (or what igni is doing then). Moves
     *  while it is unseen or fading in follow the composer at once. */
    const hop = () => {
      staying.current = true;
      setHopping(true);
      later(HOP_DOTS_MS, () => {
        f.style.transition = `opacity ${HOP_FADE_MS}ms ease`;
        f.style.opacity = "0";
        later(HOP_FADE_MS, () => {
          staying.current = false;
          const wait = fit();
          f.style.transition = "none";
          f.style.transform = where();
          void f.offsetWidth;
          f.style.transition = `opacity ${HOP_FADE_MS}ms ease ${wait}ms`;
          f.style.opacity = "1";
          later(wait + HOP_FADE_MS + HOP_SHOW_MS, () => {
            f.style.transition = "";
            f.style.opacity = "";
            setHopping(false);
          });
        });
      });
    };

    /** A page over the chat when the opening let the cat go, or when the
     *  chat gained its first message: the cat has no place of its own in
     *  the chat yet, so it goes unseen rather than stay where it was, as
     *  the swipe back to the chat would show it in the chat's copy. */
    const owe = () => {
      owed.current = true;
      f.style.transition = "none";
      f.style.opacity = "0";
    };

    /** The chat showing again: the cat fades in at its place. */
    const settle = (after = 0) => {
      owed.current = false;
      const wait = Math.max(fit(), after);
      comesIn.current = performance.now() + wait;
      f.style.transition = "none";
      f.style.transform = where();
      void f.offsetWidth;
      f.style.transition = `opacity ${HOP_FADE_MS}ms ease ${wait}ms`;
      f.style.opacity = "1";
      later(wait + HOP_FADE_MS, () => {
        f.style.transition = "";
        f.style.opacity = "";
      });
    };

    /** Put the cat where it belongs now. A move between the spot and
     *  the perch goes as the dots ({@link hop}); following the composer
     *  as the keyboard or the text moves it does not. `after`: how long
     *  an unseen cat waits before it comes in. */
    const place = (move: boolean, after = 0): boolean => {
      // Hidden while a page is open: it keeps the chat's place, which a
      // swipe back to the chat shows in the chat's copy (chatsSwipe.ts).
      if (b.closest(".main--paged") || !b.getClientRects().length) {
        if (move) owe();
        return false;
      }
      if (owed.current) {
        settle(after);
        return true;
      }
      if (staying.current) return true;
      if (move && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        hop();
        return true;
      }
      // Coming in, it keeps fading: only that is eased then.
      if (f.style.opacity) {
        f.style.transform = where();
        return true;
      }
      f.style.transition = "none";
      f.style.transform = where();
      void f.offsetWidth;
      f.style.transition = "";
      return true;
    };

    // Where it starts is not a move: no dots when the app opens, where
    // it waits in the middle until it has been drawn, then pops in.
    if (!placed.current) fit();
    // Nor is it one while it waits there: a saved chat coming in takes the
    // empty chat's spot away, and the cat stays in the middle all the same.
    const shown = place(placed.current && !start?.holdsCat());
    let drawn = 0;
    // The empty chat's spot is found just after the first look for it, so
    // without an opening it is placed once it has been drawn at rest.
    if (start) placed.current = true;
    else drawn = requestAnimationFrame(() => (placed.current = true));
    // The status bar's room may come only after the first look, and moves
    // the cat's box without resizing anything: while it waits in the
    // middle it is kept there frame by frame, before it is seen off it.
    const held = () => {
      if (!start?.holdsCat()) return;
      if (f.style.transform !== where()) place(false);
      holding = requestAnimationFrame(held);
    };
    let holding = 0;
    if (shown && start?.holdsCat()) {
      holding = requestAnimationFrame(held);
      drawn = requestAnimationFrame(() => {
        drawn = requestAnimationFrame(start.ready);
      });
    }
    // The opening lets it go, unseen by now: it comes in at its place.
    const stopOpening = start?.onRelease(() => {
      owe();
      place(false, start.comesInMs);
    });

    const follow = () => place(false);
    const resized = new ResizeObserver(follow);
    const room = (here ?? b).closest(".main");
    if (room) resized.observe(room);
    if (composer) resized.observe(composer);
    // A row that comes under the composer (a notice, the status strip)
    // lifts it without resizing it: its zone or the conversation gives way.
    if (composer?.parentElement) resized.observe(composer.parentElement);
    const frame = room?.querySelector(".conversation-frame");
    if (frame) resized.observe(frame);
    // The empty chat centres the spot, so a row that comes or grows under
    // the chat (the status strip) moves it with neither of those resized.
    const scroller = here?.closest(".conversation");
    if (scroller) resized.observe(scroller);
    if (here?.parentElement) resized.observe(here.parentElement);
    // A page closing over the chat changes none of those sizes: the cat
    // learns of it from `.main--paged` going.
    const paging = new MutationObserver(follow);
    if (room) paging.observe(room, { attributes: true, attributeFilter: ["class"] });
    // The empty chat fills the screen on a phone, so what comes into it (the
    // note that there is no model yet) moves the spot and resizes nothing.
    if (here?.parentElement) paging.observe(here.parentElement, { childList: true, subtree: true, characterData: true });
    scroller?.addEventListener("scroll", follow, { passive: true });
    // The welcome slides in as it comes, which moves the spot and resizes
    // nothing: where it lands counts.
    scroller?.addEventListener("animationend", follow);
    window.addEventListener("resize", follow);
    window.visualViewport?.addEventListener("resize", follow);
    return () => {
      timers.forEach(clearTimeout);
      // Not seen at its place yet, and that may be another one now (a saved
      // chat came in): it comes in there, with no move to see.
      if (!owed.current && performance.now() < comesIn.current) owe();
      if ((staying.current || f.style.opacity) && !owed.current) {
        staying.current = false;
        f.style.opacity = "";
        f.style.transition = "";
        setHopping(false);
      }
      cancelAnimationFrame(drawn);
      cancelAnimationFrame(holding);
      stopOpening?.();
      resized.disconnect();
      paging.disconnect();
      scroller?.removeEventListener("scroll", follow);
      scroller?.removeEventListener("animationend", follow);
      window.removeEventListener("resize", follow);
      window.visualViewport?.removeEventListener("resize", follow);
    };
  }, [here, drawnAtRest]);

  return (
    <span ref={box} className={className}>
      <span ref={fur} className={`${className}-fur`}>
        <BotAvatar look={hopping ? THINKING : look} size={size} />
      </span>
    </span>
  );
}
