/**
 * igni mobile's cat: big in the middle of an empty chat, where the
 * desktop shows igni's mark, and, once the chat has a first message,
 * sitting on the right of the composer's top edge, under the thumb and
 * clear of the text scrolling up. It goes from one to the other as its
 * three dots: it turns into them where it is, fades out, moves while
 * unseen, fades in at the other place and turns back into the cat.
 *
 * It is one cat, the bar's: the fur is live WebGL, so it cannot be copied
 * across. The empty chat leaves a spot for it ({@link WelcomeCatSpot});
 * while the spot is there the cat sits over it, and when the first
 * message takes the welcome away it goes to its perch on the composer.
 * It is always drawn at its big size and scaled down on the perch, so it
 * is sharp at both: scaled up from the small size the fur would blur.
 *
 * As the app opens it waits in the middle of the screen, pops in there,
 * then glides to its place as the chat fades in, as its three thinking
 * dots for the first part of the way (`opening.ts`).
 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import type { AvatarLook } from "../chat/botAvatarLook";
import { BotAvatar } from "../components/BotAvatar";
import {
  GLIDE_IN_MS,
  catReady,
  holdsCat,
  openingDots,
  openingPhase,
  watchOpening,
  watchOpeningDots,
} from "./opening";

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
/** How long a glide takes: theme in mobile.css (`.phone-cat-fur`). */
const GLIDE_MS = 600;
/** The move between the empty chat's spot and the perch, in steps: the
 *  cat turning into its dots (the avatar takes MOOD_MS, 420 ms, to blend
 *  one look into another: the fade starts as the dots are all but
 *  there), each fade, and the dots seen at the new place before they turn
 *  back into the cat. */
const HOP_DOTS_MS = 360;
const HOP_FADE_MS = 140;
const HOP_SHOW_MS = 120;
/** The cat as it glides in at the opening. */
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

/** The transform that takes the cat, drawn at {@link BIG_CAT} from its
 *  box's top-left corner, over the empty chat's `spot`; else onto the
 *  composer's top edge (`perch`); else, with neither, into its box. */
export function catTransform(box: Spot, spot: Spot | null, perch: Perch | null): string {
  if (spot) return `translate(${spot.left - box.left}px, ${spot.top - box.top}px) scale(1)`;
  if (perch) {
    const left = perch.right - PERCH_INSET - PERCH_CAT;
    const top = perch.top - FEET * PERCH_CAT;
    return `translate(${left - box.left}px, ${top - box.top}px) scale(${PERCH_CAT / BIG_CAT})`;
  }
  return `translate(0px, 0px) scale(${BAR_CAT / BIG_CAT})`;
}

/** The transform that takes the cat, drawn at {@link BIG_CAT} from its
 *  box's top-left corner, to the middle of a `width` by `height` screen,
 *  at its big size: where it waits as the app opens. */
export function centreTransform(box: Spot, width: number, height: number): string {
  const left = (width - BIG_CAT) / 2;
  const top = (height - BIG_CAT) / 2;
  return `translate(${left - box.left}px, ${top - box.top}px) scale(1)`;
}

export function PhoneCat({ look }: { look: AvatarLook }) {
  const box = useRef<HTMLSpanElement>(null);
  const fur = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const gliding = useRef(0);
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
  const dots = useSyncExternalStore(watchOpeningDots, openingDots, () => false);

  useLayoutEffect(() => {
    const b = box.current;
    const f = fur.current;
    if (!b || !f) return;
    const composer = b.closest(".main")?.querySelector<HTMLElement>(".composer") ?? null;

    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, then: () => void) => timers.push(setTimeout(then, ms));
    const where = () =>
      holdsCat()
        ? centreTransform(b.getBoundingClientRect(), window.innerWidth, window.innerHeight)
        : catTransform(
            b.getBoundingClientRect(),
            here?.getBoundingClientRect() ?? null,
            here ? null : (composer?.getBoundingClientRect() ?? null),
          );

    /** The move between the spot and the perch, as the dots: they come
     *  where it is, fade out, move unseen, fade in at the other place,
     *  and turn back into the cat (or what igni is doing then). Moves
     *  while it is unseen or fading in follow the composer at once. */
    const hop = () => {
      staying.current = true;
      setHopping(true);
      gliding.current = performance.now() + HOP_DOTS_MS + 2 * HOP_FADE_MS + HOP_SHOW_MS;
      later(HOP_DOTS_MS, () => {
        f.style.transition = `opacity ${HOP_FADE_MS}ms ease`;
        f.style.opacity = "0";
        later(HOP_FADE_MS, () => {
          staying.current = false;
          f.style.transition = "none";
          f.style.transform = where();
          void f.offsetWidth;
          f.style.transition = `opacity ${HOP_FADE_MS}ms ease`;
          f.style.opacity = "1";
          later(HOP_FADE_MS + HOP_SHOW_MS, () => {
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
    const settle = () => {
      owed.current = false;
      f.style.transition = "none";
      f.style.transform = where();
      void f.offsetWidth;
      f.style.transition = `opacity ${HOP_FADE_MS}ms ease`;
      f.style.opacity = "1";
      later(HOP_FADE_MS, () => {
        f.style.transition = "";
        f.style.opacity = "";
      });
    };

    /** Put the cat where it belongs now. A move between the spot and
     *  the perch goes as the dots ({@link hop}), and the opening glides;
     *  following the composer as the keyboard or the text moves it does
     *  not, unless one is under way. */
    const place = (glide: boolean, glideMs = GLIDE_MS): boolean => {
      // Hidden while a page is open: it keeps the chat's place, which a
      // swipe back to the chat shows in the chat's copy (chatsSwipe.ts).
      if (b.closest(".main--paged") || !b.getClientRects().length) {
        if (glide) owe();
        return false;
      }
      if (owed.current) {
        settle();
        return true;
      }
      if (staying.current) return true;
      if (glide && glideMs === GLIDE_MS && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        hop();
        return true;
      }
      const next = where();
      if (glide) gliding.current = performance.now() + glideMs;
      if (glide || performance.now() < gliding.current) {
        f.style.transform = next;
        return true;
      }
      f.style.transition = "none";
      f.style.transform = next;
      void f.offsetWidth;
      f.style.transition = "";
      return true;
    };

    // Where it starts is not a move: no glide when the app opens, where
    // it waits in the middle until it has been drawn, then pops in.
    const shown = place(placed.current);
    placed.current = true;
    let drawn = 0;
    if (shown && holdsCat()) {
      drawn = requestAnimationFrame(() => {
        drawn = requestAnimationFrame(catReady);
      });
    }
    // The opening lets it go: it glides to its place.
    const stopOpening = watchOpening(() => {
      if (openingPhase() === "in") place(true, GLIDE_IN_MS);
    });

    const follow = () => place(false);
    const resized = new ResizeObserver(follow);
    const room = (here ?? b).closest(".main");
    if (room) resized.observe(room);
    if (composer) resized.observe(composer);
    // The empty chat centres the spot, so a row that comes or grows under
    // the chat (the status strip) moves it with neither of those resized.
    const scroller = here?.closest(".conversation");
    if (scroller) resized.observe(scroller);
    if (here?.parentElement) resized.observe(here.parentElement);
    // A page closing over the chat changes none of those sizes: the cat
    // learns of it from `.main--paged` going.
    const paging = new MutationObserver(follow);
    if (room) paging.observe(room, { attributes: true, attributeFilter: ["class"] });
    scroller?.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", follow);
    window.visualViewport?.addEventListener("resize", follow);
    return () => {
      timers.forEach(clearTimeout);
      if ((staying.current || f.style.opacity) && !owed.current) {
        staying.current = false;
        f.style.opacity = "";
        f.style.transition = "";
        setHopping(false);
      }
      cancelAnimationFrame(drawn);
      stopOpening();
      resized.disconnect();
      paging.disconnect();
      scroller?.removeEventListener("scroll", follow);
      window.removeEventListener("resize", follow);
      window.visualViewport?.removeEventListener("resize", follow);
    };
  }, [here]);

  return (
    <span ref={box} className="phone-cat">
      <span ref={fur} className="phone-cat-fur">
        <BotAvatar look={dots || hopping ? THINKING : look} size={BIG_CAT} />
      </span>
    </span>
  );
}
