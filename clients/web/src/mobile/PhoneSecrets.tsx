/** Which of the VM's secrets a task's runs may use: a row that says it, and
 *  for "Only these" the secrets to tick. The phone's SecretsPicker
 *  (`components/SecretsPicker.tsx`). */

import { useState } from "react";

import type { SecretChoice } from "../components/SecretsPicker";
import { PhoneChoices, PhoneGroup, PhonePickerRow } from "./PhoneForm";

type Mode = "all" | "chosen" | "none";

const MODES: readonly { key: Mode; label: string; desc: string }[] = [
  { key: "all", label: "All", desc: "Its runs may use every secret this VM holds, as any chat does." },
  { key: "chosen", label: "Only these", desc: "Its runs may use only the secrets ticked below." },
  { key: "none", label: "None", desc: "Its runs may use no secret at all." },
];

export function PhoneSecrets({
  names,
  value,
  onChange,
}: {
  /** `null` while they are being read. */
  names: string[] | null;
  value: SecretChoice;
  onChange: (next: SecretChoice) => void;
}) {
  // "Only these" with nothing ticked yet still reads as that choice.
  const [which, setWhich] = useState<Mode>(value === null ? "all" : value.length ? "chosen" : "none");
  const chosen = value ?? [];
  // A name the task kept that the VM no longer holds shows, to be unticked.
  const shown = [...new Set([...(names ?? []), ...chosen])].sort();
  const note =
    names === null
      ? "Reading the VM's secrets…"
      : shown.length === 0
        ? "This VM holds no secrets."
        : chosen.length === 0
          ? "Tick at least one, or choose None."
          : undefined;
  return (
    <>
      <PhoneGroup footer={MODES.find((m) => m.key === which)?.desc}>
        <PhonePickerRow
          label="Secrets"
          value={which}
          options={MODES}
          onChange={(key) => {
            const next = key as Mode;
            setWhich(next);
            onChange(next === "all" ? null : next === "none" ? [] : chosen);
          }}
        />
      </PhoneGroup>
      {which === "chosen" && (
        <PhoneGroup footer={note}>
          <PhoneChoices
            many
            label="Secrets its runs may use"
            options={shown.map((n) => ({
              key: n,
              label: n,
              mono: true,
              desc: names && !names.includes(n) ? "This VM does not hold it any more." : undefined,
            }))}
            picked={chosen}
            onPick={(n) => onChange(chosen.includes(n) ? chosen.filter((c) => c !== n) : [...chosen, n].sort())}
          />
        </PhoneGroup>
      )}
    </>
  );
}
