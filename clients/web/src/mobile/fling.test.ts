// @vitest-environment jsdom
/** A list told to go somewhere stops running on from a flick first. */
import { afterEach, expect, it, vi } from "vitest";

import { stopFling } from "./fling";

afterEach(() => vi.unstubAllGlobals());

it("holds the list for two frames, then lets it scroll and says so", () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  const list = document.createElement("div");
  const then = vi.fn();
  stopFling(list, then);
  expect(list.style.overflowY).toBe("hidden");
  frames.shift()!();
  expect(list.style.overflowY).toBe("hidden");
  expect(then).not.toHaveBeenCalled();
  frames.shift()!();
  expect(list.style.overflowY).toBe("");
  expect(then).toHaveBeenCalledOnce();
});
