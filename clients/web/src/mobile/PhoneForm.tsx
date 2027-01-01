/**
 * The rows igni mobile's settings and forms are made of, as iOS's Settings
 * draws them: inset groups of rows a tap tall, a field across its row, a
 * choice of a few shown whole with a checkmark, a choice of many behind the
 * system's own picker. For the pages whose desktop form is a web one
 * (a scheduled task, an extension's settings, the marketplaces).
 */

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

import { IosList, IosSwitch } from "./Ios";

/** The whole form: its groups one under the other, at the page's width. */
export function PhoneForm({ label, onSubmit, children }: { label: string; onSubmit?: () => void; children: ReactNode }) {
  return (
    <form
      className="phone-form"
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      {children}
    </form>
  );
}

/** A field of one line: its name over what it holds, or beside it
 *  (`beside`) where that is short. */
export function PhoneFieldRow({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  mono = false,
  beside = false,
  hideLabel = false,
  problem,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (next: string, field: HTMLInputElement) => void;
  placeholder?: string;
  type?: "text" | "number" | "url";
  mono?: boolean;
  beside?: boolean;
  /** The group's header already says it. */
  hideLabel?: boolean;
  problem?: string;
  /** The keyboard's Return key. */
  onSubmit?: () => void;
}) {
  const id = useId();
  return (
    <div className={`ios-row phone-form-field${beside ? " is-beside" : ""}`}>
      <label htmlFor={id} className={hideLabel ? "ui-visually-hidden" : "phone-form-label"}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        className={mono ? "is-mono" : undefined}
        value={value}
        placeholder={placeholder}
        autoCapitalize={mono || type === "url" ? "none" : undefined}
        autoCorrect={mono || type === "url" ? "off" : undefined}
        spellCheck={mono || type === "url" ? false : undefined}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(e) => onChange(e.currentTarget.value, e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !onSubmit) return;
          e.preventDefault();
          onSubmit();
        }}
      />
      {problem && (
        <span id={`${id}-problem`} className="phone-form-problem">
          {problem}
        </span>
      )}
    </div>
  );
}

/** A field of several lines, as tall as what it holds. */
export function PhoneTextRow({
  label,
  value,
  onChange,
  placeholder,
  mono = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  mono?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <div className="ios-row phone-form-field">
      <textarea
        ref={area}
        aria-label={label}
        className={mono ? "is-mono" : undefined}
        rows={3}
        value={value}
        placeholder={placeholder}
        autoCapitalize={mono ? "none" : undefined}
        spellCheck={mono ? false : undefined}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </div>
  );
}

/** One of many: the row's value, and the system's picker over it. */
export function PhonePickerRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { key: string; label: string }[];
  onChange: (key: string) => void;
}) {
  return (
    <div className="ios-row phone-form-picker">
      <span className="phone-form-label" aria-hidden="true">
        {label}
      </span>
      <span className="phone-form-value" aria-hidden="true">
        {options.find((o) => o.key === value)?.label ?? value}
      </span>
      <svg width="11" height="17" viewBox="0 0 11 17" aria-hidden="true">
        <path
          d="m1.5 6 4-4 4 4m-8 5 4 4 4-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** On or off. */
export function PhoneSwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="ios-row phone-form-switch">
      <span className="phone-form-label" aria-hidden="true">
        {label}
      </span>
      <IosSwitch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

/** A few choices, each with what it means, the picked ones ticked. */
export function PhoneChoices<K extends string>({
  label,
  options,
  picked,
  onPick,
  many = false,
}: {
  label: string;
  options: readonly { key: K; label: string; desc?: string; mono?: boolean }[];
  picked: readonly K[];
  onPick: (key: K) => void;
  /** Any number of them rather than one. */
  many?: boolean;
}) {
  return (
    <div role={many ? "group" : "radiogroup"} aria-label={label}>
      {options.map((o) => {
        const on = picked.includes(o.key);
        return (
          <button
            key={o.key}
            type="button"
            role={many ? "checkbox" : "radio"}
            aria-checked={on}
            className="ios-row phone-form-choice"
            onClick={() => onPick(o.key)}
          >
            <span className="phone-form-choice-text">
              <span className={o.mono ? "is-mono" : undefined}>{o.label}</span>
              {o.desc && <span className="phone-form-choice-desc">{o.desc}</span>}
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
  );
}

/** A button as a row of its own group. */
export function PhoneButtonRow({
  children,
  onClick,
  disabled = false,
  danger = false,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={`ios-row phone-form-button${danger ? " is-danger" : ""}`}
      disabled={disabled}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** The form's own answer, at its foot: the main one filled, across the
 *  width, and the way out under it. */
export function PhoneFormActions({
  save,
  busy,
  disabled = false,
  problem,
  onSave,
  onCancel,
  cancel = "Cancel",
}: {
  save: string;
  busy: boolean;
  disabled?: boolean;
  problem?: string;
  /** Left out, Save submits the form. */
  onSave?: () => void;
  onCancel?: () => void;
  cancel?: string;
}) {
  return (
    <div className="phone-form-actions">
      {problem && (
        <p className="phone-form-problem" role="alert">
          {problem}
        </p>
      )}
      <button type={onSave ? "button" : "submit"} className="ios-prominent" disabled={busy || disabled} onClick={onSave}>
        {save}
      </button>
      {onCancel && (
        <button type="button" className="ios-nav-btn" onClick={onCancel}>
          {cancel}
        </button>
      )}
    </div>
  );
}

/** A group of rows, with its header and its footer. */
export { IosList as PhoneGroup };
