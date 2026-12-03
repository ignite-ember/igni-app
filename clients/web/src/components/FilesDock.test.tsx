// @vitest-environment jsdom
/**
 * The files dock's controls: the shared Button kit, and each one named
 * after what it does.
 *
 * The dock used to draw its own boxed icon button (`.kb-icon-btn`) and
 * its own pill for the Source / Preview toggle, so the dock looked
 * different from every other page. These keep it on the kit.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

import { FilesDock } from "./FilesDock";

vi.mock("./pages/files/useProjectFiles", () => ({
  useProjectFiles: () => ({ paths: [], folders: [], total: 0, loading: false, error: "", reload: vi.fn() }),
}));
vi.mock("./pages/files/useFileContents", () => ({
  useFileContents: () => ({
    file: { path: "", contents: "", size: 0, language: "" },
    loading: false,
    error: "",
  }),
}));
vi.mock("./pages/files/useFileBytes", () => ({
  useFileBytes: () => ({ bytes: null, loading: false, error: "" }),
}));
vi.mock("./pages/files/FileNavigator", () => ({ FileNavigator: () => <div data-testid="navigator" /> }));
vi.mock("./pages/files/FileViewer", () => ({ FileViewer: () => <div data-testid="viewer" /> }));

const CSS = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../theme.css"),
  "utf8",
);

type Dock = Parameters<typeof FilesDock>[0];

afterEach(cleanup);

function renderDock(options: {
  prefs?: Partial<Dock["prefs"]>;
  maximized?: boolean;
  activePath?: string;
  onClose?: () => void;
  onToggleMaximize?: () => void;
} = {}) {
  const set = vi.fn();
  const close = vi.fn();
  const session = {
    tabs: ["src/app.ts", "README.md"],
    activePath: options.activePath ?? "README.md",
    query: "",
    setQuery: vi.fn(),
    setActive: vi.fn(),
    open: vi.fn(),
    close,
    scrollMemory: new Map<string, number>(),
  };
  const prefs = {
    wordWrap: true,
    tabSize: 4,
    treeOpen: true,
    treeSide: "right" as const,
    dockWidth: 680,
    renderMarkdown: true,
    dockSplit: 0.6,
    set,
    ...options.prefs,
  };
  const onClose = options.onClose ?? vi.fn();
  const onToggleMaximize = options.onToggleMaximize ?? vi.fn();
  render(
    <FilesDock
      client={{} as never}
      connected={false}
      session={session as never}
      prefs={prefs as never}
      maximized={options.maximized ?? false}
      onToggleMaximize={onToggleMaximize}
      onClose={onClose}
    />,
  );
  return { set, close, onClose, onToggleMaximize };
}

describe("FilesDock", () => {
  it("draws its head's buttons with the shared icon button", () => {
    renderDock();
    const full = screen.getByRole("button", { name: "Full screen" });
    expect(full.className).toContain("button--icon");
    expect(full.className).toContain("button--sm");
    expect(screen.getByRole("button", { name: "Close Files" }).className).toContain("button--icon");
  });

  it("names every control after what it does", () => {
    renderDock();
    expect(screen.getByRole("button", { name: "Close app.ts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close README.md" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Toggle file tree" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "More options" })).toBeTruthy();
  });

  it("says what the full-screen button will do, and when it is on", () => {
    renderDock({ maximized: true });
    const button = screen.getByRole("button", { name: "Exit full screen" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("closes a tab through that tab's own button", () => {
    const { close } = renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Close app.ts" }));
    expect(close).toHaveBeenCalledWith("src/app.ts");
  });

  it("lights the tree toggle while the tree is open, and turns it off", () => {
    const { set } = renderDock();
    const tree = screen.getByRole("button", { name: "Toggle file tree" });
    expect(tree.getAttribute("aria-pressed")).toBe("true");
    expect(tree.className).toContain("is-active");
    fireEvent.click(tree);
    expect(set).toHaveBeenCalledWith("treeOpen", false);
  });

  it("draws the tree toggle unlit while the tree is closed", () => {
    renderDock({ prefs: { treeOpen: false } });
    const tree = screen.getByRole("button", { name: "Toggle file tree" });
    expect(tree.getAttribute("aria-pressed")).toBe("false");
    expect(tree.className).not.toContain("is-active");
  });

  it("draws the Source toggle as the kit's secondary button", () => {
    const { set } = renderDock();
    const toggle = screen.getByRole("button", { name: "Source" });
    expect(toggle.className).toContain("button--secondary");
    fireEvent.click(toggle);
    expect(set).toHaveBeenCalledWith("renderMarkdown", false);
  });

  it("offers Preview when the markdown is already rendered", () => {
    const { set } = renderDock({ prefs: { renderMarkdown: false } });
    const toggle = screen.getByRole("button", { name: "Preview" });
    fireEvent.click(toggle);
    expect(set).toHaveBeenCalledWith("renderMarkdown", true);
  });

  it("has no Source toggle for a file that is not markdown", () => {
    renderDock({ activePath: "src/app.ts" });
    expect(screen.queryByRole("button", { name: "Source" })).toBeNull();
  });

  it("opens the overflow menu from its own button", () => {
    renderDock();
    const more = screen.getByRole("button", { name: "More options" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "More options" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByRole("menuitem", { name: /Go to file or search/ })).toBeTruthy();
  });

  it("closes and goes full screen through the dock's own buttons", () => {
    const { onClose, onToggleMaximize } = renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Close Files" }));
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onToggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("draws no control with the old boxed icon button", () => {
    renderDock();
    expect(document.querySelector(".kb-icon-btn")).toBeNull();
    expect(document.querySelector(".files-md-toggle")).toBeNull();
  });

  it("leaves the stylesheet no rule for the old icon button", () => {
    expect(CSS).not.toContain("kb-icon-btn");
    expect(CSS).not.toContain("files-md-toggle");
  });
});
