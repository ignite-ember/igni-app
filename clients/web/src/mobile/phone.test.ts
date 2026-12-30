// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

import { goesBack, swipeBack, useSwipeBack } from "./chatsSwipe";
import { takeInnerBack, useInnerBack } from "./nativeBack";
import {
  baseName,
  childCounts,
  dirChain,
  extTag,
  folderRows,
  itemsLabel,
  kindLabel,
  locationLabel,
} from "./filesList";
import { ancestors, childPath, folderTitle } from "./PhoneDirectoryPicker";

const PATHS = [
  "README.md",
  "src/app.py",
  "src/billing/webhook.py",
  "src/billing/retries.py",
  "src/auth/tokens.py",
  "tests/test_webhook.py",
];

describe("Files on a phone", () => {
  it("counts what each folder holds directly, folders and files both", () => {
    const counts = childCounts(PATHS, ["migrations"]);
    expect(counts.get("")).toBe(4); // README.md, src, tests, migrations
    expect(counts.get("src")).toBe(3); // app.py, billing, auth
    expect(counts.get("src/billing")).toBe(2);
    expect(counts.get("migrations")).toBeUndefined();
  });

  it("writes counts as iOS's Files does", () => {
    expect(itemsLabel(0)).toBe("0 items");
    expect(itemsLabel(1)).toBe("1 item");
    expect(itemsLabel(12)).toBe("12 items");
  });

  it("puts every folder from the root down to one on the stack", () => {
    expect(dirChain("")).toEqual([""]);
    expect(dirChain("src/billing")).toEqual(["", "src", "src/billing"]);
  });

  it("names a file's kind in words, and a tool's settings file as settings", () => {
    expect(kindLabel("webhook.py")).toBe("Python");
    expect(kindLabel("Makefile")).toBe("Build script");
    expect(kindLabel(".env.example")).toBe("Settings");
    expect(kindLabel("notes.xyz")).toBe("XYZ file");
    expect(kindLabel("LICENSE")).toBe("Licence");
    expect(extTag("webhook.py")).toBe("PY");
    expect(extTag("diagram.jpeg")).toBe("JPEG");
    expect(extTag(".gitignore")).toBe("");
  });

  it("lists a folder's own entries, folders first", () => {
    const counts = childCounts(PATHS);
    const { rows } = folderRows(PATHS, [], counts, "src", "");
    expect(rows.map((r) => `${r.kind}:${r.name}`)).toEqual(["dir:auth", "dir:billing", "file:app.py"]);
  });

  it("searches names under the folder, not letters scattered along a path", () => {
    const counts = childCounts(PATHS);
    const names = folderRows(PATHS, [], counts, "src", "re").rows.map((r) => r.name);
    expect(names).toEqual(["retries.py"]);
    const fromRoot = folderRows(PATHS, [], counts, "", "bill").rows.map((r) => `${r.kind}:${r.path}`);
    expect(fromRoot).toEqual(["dir:src/billing"]);
  });

  it("says where a search result lives", () => {
    expect(locationLabel("src/billing/webhook.py", "payments-api")).toBe("src › billing");
    expect(locationLabel("README.md", "payments-api")).toBe("payments-api");
    expect(baseName("src/billing")).toBe("billing");
  });
});

describe("the folder picker on a phone", () => {
  it("stacks every folder from the top of the disk", () => {
    expect(ancestors("/Users/dev/acme")).toEqual(["/", "/Users", "/Users/dev", "/Users/dev/acme"]);
    expect(ancestors("/")).toEqual(["/"]);
    expect(ancestors("C:\\Users\\dev")).toEqual(["C:\\", "C:\\Users", "C:\\Users\\dev"]);
  });

  it("joins a folder the way its parent is written", () => {
    expect(childPath("/Users/dev", "acme")).toBe("/Users/dev/acme");
    expect(childPath("/", "Users")).toBe("/Users");
    expect(childPath("C:\\Users", "dev")).toBe("C:\\Users\\dev");
  });

  it("calls the home folder Home", () => {
    expect(folderTitle("/Users/dev", "/Users/dev")).toBe("Home");
    expect(folderTitle("/Users/dev/acme", "/Users/dev")).toBe("acme");
    expect(folderTitle("/", "/Users/dev")).toBe("/");
  });
});

describe("back inside a sheet", () => {
  it("asks the latest inner screen first, and only ones that are mounted", () => {
    const outer = vi.fn(() => true);
    const inner = vi.fn(() => false);
    const a = renderHook(() => useInnerBack(outer));
    const b = renderHook(() => useInnerBack(inner));
    expect(takeInnerBack()).toBe(true);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).toHaveBeenCalledTimes(1);
    a.unmount();
    b.unmount();
    expect(takeInnerBack()).toBe(false);
  });
});

describe("a swipe right on a page", () => {
  it("goes back past a third of the width, or on a flick", () => {
    expect(goesBack(150, 393, 0)).toBe(true);
    expect(goesBack(120, 393, 0)).toBe(false);
    expect(goesBack(30, 393, 0.5)).toBe(true);
    expect(goesBack(200, 393, -0.5)).toBe(false);
  });

  it("goes back a level only while a page has one above it", () => {
    const back = vi.fn();
    const page = renderHook(({ on }) => useSwipeBack(on, back), { initialProps: { on: false } });
    expect(swipeBack()).toBeNull();
    page.rerender({ on: true });
    swipeBack()?.();
    expect(back).toHaveBeenCalledTimes(1);
    page.unmount();
    expect(swipeBack()).toBeNull();
  });
});
