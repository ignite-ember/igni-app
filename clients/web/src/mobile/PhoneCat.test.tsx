// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const opening = vi.hoisted(() => ({ watcher: null as null | (() => void), phase: "cat" }));

vi.mock("../components/BotAvatar", () => ({ BotAvatar: () => <span className="avatar" /> }));
vi.mock("./opening", () => ({
  CAT_IN_MS: 300,
  catReady: () => {},
  holdsCat: () => opening.phase === "cat",
  openingPhase: () => opening.phase,
  watchOpening: (w: () => void) => {
    opening.watcher = w;
    return () => {
      opening.watcher = null;
    };
  },
}));

import { PERCH_CAT, catTransform } from "../components/ChatCat";
import { PhoneCat } from "./PhoneCat";

const COMPOSER = { left: 0, right: 400, top: 600, bottom: 700, width: 400, height: 100, x: 0, y: 600 };
const BOX = { left: 10, right: 48, top: 20, bottom: 58, width: 38, height: 38, x: 10, y: 20 };

beforeEach(() => {
  opening.phase = "cat";
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([BOX] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return (this.classList.contains("composer") ? COMPOSER : BOX) as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function chat(paged: boolean) {
  return render(
    <main className={`main${paged ? " main--paged" : ""}`}>
      <PhoneCat look={{ state: "idle", mood: "neutral" }} />
      <div className="composer" />
    </main>,
  );
}

describe("PhoneCat", () => {
  it("waits unseen when the opening lets it go under a page, and comes in on the composer as the page closes", async () => {
    const { container } = chat(true);
    const main = container.querySelector<HTMLElement>(".main")!;
    const fur = container.querySelector<HTMLElement>(".phone-cat-fur")!;

    // The opening lets the cat go while a page covers the chat.
    opening.phase = "in";
    act(() => opening.watcher?.());
    expect(fur.style.opacity).toBe("0");

    // The page closes: nothing changes size, but the cat goes to its perch.
    await act(async () => {
      main.classList.remove("main--paged");
      await Promise.resolve();
    });
    expect(fur.style.transform).toBe(catTransform(BOX, null, COMPOSER, PERCH_CAT));
    expect(fur.style.opacity).toBe("1");
  });

  it("comes in on the composer, small already, when the opening lets it go: seen neither on the way nor at its big size", () => {
    vi.useFakeTimers();
    const { container } = chat(false);
    const fur = container.querySelector<HTMLElement>(".phone-cat-fur")!;
    opening.phase = "in";
    act(() => opening.watcher?.());
    expect(fur.style.transform).toBe(catTransform(BOX, null, COMPOSER, PERCH_CAT));
    expect(fur.style.transition).toMatch(/^opacity 140ms (ease )?300ms/);

    act(() => vi.advanceTimersByTime(1000));
    expect(fur.style.opacity).toBe("");
    expect(fur.style.transform).toBe(catTransform(BOX, null, COMPOSER, PERCH_CAT));
    vi.useRealTimers();
  });
});
