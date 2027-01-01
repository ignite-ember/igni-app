/**
 * A form over a page, as iOS asks for something new (a reminder, an
 * event): a sheet up from the bottom, Cancel and the form's own answer in
 * its bar, the page it came from still under it. Its
 * bar drags down to close it, as Cancel does; a tap outside does nothing.
 */

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useInnerBack } from "./Ios";
import { useSheetDrag } from "./useSheetDrag";

const SHEET_MS = 320;

export function PhoneSheet({
  label,
  onClose,
  innerPage = false,
  children,
}: {
  label: string;
  /** Escape, a drag down, and Android's back. */
  onClose: () => void;
  /** A page is pushed inside: back is that page's first. */
  innerPage?: boolean;
  children: ReactNode;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useSheetDrag(sheet, onClose);
  const latest = useRef({ onClose, innerPage });
  useEffect(() => {
    latest.current = { onClose, innerPage };
  });

  useInnerBack(() => {
    if (latest.current.innerPage) return false;
    latest.current.onClose();
    return true;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A question over the sheet has the key first.
      if (e.key !== "Escape" || document.querySelector(".phone-confirm-layer")) return;
      e.stopPropagation();
      latest.current.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // VoiceOver and a keyboard go into the sheet, and back where they were.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    overlay.current?.querySelector<HTMLElement>(".ios-sheet")?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);

  // However it closes (Cancel, saved), a picture of it slides down.
  useLayoutEffect(() => {
    const el = overlay.current;
    return () => {
      if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const gone = el.cloneNode(true) as HTMLElement;
      const at = Array.from(el.querySelectorAll(".ios-scroll"), (s) => s.scrollTop);
      gone.inert = true;
      gone.setAttribute("aria-hidden", "true");
      gone.classList.add("is-closing");
      document.body.append(gone);
      gone.querySelectorAll(".ios-scroll").forEach((s, i) => (s.scrollTop = at[i]));
      window.setTimeout(() => gone.remove(), SHEET_MS);
    };
  }, []);

  return createPortal(
    <div className="ios-sheet-overlay phone-form-sheet" ref={overlay}>
      <div ref={sheet} className="ios-sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <div className="ios-sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
