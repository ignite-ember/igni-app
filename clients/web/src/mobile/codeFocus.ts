/**
 * A code block whose lines are wider than the phone scrolls sideways, and
 * a keyboard (an iPad's, a Bluetooth one, Full Keyboard Access) can only
 * scroll what it can focus. So on igni mobile such a block takes a tab
 * stop while it scrolls, and gives it up once it fits (axe's
 * scrollable-region-focusable, APP-8). The desktop's markup is left
 * alone: its blocks rarely scroll, and its window is not this file's.
 */

/** Code blocks, as the chat and the files draw them: the highlighted
 *  ones scroll on the <code> inside, the plain ones on the <pre>. */
const CODE = "pre, pre > code";

/** Give each code block in `root` a tab stop while it scrolls sideways. */
export function focusScrollingCode(root: ParentNode): void {
  for (const pre of Array.from(root.querySelectorAll<HTMLElement>(CODE))) {
    const scrolls = pre.scrollWidth > pre.clientWidth + 1;
    if (scrolls && !pre.hasAttribute("tabindex")) {
      pre.tabIndex = 0;
      pre.dataset.codeFocus = "";
    } else if (!scrolls && pre.dataset.codeFocus !== undefined) {
      pre.removeAttribute("tabindex");
      delete pre.dataset.codeFocus;
    }
  }
}

/** Keeps {@link focusScrollingCode} true as the chat changes and the
 *  screen turns; at most once a frame. Returns the stop. */
export function watchScrollingCode(doc: Document = document): () => void {
  const view = doc.defaultView ?? window;
  let frame = 0;
  const later = () => {
    if (frame) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      focusScrollingCode(doc);
    });
  };
  const changes = new MutationObserver(later);
  changes.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
  view.addEventListener("resize", later);
  later();
  return () => {
    changes.disconnect();
    view.removeEventListener("resize", later);
    if (frame) view.cancelAnimationFrame(frame);
  };
}
