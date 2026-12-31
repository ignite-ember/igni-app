/**
 * On a phone the list of chats sits under the chat: swiping the chat right
 * slides it, a card with the tab bar at its foot, most of the way across
 * (`REVEAL_FRACTION`) and shows the list beneath, and swiping it back, or tapping what still shows of it, covers
 * the list again. The chat follows the finger; where it settles on release
 * is `settles`. Opening and closing go through the sidebar's own state, so
 * the header's chats button, picking a chat and the back button agree with
 * the gesture.
 *
 * A drag counts only once it is clearly sideways, so the conversation still
 * scrolls; one that starts in a text field, or in something that can still
 * scroll that way itself (a code block, a table, the empty chat's chips),
 * is left to it.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";

import { putKeyboardAway } from "./keyboardDismiss";
import { lighten } from "./lighten";
import { isSplitScreen } from "./phoneLayout";

/** How far across the chat slides to show the chats, of the screen's width. */
export const REVEAL_FRACTION = 0.75;

/** Movement before a touch is judged a drag or a scroll, in px. */
const SLOP_PX = 8;
/** Movement that way before the card is made ready to move, in px: its
 *  layer, its corner and the list beneath take iOS 40 ms, which a finger
 *  spends on the rest of the slop. A scroll is not held up by it. */
const READY_PX = 2;
/** A release faster than this, in px/ms, settles the way it was moving. */
const FLICK_PX_PER_MS = 0.35;
/** Matches the stylesheet's `.main` transition on a phone. */
const SETTLE_MS = 250;
const SETTLE_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** On the document while the chat follows a finger: the list shows beneath. */
export const DRAGGING_CLASS = "phone-chats-dragging";

/** Whether the chats are open once a drag ends: where the chat was
 *  (`fromOpen`), how far it moved (`dx`, px, right positive), the open
 *  position (`revealPx`) and its speed at release (px/ms). A flick wins;
 *  otherwise the nearer side. */
export function settles(fromOpen: boolean, dx: number, revealPx: number, velocity: number): boolean {
  if (velocity >= FLICK_PX_PER_MS) return true;
  if (velocity <= -FLICK_PX_PER_MS) return false;
  return (fromOpen ? revealPx : 0) + dx > revealPx / 2;
}

/** Where the chat stands during a drag, kept between closed and open. */
export function dragPosition(fromOpen: boolean, dx: number, revealPx: number): number {
  return Math.min(revealPx, Math.max(0, (fromOpen ? revealPx : 0) + dx));
}

/** Whether a touch on `target` belongs to something of its own: a field,
 *  or anything between it and `stop` that can still scroll the way a
 *  swipe `toward` that side moves it. A row of chips at its start leaves
 *  a swipe right to the chat, as an iOS scroller at its edge does. */
export function ownsSideways(target: Element, stop: Element | null, toward: "left" | "right" = "right"): boolean {
  if (target.closest("input, textarea, select, [contenteditable='true']")) return true;
  for (let el: Element | null = target; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const overflow = getComputedStyle(el).overflowX;
      if (overflow !== "auto" && overflow !== "scroll") continue;
      // A finger moving right shows what is left of the view, and back.
      const room = toward === "right" ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      if (room) return true;
    }
  }
  return false;
}

/**
 * A page with a level above it (a plugin opened from Plugins) registers
 * here: a swipe right then takes it back that level, the page following
 * the finger, as an iOS screen does, instead of showing the chats. With
 * none registered the swipe shows the chats, which is where a page is
 * opened from, so it is the way back from a page's top level.
 */
const swipeBacks: { current: () => void }[] = [];

/**
 * The level a page was pushed over, as it stood when a tap pushed the next
 * one: a still copy of the whole screen card, the header row and the body
 * at their scroll, and the tab bar. A swipe back slides the page's card off
 * it, as iOS slides a screen off the one beneath, instead of off nothing
 * while that level is drawn again; the level itself draws, live, in the
 * frame its copy goes. `below` holds them, the nearest last.
 */
interface Level {
  depth: number;
  parts: HTMLElement[];
}
const below: Level[] = [];
let tapped: Level | null = null;
let shownDepth = 0;
/** Where each copy's parts were scrolled, by their order in it. */
const scrolls = new WeakMap<Element, [number, number][]>();
/** On every copy, never on the live screen. */
export const UNDER_CLASS = "phone-level-under";
/** On the document while a page's card follows a finger back. */
export const BACK_DRAGGING_CLASS = "phone-back-dragging";
/** How far left the level beneath starts, of its width, as iOS's does. */
const UNDER_SHIFT = 0.3;
/** How much darker the level beneath starts. */
const UNDER_DIM = 0.1;

/** A still copy of `el` and all in it, without ids. A canvas's picture is
 *  not part of its clone, so each is painted in: the cat's fur keeps its
 *  last frame (it draws with `preserveDrawingBuffer`). */
function copyOf(el: Element): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  const canvases = copy.querySelectorAll("canvas");
  el.querySelectorAll("canvas").forEach((canvas, i) => {
    try {
      canvases[i]?.getContext("2d")?.drawImage(canvas, 0, 0);
    } catch {
      // A canvas with nothing to read: the copy shows it empty.
    }
  });
  const scrolled: [number, number][] = [];
  [el, ...el.querySelectorAll("*")].forEach((part, i) => {
    if (part.scrollTop) scrolled.push([i, part.scrollTop]);
  });
  scrolls.set(copy, scrolled);
  for (const part of [copy, ...copy.querySelectorAll("[id]")]) part.removeAttribute("id");
  return copy;
}

/** A still copy of the screen card: `.main` with the children `keep`
 *  picks, then the tab bar. `chat` makes the copy the chat's screen. */
function cardCopy(main: HTMLElement, keep: string, chat = false): HTMLElement[] {
  const screen = main.cloneNode(false) as HTMLElement;
  screen.removeAttribute("id");
  screen.removeAttribute("style");
  if (chat) screen.classList.remove("main--paged");
  for (const child of main.querySelectorAll(`:scope > :is(${keep})`)) screen.append(copyOf(child));
  // The chat's header row has none of a page's title or controls.
  if (chat) screen.querySelectorAll(".header-title, .header-crumbs, .header-actions").forEach((slot) => slot.replaceChildren());
  const parts = [screen];
  const bar = isSplitScreen() ? null : document.querySelector(`.phone-tabbar:not(.${UNDER_CLASS})`);
  if (bar) parts.push(copyOf(bar));
  for (const part of parts) {
    part.classList.add(UNDER_CLASS);
    part.setAttribute("aria-hidden", "true");
    part.inert = true;
  }
  return parts;
}

/** The page level showing now, as a copy, or nothing off a page. */
function snapshot(depth: number): Level | null {
  const main = document.querySelector<HTMLElement>(".main--paged");
  return main ? { depth, parts: cardCopy(main, ".app-header, .page") } : null;
}

/** Puts a copy where the live card is, beneath it, scrolled as it was. */
function lay(main: HTMLElement, parts: HTMLElement[]): void {
  const box = main.getBoundingClientRect();
  Object.assign(parts[0].style, {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  for (const part of parts) {
    main.parentElement?.append(part);
    for (const copy of [part, ...part.querySelectorAll("*")]) {
      const scrolled = scrolls.get(copy);
      if (!scrolled) continue;
      const all = [copy, ...copy.querySelectorAll("*")];
      for (const [i, top] of scrolled) if (all[i]) all[i].scrollTop = top;
    }
  }
}

export function useSwipeBack(enabled: boolean, back: () => void, depth = 0): void {
  const entry = useRef(back);
  const level = useRef(depth);
  useEffect(() => {
    entry.current = back;
    level.current = depth;
  });

  // A tap in the page may take it a level deeper: keep the level as it
  // stands, before the tap changes it, in case it does.
  useEffect(() => {
    if (!enabled) return;
    const onTap = (e: Event) => {
      const page = document.querySelector(".main--paged > .page");
      if (page && e.target instanceof Node && page.contains(e.target)) tapped = snapshot(level.current);
    };
    document.addEventListener("click", onTap, true);
    return () => document.removeEventListener("click", onTap, true);
  }, [enabled]);

  // Deeper: the level just left goes under. Shallower: what was under the
  // levels now gone goes.
  useLayoutEffect(() => {
    if (!enabled) return;
    if (depth > shownDepth && tapped?.depth === shownDepth) below.push(tapped);
    while (below.length && below[below.length - 1].depth >= depth) below.pop();
    tapped = null;
    shownDepth = depth;
  }, [enabled, depth]);

  useEffect(() => {
    if (!enabled) return;
    const own = entry;
    swipeBacks.push(own);
    return () => {
      const at = swipeBacks.indexOf(own);
      if (at >= 0) swipeBacks.splice(at, 1);
      // A page that goes for another (Extensions for MCPs) hands the
      // levels on; once no page is left they go.
      setTimeout(() => {
        if (swipeBacks.length) return;
        below.length = 0;
        tapped = null;
        shownDepth = 0;
      });
    };
  }, [enabled]);
}

/** What a swipe right does instead of showing the chats, if anything. */
export function swipeBack(): (() => void) | null {
  const top = swipeBacks[swipeBacks.length - 1];
  return top ? () => top.current() : null;
}

/** A swipe back is a commitment past this share of the width. */
const BACK_FRACTION = 0.35;

/** Whether a swipe back, released `dx` px across a screen `width` wide at
 *  `velocity` px/ms, goes back: a flick, or past {@link BACK_FRACTION}. */
export function goesBack(dx: number, width: number, velocity: number): boolean {
  return settles(false, dx, width * BACK_FRACTION * 2, velocity);
}

interface Options {
  /** Only in the phone layout. */
  enabled: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The chat column that slides; the tab bar (`.phone-tabbar`) goes with it. */
  mainRef: RefObject<HTMLElement | null>;
}

/** What a page's swipe back moves: the chat and its tab bar; on a split
 *  screen the bar is under the other half, and the chat's half goes alone. */
function card(main: HTMLElement): HTMLElement[] {
  const bar = isSplitScreen() ? null : document.querySelector<HTMLElement>(".phone-tabbar");
  return bar ? [main, bar] : [main];
}

/** What slides aside to show the chats: the chat and its tab bar, or on a
 *  split screen the whole screen, the right half and its tab bar too. */
function screenCard(main: HTMLElement): HTMLElement[] {
  if (!isSplitScreen()) return card(main);
  const rest = document.querySelectorAll<HTMLElement>(".phone-tabbar, .files-dock, .notify-panel--ios");
  return [main, ...rest];
}

/** How wide the card is: the screen on a phone, its half when split.
 *  The layout's width, which the card's slide does not change. */
function cardWidth(main: HTMLElement | undefined): number {
  return main?.offsetWidth || window.innerWidth;
}

function place(main: HTMLElement, transform: string, transition: string): void {
  for (const el of screenCard(main)) {
    el.style.transform = transform;
    el.style.transition = transition;
  }
}

interface Back {
  run: () => void;
  /** What follows the finger: the card, the screen and its tab bar. */
  top: HTMLElement[];
  /** What it uncovers: a copy of the level beneath, once laid. */
  under: HTMLElement[];
  laid: boolean;
}

interface Drag {
  fromOpen: boolean;
  /** Set when the swipe goes back a level. */
  back: Back | null;
  x0: number;
  y0: number;
  sideways: boolean | null;
  /** The card is ready to move, and must be put back if it does not. */
  ready: boolean;
  samples: { x: number; t: number }[];
}

/** Lays the level beneath under the card, once the swipe is surely one:
 *  from a page's top level the chat, otherwise the kept level. */
function layUnder(main: HTMLElement, back: Back): void {
  back.laid = true;
  const kept = below[below.length - 1];
  const parts =
    shownDepth <= 1
      ? cardCopy(main, ".app-header, .conversation-frame, .composer-zone", true)
      : kept?.depth === shownDepth - 1
        ? kept.parts
        : null;
  if (!parts) return;
  lay(main, parts);
  back.under = parts;
}

/** The card `x` px across, the level beneath drifting in from the left and
 *  brightening as it goes; `ms` to settle there, or 0 to follow a finger. */
function slide(back: Back, x: number, ms: number): void {
  const p = Math.min(1, Math.max(0, x / cardWidth(back.top[0])));
  const ease = (prop: string) => `${prop} ${ms}ms ${SETTLE_EASE}`;
  for (const el of back.top) {
    el.style.transition = ms ? ease("transform") : "none";
    el.style.transform = `translateX(${x}px)`;
  }
  for (const el of back.under) {
    el.style.transition = ms ? `${ease("transform")}, ${ease("filter")}` : "none";
    el.style.transform = `translateX(${-UNDER_SHIFT * 100 * (1 - p)}%)`;
    el.style.filter = `brightness(${1 - UNDER_DIM * (1 - p)})`;
  }
}

function endBack(back: Back): void {
  // Home at once: with the stylesheet's transition the card would slide
  // in again from where the swipe left it.
  const parts = [...back.top, ...back.under];
  for (const el of parts) {
    el.style.transition = "none";
    el.style.transform = "";
    el.style.filter = "";
  }
  void back.top[0]?.offsetWidth;
  for (const el of parts) el.style.transition = "";
  // A kept level stays kept, for the next swipe, out of the page.
  for (const el of back.under) el.remove();
  document.documentElement.classList.remove(BACK_DRAGGING_CLASS);
}

export function useChatsSwipe({ enabled, open, setOpen, mainRef }: Options): void {
  const state = useRef({ open, setOpen });
  useEffect(() => {
    state.current = { open, setOpen };
  }, [open, setOpen]);
  // The chats come up with the keyboard away, however they were opened.
  // Only as they open: a search in the open list keeps its keyboard.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (enabled && open && !wasOpen.current) putKeyboardAway();
    wasOpen.current = open;
  }, [enabled, open]);

  // While the chat is aside, or on its way, only what shows of it is drawn.
  const light = useRef<(() => void) | null>(null);
  const hold = useRef(() => {
    const scroller = mainRef.current?.querySelector<HTMLElement>(".conversation");
    if (scroller) light.current ??= lighten(scroller, window.innerHeight);
  });
  const release = useRef(() => {
    light.current?.();
    light.current = null;
  });
  const hasOpened = useRef(open);
  useLayoutEffect(() => {
    if (!enabled || hasOpened.current === open) return;
    hasOpened.current = open;
    // Another chat may have come up while they were open.
    if (!open) release.current();
    hold.current();
    if (open) return;
    const timer = setTimeout(release.current, SETTLE_MS + 30);
    return () => clearTimeout(timer);
  }, [enabled, open]);
  useEffect(() => {
    const free = release.current;
    return () => free();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let drag: Drag | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    /** What is left of a swipe as it settles; a new touch does it at once. */
    let finish: (() => void) | null = null;
    const reveal = () => cardWidth(mainRef.current ?? undefined) * REVEAL_FRACTION;

    const onStart = (e: TouchEvent) => {
      const main = mainRef.current;
      const target = e.target instanceof Element ? e.target : null;
      if (!main || !target || e.touches.length !== 1) return;
      finish?.();
      const fromOpen = state.current.open;
      // Closed, only the chat slides; open, the chat, what covers it, or the list.
      const inChat = main.contains(target);
      const where = fromOpen ? inChat || !!target.closest(".sidebar, .sidebar-backdrop") : inChat;
      if (!where || ownsSideways(target, fromOpen ? null : main, fromOpen ? "left" : "right")) return;
      const touch = e.touches[0];
      const run = fromOpen ? null : swipeBack();
      const back = run ? { run, top: card(main), under: [], laid: false } : null;
      drag = { fromOpen, back, x0: touch.clientX, y0: touch.clientY, sideways: null, ready: false, samples: [] };
    };

    const unready = (d: Drag) => {
      if (d.ready) document.documentElement.classList.remove(DRAGGING_CLASS);
    };

    const onMove = (e: TouchEvent) => {
      const main = mainRef.current;
      if (!drag || !main) return;
      const touch = e.touches[0];
      const dx = touch.clientX - drag.x0;
      const dy = touch.clientY - drag.y0;
      if (drag.sideways === null) {
        // Sideways, and the way that moves the chat: right to open, left to close.
        const sideways = Math.abs(dx) > Math.abs(dy) * 1.2 && (drag.fromOpen ? dx < 0 : dx > 0);
        if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) {
          if (sideways && !drag.ready && !drag.back && Math.abs(dx) >= READY_PX) {
            drag.ready = true;
            clearTimeout(settleTimer);
            document.documentElement.classList.add(DRAGGING_CLASS);
          }
          return;
        }
        drag.sideways = sideways;
        if (!drag.sideways) {
          unready(drag);
          drag = null;
          return;
        }
        clearTimeout(settleTimer);
        document.documentElement.classList.add(drag.back ? BACK_DRAGGING_CLASS : DRAGGING_CLASS);
        // The keyboard would stay over the chats, or over the level beneath.
        putKeyboardAway();
      }
      e.preventDefault();
      if (drag.back) {
        if (!drag.back.laid) layUnder(main, drag.back);
        slide(drag.back, Math.max(0, dx), 0);
      } else {
        place(main, `translateX(${dragPosition(drag.fromOpen, dx, reveal())}px)`, "none");
      }
      drag.samples.push({ x: touch.clientX, t: e.timeStamp });
      if (drag.samples.length > 4) drag.samples.shift();
    };

    const onEnd = (e: TouchEvent) => {
      const main = mainRef.current;
      const ended = drag;
      drag = null;
      if (ended && !ended.sideways) unready(ended);
      if (!ended?.sideways || !main) return;
      const last = e.changedTouches[0];
      const first = ended.samples[0];
      const velocity = first && e.timeStamp > first.t ? (last.clientX - first.x) / (e.timeStamp - first.t) : 0;
      if (ended.back) {
        const back = ended.back;
        const width = cardWidth(main);
        const goes = goesBack(last.clientX - ended.x0, width, velocity);
        slide(back, goes ? width : 0, SETTLE_MS);
        settleTimer = setTimeout(() => {
          // The level beneath draws, live, in the same frame its copy goes.
          if (goes) flushSync(back.run);
          endBack(back);
        }, SETTLE_MS);
        return;
      }
      const opened = settles(ended.fromOpen, last.clientX - ended.x0, reveal(), velocity);
      hold.current();
      // Settle from where the finger left it; then the stylesheet's own
      // position for the state, which is the same place, takes over.
      place(main, opened ? `translateX(${reveal()}px)` : "translateX(0px)", `transform ${SETTLE_MS}ms ${SETTLE_EASE}`);
      // The sidebar's state follows once the chat is there: drawing the app
      // again held the slide up, and most of it went unseen.
      finish = () => {
        finish = null;
        clearTimeout(settleTimer);
        if (opened !== state.current.open) flushSync(() => state.current.setOpen(opened));
        place(main, "", "");
        document.documentElement.classList.remove(DRAGGING_CLASS);
        if (!opened) release.current();
      };
      settleTimer = setTimeout(() => {
        finish?.();
      }, SETTLE_MS + 30);
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
      clearTimeout(settleTimer);
      document.documentElement.classList.remove(DRAGGING_CLASS, BACK_DRAGGING_CLASS);
      document.querySelectorAll(`.${UNDER_CLASS}`).forEach((copy) => copy.remove());
      const main = mainRef.current;
      if (main) place(main, "", "");
    };
  }, [enabled, mainRef]);
}
