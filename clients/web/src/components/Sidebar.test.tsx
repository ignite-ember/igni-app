// @vitest-environment jsdom
/**
 * Component tests for ``Sidebar`` — the session-list drawer.
 *
 * The biggest contract worth pinning: the mobile-only backdrop
 * dismissal. We render the dark overlay ONLY when
 * ``window.innerWidth <= 700``; on desktop the sidebar is part
 * of the layout and a backdrop click should NOT collapse it.
 * Drifting that threshold or dropping the guard makes desktop
 * users lose their sidebar every time they click in the chat.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// ``vi.hoisted`` runs BEFORE the static imports below. The
// embedded ThemeToggle reads localStorage at module load
// (Node 25's native stub has no methods); install a working
// shim now so the import doesn't crash.
vi.hoisted(() => {
  const data = new Map<string, string>();
  const shim: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    key(i: number) {
      return Array.from(data.keys())[i] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    writable: true,
    value: shim,
  });
  // jsdom doesn't ship ResizeObserver — the embedded
  // ScrollIndicator wires one. No-op stub is enough for our
  // tests (we don't depend on observed-size callbacks).
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: FakeResizeObserver,
  });
  (globalThis as unknown as { ResizeObserver: typeof FakeResizeObserver }).ResizeObserver =
    FakeResizeObserver;
});

// The cat's renderer needs a canvas; the sidebar's own behaviour is what is tested here.
vi.mock("open-bot-avatar/dom", () => ({
  mountAvatar: () => ({ update: () => undefined, destroy: () => undefined }),
}));

import { Sidebar, type SessionEntry } from "./Sidebar";
import { ScheduledRunIndex } from "../chat/scheduledRunIndex";
import { ScheduledRuns } from "../protocol/scheduledRuns";
import { setCatShown } from "./catSetting";

afterEach(() => {
  cleanup();
});

function setInnerWidth(px: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: px,
  });
}

// jsdom doesn't ship matchMedia (ThemeToggle uses it); install
// a permissive stub so the embedded ThemeToggle doesn't crash.
beforeEach(() => {
  setInnerWidth(1200); // desktop default
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: () =>
      ({
        matches: false,
        media: "",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
        onchange: null,
      }) as unknown as MediaQueryList,
  });
});

const sessions: SessionEntry[] = [
  { session_id: "abcd1234ef", name: "Alpha", detail: "Detailed alpha" },
  { session_id: "wxyz5678", name: "Beta" },
];

function defaultProps(overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  return {
    open: true,
    sessions,
    currentId: "abcd1234ef",
    links: [
      { kind: "plugins", label: "Plugins" },
      { kind: "artifacts", label: "Artifacts" },
    ],
    onLink: vi.fn(),
    onNewChat: vi.fn(),
    onPick: vi.fn(),
    onClose: vi.fn(),
    status: null,
    client: { rpc: vi.fn(async () => ({})) } as never,
    onLogIn: vi.fn(),
    onLogOut: vi.fn(),
    ...overrides,
  };
}

describe("Sidebar — the folder groups", () => {
  it("keeps every folder's chats after the window switched folder", () => {
    // The window is bound to the second folder now (the person switched); the backend still
    // lists the other folder's chats, each with its own folder. Both groups are shown.
    const twoFolders: SessionEntry[] = [
      { session_id: "newfolder1", name: "In the new folder", folder: "/home/me/work/new" },
      { session_id: "otherfolder1", name: "In the old folder", folder: "/home/me/work/old" },
      { session_id: "otherfolder2", name: "Also in the old folder", folder: "/home/me/work/old" },
    ];

    render(<Sidebar {...defaultProps({ sessions: twoFolders, currentId: "newfolder1" })} />);

    expect(screen.getByText("new")).toBeTruthy();
    expect(screen.getByText("old")).toBeTruthy();
    expect(screen.getByText("In the new folder")).toBeTruthy();
    expect(screen.getByText("In the old folder")).toBeTruthy();
    expect(screen.getByText("Also in the old folder")).toBeTruthy();
  });
});

describe("Sidebar — open/closed state", () => {
  it("applies the closed class when open=false", () => {
    // CSS uses ``.sidebar.closed`` to slide the drawer off-screen.
    // No JS-level visibility — the class IS the toggle.
    const { container } = render(<Sidebar {...defaultProps({ open: false })} />);
    expect(container.querySelector(".sidebar")?.className).toContain("closed");
  });

  it("does not apply closed class when open", () => {
    const { container } = render(<Sidebar {...defaultProps({ open: true })} />);
    expect(container.querySelector(".sidebar")?.className).not.toContain(
      "closed",
    );
  });
});

describe("Sidebar — the cat beside New chat", () => {
  it("draws no cat without a look", () => {
    const { container } = render(<Sidebar {...defaultProps()} />);
    expect(container.querySelector(".sidebar-bot-avatar")).toBeNull();
  });

  it("draws no cat when this device hid it", () => {
    act(() => setCatShown(false));
    const { container } = render(
      <Sidebar {...defaultProps({ avatar: { state: "idle", mood: "neutral" } })} />,
    );
    expect(container.querySelector(".sidebar-bot-avatar")).toBeNull();
    act(() => setCatShown(true));
    expect(container.querySelector(".sidebar-bot-avatar")).not.toBeNull();
  });

  it("draws the cat to the left of New chat, in the look's state", () => {
    const { container } = render(
      <Sidebar {...defaultProps({ avatar: { state: "working", mood: "neutral" } })} />,
    );
    const head = container.querySelector(".sidebar-head");
    const cat = head?.querySelector(".sidebar-bot-avatar");
    expect(cat?.getAttribute("data-state")).toBe("working");
    expect(cat?.nextElementSibling?.classList.contains("sidebar-new-chat")).toBe(true);
  });
});

describe("Sidebar — session list", () => {
  it("shows the empty placeholder when sessions list is empty", () => {
    // ``No past sessions`` is the only row when nothing has
    // been persisted. Pin the copy so a rename doesn't
    // confuse first-launch users.
    render(<Sidebar {...defaultProps({ sessions: [] })} />);
    expect(screen.getByText("No past sessions")).toBeTruthy();
  });

  it("renders one row per session with name + short id", () => {
    render(<Sidebar {...defaultProps()} />);
    // Name (or session_id as fallback if name is empty).
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    // Short 8-char id appears alongside name — same prefix
    // convention as SessionChip uses.
    expect(screen.getByText("abcd1234")).toBeTruthy();
    expect(screen.getByText("wxyz5678")).toBeTruthy();
  });

  it("uses session_id as the display name when name is blank", () => {
    // Recently forked sessions may not have a name yet —
    // showing an empty row is unusable, so fall back to the
    // full id (the prefix shown to the right is the same
    // string, but the row body needs SOMETHING).
    render(
      <Sidebar
        {...defaultProps({
          sessions: [{ session_id: "no-name-id", name: "" }],
        })}
      />,
    );
    expect(screen.getAllByText(/no-name-id/).length).toBeGreaterThan(0);
  });

  it("flags the current session with the .current class", () => {
    // The active conversation needs a visual anchor in the
    // list. Pin the class because the styling is the only
    // affordance.
    const { container } = render(
      <Sidebar {...defaultProps({ currentId: "wxyz5678" })} />,
    );
    const items = container.querySelectorAll(".session-item");
    const currents = Array.from(items).filter((el) =>
      el.className.includes("current"),
    );
    expect(currents).toHaveLength(1);
    expect(currents[0].textContent).toContain("Beta");
  });

  it("uses detail as the hover title, falling back to name", () => {
    // ``detail`` is the longer one-line preview the BE
    // generates from the first user message. When absent, the
    // session name is the next-best tooltip.
    const { container } = render(<Sidebar {...defaultProps()} />);
    const items = container.querySelectorAll(".session-item");
    expect(items[0].getAttribute("title")).toBe("Detailed alpha"); // detail wins
    expect(items[1].getAttribute("title")).toBe("Beta"); // name fallback
  });

  it("clicking a session calls onPick with its id", () => {
    const onPick = vi.fn();
    render(<Sidebar {...defaultProps({ onPick })} />);
    fireEvent.click(screen.getByText("Beta"));
    expect(onPick).toHaveBeenCalledWith("wxyz5678");
  });

  it("marks the session a paused run is waiting in", () => {
    // The backend sends ``has_paused_run`` with every row of
    // ``list_sessions``: true when a run of that session is paused on
    // an approval the person has not answered (R647).
    render(
      <Sidebar
        {...defaultProps({
          sessions: [
            { session_id: "waiting-1", name: "Alpha", has_paused_run: true },
            { session_id: "quiet-2", name: "Beta" },
          ],
        })}
      />,
    );
    const marker = screen.getByRole("img", { name: "Waiting for your answer" });
    expect(marker.textContent).toBe("waiting");
    // The marker is on the row of the session that waits, and only
    // there: Beta's row says nothing about waiting.
    const rows = Array.from(document.querySelectorAll(".session-item"));
    const waiting = rows.find((row) => row.textContent?.includes("Alpha"));
    const quiet = rows.find((row) => row.textContent?.includes("Beta"));
    expect(waiting?.querySelector(".session-waiting")).toBeTruthy();
    expect(quiet?.querySelector(".session-waiting")).toBeNull();
  });

  it("marks nothing when the backend sends no such flag", () => {
    // An older backend says nothing about waiting; that is not the
    // same as saying a run waits.
    render(<Sidebar {...defaultProps()} />);
    expect(document.querySelector(".session-waiting")).toBeNull();
  });

  it("reaches the waiting run by way of the row: clicking the marker picks the session", () => {
    const onPick = vi.fn();
    render(
      <Sidebar
        {...defaultProps({
          onPick,
          sessions: [{ session_id: "waiting-1", name: "Alpha", has_paused_run: true }],
        })}
      />,
    );
    fireEvent.click(screen.getByRole("img", { name: "Waiting for your answer" }));
    expect(onPick).toHaveBeenCalledWith("waiting-1");
  });

  describe("the chats' live marks", () => {
    const row = (name: string) =>
      Array.from(document.querySelectorAll(".session-item")).find((r) =>
        r.textContent?.includes(name),
      ) as HTMLElement;

    it("turns a ring on a chat that is working, and only there", () => {
      render(
        <Sidebar
          {...defaultProps({
            sessions: [
              { session_id: "busy-1", name: "Alpha", activity: "running" },
              { session_id: "quiet-2", name: "Beta" },
            ],
          })}
        />,
      );
      const ring = screen.getByRole("img", { name: "Working" });
      expect(row("Alpha").contains(ring)).toBe(true);
      expect(row("Beta").querySelector(".session-running")).toBeNull();
    });

    it("says waiting when the live state says so, without the list's flag", () => {
      render(
        <Sidebar
          {...defaultProps({
            sessions: [{ session_id: "asks-1", name: "Alpha", activity: "waiting" }],
          })}
        />,
      );
      expect(screen.getByRole("img", { name: "Waiting for your answer" })).toBeTruthy();
    });

    it("shows a working chat as working, not waiting, whatever the list said", () => {
      render(
        <Sidebar
          {...defaultProps({
            sessions: [
              { session_id: "busy-1", name: "Alpha", activity: "running", has_paused_run: true },
            ],
          })}
        />,
      );
      expect(screen.getByRole("img", { name: "Working" })).toBeTruthy();
      expect(screen.queryByRole("img", { name: "Waiting for your answer" })).toBeNull();
    });

    it("dots a chat that finished unseen and brightens its name", () => {
      render(
        <Sidebar
          {...defaultProps({
            sessions: [
              { session_id: "done-1", name: "Alpha", unread: true },
              { session_id: "read-2", name: "Beta" },
            ],
          })}
        />,
      );
      const dot = screen.getByRole("img", { name: "New reply" });
      expect(row("Alpha").contains(dot)).toBe(true);
      expect(row("Alpha").classList.contains("unread")).toBe(true);
      expect(row("Beta").classList.contains("unread")).toBe(false);
    });

    it("never dots the chat on screen: it is being read", () => {
      render(
        <Sidebar
          {...defaultProps({
            currentId: "done-1",
            sessions: [{ session_id: "done-1", name: "Alpha", unread: true }],
          })}
        />,
      );
      expect(screen.queryByRole("img", { name: "New reply" })).toBeNull();
      expect(row("Alpha").classList.contains("unread")).toBe(false);
    });

    it("lets working or waiting speak over unread", () => {
      render(
        <Sidebar
          {...defaultProps({
            sessions: [
              { session_id: "a", name: "Alpha", activity: "running", unread: true },
              { session_id: "b", name: "Beta", activity: "waiting", unread: true },
            ],
          })}
        />,
      );
      expect(screen.queryByRole("img", { name: "New reply" })).toBeNull();
    });

    it("opens the chat when its mark is clicked", () => {
      const onPick = vi.fn();
      render(
        <Sidebar
          {...defaultProps({
            onPick,
            sessions: [{ session_id: "done-1", name: "Alpha", unread: true }],
          })}
        />,
      );
      fireEvent.click(screen.getByRole("img", { name: "New reply" }));
      expect(onPick).toHaveBeenCalledWith("done-1");
    });
  });

  it("New chat button calls onNewChat", () => {
    const onNewChat = vi.fn();
    render(<Sidebar {...defaultProps({ onNewChat })} />);
    fireEvent.click(screen.getByRole("button", { name: "+ New chat" }));
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });
});

describe("Sidebar — backdrop / mobile dismissal", () => {
  it("renders the backdrop overlay when open AND innerWidth ≤ 700", () => {
    // On mobile, the sidebar overlays the chat — a backdrop
    // is the standard affordance to close it. On desktop the
    // sidebar sits side-by-side and a backdrop would block
    // the chat unexpectedly.
    setInnerWidth(600);
    const { container } = render(<Sidebar {...defaultProps()} />);
    // The backdrop is an inline-styled div before the <nav>.
    const allDivs = container.querySelectorAll("div");
    const backdrop = Array.from(allDivs).find(
      (d) => (d as HTMLElement).style.position === "fixed",
    );
    expect(backdrop).toBeTruthy();
  });

  it("does NOT render the backdrop on desktop (> 700px) even when open", () => {
    setInnerWidth(1200);
    const { container } = render(<Sidebar {...defaultProps()} />);
    const allDivs = container.querySelectorAll("div");
    const backdrop = Array.from(allDivs).find(
      (d) => (d as HTMLElement).style.position === "fixed",
    );
    expect(backdrop).toBeFalsy();
  });

  it("clicking the mobile backdrop calls onClose", () => {
    setInnerWidth(600);
    const onClose = vi.fn();
    const { container } = render(<Sidebar {...defaultProps({ onClose })} />);
    const allDivs = container.querySelectorAll("div");
    const backdrop = Array.from(allDivs).find(
      (d) => (d as HTMLElement).style.position === "fixed",
    ) as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("backdrop is absent when sidebar is closed (no zombie overlay)", () => {
    // Closed sidebar + small screen — must NOT leave the
    // backdrop hanging (it would block the chat with no
    // visible reason).
    setInnerWidth(600);
    const { container } = render(
      <Sidebar {...defaultProps({ open: false })} />,
    );
    const allDivs = container.querySelectorAll("div");
    const backdrop = Array.from(allDivs).find(
      (d) => (d as HTMLElement).style.position === "fixed",
    );
    expect(backdrop).toBeFalsy();
  });
});

describe("Sidebar — an extension's unread count", () => {
  // The floor's count for the extension that contributed the entry:
  // igni server's notifications and this machine's together. The
  // extension computes none of it.
  it("is drawn on the entry it belongs to", () => {
    render(<Sidebar {...defaultProps({ badges: { artifacts: 3, plugins: 0 } })} />);

    const entry = screen.getByRole("button", { name: /Artifacts, 3 unread/ });
    expect(entry.querySelector(".extension-badge")?.textContent).toBe("3");
    expect(screen.getByRole("button", { name: "Plugins" }).querySelector(".extension-badge")).toBeNull();
  });

  it("draws nothing when nobody passed counts", () => {
    const { container } = render(<Sidebar {...defaultProps()} />);

    expect(container.querySelector(".extension-badge")).toBeNull();
  });

  it("caps a large count", () => {
    render(<Sidebar {...defaultProps({ badges: { artifacts: 250 } })} />);

    expect(screen.getByText("99+")).toBeTruthy();
  });
});

describe("Sidebar — scheduled runs under their task", () => {
  const runEntry = (id: string, fired: string, extra: Partial<SessionEntry> = {}): SessionEntry => ({
    session_id: id,
    name: `nightly sync · ${fired}`,
    scheduled_task_id: "t-nightly",
    scheduled_fired_at: `2026-11-${fired}T02:00:00Z`,
    ...extra,
  });
  const runs = [
    runEntry("run-28", "28"),
    runEntry("run-29", "29", { activity: "waiting" }),
    runEntry("run-27", "27"),
    runEntry("run-26", "26"),
  ];
  const index = new ScheduledRunIndex(
    ScheduledRuns.listFrom([
      { run_id: "a", session_id: "run-28", outcome: "succeeded" },
      { run_id: "b", session_id: "run-27", outcome: "failed" },
      { run_id: "c", session_id: "run-26", outcome: "gave_up" },
    ]),
  );
  const rowNames = () => [...document.querySelectorAll(".session-item .session-name")].map((n) => n.textContent);
  const toggle = () => screen.getByRole("button", { name: /nightly sync, scheduled task, 4 runs/ });

  it("keeps run chats out of the chat list, under one collapsed group with its count", () => {
    render(<Sidebar {...defaultProps({ sessions: [...sessions, ...runs], runs: index })} />);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().textContent).toContain("nightly sync");
    expect(toggle().textContent).toContain("(4)");
    expect(rowNames()).toEqual(["Alpha", "Beta"]);
  });

  it("says on the collapsed group that a run needs you", () => {
    render(<Sidebar {...defaultProps({ sessions: runs, runs: index })} />);
    expect(screen.getByRole("img", { name: /Needs you/ }).textContent).toBe("needs you");
  });

  it("lists the runs newest first, each with its outcome mark, when opened", () => {
    render(<Sidebar {...defaultProps({ sessions: runs, runs: index, currentId: "" })} />);
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    const rows = [...document.querySelectorAll(".session-item--run")];
    expect(rows.map((r) => r.getAttribute("title"))).toEqual([
      "nightly sync · 29",
      "nightly sync · 28",
      "nightly sync · 27",
      "nightly sync · 26",
    ]);
    const marks = rows.map((r) => r.querySelector("[role=img]")?.getAttribute("aria-label"));
    expect(marks).toEqual(["Needs you: waiting for your answer", "Finished", "Failed", "Gave up: nobody answered"]);
    // Open, the header leaves the marks to the rows.
    expect(rows[0].querySelector(".session-waiting")).toBeTruthy();
    expect(document.querySelector(".session-group--runs .session-group-head [role=img]")).toBeNull();
  });

  it("opens a run's chat like any chat", () => {
    const onPick = vi.fn();
    render(<Sidebar {...defaultProps({ sessions: runs, runs: index, onPick, openRunGroups: ["t-nightly"] })} />);
    fireEvent.click(document.querySelectorAll(".session-item--run")[1]);
    expect(onPick).toHaveBeenCalledWith("run-28");
  });

  it("shows a running run as working, and an unread finished one with the dot", () => {
    render(
      <Sidebar
        {...defaultProps({
          sessions: [runEntry("run-29", "29", { activity: "running" }), runEntry("run-28", "28", { unread: true })],
          currentId: "",
          openRunGroups: ["t-nightly"],
        })}
      />,
    );
    const rows = document.querySelectorAll(".session-item--run");
    expect(rows[0].querySelector(".session-running")).toBeTruthy();
    expect(rows[1].className).toContain("unread");
    expect(rows[1].querySelector(".session-unread")).toBeTruthy();
  });

  it("draws no group for a backend that tags no session", () => {
    render(<Sidebar {...defaultProps()} />);
    expect(document.querySelector(".session-group--runs")).toBeNull();
    expect(rowNames()).toEqual(["Alpha", "Beta"]);
  });
});
