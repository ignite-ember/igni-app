/**
 * Stops a list still running on from a flick.
 *
 * iOS runs a flick on by itself, outside the page: told to go somewhere
 * meanwhile, the list goes there and then runs on from there. A list that
 * cannot scroll for two frames has nothing to run on with. `then` is
 * called once it can again.
 */
export function stopFling(list: HTMLElement | null, then: () => void): void {
  if (!list) return;
  list.style.overflowY = "hidden";
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      list.style.removeProperty("overflow-y");
      then();
    }),
  );
}
