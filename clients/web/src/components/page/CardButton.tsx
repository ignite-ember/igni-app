/** A labelled action on an {@link EntityCard}: the v1.0.7 small framed
 *  button (Run, Connect, Disconnect, Kill, Approve). It does its own
 *  thing and never opens the card it sits on. */

import type { ReactNode } from "react";

import { Button } from "./Button";

/** `danger` is the red-bordered Kill; `approve` the filled igni red. */
export type CardButtonTone = "default" | "danger" | "approve";

export function CardButton({
  label,
  onClick,
  tone = "default",
  disabled = false,
  busy = false,
  title,
  className,
  children,
}: {
  /** Its accessible name: "Disconnect github". Starts with the visible text. */
  label: string;
  onClick: () => void;
  tone?: CardButtonTone;
  disabled?: boolean;
  busy?: boolean;
  /** A tooltip that says more than the label. */
  title?: string;
  className?: string;
  /** The visible word: "Disconnect". */
  children: ReactNode;
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      label={label}
      title={title}
      disabled={disabled}
      busy={busy}
      className={["card-button", `card-button--${tone}`, className].filter(Boolean).join(" ")}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </Button>
  );
}
