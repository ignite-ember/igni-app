// @vitest-environment jsdom
/**
 * The secrets picker and the time zone picker.
 *
 * Pinned: the picker's three choices map to ``null`` / ``[]`` / names, it
 * keeps a name the VM no longer holds visible (so it can be taken off),
 * and draws nothing for a backend that cannot list secrets; the zone
 * field filters by name or offset, moves and picks by keyboard, and its
 * Escape closes only its list.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";

import { SecretsPicker, secretsLabel, useSecretNames, type SecretChoice } from "./SecretsPicker";
import { TimeZonePicker, matchZones, offsetOf, zoneLabel } from "./TimeZonePicker";

afterEach(cleanup);

function Picker({ start, names, onChange }: { start: SecretChoice; names: string[] | null | undefined; onChange: (v: SecretChoice) => void }) {
  const [value, setValue] = useState<SecretChoice>(start);
  return (
    <SecretsPicker
      names={names}
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
}

describe("SecretsPicker", () => {
  it("All, Only these and None are null, the names picked and []", () => {
    const onChange = vi.fn();
    render(<Picker start={null} names={["B", "A"]} onChange={onChange} />);
    const modes = screen.getByRole("radiogroup", { name: "Secrets this run may use" });
    expect(within(modes).getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(modes).getByRole("radio", { name: "Only these" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("Pick at least one, or choose None.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    fireEvent.click(screen.getByRole("button", { name: "A" }));
    expect(onChange).toHaveBeenLastCalledWith(["A", "B"]);
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    expect(onChange).toHaveBeenLastCalledWith(["A"]);
    expect(screen.getByRole("button", { name: "A" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(modes).getByRole("radio", { name: "None" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.queryByRole("button", { name: "A" })).toBeNull();
    fireEvent.click(within(modes).getByRole("radio", { name: "All" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps a name the VM no longer holds, marked, so it can be taken off", () => {
    render(<Picker start={["GONE"]} names={["KEPT"]} onChange={vi.fn()} />);
    const gone = screen.getByRole("button", { name: "GONE" });
    expect(gone.className).toContain("is-missing");
    expect(gone.getAttribute("aria-pressed")).toBe("true");
  });

  it("draws nothing for a backend that cannot list secrets, and says when there are none", () => {
    const { container } = render(<Picker start={null} names={undefined} onChange={vi.fn()} />);
    expect(container.innerHTML).toBe("");
    cleanup();
    render(<Picker start={[]} names={[]} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Only these" }));
    expect(screen.getByText("This VM holds no secrets.")).toBeTruthy();
  });

  it("hides All where leaving the field out means something else", () => {
    render(<SecretsPicker names={["A"]} value={["A"]} onChange={vi.fn()} allowAll={false} />);
    expect(screen.queryByRole("radio", { name: "All" })).toBeNull();
  });

  it("reads as a page says it", () => {
    expect(secretsLabel(null)).toBe("All the VM's secrets");
    expect(secretsLabel(undefined)).toBe("All the VM's secrets");
    expect(secretsLabel([])).toBe("None");
    expect(secretsLabel(["A", "B"])).toBe("A, B");
  });
});

describe("useSecretNames", () => {
  function Names({ rpc }: { rpc: () => Promise<unknown> }) {
    const names = useSecretNames({ rpc } as never);
    return <span data-testid="n">{names === null ? "loading" : names === undefined ? "none" : names.join(",")}</span>;
  }

  it("lists the names, and nothing from a backend that refuses", async () => {
    render(<Names rpc={async () => ({ names: ["A", 3, "B"] })} />);
    await waitFor(() => expect(screen.getByTestId("n").textContent).toBe("A,B"));
    cleanup();
    render(<Names rpc={async () => Promise.reject(new Error("unknown method"))} />);
    await waitFor(() => expect(screen.getByTestId("n").textContent).toBe("none"));
  });
});

const ZONES = ["UTC", "America/New_York", "Asia/Kolkata", "Europe/Amsterdam"];

function Zone({ onChange = vi.fn() }: { onChange?: (z: string) => void }) {
  const [zone, setZone] = useState("Europe/Amsterdam");
  return (
    <div onKeyDown={onChange as never}>
      <TimeZonePicker
        id="tz"
        zones={ZONES}
        value={zone}
        onChange={(z) => {
          setZone(z);
          onChange(z);
        }}
      />
    </div>
  );
}

describe("TimeZonePicker", () => {
  it("says the zone with its offset, and matches by name or offset", () => {
    expect(offsetOf("UTC")).toMatch(/^UTC(\+00:00)?$/);
    expect(zoneLabel("UTC")).toBe("UTC");
    expect(offsetOf("Asia/Kolkata")).toBe("UTC+05:30");
    expect(zoneLabel("America/New_York")).toMatch(/^America\/New York · UTC-0[45]:00$/);
    expect(matchZones(ZONES, "new york")).toEqual(["America/New_York"]);
    expect(matchZones(ZONES, "+05:30")).toEqual(["Asia/Kolkata"]);
    expect(matchZones(ZONES, "")).toEqual(ZONES);
  });

  it("filters as one types and picks with Enter", () => {
    const onChange = vi.fn();
    render(<Zone onChange={onChange} />);
    const input = screen.getByRole("combobox");
    expect((input as HTMLInputElement).value).toMatch(/^Europe\/Amsterdam · UTC\+0[12]:00$/);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "kolk" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Asia/KolkataUTC+05:30"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Asia/Kolkata");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("moves with the arrows and Home/End, and picks with a click", () => {
    const onChange = vi.fn();
    render(<Zone onChange={onChange} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    // Opens on the current zone.
    expect(input.getAttribute("aria-activedescendant")).toBe("tz-zones-3");
    fireEvent.keyDown(input, { key: "Home" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input, { key: "End" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[3].getAttribute("aria-selected")).toBe("true");
    fireEvent.mouseDown(screen.getAllByRole("option")[0]);
    expect(onChange).toHaveBeenCalledWith("UTC");
  });

  it("Escape closes its list only, and leaves the zone", () => {
    const outer = vi.fn();
    render(<Zone onChange={outer} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "utc" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    // Neither picked nor bubbled to what holds the field.
    expect(outer).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toMatch(/^Europe\/Amsterdam/);
  });

  it("says when nothing matches", () => {
    render(<Zone />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "atlantis" } });
    expect(screen.getByText("No zone matches")).toBeTruthy();
  });
});
