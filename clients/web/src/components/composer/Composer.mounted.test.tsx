// @vitest-environment jsdom
/**
 * The composer, mounted.
 *
 * The pure parts — the slash-command pool, the draft, history, the pill
 * registry — have unit tests of their own beside it, and none of them
 * renders the component, which left the one surface every interaction goes
 * through at 5.9% coverage (F77). This file mounts the whole `Composer` — its real
 * `EditableInput`, a real `WindowModel` — against a stubbed `IgniClient`
 * and drives it the way a person does: put text in the editor and fire the
 * `input` event the browser would, press keys, paste, click.
 *
 * Every test asserts something observable from outside: what reached
 * `onSubmit` / `onStop` / `onTool` / `onPickModel` / `onPickMode`, which
 * RPCs the client was asked for and with what, and what the DOM shows.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

// ``clientState`` reads localStorage when it loads; Node 25's stub
// storage masks jsdom's, so install a real one first (same shim as
// ``clientState.test.tsx``).
vi.hoisted(() => {
  const data = new Map<string, string>();
  const shim: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    key(i: number) {
      return Array.from(data.keys())[i] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: shim,
  });
});

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { createRef } from "react";
import type React from "react";

import type { SlashCommand } from "../../chat/slashCommands";
import { WindowModel } from "../../clientState";
import { BackendCalls } from "../../protocol/backendCalls";
import { IgniClient } from "../../protocol/client";
import { Composer } from "./Composer";
import type { ComposerCatalog, ComposerHandle } from "./composerContract";
import type { ToolEntry } from "./popups";

type Rpc = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

interface Stub {
  client: IgniClient;
  rpc: ReturnType<typeof vi.fn<Rpc>>;
  completeFiles: ReturnType<typeof vi.fn<(q: string, limit?: number) => Promise<{ matches: string[]; total: number }>>>;
}

/** An `IgniClient` that answers the RPCs the composer makes. Its named
 *  calls (`uploadAttachment`, `searchCode`, `modelRegistry`) are the real
 *  `BackendCalls`, all going through the stubbed `rpc`. */
function stubClient(answers: Record<string, (params: Record<string, unknown>) => unknown> = {}): Stub {
  // The window model's revision: every write the backend accepts is a
  // newer one, as on the real backend. (A constant here makes a later
  // write's confirmation look stale, and the view falls back to an older
  // draft — a stub artefact, not composer behaviour.)
  let rev = 0;
  const rpc = vi.fn<Rpc>(async (method, params = {}) => {
    if (answers[method]) return answers[method](params);
    if (method === "window_model") return { rev: ++rev };
    throw new Error(`unexpected rpc ${method}`);
  });
  const completeFiles = vi.fn(async (_q: string, _limit?: number) => ({ matches: [] as string[], total: 0 }));
  const calls = Object.assign(new BackendCalls({ rpc }), { completeFiles });
  const client = Object.assign(Object.create(IgniClient.prototype) as IgniClient, {
    rpc,
    calls,
    clientId: "conn-test",
  });
  return { client, rpc, completeFiles };
}

const TOOLS: ToolEntry[] = [
  { label: "Compact", command: "/compact", desc: "Summarize old context" },
  { label: "Sessions", command: "/sessions", desc: "List sessions" },
];

type Props = React.ComponentProps<typeof Composer>;

/** Props to mount with; a partial catalog fills in from the defaults. */
type MountProps = Omit<Partial<Props>, "catalog"> & { catalog?: Partial<ComposerCatalog> };

function mount({ catalog, ...over }: MountProps = {}, stub: Stub = stubClient()) {
  const windowModel = new WindowModel(stub.client, "w-test", 0);
  const props: Props = {
    client: stub.client,
    connected: true,
    runPhase: "idle",
    catalog: { skills: [], backendCommands: null, tools: TOOLS, ...catalog },
    windowModel,
    actions: {
      onPickModel: vi.fn(),
      onTool: vi.fn(),
      onTyping: vi.fn(),
      onSubmit: vi.fn(),
      onStop: vi.fn(),
      onPickMode: vi.fn(),
    },
    ...over,
  };
  const view = render(<Composer {...props} />);
  const editor = view.container.querySelector('[role="textbox"]') as HTMLElement;
  const sendButton = () =>
    view.container.querySelector(".send-btn:not(.stop)") as HTMLButtonElement | null;
  return { ...view, props, editor, windowModel, stub, sendButton };
}

/** Do what the browser does when a person types: the editor's DOM now
 *  holds `value`, the caret sits at its end, and `input` fires. */
function typeInto(editor: HTMLElement, value: string) {
  act(() => {
    editor.textContent = value;
    const node = editor.firstChild;
    const range = document.createRange();
    if (node) range.setStart(node, (node.textContent || "").length);
    else range.setStart(editor, 0);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.input(editor);
  });
}

function press(editor: HTMLElement, key: string, init: Partial<KeyboardEventInit> = {}): boolean {
  let notPrevented = true;
  act(() => {
    notPrevented = fireEvent.keyDown(editor, { key, ...init });
  });
  return notPrevented;
}

/** Let pending promise chains (an awaited RPC, then a setState) finish. */
async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

/** requestAnimationFrame callbacks the composer schedules. */
async function nextFrame() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

afterEach(() => {
  cleanup();
});

describe("sending", () => {
  it("Enter sends the trimmed text and empties the editor", () => {
    const { editor, props, windowModel } = mount();
    typeInto(editor, "  explain this module  ");

    const notPrevented = press(editor, "Enter");

    expect(notPrevented).toBe(false); // the newline is not inserted
    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("explain this module");
    expect(windowModel.get("composer")).toMatchObject({ text: "", mode: "chat" });
    expect(props.actions.onTyping).toHaveBeenLastCalledWith("");
  });

  it("the send button sends what is in the editor", () => {
    const { editor, props, sendButton } = mount();
    typeInto(editor, "hello");
    expect(sendButton()!.disabled).toBe(false);

    act(() => sendButton()!.click());

    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("hello");
  });

  it("Shift+Enter does not send and leaves the newline to the editor", () => {
    const { editor, props } = mount();
    typeInto(editor, "line one");

    const notPrevented = press(editor, "Enter", { shiftKey: true });

    expect(notPrevented).toBe(true);
    expect(props.actions.onSubmit).not.toHaveBeenCalled();
  });

  it("whitespace alone is not a message", () => {
    const { editor, props, sendButton } = mount();
    typeInto(editor, "   ");

    press(editor, "Enter");

    expect(props.actions.onSubmit).not.toHaveBeenCalled();
    expect(sendButton()!.disabled).toBe(true);
  });

  it("reports the draft as it is typed, so other views can mirror it", () => {
    const { editor, props, windowModel } = mount();
    typeInto(editor, "draft text");

    expect(props.actions.onTyping).toHaveBeenLastCalledWith("draft text");
    expect(windowModel.get("composer").text).toBe("draft text");
  });
});

describe("while a turn is running", () => {
  it("shows Stop instead of Send, and Stop interrupts", () => {
    const { container, props, sendButton } = mount({ runPhase: "streaming" });

    expect(sendButton()).toBeNull();
    const stop = container.querySelector(".send-btn.stop") as HTMLButtonElement;
    expect(stop).not.toBeNull();
    act(() => stop.click());

    expect(props.actions.onStop).toHaveBeenCalledOnce();
    expect(props.actions.onSubmit).not.toHaveBeenCalled();
  });

  it("switches back to Send when the turn ends", () => {
    const { container, rerender, props, sendButton } = mount({ runPhase: "streaming" });
    rerender(<Composer {...props} runPhase="idle" />);

    expect(container.querySelector(".send-btn.stop")).toBeNull();
    expect(sendButton()).not.toBeNull();
  });

  it("shows Stop instead of Send while the run waits on an approval, and Stop calls onStop", () => {
    const { container, props, sendButton } = mount({ runPhase: "awaiting_approval" });

    expect(sendButton()).toBeNull();
    const stop = container.querySelector(".send-btn.stop") as HTMLButtonElement;
    expect(stop).not.toBeNull();
    expect(stop.title).toBe("Stop (Esc)");
    act(() => stop.click());

    expect(props.actions.onStop).toHaveBeenCalledOnce();
    expect(props.actions.onSubmit).not.toHaveBeenCalled();
  });

  it("keeps Send while the backend finalizes", () => {
    const { container, sendButton } = mount({ runPhase: "finalizing" });

    expect(container.querySelector(".send-btn.stop")).toBeNull();
    expect(sendButton()).not.toBeNull();
  });

  it("Enter still sends while the model is replying", () => {
    const { editor, props } = mount({ runPhase: "streaming" });
    typeInto(editor, "and also this");

    press(editor, "Enter");

    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("and also this");
  });
});

// Session 6fa3e09e: a run resumed after its approval went on for minutes
// while this view had settled — no Stop anywhere. Whenever the backend
// says the session has a run going, Stop is there, whatever the phase.
describe("while the session has any run going", () => {
  const PHASES = [
    "idle",
    "starting",
    "streaming",
    "finalizing",
    "awaiting_approval",
    "cancelled",
    "errored",
    "done",
  ] as const;

  it.each(PHASES)("shows Stop in phase %s when the backend says a run goes on", (runPhase) => {
    const { container, props, sendButton } = mount({ runPhase, sessionActive: true });

    expect(sendButton()).toBeNull();
    const stop = container.querySelector(".send-btn.stop") as HTMLButtonElement;
    expect(stop).not.toBeNull();
    act(() => stop.click());
    expect(props.actions.onStop).toHaveBeenCalledOnce();
  });

  it.each(["starting", "streaming", "awaiting_approval"] as const)(
    "shows Stop in phase %s on this view's word alone",
    (runPhase) => {
      const { container } = mount({ runPhase, sessionActive: false });
      expect(container.querySelector(".send-btn.stop")).not.toBeNull();
    },
  );

  it.each(["idle", "finalizing", "cancelled", "errored", "done"] as const)(
    "shows Send in phase %s when nothing runs",
    (runPhase) => {
      const { container, sendButton } = mount({ runPhase, sessionActive: false });
      expect(container.querySelector(".send-btn.stop")).toBeNull();
      expect(sendButton()).not.toBeNull();
    },
  );

  it("draws Stop with the button kit: the primary button, named and titled", () => {
    const { container } = mount({ runPhase: "done", sessionActive: true });
    const stop = container.querySelector(".send-btn.stop") as HTMLButtonElement;

    expect(stop.classList).toContain("button");
    expect(stop.classList).toContain("button--primary");
    expect(stop.getAttribute("aria-label")).toBe("Stop");
    expect(stop.title).toBe("Stop (Esc)");
    expect(stop.type).toBe("button");
  });

  it("goes back to Send once the backend says the run is over", () => {
    const { container, rerender, props, sendButton } = mount({
      runPhase: "done",
      sessionActive: true,
    });
    rerender(<Composer {...props} sessionActive={false} />);

    expect(container.querySelector(".send-btn.stop")).toBeNull();
    expect(sendButton()).not.toBeNull();
  });
});

describe("disabled states", () => {
  it("without a backend the editor is not editable and nothing can be sent", () => {
    const { editor, sendButton } = mount({ connected: false });

    expect(editor.getAttribute("contenteditable")).toBe("false");
    expect(editor.getAttribute("data-placeholder")).toBe("Connecting to backend…");
    expect(sendButton()!.disabled).toBe(true);
  });

  it("while the cloud reconnects the editor takes typing, and Enter keeps the draft for later", () => {
    const { editor, props, sendButton, windowModel } = mount({ connected: false, editable: true });

    expect(editor.getAttribute("contenteditable")).toBe("true");
    typeInto(editor, "keep this");
    expect(press(editor, "Enter")).toBe(false);
    expect(props.actions.onSubmit).not.toHaveBeenCalled();
    expect(windowModel.get("composer")).toMatchObject({ text: "keep this" });
    expect(sendButton()!.disabled).toBe(true);
  });

  it("with a backend, Send waits for text", () => {
    const { editor, sendButton } = mount();

    expect(editor.getAttribute("contenteditable")).toBe("true");
    expect(editor.getAttribute("data-placeholder")).toBe(
      "Message igni — / commands, @ files, $ shell",
    );
    expect(sendButton()!.disabled).toBe(true);
  });

  it("names the product a group rebranded it to", () => {
    const { editor } = mount({ brandName: "Acme AI" });

    expect(editor.getAttribute("data-placeholder")).toContain("Message Acme AI");
  });
});

describe("@ file completion", () => {
  function withFiles(matches: string[], total = matches.length) {
    const stub = stubClient();
    stub.completeFiles.mockImplementation(async (_q, limit = 200) => ({
      matches: matches.slice(0, limit),
      total,
    }));
    return stub;
  }

  it("asks the backend for files matching the token under the caret", async () => {
    const stub = withFiles(["src/app.ts", "src/api.ts"]);
    const { editor, container } = mount({}, stub);

    typeInto(editor, "look at @src/a");
    await flush();

    expect(stub.completeFiles).toHaveBeenLastCalledWith("src/a", 200);
    const items = Array.from(container.querySelectorAll(".popup-item .cmd")).map((e) => e.textContent);
    expect(items).toEqual(["src/app.ts", "src/api.ts"]);
  });

  it("the highlighted row stays in view and is the editor's active descendant", async () => {
    // Focus stays in the editor while the arrows move the highlight, so
    // the menu must scroll to it and the editor must name it: past the
    // eighth row the highlight went below the menu's visible area, and
    // a screen reader heard nothing of the selection (R683).
    const scrolled: Element[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const files = Array.from({ length: 12 }, (_, i) => `src/f${i}.ts`);
      const { editor, container } = mount({}, withFiles(files));
      typeInto(editor, "look at @src/f");
      await flush();

      const list = container.querySelector('[role="listbox"]')!;
      expect(list).not.toBeNull();
      expect(editor.getAttribute("aria-controls")).toBe(list.id);

      for (let i = 0; i < 9; i++) press(editor, "ArrowDown");
      await nextFrame();

      const active = container.querySelector(".popup-item.active")!;
      expect(active.querySelector(".cmd")!.textContent).toBe("src/f9.ts");
      expect(active.getAttribute("role")).toBe("option");
      expect(active.getAttribute("aria-selected")).toBe("true");
      expect(editor.getAttribute("aria-activedescendant")).toBe(active.id);
      expect(scrolled.at(-1)).toBe(active);
    } finally {
      proto.scrollIntoView = original;
    }
  });

  it("an @ inside a word is not a mention", async () => {
    const stub = withFiles(["x.ts"]);
    const { editor, container } = mount({}, stub);

    typeInto(editor, "mail me@host");
    await flush();

    expect(stub.completeFiles).not.toHaveBeenCalled();
    expect(container.querySelector(".popup-menu")).toBeNull();
  });

  it("arrows move the selection and Enter inserts the file as a pill instead of sending", async () => {
    const stub = withFiles(["src/app.ts", "src/api.ts"]);
    const { editor, container, props, windowModel } = mount({}, stub);
    typeInto(editor, "look at @src/a");
    await flush();

    press(editor, "ArrowDown");
    expect(container.querySelector(".popup-item.active .cmd")!.textContent).toBe("src/api.ts");
    press(editor, "Enter");
    await nextFrame();

    expect(props.actions.onSubmit).not.toHaveBeenCalled();
    expect(windowModel.get("composer").text).toBe("look at @src/api.ts ");
    expect(container.querySelector(".popup-menu")).toBeNull();
    expect(editor.querySelector("[data-pill-path]")!.getAttribute("data-pill-path")).toBe("src/api.ts");

    press(editor, "Enter");
    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("look at @src/api.ts");
  });

  it("clicking an entry inserts it", async () => {
    const stub = withFiles(["README.md"]);
    const { editor, container, windowModel } = mount({}, stub);
    typeInto(editor, "@READ");
    await flush();

    act(() => {
      fireEvent.mouseDown(container.querySelector(".popup-item")!);
    });

    expect(windowModel.get("composer").text).toBe("@README.md ");
  });

  it("says how many more there are and loads the next page on scroll", async () => {
    const all = Array.from({ length: 450 }, (_, i) => `f${i}.ts`);
    const stub = withFiles(all, 450);
    const { editor, container } = mount({}, stub);
    typeInto(editor, "@f");
    await flush();

    expect(container.querySelectorAll(".popup-item")).toHaveLength(200);
    expect(container.querySelector(".popup-footer")!.textContent).toContain("Showing 200 of 450");

    const popup = container.querySelector(".popup-menu") as HTMLElement;
    // jsdom lays nothing out, so every size is 0: "near the bottom".
    fireEvent.scroll(popup);
    await flush();

    expect(stub.completeFiles).toHaveBeenLastCalledWith("f", 400);
    expect(container.querySelectorAll(".popup-item")).toHaveLength(400);
  });

  it("Escape closes the menu without leaving chat mode", async () => {
    const stub = withFiles(["a.ts"]);
    const { editor, container, windowModel } = mount({}, stub);
    typeInto(editor, "@a");
    await flush();
    expect(container.querySelector(".popup-menu")).not.toBeNull();

    const notPrevented = press(editor, "Escape");

    expect(notPrevented).toBe(false);
    expect(container.querySelector(".popup-menu")).toBeNull();
    expect(windowModel.get("composer")).toMatchObject({ text: "@a", mode: "chat" });
  });

  // The race behind the flaky Web E2E "accepting an entry inserts a pill"
  // (live-composer.spec.ts): each keystroke of "@calc" asks the backend,
  // "@cal" already lists calc.py, and Enter accepts it while the "@calc"
  // lookup is still in flight. Accepting closed the menu but left that
  // lookup current, so its answer reopened the picker over the pill — and
  // an open picker swallows the next Enter, so the message is never sent.
  describe("a lookup still in flight when the menu closes does not reopen it", () => {
    /** Answers "cal" at once; holds "calc" until `release()` is called. */
    function withSlowLastLookup() {
      const stub = stubClient();
      let release: () => void = () => {};
      stub.completeFiles.mockImplementation(async (q) => {
        if (q === "calc") await new Promise<void>((r) => (release = r));
        return { matches: ["calc.py"], total: 1 };
      });
      return { stub, release: () => release() };
    }

    it("after Enter accepts an entry", async () => {
      const { stub, release } = withSlowLastLookup();
      const { editor, container, windowModel } = mount({}, stub);
      typeInto(editor, "@cal");
      await flush();
      typeInto(editor, "@calc"); // its lookup is now pending
      await flush();
      expect(container.querySelector(".popup-item .cmd")!.textContent).toBe("calc.py");

      press(editor, "Enter");
      await nextFrame();
      expect(container.querySelector(".popup-menu")).toBeNull();

      release();
      await flush();

      expect(container.querySelector(".popup-menu")).toBeNull();
      expect(windowModel.get("composer").text).toBe("@calc.py ");
    });

    it("after Escape closes the menu", async () => {
      const { stub, release } = withSlowLastLookup();
      const { editor, container } = mount({}, stub);
      typeInto(editor, "@cal");
      await flush();
      typeInto(editor, "@calc");
      await flush();

      press(editor, "Escape");
      release();
      await flush();

      expect(container.querySelector(".popup-menu")).toBeNull();
    });

    it("after the token stops being a mention", async () => {
      const { stub, release } = withSlowLastLookup();
      const { editor, container } = mount({}, stub);
      typeInto(editor, "@calc");
      await flush();

      typeInto(editor, "@calc "); // a space ends the token; no lookup
      release();
      await flush();

      expect(container.querySelector(".popup-menu")).toBeNull();
    });
  });

  it("a failed lookup closes the menu rather than leaving a stale one", async () => {
    const stub = withFiles(["a.ts"]);
    const { editor, container } = mount({}, stub);
    typeInto(editor, "@a");
    await flush();
    stub.completeFiles.mockRejectedValueOnce(new Error("index not ready"));

    typeInto(editor, "@ab");
    await flush();

    expect(container.querySelector(".popup-menu")).toBeNull();
  });
});

describe("$ shell mode", () => {
  it("typing $ consumes it into a badge and sends the body as a shell command", () => {
    const { editor, container, props, windowModel } = mount();

    typeInto(editor, "$");
    expect(windowModel.get("composer")).toMatchObject({ text: "", mode: "shell" });
    expect(container.querySelector(".mode-badge")!.textContent).toBe("$ shell");
    expect(editor.textContent).toBe("");
    expect(editor.className).toContain("mode-shell");
    expect(editor.getAttribute("data-placeholder")).toContain("Shell command");

    typeInto(editor, "ls -la");
    expect(props.actions.onTyping).toHaveBeenLastCalledWith("$ ls -la");
    press(editor, "Enter");

    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("$ ls -la");
    expect(windowModel.get("composer").mode).toBe("chat");
    expect(container.querySelector(".mode-badge")).toBeNull();
  });

  it("Backspace on the last character leaves shell mode in one press", () => {
    const { editor, container, windowModel } = mount();
    typeInto(editor, "$");
    typeInto(editor, "l");

    const notPrevented = press(editor, "Backspace");

    expect(notPrevented).toBe(false);
    expect(windowModel.get("composer")).toMatchObject({ text: "", mode: "chat" });
    expect(container.querySelector(".mode-badge")).toBeNull();
  });

  it("Backspace with more text deletes normally and stays in shell mode", () => {
    const { editor, windowModel } = mount();
    typeInto(editor, "$");
    typeInto(editor, "ls");

    const notPrevented = press(editor, "Backspace");

    expect(notPrevented).toBe(true);
    expect(windowModel.get("composer").mode).toBe("shell");
  });

  it("Escape abandons the shell command", () => {
    const { editor, windowModel, props } = mount();
    typeInto(editor, "$");
    typeInto(editor, "rm -rf build");

    press(editor, "Escape");

    expect(windowModel.get("composer")).toMatchObject({ text: "", mode: "chat" });
    expect(props.actions.onSubmit).not.toHaveBeenCalled();
  });

  it("Escape in plain chat with no menu is left for the app (cancel run)", () => {
    const { editor } = mount();
    typeInto(editor, "hi");

    expect(press(editor, "Escape")).toBe(true);
  });
});

describe("/ command mode", () => {
  const backend: SlashCommand[] = [
    { name: "/help", description: "backend help" },
    { name: "/plugin", description: "backend plugin" },
    { name: "/plugins", description: "backend plugins" },
    { name: "/review", description: "Review a PR" },
  ];

  it("typing / opens the command menu from the backend's list, with the GUI's wording", () => {
    const { editor, container, windowModel } = mount({ catalog: { backendCommands: backend } });

    typeInto(editor, "/");

    expect(windowModel.get("composer").mode).toBe("command");
    expect(container.querySelector(".mode-badge.command")!.textContent).toBe("/ command");
    const rows = Array.from(container.querySelectorAll(".popup-item")).map((r) => [
      r.querySelector(".cmd")!.textContent,
      r.querySelector(".desc")?.textContent,
    ]);
    expect(rows).toContainEqual(["/help", "Show available commands"]);
    expect(rows).toContainEqual(["/review", "Review a PR"]);
    // Client-only intercept still offered; a hardcoded name the backend
    // does not know is not.
    expect(rows.map((r) => r[0])).toContain("/workflows");
    expect(rows.map((r) => r[0])).not.toContain("/bug");
  });

  it("Enter on a fully typed command runs it in one press", () => {
    const { editor, props } = mount({ catalog: { backendCommands: backend } });
    typeInto(editor, "/");
    typeInto(editor, "plugin");

    press(editor, "Enter");

    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("/plugin");
  });

  it("Tab completes the highlighted command without sending", () => {
    const { editor, props, windowModel } = mount({ catalog: { backendCommands: backend } });
    typeInto(editor, "/");
    typeInto(editor, "rev");

    press(editor, "Tab");

    expect(props.actions.onSubmit).not.toHaveBeenCalled();
    expect(windowModel.get("composer")).toMatchObject({ text: "review ", mode: "command" });
  });

  it("skills are offered beside the commands", () => {
    const { editor, container } = mount({
      catalog: { skills: [{ name: "/deploy-docs", description: "Publish the docs" }] },
    });
    typeInto(editor, "/");
    typeInto(editor, "depl");

    const rows = Array.from(container.querySelectorAll(".popup-item .cmd")).map((e) => e.textContent);
    expect(rows).toEqual(["/deploy-docs"]);
  });

  it("a query that matches nothing closes the menu", () => {
    const { editor, container } = mount({ catalog: { backendCommands: backend } });
    typeInto(editor, "/");
    typeInto(editor, "zzz");

    expect(container.querySelector(".popup-menu")).toBeNull();
  });
});

describe("input history", () => {
  it("ArrowUp recalls earlier messages, in their mode, and ArrowDown returns to the draft", () => {
    const { editor, windowModel } = mount();
    typeInto(editor, "first");
    press(editor, "Enter");
    typeInto(editor, "$");
    typeInto(editor, "make test");
    press(editor, "Enter");

    typeInto(editor, "half-written");
    press(editor, "ArrowUp");
    expect(windowModel.get("composer")).toMatchObject({ text: "make test", mode: "shell" });
    press(editor, "ArrowUp");
    expect(windowModel.get("composer")).toMatchObject({ text: "first", mode: "chat" });
    press(editor, "ArrowDown");
    expect(windowModel.get("composer")).toMatchObject({ text: "make test", mode: "shell" });
    press(editor, "ArrowDown");
    expect(windowModel.get("composer")).toMatchObject({ text: "half-written", mode: "chat" });
  });

  it("sending the same message twice keeps one history entry", () => {
    const { editor, windowModel } = mount();
    for (const t of ["again", "again"]) {
      typeInto(editor, t);
      press(editor, "Enter");
    }

    press(editor, "ArrowUp");
    press(editor, "ArrowUp");

    expect(windowModel.get("composer").text).toBe("again");
  });
});

describe("pasting code", () => {
  const SNIPPET = "def hello():\n    print('hi')\n    return 42\n";

  function paste(editor: HTMLElement, text: string, files: File[] = []) {
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.paste(editor, {
        clipboardData: { getData: () => text, files },
      });
    });
    return notPrevented;
  }

  it("a snippet found in the repo becomes a code pill, and is sent as a code-paste block", async () => {
    const stub = stubClient({
      search_code: () => ({
        matches: [
          { path: "src/hello.py", line: 9, end_line: 11, preview: "def hello():" },
          { path: "src/hello.py", line: 12, preview: "" },
          { path: "tests/test_hello.py", line: 3, preview: "" },
        ],
      }),
    });
    const { editor, props, windowModel } = mount({}, stub);
    typeInto(editor, "why does");

    const notPrevented = paste(editor, SNIPPET);
    await flush();
    await nextFrame();

    expect(notPrevented).toBe(false);
    expect(stub.rpc).toHaveBeenCalledWith("search_code", { query: SNIPPET });
    expect(windowModel.get("composer").text).toMatch(/@code:c\S+/);
    expect(windowModel.get("composer").text).not.toContain("print('hi')");
    const pill = editor.querySelector("[data-pill-code]") as HTMLElement;
    expect(pill.getAttribute("data-pill-label")).toBe("hello.py 9-12 +1");

    press(editor, "Enter");

    const sent = (props.actions.onSubmit as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(sent).toContain(`[code-paste src/hello.py:9 lines=9-12]\n${SNIPPET}\n[/code-paste]`);
  });

  it("a snippet the repo does not contain stays as plain text", async () => {
    const stub = stubClient({ search_code: () => ({ matches: [] }) });
    const { editor, props, windowModel } = mount({}, stub);

    paste(editor, SNIPPET);
    await flush();

    expect(windowModel.get("composer").text).toBe(SNIPPET);
    expect(editor.querySelector("[data-pill-code]")).toBeNull();
    press(editor, "Enter");
    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith(SNIPPET.trim());
  });

  it("a short or single-line paste is left to the browser and searches nothing", () => {
    const stub = stubClient();
    const { editor } = mount({}, stub);

    expect(paste(editor, "just a word")).toBe(true);
    expect(stub.rpc).not.toHaveBeenCalledWith("search_code", expect.anything());
  });

  it("a failed search keeps the pasted text", async () => {
    const stub = stubClient({
      search_code: () => {
        throw new Error("rg missing");
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { editor, windowModel } = mount({}, stub);

    paste(editor, SNIPPET);
    await flush();

    expect(windowModel.get("composer").text).toBe(SNIPPET);
    warn.mockRestore();
  });

  it("pasting a file uploads it and references it as @path", async () => {
    const stub = stubClient({
      upload_attachment: (p) => ({ path: `.igni/attachments/s1/${p.filename}`, size: 3 }),
    });
    const { editor, windowModel } = mount({}, stub);
    typeInto(editor, "see");

    paste(editor, "", [new File(["abc"], "notes.txt")]);
    await waitFor(() =>
      expect(windowModel.get("composer").text).toBe("see @.igni/attachments/s1/notes.txt "),
    );

    expect(stub.rpc).toHaveBeenCalledWith("upload_attachment", {
      filename: "notes.txt",
      content_base64: btoa("abc"),
    });
  });
});

describe("attachments", () => {
  it("a dropped file is uploaded; the message waits for it", async () => {
    let finish: (v: unknown) => void = () => {};
    const stub = stubClient({
      upload_attachment: () => new Promise((r) => (finish = r)),
    });
    const { editor, container, props, windowModel, sendButton } = mount({}, stub);
    typeInto(editor, "with file");
    expect(sendButton()!.disabled).toBe(false);

    act(() => {
      fireEvent.drop(container.querySelector(".composer-zone")!, {
        dataTransfer: { files: [new File(["x"], "a.png")], types: ["Files"] },
      });
    });
    await waitFor(() => expect(container.querySelector(".composer-chip-attach.uploading")).not.toBeNull());
    expect(container.querySelector(".composer-chip-name")!.textContent).toBe("a.png");

    // Send and Enter go by the same gate: neither works mid-upload.
    expect(sendButton()!.disabled).toBe(true);
    press(editor, "Enter");
    expect(props.actions.onSubmit).not.toHaveBeenCalled();

    await act(async () => finish({ path: "att/a.png", size: 1 }));
    await waitFor(() => expect(container.querySelector(".composer-chip-attach")).toBeNull());
    expect(windowModel.get("composer").text).toBe("with file @att/a.png ");
    expect(sendButton()!.disabled).toBe(false);
  });

  it("dragging files over the composer highlights it", () => {
    const { container } = mount();
    const zone = container.querySelector(".composer-zone")!;

    act(() => {
      fireEvent.dragOver(zone, { dataTransfer: { types: ["Files"], dropEffect: "none" } });
    });
    expect(zone.className).toContain("drag-hot");

    act(() => {
      fireEvent.dragLeave(zone);
    });
    expect(zone.className).not.toContain("drag-hot");
  });

  it("a file over 5 MB is refused without an upload", async () => {
    const stub = stubClient();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = mount({}, stub);
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });

    act(() => {
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [big] } });
    });
    await waitFor(() => expect(container.querySelector(".composer-chip-attach")).toBeNull());

    expect(stub.rpc).not.toHaveBeenCalledWith("upload_attachment", expect.anything());
    warn.mockRestore();
  });

  it("the + button opens the file picker", () => {
    const { container } = mount();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => {});

    act(() => (container.querySelector(".attach-btn") as HTMLButtonElement).click());

    expect(click).toHaveBeenCalledOnce();
  });
});

describe("attachments on the cloud side", () => {
  // The window's backend is the VM's: a file the person hands over is
  // copied into the cloud workspace, and one already there is attached
  // through the mention menu by its path.
  const onCloud = () => window.history.replaceState(null, "", "/?side=cloud&backend=cloud-0123456789ab");
  afterEach(() => window.history.replaceState(null, "", "/"));

  const uploaded = (stub: Stub) =>
    stub.rpc.mock.calls.filter(
      ([m, p]) => m === "window_model" && (p as { op?: string }).op === "toast",
    ).map(([, p]) => (p as { value: unknown }).value);

  function cloudStub() {
    return stubClient({
      upload_attachment: (p) => ({ path: `/home/igni/.igni/attachments/s1/${p.filename}`, size: 3 }),
    });
  }

  it("a dropped file is uploaded into the cloud workspace, said on its chip and in a toast", async () => {
    onCloud();
    let finish: (v: unknown) => void = () => {};
    const stub = stubClient({ upload_attachment: () => new Promise((r) => (finish = r)) });
    const { container, windowModel } = mount({}, stub);
    act(() => {
      fireEvent.drop(container.querySelector(".composer-zone")!, {
        dataTransfer: { files: [new File(["x"], "plan.pdf")], types: ["Files"] },
      });
    });
    await waitFor(() => expect(container.querySelector(".composer-chip-attach.uploading")).not.toBeNull());
    expect(container.querySelector(".composer-chip-attach")!.getAttribute("title")).toBe(
      "plan.pdf (uploading to your cloud workspace…)",
    );
    await act(async () => finish({ path: "/home/igni/.igni/attachments/s1/plan.pdf", size: 1 }));
    await waitFor(() => expect(windowModel.get("composer").text).toBe("@/home/igni/.igni/attachments/s1/plan.pdf "));
    await waitFor(() =>
      expect(uploaded(stub)).toEqual([{ text: "Uploaded to your cloud workspace", kind: "success", body: "plan.pdf" }]),
    );
  });

  it("a pasted file is uploaded the same way; pasted text stays text", async () => {
    onCloud();
    const stub = cloudStub();
    const { editor, windowModel } = mount({}, stub);
    act(() => {
      fireEvent.paste(editor, { clipboardData: { getData: () => "", files: [new File(["abc"], "shot.png")] } });
    });
    await waitFor(() => expect(windowModel.get("composer").text).toBe("@/home/igni/.igni/attachments/s1/shot.png "));
    expect(stub.rpc).toHaveBeenCalledWith("upload_attachment", { filename: "shot.png", content_base64: btoa("abc") });
    await waitFor(() => expect(uploaded(stub)).toHaveLength(1));

    let notPrevented = false;
    act(() => {
      notPrevented = fireEvent.paste(editor, { clipboardData: { getData: () => "just a word", files: [] } });
    });
    expect(notPrevented).toBe(true);
  });

  it("+ offers an upload from this computer and a file from the workspace", async () => {
    onCloud();
    const stub = cloudStub();
    stub.completeFiles.mockImplementation(async () => ({ matches: ["src/app.ts", "README.md"], total: 2 }));
    const { container, editor, props } = mount({}, stub);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => {});

    act(() => (container.querySelector(".attach-btn") as HTMLButtonElement).click());
    expect(click).not.toHaveBeenCalled();
    const items = () => Array.from(container.querySelectorAll('[role="menuitem"]')) as HTMLButtonElement[];
    expect(items().map((i) => i.textContent)).toEqual(["Upload from this computer…", "Attach from your workspace…"]);
    act(() => items()[0].click());
    expect(click).toHaveBeenCalledOnce();
    expect(items()).toEqual([]);

    typeInto(editor, "review");
    act(() => (container.querySelector(".attach-btn") as HTMLButtonElement).click());
    act(() => items()[1].click());
    await flush();
    expect(stub.completeFiles).toHaveBeenLastCalledWith("", 200);
    const entries = Array.from(container.querySelectorAll(".popup-item")).filter((e) => e.textContent?.includes("src/app.ts"));
    expect(entries).toHaveLength(1);
    act(() => fireEvent.mouseDown(entries[0]));
    act(() => (entries[0] as HTMLElement).click());
    await flush();
    press(editor, "Enter");
    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("review @src/app.ts");
    expect(stub.rpc).not.toHaveBeenCalledWith("upload_attachment", expect.anything());
  });

  it("on This computer + opens the picker at once and an upload shows no cloud toast", async () => {
    const stub = cloudStub();
    const { container, editor } = mount({}, stub);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => {});
    act(() => (container.querySelector(".attach-btn") as HTMLButtonElement).click());
    expect(click).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="menuitem"]')).toBeNull();
    act(() => {
      fireEvent.paste(editor, { clipboardData: { getData: () => "", files: [new File(["abc"], "a.txt")] } });
    });
    await waitFor(() => expect(stub.rpc).toHaveBeenCalledWith("upload_attachment", expect.anything()));
    await flush();
    expect(uploaded(stub)).toEqual([]);
  });
});

describe("the bar's menus", () => {
  it("the / button lists tools and runs the one picked", () => {
    const { container, props } = mount();

    act(() => (container.querySelector(".slash-btn") as HTMLButtonElement).click());
    const items = Array.from(container.querySelectorAll(".popup-item"));
    expect(items.map((i) => i.querySelector(".cmd")!.textContent)).toEqual(["Compact", "Sessions"]);
    act(() => (items[1] as HTMLElement).click());

    expect(props.actions.onTool).toHaveBeenCalledExactlyOnceWith("/sessions");
    expect(container.querySelector(".popup-menu")).toBeNull();
  });

  it("the model chip lists the registry, marks the current model, and picks one", async () => {
    const stub = stubClient({
      get_model_registry: () => ({ registry: { "zeta-7b": {}, "alpha-27b": {} }, default: "zeta-7b" }),
    });
    const { container, props } = mount({ model: "zeta-7b" }, stub);

    act(() => (container.querySelector(".composer-model") as HTMLButtonElement).click());
    await flush();

    const rows = Array.from(container.querySelectorAll(".model-menu .popup-item"));
    expect(rows.map((r) => r.querySelector(".cmd")!.textContent)).toEqual(["alpha-27b", "zeta-7b"]);
    expect(rows[1].className).toContain("active");
    act(() => (rows[0] as HTMLElement).click());

    expect(props.actions.onPickModel).toHaveBeenCalledExactlyOnceWith("alpha-27b");
    expect(container.querySelector(".model-menu")).toBeNull();
  });

  it("the /model command opens the same picker, and Escape closes it", async () => {
    const stub = stubClient({
      get_model_registry: () => ({ registry: { m1: {} }, default: "m1" }),
    });
    const { container } = mount({ modelMenuSignal: { n: 1 } }, stub);
    await flush();
    expect(container.querySelector(".model-menu")).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(container.querySelector(".model-menu")).toBeNull();
  });

  it("no model chip without a model; an unavailable registry opens nothing", async () => {
    const stub = stubClient({
      get_model_registry: () => {
        throw new Error("offline");
      },
    });
    const bare = mount({}, stub);
    expect(bare.container.querySelector(".composer-model")).toBeNull();
    bare.unmount();

    const { container } = mount({ model: "m" }, stub);
    act(() => (container.querySelector(".composer-model") as HTMLButtonElement).click());
    await flush();
    expect(container.querySelector(".model-menu")).toBeNull();
  });

});

describe("one popup at a time", () => {
  function withFile() {
    const stub = stubClient({
      get_model_registry: () => ({ registry: { m1: {} }, default: "m1" }),
    });
    stub.completeFiles.mockImplementation(async () => ({ matches: ["a.ts"], total: 1 }));
    return stub;
  }

  it("opening the tools closes an open @ menu", async () => {
    const { editor, container } = mount({}, withFile());
    typeInto(editor, "@a");
    await flush();
    expect(container.querySelector(".popup-item .cmd")!.textContent).toBe("a.ts");

    act(() => (container.querySelector(".slash-btn") as HTMLButtonElement).click());

    const items = Array.from(container.querySelectorAll(".popup-item .cmd")).map((e) => e.textContent);
    expect(items).toEqual(["Compact", "Sessions"]);
  });


  it("the /model command replaces an open @ menu", async () => {
    const stub = withFile();
    const { editor, container, rerender, props } = mount({ model: "m1" }, stub);
    typeInto(editor, "@a");
    await flush();

    rerender(<Composer {...props} modelMenuSignal={{ n: 1 }} />);
    await flush();

    expect(container.querySelector(".model-menu")).not.toBeNull();
    expect(container.querySelectorAll(".popup-menu")).toHaveLength(1);
  });

  it("arrows in the editor do not move through the tools list", () => {
    const { editor, container } = mount();
    act(() => (container.querySelector(".slash-btn") as HTMLButtonElement).click());

    press(editor, "ArrowDown");

    expect(container.querySelector(".popup-item.active")).toBeNull();
  });
});

describe("embedding", () => {
  it("renders the approval form inside the composer box", () => {
    const { container } = mount({ hitlSlot: <div data-testid="hitl">Approve?</div> });

    expect(container.querySelector(".composer .composer-hitl [data-testid=hitl]")).not.toBeNull();
  });

  it("hands the app a handle that focuses the editor, and takes it back on unmount", async () => {
    const ref = createRef<ComposerHandle>();
    const { editor, unmount } = mount({ ref });
    expect(ref.current).not.toBeNull();

    act(() => ref.current!.focusAtEnd());
    await nextFrame();
    expect(document.activeElement).toBe(editor);

    unmount();
    expect(ref.current).toBeNull();
  });

  it("shows a draft another view put in the model", () => {
    const { editor, windowModel } = mount();

    act(() => windowModel.write("composer", { text: "from an extension", mode: "chat", attachments: [] }));

    expect(editor.textContent).toBe("from an extension");
  });
});

describe("dictation", () => {
  afterEach(() => {
    localStorage.clear();
    delete window.__TAURI__;
  });

  /** Mount in a desktop app that can take dictation, or can't. */
  async function mountDesktop(languages = ["en-US"], current = languages[0]) {
    let channel: { onmessage: (m: unknown) => void } | null = null;
    const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>): Promise<unknown> => {
      if (cmd === "igni_speech_languages") return { languages, current };
      return cmd === "igni_speech_start" ? 1 : null;
    });
    class Channel {
      onmessage: (m: unknown) => void = () => {};
      constructor() {
        channel = this;
      }
    }
    window.__TAURI__ = { core: { invoke, Channel } };
    const view = mount();
    await flush();
    const mic = () => view.container.querySelector<HTMLButtonElement>(".mic-btn");
    const say = (event: Record<string, unknown>) => act(() => channel!.onmessage(event));
    return { ...view, invoke, mic, say };
  }

  it("shows no microphone in a browser, or where the computer has no dictation", async () => {
    const browser = mount();
    await flush();
    expect(browser.container.querySelector(".mic-btn")).toBeNull();
    cleanup();
    expect((await mountDesktop([])).mic()).toBeNull();
  });

  it("puts what is said in the draft, beside Send, and sends nothing by itself", async () => {
    const { mic, say, windowModel, props, sendButton, invoke } = await mountDesktop();
    expect(mic()!.parentElement!.nextElementSibling).toBe(sendButton());
    act(() => mic()!.click());
    say({ kind: "listening", language: "en-US" });
    say({ kind: "level", level: 0.5 });
    say({ kind: "text", text: "Run the tests." });
    await flush();
    expect(windowModel.get("composer").text).toBe("Run the tests.");
    expect(mic()!.getAttribute("aria-label")).toBe("Stop dictating");
    expect(mic()!.querySelector<HTMLElement>(".mic-wave")!.style.getPropertyValue("--level")).toBe("0.50");

    act(() => mic()!.click());
    await flush();
    expect(invoke).toHaveBeenCalledWith("igni_speech_stop", { id: 1 });
    say({ kind: "ended" });
    expect(mic()!.getAttribute("aria-pressed")).toBe("false");
    expect(props.actions.onSubmit).not.toHaveBeenCalled();
  });

  it("Send while listening sends the words and turns the microphone off", async () => {
    const { mic, say, windowModel, props, sendButton, invoke } = await mountDesktop();
    act(() => mic()!.click());
    say({ kind: "text", text: "Run the tests." });
    act(() => sendButton()!.click());
    await flush();
    expect(props.actions.onSubmit).toHaveBeenCalledExactlyOnceWith("Run the tests.");
    expect(invoke).toHaveBeenCalledWith("igni_speech_cancel", { id: 1 });
    say({ kind: "text", text: "Run the tests. Please." });
    expect(windowModel.get("composer").text).toBe("");
  });

  it("is off at the second tap, and a third starts again without the last words", async () => {
    const { mic, say, windowModel, invoke } = await mountDesktop();
    act(() => mic()!.click());
    say({ kind: "listening", language: "en-US" });
    say({ kind: "text", text: "Run the tests." });
    act(() => mic()!.click());
    expect(mic()!.getAttribute("aria-label")).toBe("Dictate");
    expect(mic()!.getAttribute("aria-pressed")).toBe("false");

    act(() => mic()!.click());
    await flush();
    expect(invoke).toHaveBeenCalledWith("igni_speech_cancel", { id: 1 });
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "igni_speech_start")).toHaveLength(2);
    expect(mic()!.getAttribute("aria-label")).toBe("Stop dictating");
    expect(windowModel.get("composer").text).toBe("Run the tests.");
  });

  it("Escape stops the listening and does not reach the run", async () => {
    const { mic, say, editor, invoke } = await mountDesktop();
    const app = vi.fn();
    window.addEventListener("keydown", app);
    act(() => mic()!.click());
    say({ kind: "listening", language: "en-US" });
    press(editor, "Escape");
    await flush();
    expect(invoke).toHaveBeenCalledWith("igni_speech_stop", { id: 1 });
    expect(app).not.toHaveBeenCalled();
    say({ kind: "ended" });
    press(editor, "Escape");
    expect(app).toHaveBeenCalledOnce();
    window.removeEventListener("keydown", app);
  });

  it("says what to do when the microphone is refused", async () => {
    const { mic, say, windowModel } = await mountDesktop();
    const toast = vi.spyOn(windowModel, "toast");
    act(() => mic()!.click());
    say({ kind: "failed", reason: "microphone-denied" });
    expect(toast).toHaveBeenCalledWith({
      kind: "error",
      text: "igni can't use the microphone",
      body: "Turn on Microphone for igni in System Settings › Privacy & Security.",
    });
    expect(mic()!.getAttribute("aria-pressed")).toBe("false");
  });

  /** The microphone's menu, opened with a right-click. */
  async function openMenu({ container, mic }: Pick<Awaited<ReturnType<typeof mountDesktop>>, "container" | "mic">) {
    act(() => void mic()!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await flush();
    return Array.from(container.querySelectorAll<HTMLButtonElement>(".mic-menu button"));
  }
  const started = (invoke: ReturnType<typeof vi.fn>) =>
    invoke.mock.calls.filter(([cmd]) => cmd === "igni_speech_start").map(([, args]) => args.language);

  it("with one language, has no menu and names none", async () => {
    const view = await mountDesktop();
    expect(await openMenu(view)).toEqual([]);
    act(() => view.mic()!.click());
    view.say({ kind: "listening", language: "en-US" });
    expect(view.container.querySelector(".mic-lang")).toBeNull();
  });

  it("goes by the keyboard, and says which language it listens in", async () => {
    const view = await mountDesktop(["en-US", "uk-UA"], "uk-UA");
    act(() => view.mic()!.click());
    expect(started(view.invoke)).toEqual([null]);
    view.say({ kind: "listening", language: "uk-UA" });
    expect(view.container.querySelector(".mic-lang")!.textContent).toBe("UK");
    expect(view.mic()!.getAttribute("aria-label")).toBe("Stop dictating in Ukrainian");
  });

  it("listens in the language chosen, and still does after igni opens again", async () => {
    const view = await mountDesktop(["en-US", "uk-UA"]);
    const items = await openMenu(view);
    expect(items.map((i) => i.textContent)).toEqual(["Keyboard languageEnglish", "English", "Ukrainian"]);
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    act(() => items[2].click());
    expect(view.container.querySelector(".mic-menu")).toBeNull();
    expect(started(view.invoke)).toEqual([]);
    cleanup();

    const again = await mountDesktop(["en-US", "uk-UA"]);
    act(() => again.mic()!.click());
    expect(started(again.invoke)).toEqual(["uk-UA"]);
    cleanup();

    // Its keyboard and language were taken off the computer.
    const without = await mountDesktop(["en-US"]);
    act(() => without.mic()!.click());
    expect(started(without.invoke)).toEqual([null]);
  });

  it("changed while it listens, goes on in the new language after the words so far", async () => {
    const view = await mountDesktop(["en-US", "uk-UA"]);
    act(() => view.mic()!.click());
    view.say({ kind: "listening", language: "en-US" });
    view.say({ kind: "text", text: "Run it." });
    const items = await openMenu(view);
    act(() => items[2].click());
    await flush();
    expect(view.invoke).toHaveBeenCalledWith("igni_speech_cancel", { id: 1 });
    expect(started(view.invoke)).toEqual([null, "uk-UA"]);
    view.say({ kind: "listening", language: "uk-UA" });
    view.say({ kind: "text", text: "Дякую." });
    expect(view.windowModel.get("composer").text).toBe("Run it. Дякую.");
  });

  it("Escape closes the menu, and the dictation goes on", async () => {
    const view = await mountDesktop(["en-US", "uk-UA"]);
    act(() => view.mic()!.click());
    view.say({ kind: "listening", language: "en-US" });
    const items = await openMenu(view);
    press(items[0], "Escape");
    expect(view.container.querySelector(".mic-menu")).toBeNull();
    expect(view.invoke).not.toHaveBeenCalledWith("igni_speech_stop", { id: 1 });
    expect(view.mic()!.getAttribute("aria-pressed")).toBe("true");
  });
});
