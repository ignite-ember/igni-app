// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { dragPosition, settles } from "./chatsSwipe";
import { keyboardInset } from "./keyboardInset";
import { isMobileApp, stampMobileApp } from "./mobileApp";
import { nextBack } from "./nativeBack";

const REVEAL = 300;

describe("settles: where a swipe of the chat comes to rest", () => {
  it("opens past the halfway point and stays shut short of it", () => {
    expect(settles(false, 160, REVEAL, 0)).toBe(true);
    expect(settles(false, 140, REVEAL, 0)).toBe(false);
  });

  it("from open, closes once dragged back past halfway", () => {
    expect(settles(true, -160, REVEAL, 0)).toBe(false);
    expect(settles(true, -140, REVEAL, 0)).toBe(true);
  });

  it("lets a flick win over the distance", () => {
    expect(settles(false, 20, REVEAL, 0.5)).toBe(true);
    expect(settles(true, -20, REVEAL, -0.5)).toBe(false);
  });
});

describe("dragPosition", () => {
  it("keeps the chat between shut and open", () => {
    expect(dragPosition(false, -50, REVEAL)).toBe(0);
    expect(dragPosition(false, 120, REVEAL)).toBe(120);
    expect(dragPosition(true, 80, REVEAL)).toBe(REVEAL);
    expect(dragPosition(true, -100, REVEAL)).toBe(200);
  });
});

describe("nextBack: what Android's back closes", () => {
  it("closes the first open step, topmost first", () => {
    const closed: string[] = [];
    const step = (name: string, open: boolean) => ({ open, close: () => closed.push(name) });
    nextBack([step("dialog", false), step("panel", true), step("chats", true)])?.();
    expect(closed).toEqual(["panel"]);
  });

  it("has nothing to close when nothing is open, so the app goes to the background", () => {
    expect(nextBack([{ open: false, close: () => {} }])).toBeNull();
  });
});

describe("keyboardInset", () => {
  it("is what the keyboard takes off the bottom of the layout", () => {
    expect(keyboardInset(844, { height: 508, offsetTop: 0, scale: 1 })).toBe(336);
  });

  it("is 0 with no keyboard, and while pinch-zoomed", () => {
    expect(keyboardInset(844, { height: 844, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInset(844, { height: 400, offsetTop: 100, scale: 2 })).toBe(0);
  });
});

describe("igni mobile", () => {
  afterEach(() => {
    delete (window as { Capacitor?: unknown }).Capacitor;
    delete document.documentElement.dataset.app;
    sessionStorage.clear();
  });

  it("is not a browser tab, so the web UI keeps its own layout", () => {
    expect(isMobileApp()).toBe(false);
    stampMobileApp();
    expect(document.documentElement.dataset.app).toBeUndefined();
  });

  it("is the Capacitor shell, which marks the document and draws under the system bars", () => {
    document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1.0" />';
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    stampMobileApp();
    expect(document.documentElement.dataset.app).toBe("mobile");
    expect(document.querySelector('meta[name="viewport"]')?.getAttribute("content")).toContain("viewport-fit=cover");
  });
});
