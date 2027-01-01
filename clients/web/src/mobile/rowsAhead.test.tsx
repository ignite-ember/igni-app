// @vitest-environment jsdom
/** A phone measures a whole chat as it opens, then keeps what is near. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ALL_ROWS, NEAR_ROWS, exactRows, useRowsAhead } from "./rowsAhead";

let phone = true;
vi.mock("./mobileApp", () => ({ isMobileApp: () => phone }));

const ELSEWHERE = { top: 400, bottom: 800 };
const list = document.createElement("div");
const open = (chat: string | undefined) =>
  renderHook(({ key }) => useRowsAhead(key, list, ELSEWHERE), { initialProps: { key: chat } });

beforeEach(() => {
  phone = true;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("draws all of a chat until it has been at rest, then what is near", () => {
  const { result } = open("a");
  expect(result.current).toBe(ALL_ROWS);
  act(() => void vi.advanceTimersByTime(1000));
  list.dispatchEvent(new Event("scroll"));
  act(() => void vi.advanceTimersByTime(1000));
  expect(result.current).toBe(ALL_ROWS);
  act(() => void vi.advanceTimersByTime(300));
  expect(result.current).toBe(NEAR_ROWS);
});

it("starts again for another chat", () => {
  const { result, rerender } = open("a");
  act(() => void vi.advanceTimersByTime(1300));
  rerender({ key: "b" });
  expect(result.current).toBe(ALL_ROWS);
  act(() => void vi.advanceTimersByTime(1300));
  expect(result.current).toBe(NEAR_ROWS);
});

it("waits for the rows of a chat still empty, and leaves the desktop's room alone", () => {
  const { result } = open(undefined);
  act(() => void vi.advanceTimersByTime(5000));
  expect(result.current).toBe(ALL_ROWS);
  phone = false;
  expect(open("a").result.current).toBe(ELSEWHERE);
});

it("gives the list each row's height to the fraction, on a phone only", () => {
  const row = document.createElement("div");
  row.style.height = "368.4px";
  expect(exactRows()!.itemSize(row, "offsetHeight")).toBe(368.4);
  // No layout to read: what the list would have taken.
  expect(exactRows()!.itemSize(document.createElement("div"), "offsetHeight")).toBe(0);
  phone = false;
  expect(exactRows()).toBeUndefined();
});
