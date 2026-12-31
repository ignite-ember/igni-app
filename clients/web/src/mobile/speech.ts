/**
 * Dictation in igni's iPhone and iPad app (`IgniSpeechPlugin.swift`), on
 * the device alone. `src/lib/speech.ts` says what it answers with; Android
 * and a browser have none.
 */
import { NO_LANGUAGES, parseSpeechEvent, parseSpeechLanguages, type SpeechEvent, type SpeechPort } from "../lib/speech";
import { isIosApp } from "./mobileApp";

interface SpeechPlugin {
  languages(): Promise<unknown>;
  start(options: { id: number; language?: string }): Promise<void>;
  stop(options: { id: number }): Promise<void>;
  cancel(options: { id: number }): Promise<void>;
  addListener(name: "speech", on: (event: { id: number }) => void): Promise<unknown>;
}

/** Who hears each dictation, until its last event. */
const listeners = new Map<number, (event: SpeechEvent) => void>();
let next = 1;

function hear(raw: { id: number }): void {
  const event = parseSpeechEvent(raw);
  const on = listeners.get(raw.id);
  if (!event || !on) return;
  if (event.kind === "ended" || event.kind === "failed") listeners.delete(raw.id);
  on(event);
}

/** Boxed, as the other plugins are: a Capacitor plugin answers `then`. */
let plugin: Promise<{ speech: SpeechPlugin }> | null = null;
function speechPlugin(): Promise<{ speech: SpeechPlugin }> {
  plugin ??= import("@capacitor/core").then(async ({ registerPlugin }) => {
    const speech = standIn() ?? registerPlugin<SpeechPlugin>("IgniSpeech");
    await speech.addListener("speech", hear);
    return { speech };
  });
  return plugin;
}

const PORT: SpeechPort = {
  languages: async () => {
    try {
      const { speech } = await speechPlugin();
      return parseSpeechLanguages(await speech.languages());
    } catch {
      return NO_LANGUAGES;
    }
  },
  start: (language, on) => {
    const id = next++;
    listeners.set(id, on);
    // Boxed again: handed on bare, the plugin would be waited for as a
    // promise that never settles, and `stop` would never be sent.
    const started = speechPlugin().then(async (boxed) => {
      await boxed.speech.start(language ? { id, language } : { id });
      return boxed;
    });
    started.catch(() => {
      if (listeners.delete(id)) on({ kind: "failed", reason: "failed" });
    });
    return {
      stop: () => void started.then(({ speech }) => speech.stop({ id })).catch(() => undefined),
      cancel: () => void started.then(({ speech }) => speech.cancel({ id })).catch(() => undefined),
    };
  },
};

declare global {
  interface Window {
    /** A test's stand-in for the native plugin (e2e/phone/dictation.spec.ts). */
    __igniSpeech?: SpeechPlugin;
  }
}

/** The stand-in, in a development build alone. */
const standIn = () => (import.meta.env.DEV ? window.__igniSpeech : undefined);

/** The phone's dictation, or `null` where there is none. */
export function phoneSpeech(): SpeechPort | null {
  return isIosApp() || standIn() ? PORT : null;
}
