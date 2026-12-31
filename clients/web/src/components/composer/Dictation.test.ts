import { describe, expect, it, vi } from "vitest";

import type { SpeechEvent, SpeechPort } from "../../lib/speech";
import { Dictation, type DictationPhase } from "./Dictation";

function begin(text = "", caret = text.length) {
  let draft = text;
  let say: (event: SpeechEvent) => void = () => {};
  const run = { stop: vi.fn(), cancel: vi.fn() };
  const port: SpeechPort = {
    languages: async () => ({ languages: ["en-US"], current: "en-US" }),
    start: (_language, on) => {
      say = on;
      return run;
    },
  };
  const phases: DictationPhase[] = [];
  const languages: (string | null)[] = [];
  const onLevel = vi.fn();
  const onFailed = vi.fn();
  const onDone = vi.fn();
  const dictation = new Dictation({
    port,
    language: null,
    draft: { read: () => draft, write: (t) => (draft = t) },
    onPhase: (p, language) => {
      phases.push(p);
      languages.push(language);
    },
    onLevel,
    onFailed,
    onDone,
  });
  dictation.start(caret);
  return {
    dictation,
    run,
    phases,
    languages,
    onLevel,
    onFailed,
    onDone,
    say: (event: SpeechEvent) => say(event),
    draft: () => draft,
    type: (t: string) => {
      draft = t;
      dictation.draftIs(t);
    },
  };
}

describe("where the words go", () => {
  it("rewrites them in place as the recogniser changes its mind", () => {
    const d = begin();
    d.say({ kind: "listening", language: "en-US" });
    d.say({ kind: "text", text: "open the red" });
    d.say({ kind: "text", text: "Open the readme." });
    expect(d.draft()).toBe("Open the readme.");
  });

  it("follows what was typed, with one space between", () => {
    const d = begin("Please");
    d.say({ kind: "text", text: "open it" });
    expect(d.draft()).toBe("Please open it");
    const spaced = begin("Please ");
    spaced.say({ kind: "text", text: "open it" });
    expect(spaced.draft()).toBe("Please open it");
  });

  it("lands at the caret, in the middle too, and ends just after the words", () => {
    const d = begin("Fix now", 3);
    d.say({ kind: "text", text: "the bug" });
    d.say({ kind: "ended" });
    expect(d.draft()).toBe("Fix the bug now");
    expect(d.onDone).toHaveBeenCalledExactlyOnceWith("Fix the bug".length);
  });

  it("leaves the draft as it was when nothing was said", () => {
    const d = begin("Fix now", 3);
    d.say({ kind: "text", text: "the" });
    d.say({ kind: "text", text: "" });
    d.say({ kind: "ended" });
    expect(d.draft()).toBe("Fix now");
  });
});

describe("when it is over", () => {
  it("goes from asked for, to listening, to the last words, to off", () => {
    const d = begin();
    d.say({ kind: "preparing", language: "en-US" });
    d.say({ kind: "listening", language: "en-US" });
    d.dictation.stop();
    expect(d.run.stop).toHaveBeenCalledOnce();
    d.say({ kind: "text", text: "last words" });
    d.say({ kind: "ended" });
    expect(d.phases).toEqual(["starting", "preparing", "listening", "finishing", "off"]);
    expect(d.draft()).toBe("last words");
  });

  it("stopped before the microphone was on, does not come back to listening", () => {
    const d = begin();
    d.dictation.stop();
    d.say({ kind: "listening", language: "en-US" });
    expect(d.phases).toEqual(["starting", "finishing"]);
  });

  it("is dropped when the person types, and what they typed stays", () => {
    const d = begin();
    d.say({ kind: "text", text: "open it" });
    d.type("open it now");
    expect(d.run.cancel).toHaveBeenCalledOnce();
    d.say({ kind: "text", text: "open it later" });
    expect(d.draft()).toBe("open it now");
    expect(d.dictation.on).toBe(false);
  });

  it("is dropped when the message is sent: later words don't refill the box", () => {
    const d = begin();
    d.say({ kind: "text", text: "send this" });
    d.type("");
    d.say({ kind: "text", text: "send this please" });
    expect(d.draft()).toBe("");
  });

  it("knows the language it listens in, and where its words end", () => {
    const d = begin("Fix now", 3);
    d.say({ kind: "listening", language: "uk-UA" });
    d.say({ kind: "text", text: "це" });
    expect(d.languages.at(-1)).toBe("uk-UA");
    expect(d.dictation.end).toBe("Fix це".length);
  });

  it("goes on through its own writes", () => {
    const d = begin("Please");
    d.say({ kind: "text", text: "open" });
    d.dictation.draftIs(d.draft());
    expect(d.dictation.on).toBe(true);
  });

  it("says why it failed, once, and rests the bars", () => {
    const d = begin();
    d.say({ kind: "level", level: 0.6 });
    d.say({ kind: "failed", reason: "microphone-denied" });
    d.say({ kind: "failed", reason: "failed" });
    expect(d.onFailed).toHaveBeenCalledExactlyOnceWith("microphone-denied");
    expect(d.onLevel.mock.calls).toEqual([[0.6], [0]]);
    expect(d.onDone).not.toHaveBeenCalled();
  });
});
