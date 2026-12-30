// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

import { SPLIT_QUERY, isSplitScreen, useSplitLayout } from "./phoneLayout";

/** A window of the given size, answering the split's query as a browser
 *  would, and able to turn. */
function screenOf(width: number, height: number) {
  const listeners = new Set<() => void>();
  const size = { width, height };
  const matches = () => size.width > 600 && size.width > size.height;
  vi.stubGlobal("matchMedia", (query: string) => {
    expect(query).toBe(SPLIT_QUERY);
    return {
      get matches() {
        return matches();
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
  });
  return {
    turn() {
      [size.width, size.height] = [size.height, size.width];
      listeners.forEach((fn) => fn());
    },
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the split screen", () => {
  it("asks for width and landscape both", () => {
    expect(SPLIT_QUERY).toBe("(min-width: 601px) and (orientation: landscape)");
  });

  it("splits an iPad and the open Duo on their sides, and neither upright", () => {
    screenOf(1210, 834);
    expect(isSplitScreen()).toBe(true);
    screenOf(834, 1210);
    expect(isSplitScreen()).toBe(false);
    screenOf(951, 669);
    expect(isSplitScreen()).toBe(true);
    screenOf(669, 951);
    expect(isSplitScreen()).toBe(false);
  });

  it("never splits a phone, even on its side", () => {
    screenOf(402, 874);
    expect(isSplitScreen()).toBe(false);
    screenOf(466, 678);
    expect(isSplitScreen()).toBe(false);
  });

  it("follows the screen as it turns, in igni mobile", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const screen = screenOf(834, 1210);
    const hook = renderHook(() => useSplitLayout());
    expect(hook.result.current).toBe(false);
    act(() => screen.turn());
    expect(hook.result.current).toBe(true);
    act(() => screen.turn());
    expect(hook.result.current).toBe(false);
  });
});
