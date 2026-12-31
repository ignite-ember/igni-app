// @vitest-environment jsdom
/** A chat whose rows are measured late still opens at its end. */
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useOpensAtEnd } from "./opensAtEnd";

let phone = true;
vi.mock("./mobileApp", () => ({ isMobileApp: () => phone }));

let list: HTMLElement;
let height: number;
beforeEach(() => {
  phone = true;
  vi.useFakeTimers();
  height = 600;
  list = document.createElement("div");
  Object.defineProperty(list, "clientHeight", { get: () => 600 });
  Object.defineProperty(list, "scrollHeight", { get: () => height });
});
afterEach(() => vi.useRealTimers());

const open = () => {
  const toEnd = vi.fn(() => void (list.scrollTop = height - 600));
  renderHook(() => useOpensAtEnd(true, list, toEnd));
  return toEnd;
};

it("sends the list to its end once late rows are in, and then leaves it alone", () => {
  const toEnd = open();
  vi.advanceTimersByTime(500);
  expect(toEnd).not.toHaveBeenCalled();
  height = 24_000;
  vi.advanceTimersByTime(300);
  expect(toEnd).toHaveBeenCalledOnce();
  list.scrollTop = 0;
  vi.advanceTimersByTime(4000);
  expect(toEnd).toHaveBeenCalledOnce();
});

it("leaves a chat alone that is there already, one that is touched, and the desktop's", () => {
  height = 24_000;
  list.scrollTop = 23_400;
  const there = open();
  vi.advanceTimersByTime(1000);
  expect(there).not.toHaveBeenCalled();

  list.scrollTop = 0;
  const touched = open();
  list.dispatchEvent(new Event("touchstart"));
  vi.advanceTimersByTime(1000);
  expect(touched).not.toHaveBeenCalled();

  phone = false;
  const desktop = open();
  vi.advanceTimersByTime(1000);
  expect(desktop).not.toHaveBeenCalled();
});
