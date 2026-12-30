// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

import type { PhoneTab } from "./PhoneTabBar";
import { splitMove, useSplitPane, type WorkTab } from "./splitPane";

afterEach(cleanup);

describe("splitMove", () => {
  it("fills an empty right half with what it showed last", () => {
    expect(splitMove(false, true, "chat", "files")).toEqual({ open: "files" });
    expect(splitMove(true, true, "chat", "terminal")).toEqual({ open: "terminal" });
  });

  it("goes back to the chat when the screen stops being split", () => {
    expect(splitMove(true, false, "inbox", "inbox")).toBe("close");
  });

  it("leaves the folder picker, search or sign-in open in the right half's place", () => {
    expect(splitMove(true, true, "chat", "files", true)).toBeNull();
    expect(splitMove(true, false, "terminal", "terminal", true)).toBeNull();
  });

  it("leaves a phone alone, and a split screen that already shows something", () => {
    expect(splitMove(false, false, "files", "files")).toBeNull();
    expect(splitMove(false, false, "chat", "files")).toBeNull();
    expect(splitMove(true, true, "terminal", "terminal")).toBeNull();
  });
});

describe("useSplitPane", () => {
  function run(initial: { split: boolean; tab: PhoneTab }) {
    const open = vi.fn<(tab: WorkTab) => void>();
    const close = vi.fn();
    const hook = renderHook((p: { split: boolean; tab: PhoneTab }) => useSplitPane({ ...p, open, close }), {
      initialProps: initial,
    });
    return { open, close, hook };
  }

  it("opens Files the first time the screen splits on the chat", () => {
    const { open } = run({ split: true, tab: "chat" });
    expect(open).toHaveBeenCalledWith("files");
  });

  it("folding shows the chat, and unfolding brings back what the right half showed", () => {
    const { open, close, hook } = run({ split: true, tab: "inbox" });
    hook.rerender({ split: false, tab: "inbox" });
    expect(close).toHaveBeenCalledTimes(1);
    hook.rerender({ split: false, tab: "chat" });
    hook.rerender({ split: true, tab: "chat" });
    expect(open).toHaveBeenLastCalledWith("inbox");
  });

  it("tells the window its work sits beside the chat while the screen is split", () => {
    const beside = vi.fn<(on: boolean) => void>();
    const hook = renderHook((p: { split: boolean }) => useSplitPane({ ...p, tab: "files", open: vi.fn(), close: vi.fn(), beside }), {
      initialProps: { split: true },
    });
    expect(beside).toHaveBeenLastCalledWith(true);
    hook.rerender({ split: false });
    expect(beside).toHaveBeenLastCalledWith(false);
    hook.rerender({ split: false });
    expect(beside).toHaveBeenCalledTimes(2);
  });

  it("waits for an extension's panel, kept no work beside, to close, then brings the right half back", () => {
    const open = vi.fn<(tab: WorkTab) => void>();
    const close = vi.fn();
    type P = { split: boolean; tab: PhoneTab; overlay: boolean };
    const hook = renderHook((p: P) => useSplitPane({ ...p, open, close }), {
      initialProps: { split: true, tab: "files", overlay: false } as P,
    });
    hook.rerender({ split: true, tab: "chat", overlay: true });
    expect(open).not.toHaveBeenCalled();
    hook.rerender({ split: true, tab: "chat", overlay: false });
    expect(open).toHaveBeenCalledWith("files");
  });

  it("a phone opening a tab and going back to the chat needs nothing done", () => {
    const { open, close, hook } = run({ split: false, tab: "chat" });
    hook.rerender({ split: false, tab: "terminal" });
    hook.rerender({ split: false, tab: "chat" });
    expect(open).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });
});
