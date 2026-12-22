/** A paused call's arguments, made editable in place of {@link HitlArgsView}:
 *  one field per argument, typed by the value the agent gave — text, a
 *  number, a yes/no, or JSON for a list or an object. The backend checks
 *  the result against the tool's schema and the permission rules; here
 *  only what cannot be sent at all (a number that is not one, JSON that
 *  does not parse) is caught. */

import { useId, useState } from "react";
import "./HitlArgsView.css";

/** How one argument is edited. */
type FieldKind = "text" | "long" | "number" | "boolean" | "json";

/** A string this long, or with a line break, gets a text area. */
const LONG_TEXT = 60;

export interface ArgField {
  key: string;
  kind: FieldKind;
  /** The field's text as the person typed it (``"true"``/``"false"``
   *  for a yes/no). */
  draft: string;
}

/** The fields for ``args``, in the agent's order. */
export function fieldsOf(args: Record<string, unknown>): ArgField[] {
  return Object.entries(args).map(([key, v]) => {
    if (typeof v === "boolean") return { key, kind: "boolean", draft: String(v) };
    if (typeof v === "number") return { key, kind: "number", draft: String(v) };
    if (typeof v === "string")
      return { key, kind: v.length > LONG_TEXT || v.includes("\n") ? "long" : "text", draft: v };
    return { key, kind: "json", draft: JSON.stringify(v ?? null, null, 2) };
  });
}

/** One field's value, or why it cannot be sent. */
export function parseField(f: ArgField): { value: unknown } | { error: string } {
  if (f.kind === "number") {
    const n = Number(f.draft.trim());
    return f.draft.trim() !== "" && Number.isFinite(n) ? { value: n } : { error: "Not a number" };
  }
  if (f.kind === "boolean") return { value: f.draft === "true" };
  if (f.kind === "json") {
    try {
      return { value: JSON.parse(f.draft) as unknown };
    } catch {
      return { error: "Not valid JSON" };
    }
  }
  return { value: f.draft };
}

/** The arguments the fields add up to, or ``null`` while one is invalid. */
export function argsOf(fields: readonly ArgField[]): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const parsed = parseField(f);
    if ("error" in parsed) return null;
    out[f.key] = parsed.value;
  }
  return out;
}

export function HitlArgsEditor({
  args,
  onChange,
}: {
  /** Where the editing starts: the agent's arguments, or the person's
   *  last edit when the backend refused it. */
  args: Record<string, unknown>;
  /** The arguments as they stand, ``null`` while a field is invalid. */
  onChange: (next: Record<string, unknown> | null) => void;
}) {
  const [fields, setFields] = useState<ArgField[]>(() => fieldsOf(args));
  const base = useId();

  const set = (key: string, draft: string) => {
    const next = fields.map((f) => (f.key === key ? { ...f, draft } : f));
    setFields(next);
    onChange(argsOf(next));
  };

  if (!fields.length) return <p className="dialog-sub">This call takes no arguments.</p>;

  return (
    <div className="hitl-args hitl-args--edit" role="group" aria-label="The call's arguments">
      {fields.map((f) => {
        const id = `${base}-${f.key}`;
        const parsed = parseField(f);
        const error = "error" in parsed ? parsed.error : "";
        const label = f.key.replace(/_/g, " ");
        return (
          <div key={f.key} className="hitl-arg-row">
            {f.kind === "boolean" ? (
              <span className="hitl-arg-key" id={`${id}-label`}>
                {label}
              </span>
            ) : (
              <label className="hitl-arg-key" htmlFor={id}>
                {label}
              </label>
            )}
            <div className="hitl-arg-val">
              <Field id={id} field={f} invalid={!!error} onDraft={(d) => set(f.key, d)} />
              {error && (
                <span className="hitl-edit-error" id={`${id}-error`} role="alert">
                  {error}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Field({
  id,
  field,
  invalid,
  onDraft,
}: {
  id: string;
  field: ArgField;
  invalid: boolean;
  onDraft: (draft: string) => void;
}) {
  const described = invalid ? `${id}-error` : undefined;
  switch (field.kind) {
    case "boolean":
      return (
        <div className="backend-switch-control hitl-edit-choice" role="radiogroup" aria-labelledby={`${id}-label`}>
          {(["true", "false"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={field.draft === v}
              className={`backend-switch-option${field.draft === v ? " active" : ""}`}
              onClick={() => onDraft(v)}
            >
              {v === "true" ? "Yes" : "No"}
            </button>
          ))}
        </div>
      );
    case "number":
      return (
        <input
          id={id}
          className="hitl-edit-input"
          inputMode="decimal"
          value={field.draft}
          aria-invalid={invalid}
          aria-describedby={described}
          onChange={(e) => onDraft(e.currentTarget.value)}
        />
      );
    case "text":
      return (
        <input
          id={id}
          className="hitl-edit-input"
          value={field.draft}
          spellCheck={false}
          onChange={(e) => onDraft(e.currentTarget.value)}
        />
      );
    default:
      return (
        <textarea
          id={id}
          className={`hitl-edit-input hitl-edit-area${field.kind === "json" ? " is-json" : ""}`}
          value={field.draft}
          rows={Math.min(10, Math.max(3, field.draft.split("\n").length))}
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={described}
          onChange={(e) => onDraft(e.currentTarget.value)}
        />
      );
  }
}
