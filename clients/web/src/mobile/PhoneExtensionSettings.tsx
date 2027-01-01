/**
 * An extension's settings on a phone: the desktop's form
 * (`panels/ExtensionsPanel.tsx`), which holds the draft and saves it, as
 * iOS's Settings has an app's: a switch, a picker or a field to a row.
 */

import type { ExtensionSummary } from "../extensions/ExtensionPage";
import { PhoneFieldRow, PhoneForm, PhoneFormActions, PhoneGroup, PhonePickerRow, PhoneSwitchRow } from "./PhoneForm";

type Value = string | number | boolean;

export interface PhoneExtensionSettingsProps {
  settings: ExtensionSummary["settings"];
  draft: Record<string, Value>;
  onChange: (key: string, value: Value) => void;
  dirty: boolean;
  /** A field holds what cannot be saved. */
  broken: boolean;
  busy: boolean;
  problem: string;
  onSave: () => void;
  onRevert: () => void;
}

export function PhoneExtensionSettings({
  settings,
  draft,
  onChange,
  dirty,
  broken,
  busy,
  problem,
  onSave,
  onRevert,
}: PhoneExtensionSettingsProps) {
  return (
    <PhoneForm label="Settings">
      <PhoneGroup
        footer="Applied the next time this extension’s page is opened. One already open keeps the values it started with."
      >
        {settings.map((s) => {
          const held = draft[s.key];
          switch (s.type) {
            case "boolean":
              return (
                <PhoneSwitchRow key={s.key} label={s.label} checked={held === true} onChange={(v) => onChange(s.key, v)} />
              );
            case "enum":
              return (
                <PhonePickerRow
                  key={s.key}
                  label={s.label}
                  value={String(held ?? "")}
                  options={s.options.map((o) => ({ key: o, label: o }))}
                  onChange={(v) => onChange(s.key, v)}
                />
              );
            case "number": {
              // A cleared field reads as NaN, which must not be saved.
              const bad = Number.isNaN(held);
              return (
                <PhoneFieldRow
                  key={s.key}
                  label={s.label}
                  type="number"
                  beside
                  value={bad ? "" : String(held)}
                  problem={bad ? `${s.label} needs a number` : undefined}
                  onChange={(_, field) => onChange(s.key, field.valueAsNumber)}
                />
              );
            }
            case "string":
              return (
                <PhoneFieldRow key={s.key} label={s.label} value={String(held ?? "")} onChange={(v) => onChange(s.key, v)} />
              );
            default:
              // Drawn as text it would be a guess, and a guess that saves.
              return (
                <div key={s.key} className="ios-row phone-form-field">
                  <span className="phone-form-label">{s.label}</span>
                  <span>needs a newer igni — this one does not know the type “{s.type}”</span>
                </div>
              );
          }
        })}
      </PhoneGroup>
      <PhoneFormActions
        save={busy ? "Saving…" : "Save"}
        busy={busy}
        disabled={!dirty || broken}
        problem={problem}
        onSave={onSave}
        onCancel={dirty && !busy ? onRevert : undefined}
        cancel="Revert"
      />
    </PhoneForm>
  );
}
