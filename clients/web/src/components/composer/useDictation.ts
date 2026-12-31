/**
 * Dictation in the composer: whether there is a microphone to show, and
 * the {@link Dictation} under way behind it.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { WindowModel } from "../../clientState";
import {
  desktopSpeech,
  languageName,
  NO_LANGUAGES,
  type SpeechFailure,
  type SpeechLanguages,
  type SpeechPort,
} from "../../lib/speech";
import { isMobileApp, phoneSpeech } from "../../mobile";
import type { ComposerEditor } from "./ComposerEditor";
import { Dictation, type DictationPhase } from "./Dictation";
import type { ComposerDraftBinding } from "./useComposerDraft";

export interface DictationApi {
  phase: DictationPhase;
  /** Start listening, or stop. */
  toggle: () => void;
  /** The element that shows the loudness, as `--level`. */
  meter: RefObject<HTMLSpanElement | null>;
  /** The languages there are to choose from, and the keyboard's now. */
  offered: SpeechLanguages;
  /** The language chosen on this device; `null` goes by the keyboard. */
  choice: string | null;
  choose: (language: string | null) => void;
  /** Look again at what is offered and what the keyboard says. */
  refresh: () => void;
  /** The one it is listening in; `null` until it is known. */
  language: string | null;
}

const CHOICE_KEY = "igni:dictation-language";

function storedChoice(): string | null {
  try {
    return window.localStorage?.getItem(CHOICE_KEY) || null;
  } catch {
    return null;
  }
}

function storeChoice(language: string | null): void {
  try {
    if (language) window.localStorage?.setItem(CHOICE_KEY, language);
    else window.localStorage?.removeItem(CHOICE_KEY);
  } catch {
    // Storage blocked: the choice lasts until the window closes.
  }
}

/** What the person is told, and what they can do about it. */
export function failureToast(why: SpeechFailure, phone: boolean): { text: string; body: string } {
  const where = phone ? "the Settings app" : "System Settings › Privacy & Security";
  switch (why) {
    case "microphone-denied":
      return { text: "igni can't use the microphone", body: `Turn on Microphone for igni in ${where}.` };
    case "speech-denied":
      return { text: "igni can't use speech recognition", body: `Turn on Speech Recognition for igni in ${where}.` };
    case "no-microphone":
      return { text: "No microphone found", body: "Connect one, then try again." };
    case "unsupported":
      return { text: "Dictation isn't available here", body: "This device can't recognise speech in your language." };
    case "model-unavailable":
      return { text: "The speech model couldn't be downloaded", body: "Check your internet connection, then try again." };
    case "failed":
      return { text: "Dictation stopped", body: "Something went wrong while listening. Try again." };
  }
}

/** `null` where there is no dictation: the composer shows no microphone. */
export function useDictation({
  binding,
  editor,
  windowModel,
}: {
  binding: ComposerDraftBinding;
  editor: ComposerEditor;
  windowModel: WindowModel;
}): DictationApi | null {
  const [port, setPort] = useState<SpeechPort | null>(null);
  const [offered, setOffered] = useState<SpeechLanguages>(NO_LANGUAGES);
  const [choice, setChoice] = useState<string | null>(storedChoice);
  const [phase, setPhase] = useState<DictationPhase>("off");
  const [language, setLanguage] = useState<string | null>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const dictation = useRef<Dictation | null>(null);
  // The words come long after the render that started listening.
  const latest = useRef({ binding, editor, windowModel });
  useLayoutEffect(() => {
    latest.current = { binding, editor, windowModel };
  });

  useEffect(() => {
    const found = phoneSpeech() ?? desktopSpeech();
    if (!found) return;
    let gone = false;
    void found.languages().then((there) => {
      if (there.languages.length === 0 || gone) return;
      setOffered(there);
      setPort(found);
    });
    return () => {
      gone = true;
      dictation.current?.cancel();
    };
  }, []);

  // A language no longer offered is as none chosen, until it is back.
  const chosen = choice !== null && offered.languages.includes(choice) ? choice : null;

  const listen = useCallback((port: SpeechPort, language: string | null, caret: number) => {
    const phone = isMobileApp();
    const begun = new Dictation({
      port,
      language,
      draft: {
        read: () => latest.current.binding.current().text,
        write: (text) => latest.current.binding.setText(text),
      },
      onPhase: (next, spoken) => {
        setPhase(next);
        setLanguage(spoken);
        if (next === "preparing") {
          latest.current.windowModel.toast({
            text: spoken ? `Getting ${languageName(spoken)} ready` : "Getting dictation ready",
            kind: "info",
            body: "Your device downloads the language once.",
          });
        }
      },
      onLevel: (level) => meter.current?.style.setProperty("--level", level.toFixed(2)),
      onFailed: (why) => latest.current.windowModel.toast({ kind: "error", ...failureToast(why, phone) }),
      onDone: (caret) => {
        // On a phone the caret would bring the keyboard up over the words.
        if (!phone) latest.current.editor.focusAt(caret);
      },
    });
    dictation.current = begun;
    begun.start(caret);
  }, []);

  const toggle = useCallback(() => {
    if (!port) return;
    const under = dictation.current;
    if (under?.on && !under.finishing) {
      under.stop();
      return;
    }
    // Tapped again before the last words came: it does without them.
    under?.cancel();
    listen(port, chosen, latest.current.editor.caretOr(latest.current.binding.current().text.length));
  }, [port, chosen, listen]);

  const choose = useCallback(
    (next: string | null) => {
      setChoice(next);
      storeChoice(next);
      // Chosen mid-dictation: go on in it, after the words so far.
      const under = dictation.current;
      if (!port || !under?.on) return;
      under.cancel();
      listen(port, next, under.end);
    },
    [port, listen],
  );

  const refresh = useCallback(() => {
    void port?.languages().then((there) => {
      // Asked and not answered: what was offered still is.
      if (there.languages.length > 0) setOffered(there);
    });
  }, [port]);

  const { text } = binding.draft;
  // What the draft holds now, not `text`: more words may have landed since
  // that render.
  useEffect(() => dictation.current?.draftIs(latest.current.binding.current().text), [text]);

  // Escape stops the listening, and then only that: not the run as well.
  // In the capture phase, ahead of the editor's and the app's own.
  const on = phase !== "off";
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The language menu's own, while it is open.
      if (e.target instanceof Element && e.target.closest(".mic-menu")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dictation.current?.stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on]);

  return port ? { phase, toggle, meter, offered, choice: chosen, choose, refresh, language } : null;
}
