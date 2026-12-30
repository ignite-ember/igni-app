// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { PhoneTabBar, TAB_LEAVE_MS, inboxLabel, type PhoneTabBarProps } from "./PhoneTabBar";

afterEach(cleanup);

function bar(props: Partial<PhoneTabBarProps> = {}) {
  const base: PhoneTabBarProps = {
    active: "chat",
    unread: 0,
    onChat: () => {},
    onFiles: () => {},
    onTerminal: () => {},
    onInbox: () => {},
  };
  return <PhoneTabBar {...base} {...props} />;
}

describe("PhoneTabBar", () => {
  it("names itself and its tabs: the chat, the files, the terminal and the inbox", () => {
    render(bar());
    const nav = screen.getByRole("navigation", { name: "Main" });
    const names = [...nav.querySelectorAll("button")].map((b) => b.textContent);
    expect(names).toEqual(["Chat", "Files", "Terminal", "Inbox"]);
  });

  it("gives an open extension a tab beside Chat, lit in Chat's place while its page shows", () => {
    const onOpen = vi.fn();
    const extension = { kind: "igni.artifacts.home", label: "DocChain", icon: null, active: true, onOpen };
    const { rerender } = render(bar({ extension }));
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect([...nav.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Chat",
      "DocChain",
      "Files",
      "Terminal",
      "Inbox",
    ]);
    expect(screen.getByRole("button", { name: "DocChain" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Chat" }).hasAttribute("aria-current")).toBe(false);

    // Switched to the chat: the extension keeps its tab, unlit, and a tap goes back to it.
    rerender(bar({ extension: { ...extension, active: false } }));
    expect(screen.getByRole("button", { name: "Chat" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "DocChain" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("lets a closed extension's tab shrink out, then drops it", () => {
    vi.useFakeTimers();
    try {
      const extension = { kind: "k", label: "DocChain", icon: null, active: true, onOpen: () => {} };
      const { rerender, container } = render(bar({ extension }));
      rerender(bar({ extension: null }));
      const leaving = container.querySelector(".phone-tab--leaving");
      expect(leaving?.getAttribute("aria-hidden")).toBe("true");
      expect(screen.queryByRole("button", { name: "DocChain" })).toBeNull();
      act(() => vi.advanceTimersByTime(TAB_LEAVE_MS + 10));
      expect(container.querySelector(".phone-tab--extension")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("has no extension tab on a split screen, where its page opens beside the chat", () => {
    const extension = { kind: "k", label: "DocChain", icon: null, active: true, onOpen: () => {} };
    render(bar({ split: true, active: "files", extension }));
    expect(screen.queryByRole("button", { name: "DocChain" })).toBeNull();
  });

  it("has no Chat tab on a split screen, where the chat is always on the left", () => {
    render(bar({ split: true, active: "files" }));
    const nav = screen.getByRole("navigation", { name: "Main" });
    const names = [...nav.querySelectorAll("button")].map((b) => b.textContent);
    expect(names).toEqual(["Files", "Terminal", "Inbox"]);
  });

  it("marks the tab that matches the screen, and only that one", () => {
    render(bar({ active: "inbox" }));
    expect(screen.getByRole("button", { name: "Inbox" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Chat" }).hasAttribute("aria-current")).toBe(false);
  });

  it("calls each tab's own handler", () => {
    const [onChat, onFiles, onTerminal, onInbox] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    render(bar({ onChat, onFiles, onTerminal, onInbox }));
    fireEvent.click(screen.getByRole("button", { name: "Inbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Terminal" }));
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect([onInbox, onTerminal, onFiles, onChat].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it("shows the unread count on the inbox, capped as the header's bell caps it", () => {
    const { rerender } = render(bar({ unread: 3 }));
    expect(screen.getByRole("button", { name: "Inbox, 3 unread" }).textContent).toContain("3");
    rerender(bar({ unread: 250 }));
    expect(screen.getByRole("button", { name: "Inbox, 250 unread" }).textContent).toContain("99+");
  });

  it("counts the asks waiting on the person with the unread", () => {
    expect(inboxLabel(3, 2)).toBe("Inbox, 2 waiting on you, 3 unread");
    expect(inboxLabel(0, 1)).toBe("Inbox, 1 waiting on you");
  });

  it("draws no badge when nothing is unread", () => {
    render(bar({ unread: 0 }));
    expect(document.querySelector(".phone-tab-badge")).toBeNull();
    expect(inboxLabel(0)).toBe("Inbox");
  });
});
