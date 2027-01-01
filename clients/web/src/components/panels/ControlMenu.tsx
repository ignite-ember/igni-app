/** One header icon that drops a small radio menu — filter or sort.
 *  Shared by Plugins, MCPs and Extensions so their controls match. */

import { Fragment, type ReactNode } from "react";

import { CheckIcon } from "../Icons";
import { Button } from "../page/Button";

interface MenuOption<K extends string> {
  key: K;
  label: string;
  icon?: ReactNode;
}

/** A second set of choices in the same menu, under its own heading. */
export interface MenuPart {
  label: string;
  options: readonly MenuOption<string>[];
  current: string;
  onPick: (key: string) => void;
}

export function ControlMenu<K extends string>({
  label,
  icon,
  active,
  open,
  onToggle,
  onClose,
  options,
  current,
  onPick,
  also,
}: {
  label: string;
  icon: ReactNode;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  options: readonly MenuOption<K>[];
  current: K;
  onPick: (key: K) => void;
  also?: MenuPart;
}) {
  const parts: MenuPart[] = [
    { label, options, current, onPick: (key) => onPick(key as K) },
    ...(also ? [also] : []),
  ];
  return (
    <div className="control-menu-wrap">
      <Button
        variant="icon"
        label={label}
        active={active}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
      >
        {icon}
      </Button>
      {open && (
        <>
          <div className="control-menu-backdrop" onClick={onClose} />
          <div className="control-menu" role="menu">
            {parts.map((part) => (
              <Fragment key={part.label}>
                <div className="control-menu-head">{part.label}</div>
                {part.options.map((o) => (
                  <button
                    key={o.key}
                    role="menuitemradio"
                    aria-checked={part.current === o.key}
                    className={`control-menu-item${part.current === o.key ? " active" : ""}`}
                    onClick={() => {
                      part.onPick(o.key);
                      onClose();
                    }}
                  >
                    <span className="control-menu-item-label">
                      {o.icon && <span className="control-menu-item-icon">{o.icon}</span>}
                      {o.label}
                    </span>
                    {part.current === o.key && <CheckIcon size={12} />}
                  </button>
                ))}
              </Fragment>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
