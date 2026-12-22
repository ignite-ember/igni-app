/** Which of the VM's secrets a run's shell commands may see: all of them
 *  (the field left out, igni's default), none, or the ones picked. The
 *  names come from ``list_secret_names``; igni never sends a value. A
 *  backend without that method draws nothing: its runs see every secret,
 *  as they always did. */

import { useEffect, useState } from "react";
import "./SecretsPicker.css";

import type { IgniClient } from "../protocol/client";
import { WirePayload } from "../protocol/wirePayload";

/** The run's choice: ``null`` is every secret the VM holds. */
export type SecretChoice = string[] | null;

type Mode = "all" | "none" | "chosen";

const MODES: readonly { key: Mode; label: string; desc: string }[] = [
  { key: "all", label: "All", desc: "Every secret this VM holds, as any chat has them" },
  { key: "chosen", label: "Only these", desc: "Only the secrets picked below" },
  { key: "none", label: "None", desc: "No secret at all" },
];

/** The VM's secret names, sorted; ``null`` while loading, ``undefined``
 *  from a backend that cannot list them. */
export function useSecretNames(client: Pick<IgniClient, "rpc">): string[] | null | undefined {
  const [names, setNames] = useState<string[] | null | undefined>(null);
  useEffect(() => {
    let alive = true;
    client
      .rpc<unknown>("list_secret_names")
      .then((r) => {
        if (!alive) return;
        const listed = WirePayload.isRecord(r) && Array.isArray(r.names) ? r.names : [];
        setNames(listed.filter((n): n is string => typeof n === "string"));
      })
      .catch(() => {
        if (alive) setNames(undefined);
      });
    return () => {
      alive = false;
    };
  }, [client]);
  return names;
}

const modeOf = (value: SecretChoice): Mode => (value === null ? "all" : value.length ? "chosen" : "none");

/** How a run's choice reads on a page. */
export function secretsLabel(value: SecretChoice | undefined): string {
  if (value === null || value === undefined) return "All the VM's secrets";
  return value.length ? value.join(", ") : "None";
}

export function SecretsPicker({
  names,
  value,
  onChange,
  label = "Secrets this run may use",
  allowAll = true,
}: {
  /** From {@link useSecretNames}. */
  names: string[] | null | undefined;
  value: SecretChoice;
  onChange: (next: SecretChoice) => void;
  label?: string;
  /** Offer "All": not where leaving the field out means something else
   *  (a workflow that names its own secrets falls back to them). */
  allowAll?: boolean;
}) {
  // "Only these" with nothing ticked yet still reads as that choice.
  const [mode, setMode] = useState<Mode>(modeOf(value));
  if (names === undefined) return null;

  const pick = (next: Mode) => {
    setMode(next);
    if (next === "all") onChange(null);
    else if (next === "none") onChange([]);
    else onChange(value ?? []);
  };
  const toggle = (name: string) => {
    const chosen = value ?? [];
    onChange(chosen.includes(name) ? chosen.filter((n) => n !== name) : [...chosen, name].sort());
  };
  // A name the run kept that the VM no longer holds is shown, so it can
  // be taken off; the backend refuses to start a run that names it.
  const shown = [...new Set([...(names ?? []), ...(value ?? [])])].sort();

  return (
    <div className="secrets-picker" role="group" aria-label={label}>
      <div className="backend-switch-control secrets-picker-modes" role="radiogroup" aria-label={label}>
        {MODES.filter((m) => allowAll || m.key !== "all").map((m) => (
          <button
            key={m.key}
            type="button"
            role="radio"
            aria-checked={mode === m.key}
            className={`backend-switch-option${mode === m.key ? " active" : ""}`}
            title={m.desc}
            onClick={() => pick(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === "chosen" &&
        (names === null ? (
          <p className="detail-note">Reading the VM's secrets…</p>
        ) : shown.length === 0 ? (
          <p className="detail-note">This VM holds no secrets.</p>
        ) : (
          <div className="secrets-picker-names">
            {shown.map((n) => {
              const on = (value ?? []).includes(n);
              const missing = names !== null && !names.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  className={`secrets-picker-name${on ? " is-on" : ""}${missing ? " is-missing" : ""}`}
                  title={missing ? `${n} — this VM does not hold it any more` : n}
                  onClick={() => toggle(n)}
                >
                  {n}
                </button>
              );
            })}
          </div>
        ))}
      {mode === "chosen" && value?.length === 0 && names !== null && shown.length > 0 && (
        <p className="detail-note">Pick at least one, or choose None.</p>
      )}
    </div>
  );
}
