import { useEffect, useRef, useState, type RefObject } from "react";

import { languageName } from "../../lib/speech";
import { CheckIcon, MicIcon } from "../Icons";
import type { DictationApi } from "./useDictation";

/** Dictation, beside Send: a microphone, and while it listens five bars
 *  that move with the person's voice (`--level`). A person with more than
 *  one language sees which it listens in, and chooses with a right-click
 *  (a held finger on a phone) or the down arrow. */
export function MicButton({ dictation, disabled }: { dictation: DictationApi; disabled: boolean }) {
  const { phase, toggle, meter, offered, language, refresh } = dictation;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // Off as soon as it is stopped; the last words may still come.
  const on = phase !== "off" && phase !== "finishing";
  const several = offered.languages.length > 1;
  const named = several && language ? ` in ${languageName(language, offered.languages)}` : "";
  const label = on ? "Stop dictating" : "Dictate";
  const show = () => {
    if (!several) return;
    refresh();
    setOpen(true);
  };
  return (
    <span className="mic-wrap">
      <button
        ref={button}
        type="button"
        className={`mic-btn${on ? ` on ${phase}` : ""}`}
        title={on ? `Stop dictating${named} (Esc)` : several ? "Dictate — right-click for the language" : label}
        aria-label={`${label}${on ? named : ""}`}
        aria-pressed={on}
        aria-haspopup={several ? "menu" : undefined}
        aria-expanded={several ? open : undefined}
        disabled={disabled && !on}
        // The caret stays where the words go.
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        onContextMenu={(e) => {
          if (!several) return;
          e.preventDefault();
          show();
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" || !several) return;
          e.preventDefault();
          show();
        }}
      >
        {on ? (
          <span className="mic-wave" ref={meter} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
        ) : (
          <MicIcon />
        )}
      </button>
      {on && several && language && (
        <span className="mic-lang" aria-hidden="true">
          {language.split("-")[0].toUpperCase()}
        </span>
      )}
      {open && <LanguageMenu dictation={dictation} button={button} onClose={() => setOpen(false)} />}
    </span>
  );
}

function LanguageMenu({
  dictation: { offered, choice, choose },
  button,
  onClose,
}: {
  dictation: DictationApi;
  button: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  useEffect(() => {
    items()
      .find((item) => item.getAttribute("aria-checked") === "true")
      ?.focus();
  }, []);
  const { languages, current } = offered;
  const options: { value: string | null; name: string; note?: string }[] = [
    { value: null, name: "Keyboard language", note: current ? languageName(current, languages) : undefined },
    ...languages.map((value) => ({ value, name: languageName(value, languages) })),
  ];
  return (
    <>
      <span className="ctx-backdrop" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div
        ref={menu}
        className="popup-menu mic-menu"
        role="menu"
        aria-label="Dictation language"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // It closes the menu, and only that.
            e.stopPropagation();
            onClose();
            button.current?.focus();
            return;
          }
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const all = items();
          const at = all.indexOf(document.activeElement as HTMLButtonElement);
          all[(at + step + all.length) % all.length]?.focus();
        }}
      >
        {options.map(({ value, name, note }) => (
          <button
            key={value ?? ""}
            type="button"
            role="menuitemradio"
            aria-checked={value === choice}
            className="popup-item"
            onClick={() => {
              onClose();
              choose(value);
            }}
          >
            <span className="mic-check">{value === choice && <CheckIcon size={12} />}</span>
            {name}
            {note && <span className="desc">{note}</span>}
          </button>
        ))}
      </div>
    </>
  );
}
