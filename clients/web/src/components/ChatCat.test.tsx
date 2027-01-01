// @vitest-environment jsdom
/**
 * The desktop's cat: over the empty chat's spot, then on the composer's
 * top edge, going between them as its dots.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./BotAvatar", () => ({
  BotAvatar: ({ look }: { look: { state: string } }) => <span className="avatar" data-state={look.state} />,
}));

import { ChatCat, WelcomeCatSpot, catTransform, centreTransform } from "./ChatCat";

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
const BOX = rect(200, 0, 38, 38);
const SPOT = rect(500, 60, 136, 136);
const COMPOSER = rect(300, 600, 700, 100);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([BOX] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("composer")) return COMPOSER;
    return this.classList.contains("welcome-cat-spot") ? SPOT : BOX;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const chat = (empty: boolean) => (
  <main className="main">
    {empty && <WelcomeCatSpot />}
    <div className="composer" />
    <ChatCat look={{ state: "idle", mood: "neutral" }} />
  </main>
);

describe("ChatCat", () => {
  it("sits on the empty chat's spot, then goes to the composer as its dots", () => {
    const { container, rerender } = render(chat(true));
    const fur = container.querySelector<HTMLElement>(".chat-cat-fur")!;
    const state = () => container.querySelector(".avatar")!.getAttribute("data-state");
    expect(fur.style.transform).toBe(catTransform(BOX, SPOT, null));

    act(() => vi.advanceTimersByTime(100));
    expect(state()).toBe("idle");

    rerender(chat(false));
    expect(state()).toBe("thinking");
    act(() => vi.advanceTimersByTime(2000));
    expect(fur.style.transform).toBe(catTransform(BOX, null, COMPOSER));
    expect(state()).toBe("idle");
    expect(fur.style.opacity).toBe("");
  });

  it("sits on the composer from the start where the chat leaves no spot", () => {
    const { container } = render(chat(false));
    expect(container.querySelector<HTMLElement>(".chat-cat-fur")!.style.transform).toBe(
      catTransform(BOX, null, COMPOSER),
    );
  });

  it("waits in the middle at the opening, whatever comes in or shifts meanwhile, then comes in at its place", () => {
    vi.stubGlobal("innerWidth", 402);
    vi.stubGlobal("innerHeight", 874);
    let box = rect(200, 13, 38, 38);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("composer")) return COMPOSER;
      return this.classList.contains("welcome-cat-spot") ? SPOT : box;
    });
    let held = true;
    let release = () => {};
    const opening = {
      holdsCat: () => held,
      ready: vi.fn(),
      onRelease: (go: () => void) => {
        release = go;
        return () => {};
      },
      comesInMs: 300,
    };
    const app = (empty: boolean) => (
      <main className="main">
        {empty && <WelcomeCatSpot />}
        <div className="composer" />
        <ChatCat look={{ state: "idle", mood: "neutral" }} opening={opening} />
      </main>
    );
    const { container, rerender } = render(app(true));
    const fur = container.querySelector<HTMLElement>(".chat-cat-fur")!;
    const state = () => container.querySelector(".avatar")!.getAttribute("data-state");

    // The saved chat comes in, then the status bar's room.
    rerender(app(false));
    box = rect(200, 75, 38, 38);
    act(() => vi.advanceTimersByTime(100));
    expect(fur.style.transform).toBe(centreTransform(box, 402, 874));
    expect(state()).toBe("idle");
    expect(opening.ready).toHaveBeenCalled();

    held = false;
    act(() => release());
    expect(fur.style.transform).toBe(catTransform(box, null, COMPOSER));
    expect(fur.style.transition).toMatch(/^opacity/);

    act(() => vi.advanceTimersByTime(1000));
    expect(fur.style.transition).toBe("");
    expect(fur.style.opacity).toBe("");
  });

  it("let go by the opening, comes in where a chat arriving just then puts it, with no move to see", () => {
    let held = true;
    let release = () => {};
    const opening = {
      holdsCat: () => held,
      ready: vi.fn(),
      onRelease: (go: () => void) => {
        release = go;
        return () => {};
      },
      comesInMs: 300,
    };
    const app = (empty: boolean) => (
      <main className="main">
        {empty && <WelcomeCatSpot />}
        <div className="composer" />
        <ChatCat look={{ state: "idle", mood: "neutral" }} opening={opening} />
      </main>
    );
    const { container, rerender } = render(app(true));
    const fur = container.querySelector<HTMLElement>(".chat-cat-fur")!;
    act(() => vi.advanceTimersByTime(100));
    held = false;
    act(() => release());
    act(() => vi.advanceTimersByTime(100));
    rerender(app(false));
    expect(container.querySelector(".avatar")!.getAttribute("data-state")).toBe("idle");
    expect(fur.style.transform).toBe(catTransform(BOX, null, COMPOSER));
    act(() => vi.advanceTimersByTime(1000));
    expect(fur.style.opacity).toBe("");
  });
});
