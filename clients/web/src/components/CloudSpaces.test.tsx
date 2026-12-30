// @vitest-environment jsdom
/** The desktop's picker of cloud spaces (APP-17). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { BackendSnapshot } from "../cloud/backendState";
import { chipLabel, noticeText, profileText } from "../cloud/backendTexts";
import { shellSnapshot, TWO_SPACES } from "../cloud/testing";
import { CloudSpaces, type SpaceActions } from "./CloudSpaces";
import { ComposerDock } from "./ComposerDock";

afterEach(cleanup);

const CLOUD = { side: "cloud", state: "cloud_ready" };
const snap = (o: Record<string, unknown> = {}) => BackendSnapshot.parse(shellSnapshot({ ...CLOUD, ...TWO_SPACES, ...o }))!;
const ONE = { spaces: TWO_SPACES.spaces.slice(0, 1) };
const FULL = { space_offer: { ...TWO_SPACES.space_offer, max_spaces: 2 } };

function actions(over: Partial<SpaceActions> = {}) {
  return {
    open: vi.fn(async () => undefined),
    make: vi.fn(async () => undefined),
    rename: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    ...over,
  };
}

const dock = (backend: BackendSnapshot) =>
  render(<ComposerDock backend={backend} projectDir="/w" onPickProject={() => {}} sessionId="s" status={null} />);

describe("who sees the picker", () => {
  it("lists the spaces in igni server's order, each with its profile, the open one checked", () => {
    render(<CloudSpaces backend={snap()} actions={actions()} />);
    const rows = screen.getAllByRole("menuitemradio");
    expect(rows.map((r) => r.textContent)).toEqual(["My spaceStandard", "Release workBuild box"]);
    expect(rows.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"]);
  });

  it.each([
    ["one space and no more allowed", { ...ONE, space_offer: { ...TWO_SPACES.space_offer, max_spaces: 1 } }],
    ["one space and igni server has not said how many", { ...ONE, space_offer: null }],
    ["an igni server older than spaces", { spaces: [], space: null, space_offer: null }],
    ["this computer's side", { side: "local", state: "local" }],
  ])("shows nothing for %s", (_, over) => {
    const { container } = render(<CloudSpaces backend={snap(over)} actions={actions()} />);
    expect(container.innerHTML).toBe("");
  });

  it("offers a second space to a person with one who may keep more", () => {
    render(<CloudSpaces backend={snap(ONE)} actions={actions()} />);
    expect(screen.getByRole("button", { name: "New space…" })).toBeTruthy();
  });

  it("offers no new space at the limit", () => {
    render(<CloudSpaces backend={snap(FULL)} actions={actions()} />);
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "New space…" })).toBeNull();
  });

  it("opens from the dock under the switch, and in cloud mode without one", () => {
    dock(snap());
    fireEvent.click(screen.getByTitle("Where igni runs"));
    expect(screen.getByRole("radiogroup", { name: "Where igni runs" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Cloud spaces" })).toBeTruthy();
    cleanup();
    dock(snap({ mode: "cloud", switch_visible: false, can_use_local: false }));
    fireEvent.click(screen.getByTitle("Where igni runs"));
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByRole("group", { name: "Cloud spaces" })).toBeTruthy();
  });

  it("leaves the read-only label of cloud mode to a person with one space", () => {
    const { container } = dock(snap({ ...ONE, space_offer: null, mode: "cloud", switch_visible: false }));
    expect(container.querySelector(".dock-static")?.textContent).toContain("Cloud");
    expect(screen.queryByTitle("Where igni runs")).toBeNull();
  });
});

describe("opening a space", () => {
  it("asks the shell for the one picked, and not for the open one", async () => {
    const a = actions();
    render(<CloudSpaces backend={snap()} actions={a} />);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /My space/ }));
    expect(a.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Release work/ }));
    expect(a.open).toHaveBeenCalledExactlyOnceWith("s2");
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: /Release work/ })).toHaveProperty("disabled", false));
  });

  it("names the open further space on the chip, and the default one as before", () => {
    expect(chipLabel(snap())).toBe("Cloud");
    expect(chipLabel(snap({ space: "s2" }))).toBe("Cloud · Release work");
    expect(chipLabel(snap({ space: "s2", state: "waking" }))).toBe("Cloud · waking…");
    expect(chipLabel(snap({ space: "s2", side: "local", state: "local" }))).toBe("This computer");
  });
});

describe("making, renaming and deleting", () => {
  it("makes a space from a trimmed name and a profile, then shows the list", async () => {
    const a = actions();
    render(<CloudSpaces backend={snap()} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "New space…" }));
    const form = screen.getByRole("form", { name: "New space" });
    expect(within(form).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Standard (2 CPUs, 2 GB)",
      "Build box (4 CPUs, 8 GB, Docker)",
    ]);
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "  Data work " } });
    fireEvent.change(within(form).getByLabelText("Machine"), { target: { value: "v2" } });
    fireEvent.submit(form);
    expect(a.make).toHaveBeenCalledExactlyOnceWith("Data work", "v2");
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(2);
  });

  it("sends no blank name", () => {
    const a = actions();
    render(<CloudSpaces backend={snap()} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "New space…" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "   " } });
    fireEvent.submit(screen.getByRole("form"));
    expect(a.make).not.toHaveBeenCalled();
  });

  it("keeps the form and shows igni server's own sentence when it refuses", async () => {
    const a = actions({
      make: vi.fn(async () => {
        throw "You already have a space called Release work.";
      }),
    });
    render(<CloudSpaces backend={snap()} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "New space…" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "release work" } });
    fireEvent.submit(screen.getByRole("form"));
    expect((await screen.findByRole("alert")).textContent).toBe("You already have a space called Release work.");
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "release work");
  });

  it("renames any space from its present name", async () => {
    const a = actions();
    render(<CloudSpaces backend={snap()} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "Rename My space" }));
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "My space");
    expect(screen.queryByLabelText("Machine")).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Everyday" } });
    fireEvent.submit(screen.getByRole("form"));
    expect(a.rename).toHaveBeenCalledExactlyOnceWith("p1", "Everyday");
    await screen.findAllByRole("menuitemradio");
  });

  it("deletes only after a confirmation, and never offers it for the default space", async () => {
    const a = actions();
    render(<CloudSpaces backend={snap()} actions={a} />);
    expect(screen.queryByRole("button", { name: "Delete My space" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete Release work" }));
    expect(screen.getByRole("alertdialog").textContent).toContain("This can’t be undone.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(a.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete Release work" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete space" }));
    expect(a.remove).toHaveBeenCalledExactlyOnceWith("s2");
    await screen.findAllByRole("menuitemradio");
  });
});

describe("what the shell says of spaces", () => {
  it("reads an older shell as none, and leaves out what it cannot read", () => {
    const older = BackendSnapshot.parse({ side: "cloud", state: "cloud_ready" })!;
    expect([older.spaces, older.space, older.spaceOffer, older.spacesVisible]).toEqual([[], "", null, false]);
    const odd = snap({ spaces: [7, { id: "x" }, { name: "y" }, TWO_SPACES.spaces[1]], space_offer: { max_spaces: 5, profiles: [{ name: "no id" }, null] } });
    expect(odd.spaces.map((s) => s.id)).toEqual(["s2"]);
    expect(odd.canMakeSpace).toBe(false);
  });

  it("says a space that is gone gave way to the default one", () => {
    const named = snap({ notice: { kind: "space_gone", name: "Release work" } }).notice!;
    expect(noticeText(named)).toBe("Your cloud space Release work is no longer available, so your default space is open instead.");
    expect(noticeText(snap({ notice: { kind: "space_gone", name: "" } }).notice!)).toContain("The cloud space you had open");
  });

  it("describes a profile by what igni server gave", () => {
    expect(profileText({ id: "v", name: "Small", memoryMib: 1536, vcpus: 1, docker: false })).toBe("Small (1 CPU, 1.5 GB)");
    expect(profileText({ id: "v", name: "Bare", memoryMib: 0, vcpus: 0, docker: false })).toBe("Bare");
  });
});
