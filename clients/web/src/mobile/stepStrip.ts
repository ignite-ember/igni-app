/**
 * A task's step markers, on a phone. Each is a 22 px button a few pixels
 * from the next, too small to aim at one by one, so the phone takes them
 * as one strip (`mobile.css` lets a touch pass through each marker to it)
 * and a tap on the strip opens the steps, as the row above it does. A
 * marker still answers VoiceOver and a keyboard itself: its own click
 * reaches here on the marker, and is left to it.
 */

const STRIP = ".activity-markers";
const HEAD = ":scope > .activity-head";

export function watchStepStrips(doc: Document = document): () => void {
  const onClick = (e: MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const strip = target?.closest(STRIP);
    if (!strip || target?.closest("button")) return;
    strip.parentElement?.querySelector<HTMLButtonElement>(HEAD)?.click();
  };
  doc.addEventListener("click", onClick);
  return () => doc.removeEventListener("click", onClick);
}
