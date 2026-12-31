/**
 * Dictation in the composer: whether there is a microphone to show, and
 * the {@link Dictation} under way behind it.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { WindowModel } from "../../clientState";
import { desktopSpeech, type SpeechFailure, type SpeechPort } from "../../lib/speech";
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
      return { text: "Your language can't be dictated here", body: "This device doesn't recognise it yet." };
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
  const [phase, setPhase] = useState<DictationPhase>("off");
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
    void found.available().then((yes) => {
      if (yes && !gone) setPort(found);
    });
    return () => {
      gone = true;
      dictation.current?.cancel();
    };
  }, []);

  const toggle = useCallback(() => {
    if (!port) return;
    if (dictation.current?.on) {
      dictation.current.stop();
      return;
    }
    const phone = isMobileApp();
    const begun = new Dictation({
      port,
      draft: {
        read: () => latest.current.binding.current().text,
        write: (text) => latest.current.binding.setText(text),
      },
      onPhase: (next) => {
        setPhase(next);
        if (next === "preparing") {
          latest.current.windowModel.toast({
            text: "Getting dictation ready",
            kind: "info",
            body: "Your device downloads its speech model once.",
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
    begun.start(latest.current.editor.caretOr(latest.current.binding.current().text.length));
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
      e.preventDefault();
      e.stopImmediatePropagation();
      dictation.current?.stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on]);

  return port ? { phase, toggle, meter } : null;
}
