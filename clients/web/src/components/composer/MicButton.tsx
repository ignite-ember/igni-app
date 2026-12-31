import { MicIcon } from "../Icons";
import type { DictationApi } from "./useDictation";

/** Dictation, beside Send: a microphone, and while it listens five bars
 *  that move with the person's voice (`--level`). */
export function MicButton({ dictation, disabled }: { dictation: DictationApi; disabled: boolean }) {
  const { phase, toggle, meter } = dictation;
  const on = phase !== "off";
  const label = on ? "Stop dictating" : "Dictate";
  return (
    <button
      type="button"
      className={`mic-btn${on ? ` on ${phase}` : ""}`}
      title={on ? "Stop dictating (Esc)" : label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled && !on}
      // The caret stays where the words go.
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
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
  );
}
