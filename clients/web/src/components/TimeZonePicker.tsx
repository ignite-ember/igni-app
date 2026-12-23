/** A time zone, picked from the IANA list: a field that filters as one
 *  types (a city, a region or an offset such as ``+05:30``), and a list of
 *  the zones it matches, each with its offset now. Arrows move, Enter
 *  picks, Escape closes the list and leaves the zone as it was. */

import { useId, useMemo, useRef, useState } from "react";
import "./TimeZonePicker.css";

/** The zones the browser knows, or a short list where it cannot say. */
const FALLBACK_ZONES = [
  "UTC",
  "Europe/London",
  "Europe/Amsterdam",
  "Europe/Berlin",
  "Europe/Kyiv",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

/** At most this many matches are drawn; typing narrows the rest. */
const MAX_SHOWN = 60;

export function allTimeZones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  const zones = supported ? supported("timeZone") : FALLBACK_ZONES;
  return ["UTC", ...zones.filter((z) => z !== "UTC")];
}

/** The browser's own zone, or ``UTC``. */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** ``UTC+05:30`` for ``zone`` now; ``UTC`` for none. */
export function offsetOf(zone: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!part || part === "GMT") return "UTC";
    return part.replace("GMT", "UTC");
  } catch {
    return "";
  }
}

/** How a zone reads: ``America/New York · UTC-05:00``. */
export function zoneLabel(zone: string): string {
  const offset = offsetOf(zone);
  const name = zone.replace(/_/g, " ");
  return offset && zone !== "UTC" ? `${name} · ${offset}` : name;
}

/** The zones ``query`` matches: by name (spaces or underscores) or offset. */
export function matchZones(zones: readonly string[], query: string): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "_");
  if (!q) return [...zones];
  return zones.filter((z) => z.toLowerCase().includes(q) || offsetOf(z).toLowerCase().includes(q.replace(/_/g, "")));
}

export function TimeZonePicker({
  value,
  onChange,
  id,
  zones,
}: {
  value: string;
  onChange: (zone: string) => void;
  /** The field's id, for a label outside. */
  id?: string;
  /** The zones to offer; the browser's by default. */
  zones?: readonly string[];
}) {
  const all = useMemo(() => zones ?? allTimeZones(), [zones]);
  const own = useId();
  const fieldId = id ?? own;
  const listId = `${fieldId}-zones`;
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const open = query !== null;
  const matches = useMemo(() => (open ? matchZones(all, query).slice(0, MAX_SHOWN) : []), [all, open, query]);

  const close = () => setQuery(null);
  const pick = (zone: string) => {
    onChange(zone);
    close();
  };
  const move = (to: number) => {
    const next = Math.max(0, Math.min(matches.length - 1, to));
    setActive(next);
    list.current?.children[next]?.scrollIntoView?.({ block: "nearest" });
  };

  return (
    <div className="tz-picker">
      <input
        id={fieldId}
        className="tz-picker-field"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={open ? query : zoneLabel(value)}
        placeholder="Type a city or an offset"
        onFocus={() => {
          setQuery("");
          setActive(Math.max(0, all.indexOf(value)));
        }}
        onBlur={close}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "ArrowDown") move(active + 1);
          else if (e.key === "ArrowUp") move(active - 1);
          else if (e.key === "Home") move(0);
          else if (e.key === "End") move(matches.length - 1);
          else if (e.key === "Enter") {
            if (matches[active]) pick(matches[active]);
          } else if (e.key === "Escape") {
            // Closes the list only: not the page or dialog around it.
            e.stopPropagation();
            close();
            e.currentTarget.blur();
          } else return;
          e.preventDefault();
        }}
      />
      <span className="tz-picker-chevron" aria-hidden="true" />
      {open && (
        <ul ref={list} id={listId} role="listbox" className="tz-picker-list" aria-label="Time zones">
          {matches.length === 0 && <li className="tz-picker-none">No zone matches</li>}
          {matches.map((z, i) => (
            <li
              key={z}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`tz-picker-option${i === active ? " is-active" : ""}${z === value ? " is-current" : ""}`}
              // Before the field's blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(z);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="tz-picker-name">{z.replace(/_/g, " ")}</span>
              <span className="tz-picker-offset">{offsetOf(z)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
