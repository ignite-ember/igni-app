/**
 * A chat opens at its latest message, however long its rows take to
 * measure.
 *
 * The list is sent to its end once, as it fills. It works out where that
 * is from the heights it has, and looks again only if new ones come within
 * 150 ms. On a slow start they come later, and the chat stayed at its
 * first message. So while a chat just opened has not left its top, and
 * nobody has touched it, it is sent again.
 */
import { useEffect, useRef } from "react";

import { isMobileApp } from "./mobileApp";

const LOOK_MS = 100;
/** Rows not measured by then are not coming late. */
const GIVE_UP_MS = 5000;

export function useOpensAtEnd(filled: boolean, scroller: HTMLElement | null, toEnd: () => void): void {
  const done = useRef(false);
  const send = useRef(toEnd);
  send.current = toEnd;
  useEffect(() => {
    if (!isMobileApp() || done.current || !filled || !scroller) return;
    let height = 0;
    const stop = () => {
      done.current = true;
      clearInterval(look);
      scroller.removeEventListener("touchstart", stop);
    };
    const until = performance.now() + GIVE_UP_MS;
    const look = setInterval(() => {
      if (scroller.scrollTop > 1 || performance.now() > until) return stop();
      const now = scroller.scrollHeight;
      // Two looks alike: the rows are in.
      if (now === height && now > scroller.clientHeight + 1) send.current();
      height = now;
    }, LOOK_MS);
    scroller.addEventListener("touchstart", stop, { passive: true });
    return () => {
      clearInterval(look);
      scroller.removeEventListener("touchstart", stop);
    };
  }, [filled, scroller]);
}
