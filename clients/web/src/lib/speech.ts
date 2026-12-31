/**
 * Dictation, as the composer uses it: words from the microphone, turned
 * into text on this device by its own system. Each app brings its own way
 * to it: the Mac app's is here (`src/speech.rs` in the shell), the
 * iPhone's in `src/mobile/speech.ts`. Both end in the same Swift
 * (`clients/apple/Speech`), so the events are the same. Anywhere else
 * there is none, and the composer shows no microphone.
 */

/** Why a dictation ended without the person ending it. */
export type SpeechFailure =
  | "microphone-denied"
  | "speech-denied"
  | "no-microphone"
  | "unsupported"
  | "model-unavailable"
  | "failed";

export type SpeechEvent =
  /** The language's model is being fetched; the microphone is off. */
  | { kind: "preparing" }
  | { kind: "listening" }
  /** Everything heard since the start; later words can change earlier ones. */
  | { kind: "text"; text: string }
  /** How loud it is now, 0 to 1. */
  | { kind: "level"; level: number }
  /** The last event of a dictation, or `failed` is. */
  | { kind: "ended" }
  | { kind: "failed"; reason: SpeechFailure };

/** A dictation under way. */
export interface SpeechRun {
  /** The person is done: the last words still come, then `ended`. */
  stop: () => void;
  /** Drop it at once. */
  cancel: () => void;
}

export interface SpeechPort {
  available: () => Promise<boolean>;
  start: (on: (event: SpeechEvent) => void) => SpeechRun;
}

const FAILURES: readonly string[] = [
  "microphone-denied",
  "speech-denied",
  "no-microphone",
  "unsupported",
  "model-unavailable",
  "failed",
] satisfies SpeechFailure[];

/** An event as the native side sent it, or `null` for anything else. */
export function parseSpeechEvent(raw: unknown): SpeechEvent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, text, level, reason } = raw as Record<string, unknown>;
  switch (kind) {
    case "preparing":
    case "listening":
    case "ended":
      return { kind };
    case "text":
      return typeof text === "string" ? { kind, text } : null;
    case "level":
      return typeof level === "number" ? { kind, level: Math.min(1, Math.max(0, level)) } : null;
    case "failed":
      return { kind, reason: FAILURES.includes(String(reason)) ? (reason as SpeechFailure) : "failed" };
    default:
      return null;
  }
}

/** The desktop app's dictation, or `null` outside it. Windows and Linux
 *  have the commands too, and answer that there is none. */
export function desktopSpeech(w: Window = window): SpeechPort | null {
  const core = w.__TAURI__?.core;
  const invoke = core?.invoke;
  const Channel = core?.Channel;
  if (!invoke || !Channel) return null;
  return {
    available: async () => {
      try {
        return (await invoke("igni_speech_available")) === true;
      } catch {
        // An older shell under a newer page.
        return false;
      }
    },
    start: (on) => {
      const events = new Channel();
      events.onmessage = (raw) => {
        const event = parseSpeechEvent(raw);
        if (event) on(event);
      };
      const id = invoke("igni_speech_start", { events });
      id.catch(() => on({ kind: "failed", reason: "failed" }));
      const send = (command: string) => () =>
        void id.then((known) => invoke(command, { id: known })).catch(() => undefined);
      return { stop: send("igni_speech_stop"), cancel: send("igni_speech_cancel") };
    },
  };
}
