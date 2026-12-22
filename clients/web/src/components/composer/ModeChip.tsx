import { useCallback, useEffect, useRef, useState } from "react";

import type { PermissionModeName } from "../../protocol/messages";
import { ChevronIcon, LockIcon } from "../Icons";
import type { PermissionModeState } from "../../protocol/permissionModeState";
import { PERMISSION_MODES, permissionModeOption, type PermissionMode } from "./permissionModes";

/** The permission mode, as a text chip in the composer footer that opens
 *  the mode picker — the way Claude keeps its mode under the input, rather
 *  than on the send button. Self-contained: it owns its own menu. */
export function ModeChip({
  permissionMode,
  onPickMode,
  policy = null,
  refusal = "",
}: {
  /** The backend's current mode, as the wire reports it. */
  permissionMode?: PermissionModeName;
  onPickMode?: (mode: PermissionMode) => void;
  /** What the organisation's policy allows (``get_permission_mode``);
   *  ``null`` when the backend does not say, and every mode is offered. */
  policy?: PermissionModeState | null;
  /** Why the last pick was refused, said under the chip; empty for none. */
  refusal?: string;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      btnRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const reported = permissionModeOption(permissionMode);
  // A mode this client does not know is shown as unknown, not read as the
  // default — the session may well be running in something else.
  const current = reported?.value ?? "unknown";
  const label = reported?.label ?? "Mode";
  const desc = reported?.desc ?? "The backend reports a permission mode this client does not know.";
  const danger = reported?.danger === true;
  const lockedBy = policy?.lockedByText ?? "";
  const locked = (mode: string) => policy !== null && !policy.permits(mode);
  const anyLocked = PERMISSION_MODES.some((m) => locked(m.value));

  return (
    <div className="composer-mode-wrap">
      <button
        ref={btnRef}
        type="button"
        className={`chip composer-mode${danger ? " is-danger" : ""}`}
        title={`Permission mode — ${desc}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {danger && <span className="composer-mode-dot" aria-hidden="true" />}
        {label}
        {anyLocked && (
          <span className="composer-mode-lock" title={`Some modes are locked by ${lockedBy}`}>
            <LockIcon size={10} />
          </span>
        )}{" "}
        <ChevronIcon size={9} up={!open} down={open} />
      </button>
      {refusal && (
        <span className="composer-mode-refused" role="alert">
          {refusal}
        </span>
      )}
      {open && (
        <>
          <span className="ctx-backdrop" onClick={close} />
          <div className="popup-menu send-mode-menu" role="menu">
            {PERMISSION_MODES.map((m) => {
              const off = locked(m.value);
              return (
                <div
                  key={m.value}
                  role="menuitem"
                  aria-disabled={off || undefined}
                  className={`popup-item ${m.value === current ? "active" : ""}${"danger" in m && m.danger ? " is-danger" : ""}${off ? " is-locked" : ""}`}
                  onClick={() => {
                    if (off) return;
                    close();
                    if (m.value !== current) onPickMode?.(m.value);
                  }}
                >
                  <span className="cmd">
                    {m.label}
                    {off && <LockIcon size={10} />}
                  </span>
                  <span className="desc">{off ? `Locked by ${lockedBy}.` : m.desc}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
