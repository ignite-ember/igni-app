/**
 * iOS's action sheet: what is about to be lost, the red button that loses
 * it, and Cancel. Asked before what cannot be undone, where a phone's
 * small × or a tap meant for the row next to it would do it at once.
 *
 *     if (!(await phoneConfirm({ title: "Stop this loop?", action: "Stop loop" }))) return;
 */

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { useInnerBack } from "./Ios";

const SHEET_MS = 280;

export interface PhoneQuestion {
  title: string;
  /** What is lost, where the title does not say it. */
  message?: string;
  /** The red button: a verb, and what it is done to. */
  action: string;
  /** The way out; "Cancel" unless that would read as the action. */
  cancel?: string;
}

function ActionSheet({ question, onAnswer }: { question: PhoneQuestion; onAnswer: (yes: boolean) => void }) {
  const { title, message, action, cancel = "Cancel" } = question;
  const [closing, setClosing] = useState(false);
  const way = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  const answer = (yes: boolean) => {
    if (answered.current) return;
    answered.current = true;
    setClosing(true);
    onAnswer(yes);
  };
  useInnerBack(() => {
    answer(false);
    return true;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    way.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  return (
    <div
      className={`phone-confirm-layer modal-overlay${closing ? " is-closing" : ""}`}
      onClick={() => answer(false)}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        answer(false);
      }}
    >
      <div
        className="phone-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        aria-describedby={message ? "phone-confirm-message" : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="phone-confirm-title">{title}</p>
        {message && (
          <p className="phone-confirm-message" id="phone-confirm-message">
            {message}
          </p>
        )}
        <button type="button" className="phone-confirm-btn is-danger" onClick={() => answer(true)}>
          {action}
        </button>
        <button type="button" className="phone-confirm-btn" ref={way} onClick={() => answer(false)}>
          {cancel}
        </button>
      </div>
    </div>
  );
}

/** Ask, and say whether the red button was the answer. */
export function phoneConfirm(question: PhoneQuestion): Promise<boolean> {
  return new Promise((resolve) => {
    const at = document.createElement("div");
    document.body.append(at);
    const root = createRoot(at);
    root.render(
      <ActionSheet
        question={question}
        onAnswer={(yes) => {
          resolve(yes);
          window.setTimeout(() => {
            root.unmount();
            at.remove();
          }, SHEET_MS);
        }}
      />,
    );
  });
}
