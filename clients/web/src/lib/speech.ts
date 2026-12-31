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
  | { kind: "preparing"; language: string }
  | { kind: "listening"; language: string }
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

/** The languages to dictate in here, as BCP 47 (`uk-UA`). */
export interface SpeechLanguages {
  /** The person's own that the device recognises. None: no dictation. */
  languages: string[];
  /** The one the keyboard says now: listened in unless one is chosen. */
  current: string | null;
}

export interface SpeechPort {
  languages: () => Promise<SpeechLanguages>;
  /** Listen in `language`, or with `null` in the keyboard's. */
  start: (language: string | null, on: (event: SpeechEvent) => void) => SpeechRun;
}

export const NO_LANGUAGES: SpeechLanguages = { languages: [], current: null };

/** The languages as the native side sent them. */
export function parseSpeechLanguages(raw: unknown): SpeechLanguages {
  const { languages, current } = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(languages)) return NO_LANGUAGES;
  return {
    languages: languages.filter((l): l is string => typeof l === "string"),
    current: typeof current === "string" ? current : null,
  };
}

/** `language` by name: "Ukrainian", or with its region where `all` has
 *  the language twice. */
export function languageName(language: string, all: readonly string[] = []): string {
  const base = (l: string) => l.split("-")[0];
  const twice = all.filter((l) => base(l) === base(language)).length > 1;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(twice ? language : base(language)) ?? language;
  } catch {
    return language;
  }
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
  const { kind, text, level, reason, language } = raw as Record<string, unknown>;
  switch (kind) {
    case "preparing":
    case "listening":
      return { kind, language: typeof language === "string" ? language : "" };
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
    languages: async () => {
      try {
        return parseSpeechLanguages(await invoke("igni_speech_languages"));
      } catch {
        // An older shell under a newer page.
        return NO_LANGUAGES;
      }
    },
    start: (language, on) => {
      const events = new Channel();
      events.onmessage = (raw) => {
        const event = parseSpeechEvent(raw);
        if (event) on(event);
      };
      const id = invoke("igni_speech_start", { events, language });
      id.catch(() => on({ kind: "failed", reason: "failed" }));
      const send = (command: string) => () =>
        void id.then((known) => invoke(command, { id: known })).catch(() => undefined);
      return { stop: send("igni_speech_stop"), cancel: send("igni_speech_cancel") };
    },
  };
}
