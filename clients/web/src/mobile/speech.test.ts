// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  hear: (_event: Record<string, unknown>) => {},
  speech: {
    available: vi.fn(async () => ({ available: true })),
    start: vi.fn(async (_o: { id: number }) => {}),
    stop: vi.fn(async (_o: { id: number }) => {}),
    cancel: vi.fn(async (_o: { id: number }) => {}),
    addListener: vi.fn(async (_name: string, on: (e: Record<string, unknown>) => void) => {
      native.hear = on;
    }),
  },
}));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => native.speech }));

import { phoneSpeech } from "./speech";

function platform(name: string | null) {
  (window as { Capacitor?: unknown }).Capacitor = name
    ? { isNativePlatform: () => true, getPlatform: () => name }
    : undefined;
}

beforeEach(() => platform("ios"));
afterEach(() => {
  platform(null);
  vi.clearAllMocks();
});

describe("dictation on the phone", () => {
  it("is the iPhone's and iPad's, not Android's or a browser's", () => {
    expect(phoneSpeech()).not.toBeNull();
    platform("android");
    expect(phoneSpeech()).toBeNull();
    platform(null);
    expect(phoneSpeech()).toBeNull();
  });

  it("gives each dictation its own events, and none after its last", async () => {
    const port = phoneSpeech()!;
    expect(await port.available()).toBe(true);
    const first = vi.fn();
    const second = vi.fn();
    const run = port.start(first);
    port.start(second);
    await vi.waitFor(() => expect(native.speech.start).toHaveBeenCalledTimes(2));
    const [a, b] = native.speech.start.mock.calls.map(([o]) => o.id);
    native.hear({ id: a, kind: "ended" });
    native.hear({ id: a, kind: "text", text: "late" });
    native.hear({ id: b, kind: "text", text: "hi" });
    expect(first.mock.calls).toEqual([[{ kind: "ended" }]]);
    expect(second.mock.calls).toEqual([[{ kind: "text", text: "hi" }]]);
    run.stop();
    await vi.waitFor(() => expect(native.speech.stop).toHaveBeenCalledWith({ id: a }));
  });

  it("fails when the app refuses to start", async () => {
    native.speech.start.mockRejectedValueOnce(new Error("no"));
    const heard = vi.fn();
    phoneSpeech()!.start(heard);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith({ kind: "failed", reason: "failed" }));
  });
});
