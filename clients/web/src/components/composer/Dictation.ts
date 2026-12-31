/**
 * One dictation into the draft: where its words go, and when it is over.
 * Each has its own; a finished one is not started again.
 *
 * The words land where the caret was, and are rewritten in place as the
 * recogniser changes its mind. The draft is still the person's: once it
 * holds anything but what was put there (they typed, sent it, opened
 * another chat), the dictation is dropped and what is there stays.
 */

import type { SpeechEvent, SpeechFailure, SpeechPort, SpeechRun } from "../../lib/speech";

export type DictationPhase =
  | "off"
  /** Asked for, and not listening yet. */
  | "starting"
  /** Waiting for the language's model to be fetched. */
  | "preparing"
  | "listening"
  /** The microphone is off and the last words are on their way. */
  | "finishing";

/** The draft, as a dictation needs it. */
export interface DictationDraft {
  read: () => string;
  write: (text: string) => void;
}

export interface DictationOptions {
  port: SpeechPort;
  /** `null` goes by the keyboard. */
  language: string | null;
  draft: DictationDraft;
  /** `language` is the one it listens in, once it is known. */
  onPhase: (phase: DictationPhase, language: string | null) => void;
  onLevel: (level: number) => void;
  onFailed: (why: SpeechFailure) => void;
  /** It ended with its words in the draft; `caret` is just after them. */
  onDone: (caret: number) => void;
}

export class Dictation {
  private run: SpeechRun | null = null;
  private phase: DictationPhase = "off";
  private before = "";
  private after = "";
  /** What the draft holds if only this dictation wrote to it. */
  private written = "";
  private caret = 0;
  private language: string | null = null;

  constructor(private readonly options: DictationOptions) {}

  get on(): boolean {
    return this.phase !== "off";
  }

  /** Stopped: the microphone is off, and only its last words are awaited. */
  get finishing(): boolean {
    return this.phase === "finishing";
  }

  /** Just after its words, or where they will go. */
  get end(): number {
    return this.caret;
  }

  /** Listen, and put the words at `caret` in the draft. */
  start(caret: number): void {
    if (this.on) return;
    const text = this.options.draft.read();
    this.before = text.slice(0, caret);
    this.after = text.slice(caret);
    this.written = text;
    this.caret = caret;
    this.enter("starting");
    // Dropped, it may still be spoken to: nothing it hears then counts.
    const run = this.options.port.start(this.options.language, (event) => {
      if (this.on) this.hear(event);
    });
    if (this.on) this.run = run;
  }

  /** The person is done talking; the last words still come. */
  stop(): void {
    if (!this.on || this.phase === "finishing") return;
    this.enter("finishing");
    this.run?.stop();
  }

  /** Drop it, leaving the draft as it is. */
  cancel(): void {
    if (!this.on) return;
    const run = this.run;
    this.over();
    run?.cancel();
  }

  /** The draft changed: if not by this dictation, it is over. */
  draftIs(text: string): void {
    if (this.on && text !== this.written) this.cancel();
  }

  private hear(event: SpeechEvent): void {
    switch (event.kind) {
      case "preparing":
      case "listening":
        this.language = event.language;
        // Stop was pressed before the microphone was on.
        if (this.phase !== "finishing") this.enter(event.kind);
        return;
      case "level":
        this.options.onLevel(event.level);
        return;
      case "text":
        this.put(event.text);
        return;
      case "ended":
        this.over();
        this.options.onDone(this.caret);
        return;
      case "failed":
        this.over();
        this.options.onFailed(event.reason);
        return;
    }
  }

  private put(words: string): void {
    if (this.options.draft.read() !== this.written) {
      this.cancel();
      return;
    }
    const lead = words && this.before && !/\s$/.test(this.before) ? " " : "";
    const tail = words && this.after && !/^\s/.test(this.after) ? " " : "";
    const head = `${this.before}${lead}${words}`;
    this.caret = head.length;
    this.written = `${head}${tail}${this.after}`;
    this.options.draft.write(this.written);
  }

  private over(): void {
    this.run = null;
    this.enter("off");
    this.options.onLevel(0);
  }

  private enter(phase: DictationPhase): void {
    this.phase = phase;
    this.options.onPhase(phase, this.language);
  }
}
