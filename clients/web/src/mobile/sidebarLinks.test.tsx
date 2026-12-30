// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { PhoneSectionLinks, initials, phoneLinkIcon, phoneLinkLabel, rowOf, type SectionLink } from "./sidebarLinks";

afterEach(cleanup);

const link = (kind: string, label: string, extra: Partial<SectionLink> = {}): SectionLink => ({
  kind,
  label,
  icon: null,
  active: false,
  ...extra,
});

const OWN = [link("plugins", "Plugins"), link("mcp", "MCPs"), link("extensions", "Extensions")];

const tiles = () =>
  within(screen.getByRole("navigation", { name: "Sections" }))
    .getAllByRole("button")
    .map((b) => b.querySelector(".sidebar-link-label")?.textContent);

describe("phone section links", () => {
  it("calls the documents extension DocChain and leaves other labels alone", () => {
    expect(phoneLinkLabel({ kind: "igni.artifacts", label: "Artifacts" })).toBe("DocChain");
    expect(phoneLinkLabel({ kind: "oncall", label: "Oncall incidents" })).toBe("Oncall incidents");
  });

  it("gives an extension's link its initials and igni's own links none", () => {
    expect(initials("Oncall incidents")).toBe("OI");
    expect(initials("DocChain")).toBe("DC");
    expect(initials("Shipyard")).toBe("SH");
    expect(phoneLinkIcon({ kind: "plugins", label: "Plugins" })).toBeNull();
    expect(phoneLinkIcon({ kind: "oncall", label: "Oncall incidents" })).not.toBeNull();
  });

  it("draws the icon the manifest names as a shape, and only an SVG igni sent", () => {
    const icon = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";
    const { container } = render(<>{phoneLinkIcon({ kind: "docs", label: "DocChain", icon })}</>);
    const drawn = container.querySelector(".phone-link-icon") as HTMLElement;
    expect(drawn.style.getPropertyValue("--phone-link-icon")).toBe(`url("${icon}")`);
    expect(container.textContent).toBe("");
    cleanup();

    // Anything else is not put in the style: the initials show instead.
    for (const other of ['https://x.test/i.svg', 'data:image/svg+xml;base64,a")";x:url("b', "data:image/png;base64,AAAA"]) {
      const { container: c } = render(<>{phoneLinkIcon({ kind: "docs", label: "DocChain", icon: other })}</>);
      expect(c.querySelector(".phone-link-icon")).toBeNull();
      expect(c.textContent).toBe("DC");
      cleanup();
    }
  });

  it("holds four links in the row, and turns a fifth into More", () => {
    expect(rowOf([1, 2, 3, 4])).toEqual({ shown: [1, 2, 3, 4], more: false });
    expect(rowOf([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2, 3], more: true });
  });

  it("shows every tile when four fit", () => {
    render(<PhoneSectionLinks links={[...OWN, link("docs", "DocChain")]} onLink={() => {}} />);
    expect(tiles()).toEqual(["Plugins", "MCPs", "Extensions", "DocChain"]);
  });

  it("opens a sheet of every section from More, and opens the one picked", () => {
    vi.useFakeTimers();
    const onLink = vi.fn();
    const links = [
      ...OWN,
      link("docs", "DocChain"),
      link("oncall", "Oncall incidents", { unread: 3 }),
      link("ship", "Shipyard notes"),
    ];
    render(<PhoneSectionLinks links={links} onLink={onLink} />);
    expect(tiles()).toEqual(["Plugins", "MCPs", "Extensions", "More"]);
    // The hidden sections' unread counts show on More.
    const more = screen.getByRole("button", { name: "More, 3 unread" });
    fireEvent.click(more);
    const sheet = screen.getByRole("dialog", { name: "Sections" });
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(within(sheet).getAllByRole("button").map((b) => b.querySelector(".ios-row-title")?.textContent ?? b.textContent)).toEqual([
      "Done",
      "Plugins",
      "MCPs",
      "Extensions",
      "DocChain",
      "Oncall incidents",
      "Shipyard notes",
    ]);
    fireEvent.click(within(sheet).getByRole("button", { name: "Oncall incidents, 3 unread" }));
    act(() => {
      vi.runAllTimers();
    });
    expect(onLink).toHaveBeenCalledWith("oncall");
    expect(screen.queryByRole("dialog")).toBeNull();
    vi.useRealTimers();
  });

  it("closes the sheet with Done without opening anything", () => {
    vi.useFakeTimers();
    const onLink = vi.fn();
    render(<PhoneSectionLinks links={[...OWN, link("a", "Alpha"), link("b", "Beta")]} onLink={onLink} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    act(() => {
      vi.runAllTimers();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onLink).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More" }));
    vi.useRealTimers();
  });
});
