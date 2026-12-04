// @vitest-environment jsdom
/**
 * "Changes in this chat": an edited-file chip, or opening an edit's card,
 * opens the file in the viewer showing this chat's changes to it —
 * removed lines marked − and said "Removed", added lines marked + and
 * said "Added" — with a switch back to the file as it is. The same from
 * a live run and from a reopened chat's history.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActivityDisclosure } from "../chat/activityDisclosure";
import { AttachmentContext } from "../chat/attachmentContext";
import type { ChatItem } from "../chat/chatItem";
import { ChatItemFactory } from "../chat/chatItemFactory";
import { ChatItemIds } from "../chat/chatItemIds";
import { ChatTranscript } from "../chat/chatTranscript";
import { HistoryTurnMapper } from "../chat/historyTurnMapper";
import { parseHistoryTurn } from "../protocol/historyTurns";
import type { ServerMessage } from "../protocol/messages";
import { ActivityGroupView } from "./chatItems/ActivityGroupView";
import { FilesDock } from "./FilesDock";
import { ChatChangesContext, type ChangesTarget } from "./pages/files/chatChanges";
import { FileViewerContext } from "./pages/files/viewerContext";

vi.mock("./pages/files/useProjectFiles", () => ({
  useProjectFiles: () => ({ paths: [], folders: [], total: 0, loading: false, error: "", reload: vi.fn() }),
}));
vi.mock("./pages/files/useFileContents", () => ({
  useFileContents: (_client: unknown, path: string) => ({
    file: { path, contents: path === "src/a.py" ? "one\nTWO\nthree\nfour\nfive\n" : "", size: 1, language: "" },
    loading: false,
    error: "",
  }),
}));
vi.mock("./pages/files/useFileBytes", () => ({
  useFileBytes: () => ({ bytes: null, loading: false, error: "" }),
}));
vi.mock("./pages/files/FileNavigator", () => ({ FileNavigator: () => <div data-testid="navigator" /> }));
vi.mock("./pages/files/FileViewer", () => ({ FileViewer: () => <div data-testid="viewer" /> }));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const EDIT_1 = { kind: "edit", file_path: "/proj/src/a.py", old_string: "two", new_string: "TWO", replace_all: false };
const EDIT_2 = { kind: "edit", file_path: "/proj/src/a.py", old_string: "four\n", new_string: "four\nfive\n", replace_all: false };

/** The two edits as a live run streams them. */
function liveItems(): ChatItem[] {
  const factory = new ChatItemFactory(new ChatItemIds());
  const frames: ServerMessage[] = [
    { type: "tool_started", tool_name: "edit_file", tool_call_id: "c1", friendly_name: "Edit", args_summary: "file_path=/proj/src/a.py", edit: EDIT_1, run_id: "r1" } as ServerMessage,
    { type: "tool_started", tool_name: "edit_file", tool_call_id: "c2", friendly_name: "Edit", args_summary: "file_path=/proj/src/a.py", edit: EDIT_2, run_id: "r1" } as ServerMessage,
    { type: "tool_completed", tool_call_id: "c2", tool_name: "edit_file", summary: "ok", full_result: "Successfully edited /proj/src/a.py", run_id: "r1", has_markup: false, diff_rows: null, is_error: false },
    { type: "tool_completed", tool_call_id: "c1", tool_name: "edit_file", summary: "ok", full_result: "Successfully edited /proj/src/a.py", run_id: "r1", has_markup: false, diff_rows: null, is_error: false },
  ];
  return frames.reduce((t, f) => t.applyServerMessage(f), new ChatTranscript([], factory)).items;
}

/** The same two edits as a reopened chat's history gives them. */
function historyItems(): ChatItem[] {
  const mapper = new HistoryTurnMapper(new ChatItemFactory(new ChatItemIds()));
  return [EDIT_1, EDIT_2].map(
    (edit, i) =>
      mapper.map(
        parseHistoryTurn({
          role: "tool",
          run_id: "r1",
          tool_name: "edit_file",
          friendly_name: "Edit",
          tool_call_id: `c${i + 1}`,
          args: "file_path=/proj/src/a.py",
          content: "Successfully edited /proj/src/a.py",
          edit,
        }),
      )!,
  );
}

function Window({ items }: { items: ChatItem[] }) {
  const [target, setTarget] = useState<ChangesTarget | null>(null);
  const [active, setActive] = useState("");
  const [store] = useState(() => new ActivityDisclosure(null));
  const viewer = {
    open: (path: string) => setActive(path),
    openChanges: (path: string, focusItemId?: number) => {
      setTarget((prev) => ({ path, focusItemId: focusItemId ?? null, ask: (prev?.ask ?? 0) + 1 }));
      setActive(path);
    },
  };
  const session = {
    tabs: active ? [active] : [],
    activePath: active,
    query: "",
    setQuery: vi.fn(),
    setActive,
    open: setActive,
    close: vi.fn(),
    scrollMemory: new Map<string, number>(),
  };
  const prefs = { wordWrap: false, tabSize: 4, treeOpen: false, treeSide: "right", dockWidth: 680, renderMarkdown: true, dockSplit: 0.6, set: vi.fn() };
  return (
    <FileViewerContext.Provider value={viewer}>
      <ChatChangesContext.Provider value={{ items, projectDir: "/proj", target }}>
        <AttachmentContext.Provider value={{ projectDir: "/proj", client: {} as never }}>
          <ActivityGroupView
            group={{ key: "r1:0", items, start: 0, tail: false }}
            running={false}
            store={store}
          />
          <FilesDock
            client={{} as never}
            connected={false}
            session={session as never}
            prefs={prefs as never}
            maximized={false}
            onToggleMaximize={vi.fn()}
            onClose={vi.fn()}
          />
        </AttachmentContext.Provider>
      </ChatChangesContext.Provider>
    </FileViewerContext.Provider>
  );
}

const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".files-diff-line")).map(
    (row) => `${row.querySelector(".files-diff-marker")!.textContent}${row.querySelector(".files-line-src")!.textContent}`,
  );
const focusedRows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".files-diff-line.is-focused")).map(
    (row) => row.querySelector(".files-line-src")!.textContent,
  );

describe.each([
  ["live", liveItems],
  ["from history", historyItems],
])("the changes view, %s", (_, items) => {
  it("opens from an edited-file chip, the file with this chat's changes inline", () => {
    render(<Window items={items()} />);
    expect(screen.queryByRole("region", { name: "Changes in this chat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open src/a.py" }));
    expect(screen.getByRole("region", { name: "Changes in this chat" })).toBeTruthy();
    expect(screen.queryByTestId("viewer")).toBeNull();
    expect(rows()).toEqual([" one", "−Removed: two", "+Added: TWO", " three", " four", "+Added: five"]);
    expect(focusedRows()).toEqual([]);
    const removed = document.querySelector(".files-diff-line.del")!;
    expect(removed.querySelector(".files-diff-marker")!.getAttribute("aria-hidden")).toBe("true");
    expect(removed.querySelector(".sr-only")!.textContent).toBe("Removed: ");
  });

  it("opens from an edit's card with that edit's lines marked", () => {
    render(<Window items={items()} />);
    fireEvent.click(document.querySelector(".activity-head")!);
    const headers = document.querySelectorAll<HTMLElement>(".tool-card-header");
    expect(headers).toHaveLength(2);
    fireEvent.click(headers[1]);
    expect(screen.getByRole("region", { name: "Changes in this chat" })).toBeTruthy();
    expect(focusedRows()).toEqual(["Added: five"]);
    fireEvent.click(headers[0]);
    expect(focusedRows()).toEqual(["Removed: two", "Added: TWO"]);
  });

  it("switches to the file as it is now, and back", () => {
    render(<Window items={items()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open src/a.py" }));
    const toFile = screen.getByRole("button", { name: "Current file" });
    expect(toFile.getAttribute("aria-pressed")).toBe("true");
    act(() => toFile.click());
    expect(screen.getByTestId("viewer")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Changes in this chat" })).toBeNull();
    const toChanges = screen.getByRole("button", { name: "Changes in this chat" });
    expect(toChanges.getAttribute("aria-pressed")).toBe("false");
    act(() => toChanges.click());
    expect(rows()).toContain("+Added: five");
  });
});

describe("a file the chat did not change", () => {
  it("offers no changes switch for a file the chat did not change", () => {
    const items = liveItems();
    function Plain() {
      const viewer = { open: vi.fn(), openChanges: vi.fn() };
      const session = { tabs: ["b.py"], activePath: "b.py", query: "", setQuery: vi.fn(), setActive: vi.fn(), open: vi.fn(), close: vi.fn(), scrollMemory: new Map() };
      return (
        <FileViewerContext.Provider value={viewer}>
          <ChatChangesContext.Provider value={{ items, projectDir: "/proj", target: null }}>
            <FilesDock client={{} as never} connected={false} session={session as never} prefs={{ wordWrap: false, tabSize: 4, treeOpen: false, set: vi.fn() } as never} maximized={false} onToggleMaximize={vi.fn()} onClose={vi.fn()} />
          </ChatChangesContext.Provider>
        </FileViewerContext.Provider>
      );
    }
    render(<Plain />);
    expect(screen.queryByRole("button", { name: "Changes in this chat" })).toBeNull();
    expect(screen.getByTestId("viewer")).toBeTruthy();
  });
});
