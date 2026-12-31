/**
 * Takes the messages out of sight out of the drawing while the chat moves.
 *
 * A phone keeps many screens of messages ready (`ConversationList`). iOS
 * paints every wide block among them (code, a table) again once something
 * around them moves, near or not, and shows nothing of the move until it
 * is done: 38 of them held one up by 40 ms on an iPhone.
 */
const held = new WeakMap<HTMLElement, number>();

/** Leaves out the rows of `scroller` a `screen` or more out of sight;
 *  returns what brings them back. Two moves at once may both hold a row. */
export function lighten(scroller: HTMLElement, screen: number): () => void {
  const far = Array.from(scroller.querySelectorAll<HTMLElement>("[data-item-index]")).filter((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    return bottom < -screen || top > 2 * screen;
  });
  for (const row of far) {
    held.set(row, (held.get(row) ?? 0) + 1);
    row.style.setProperty("visibility", "hidden");
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    for (const row of far) {
      const left = (held.get(row) ?? 1) - 1;
      held.set(row, left);
      if (left === 0) row.style.removeProperty("visibility");
    }
  };
}
