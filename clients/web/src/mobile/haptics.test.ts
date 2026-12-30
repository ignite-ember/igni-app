// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const play = vi.fn(() => Promise.resolve());
const registered: string[] = [];
// Like Capacitor's: a proxy with a method for every name, `then` included.
vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => {
    registered.push(name);
    return new Proxy({}, { get: (_, key) => (key === "play" ? play : () => Promise.reject(new Error("not implemented"))) });
  },
}));

import { haptic, hapticFor, watchHaptics } from "./haptics";

const html = (markup: string) => {
  document.body.innerHTML = markup;
  return document.body.firstElementChild as HTMLElement;
};

describe("which controls tap", () => {
  it("sends, stops, and starts a chat", () => {
    expect(hapticFor(html(`<button class="send-btn"><svg></svg></button>`).querySelector("svg"))).toBe("tap");
    expect(hapticFor(html(`<button class="btn send-btn stop">Stop</button>`))).toBe("stop");
    expect(hapticFor(html(`<button class="icon-btn sidebar-foot-new-chat"></button>`))).toBe("tap");
    expect(hapticFor(html(`<button class="phone-sign-in-continue">Continue</button>`))).toBe("tap");
  });

  it("taps when a switch turns, by the way it turns", () => {
    expect(hapticFor(html(`<button role="switch" aria-checked="false"></button>`))).toBe("on");
    expect(hapticFor(html(`<button role="switch" aria-checked="true"><span></span></button>`).firstElementChild)).toBe(
      "off",
    );
  });

  it("taps for another tab, not the one already open", () => {
    expect(hapticFor(html(`<button role="tab" class="ios-segment">Open</button>`))).toBe("select");
    expect(hapticFor(html(`<button role="tab" class="ios-segment is-selected">Open</button>`))).toBeNull();
    expect(hapticFor(html(`<button role="tab" aria-selected="true">Open</button>`))).toBeNull();
    expect(hapticFor(html(`<button class="phone-tab">Chats</button>`))).toBe("select");
    expect(hapticFor(html(`<button class="phone-tab phone-tab--active">Chat</button>`))).toBeNull();
    expect(hapticFor(html(`<button class="phone-tab" aria-current="page">Chat</button>`))).toBeNull();
  });

  it("stays silent for other buttons, disabled ones, and text", () => {
    expect(hapticFor(html(`<button class="chip composer-model">Model</button>`))).toBeNull();
    expect(hapticFor(html(`<button class="send-btn" disabled></button>`))).toBeNull();
    expect(hapticFor(html(`<p>Hello</p>`))).toBeNull();
    expect(hapticFor(null)).toBeNull();
  });
});

describe("playing them", () => {
  beforeEach(() => {
    window.__igniHaptics = [];
    play.mockClear();
  });
  afterEach(() => {
    delete (window as { Capacitor?: unknown }).Capacitor;
    delete window.__igniHaptics;
    document.body.innerHTML = "";
  });

  it("plays nothing outside the phone app", () => {
    haptic("tap");
    expect(window.__igniHaptics).toEqual([]);
  });

  it("asks igni's plugin in the phone app", async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    haptic("allow");
    await vi.waitFor(() => expect(play).toHaveBeenCalledWith({ kind: "allow" }));
    expect(registered).toContain("IgniHaptics");
    expect(window.__igniHaptics).toEqual(["allow"]);
  });

  it("taps from one listener, reading a switch before it turns, and not for a cancelled click", () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    const sw = html(`<button role="switch" aria-checked="false"></button>`);
    sw.addEventListener("click", () => sw.setAttribute("aria-checked", "true"));
    const stop = watchHaptics(document);
    sw.click();
    expect(window.__igniHaptics).toEqual(["on"]);
    // A listener added before watchHaptics's runs first, as longPress.ts's does.
    stop();
    const cancel = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("click", cancel, true);
    const again = watchHaptics(document);
    sw.click();
    expect(window.__igniHaptics).toEqual(["on"]);
    again();
    document.removeEventListener("click", cancel, true);
  });
});
