/** Every time zone on a screen of its own, the picked one first, with a
 *  search by city or offset: what iOS's Calendar opens from its Time Zone
 *  row. The desktop's is a field with a list under it (TimeZonePicker). */

import { useMemo, useState } from "react";

import { allTimeZones, matchZones, offsetOf } from "../components/TimeZonePicker";
import { IosList, IosScreen, IosSearchField } from "./Ios";

/** At most this many are drawn; the search narrows the rest. */
const MAX_SHOWN = 60;

/** `America/Argentina/Buenos_Aires` is Buenos Aires, in America/Argentina. */
export function cityOf(zone: string): { city: string; region: string } {
  const parts = zone.replace(/_/g, " ").split("/");
  return { city: parts[parts.length - 1], region: parts.slice(0, -1).join(", ") };
}

/** How a zone reads on a row: `Amsterdam, UTC+01:00`. */
export function shortZone(zone: string): string {
  const { city } = cityOf(zone);
  return zone === "UTC" ? city : `${city}, ${offsetOf(zone)}`;
}

export function PhoneTimeZones({
  value,
  back,
  onBack,
  onPick,
}: {
  value: string;
  back: string;
  onBack: () => void;
  onPick: (zone: string) => void;
}) {
  const [query, setQuery] = useState("");
  const all = useMemo(() => [value, ...allTimeZones().filter((z) => z !== value)], [value]);
  const shown = useMemo(() => matchZones(all, query).slice(0, MAX_SHOWN), [all, query]);
  return (
    <IosScreen title="Time zone" large={false} back={back} onBack={onBack}>
      <div className="phone-zone-search">
        <IosSearchField value={query} onChange={setQuery} placeholder="City or offset" label="Search time zones" />
      </div>
      {shown.length === 0 ? (
        <div className="ios-empty ios-empty--short">
          <strong>No time zone matches</strong>
          Try a city, or an offset such as +05:30.
        </div>
      ) : (
        <IosList>
          <div role="radiogroup" aria-label="Time zone">
            {shown.map((z) => {
              const { city, region } = cityOf(z);
              return (
                <button
                  key={z}
                  type="button"
                  role="radio"
                  aria-checked={z === value}
                  className="ios-row phone-form-choice"
                  onClick={() => onPick(z)}
                >
                  <span className="phone-form-choice-text">
                    <span>{city}</span>
                    <span className="phone-form-choice-desc">{[region, offsetOf(z)].filter(Boolean).join(" · ")}</span>
                  </span>
                  <svg width="16" height="13" viewBox="0 0 16 13" aria-hidden="true">
                    <path
                      d="m1.5 7 4.5 4.5L14.5 1.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              );
            })}
          </div>
        </IosList>
      )}
    </IosScreen>
  );
}
