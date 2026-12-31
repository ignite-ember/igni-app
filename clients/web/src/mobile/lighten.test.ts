// @vitest-environment jsdom
/** Which rows go undrawn while the chat moves, and when they are back. */
import { expect, it } from "vitest";

import { lighten } from "./lighten";

const row = (top: number, bottom: number) => {
  const el = document.createElement("div");
  el.dataset.itemIndex = "0";
  el.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
  return el;
};

it("leaves out what is a screen or more out of sight, until every move is over", () => {
  const list = document.createElement("div");
  const [above, shown, below] = [row(-3000, -2000), row(100, 300), row(1700, 1900)];
  list.append(above, shown, below);
  const seen = () => [above, shown, below].map((el) => el.style.visibility);
  const swipe = lighten(list, 800);
  const keyboard = lighten(list, 800);
  expect(seen()).toEqual(["hidden", "", "hidden"]);
  swipe();
  swipe();
  expect(seen()).toEqual(["hidden", "", "hidden"]);
  keyboard();
  expect(seen()).toEqual(["", "", ""]);
});
