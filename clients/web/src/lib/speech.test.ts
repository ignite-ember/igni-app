import { describe, expect, it, vi } from "vitest";

import { desktopSpeech, languageName, parseSpeechEvent } from "./speech";

/** A desktop shell whose commands answer as `invoke` does. */
function shell(invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>) {
  const channels: { onmessage: (m: unknown) => void }[] = [];
  class Channel {
    onmessage: (m: unknown) => void = () => {};
    constructor() {
      channels.push(this);
    }
  }
  return { w: { __TAURI__: { core: { invoke, Channel } } } as unknown as Window, channels };
}

describe("reading an event", () => {
  it("takes what the native side sends", () => {
    expect(parseSpeechEvent({ kind: "text", text: "hi", id: 3 })).toEqual({ kind: "text", text: "hi" });
    expect(parseSpeechEvent({ kind: "level", level: 1.4 })).toEqual({ kind: "level", level: 1 });
    expect(parseSpeechEvent({ kind: "failed", reason: "no-microphone" })).toEqual({ kind: "failed", reason: "no-microphone" });
  });

  it("ends on a reason it doesn't know, and drops the rest it doesn't", () => {
    expect(parseSpeechEvent({ kind: "failed", reason: "new" })).toEqual({ kind: "failed", reason: "failed" });
    for (const raw of [null, "text", {}, { kind: "text" }, { kind: "level", level: "1" }, { kind: "new" }]) {
      expect(parseSpeechEvent(raw)).toBeNull();
    }
  });
});

describe("the desktop app's dictation", () => {
  it("is there only in the desktop app", () => {
    expect(desktopSpeech({} as Window)).toBeNull();
  });

  it("is not available under a shell without the command", async () => {
    const { w } = shell(() => Promise.reject(new Error("command not found")));
    expect((await desktopSpeech(w)!.languages()).languages).toEqual([]);
  });

  it("starts on a channel, and stops the dictation it started", async () => {
    const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>): Promise<unknown> =>
      cmd === "igni_speech_start" ? 7 : { languages: ["en-US", "uk-UA"], current: "uk-UA" },
    );
    const { w, channels } = shell(invoke);
    const port = desktopSpeech(w)!;
    expect(await port.languages()).toEqual({ languages: ["en-US", "uk-UA"], current: "uk-UA" });
    const heard = vi.fn();
    const run = port.start("uk-UA", heard);
    expect(invoke).toHaveBeenLastCalledWith("igni_speech_start", { events: channels[0], language: "uk-UA" });
    channels[0].onmessage({ kind: "text", text: "hi" });
    channels[0].onmessage({ kind: "unknown" });
    expect(heard).toHaveBeenCalledExactlyOnceWith({ kind: "text", text: "hi" });
    run.stop();
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith("igni_speech_stop", { id: 7 }));
    run.cancel();
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith("igni_speech_cancel", { id: 7 }));
  });

  it("fails when the shell refuses to start", async () => {
    const { w } = shell(() => Promise.reject(new Error("no")));
    const heard = vi.fn();
    desktopSpeech(w)!.start(null, heard);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith({ kind: "failed", reason: "failed" }));
  });
});

it("names a language, with its region only where that tells two apart", () => {
  expect(languageName("uk-UA", ["en-US", "uk-UA"])).toBe("Ukrainian");
  expect(languageName("en-GB", ["en-US", "en-GB"])).toBe("British English");
});
