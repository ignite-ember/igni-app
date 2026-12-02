// @vitest-environment jsdom
/**
 * Each chat has its own files in the dock: the open tabs, the one shown
 * and where the tree is are the chat's workspace in the window's model.
 * Switching chat shows that chat's (none for a new one), coming back
 * shows what was left there — against a backend that keeps workspaces
 * per session as igni-core does, against one with no window model, and
 * against an older igni without the field.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

import { WindowModel, type WindowChange, type Workspace } from "../../../clientState";
import type { IgniClient } from "../../../protocol/client";
import { useFilesSession } from "./useFilesSession";

afterEach(cleanup);

const EMPTY: Workspace = { files: [], active_file: null, folder: "", terminal: null };

/** igni-core's window model, as far as sessions and workspaces go: a
 *  workspace per session, and a session write announcing the session's. */
class WorkspaceBackend {
  rev = 0;
  session = "";
  kept = new Map<string, Workspace>();
  held: WindowChange[] = [];
  /** Hold pushes until {@link deliver}, to stage what arrives when. */
  hold = false;
  model!: WindowModel;

  client(): IgniClient {
    const rpc = async (_method: string, args: Record<string, unknown> = {}) => {
      if (args.op === "hydrate") return { state: { session: this.session }, rev: this.rev, unset: [] };
      if (args.op !== "write") return { rev: this.rev };
      const token = String(args.token);
      if (args.field === "session") {
        this.session = String(args.value);
        this.push("session", this.session, token);
        this.push("workspace", this.kept.get(this.session) ?? EMPTY, token);
      } else if (args.field === "workspace") {
        this.kept.set(this.session, args.value as Workspace);
        this.push("workspace", args.value, token);
      } else {
        this.push(String(args.field), args.value, token);
      }
      return { rev: this.rev };
    };
    return { rpc, clientId: "conn-1" } as unknown as IgniClient;
  }

  deliver(): void {
    for (const change of this.held.splice(0)) this.model.applyPush(change);
  }

  private push(field: string, value: unknown, token: string): void {
    this.rev += 1;
    this.held.push({ window: "w-1", field: field as WindowChange["field"], value, rev: this.rev, token });
    if (!this.hold) queueMicrotask(() => this.deliver());
  }
}

async function windowOn(backend: WorkspaceBackend | null, session = "chat-a") {
  const client =
    backend?.client() ??
    ({
      rpc: async () => {
        throw new Error("fixture: unhandled rpc method 'window_model'");
      },
      clientId: "conn-1",
    } as unknown as IgniClient);
  const model = new WindowModel(client, "w-1", 0);
  if (backend) {
    backend.model = model;
    backend.session = session;
  }
  await model.hydrate();
  if (!backend) model.write("session", session);
  const hook = renderHook(() => useFilesSession(model));
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));
  await settle();
  const switchTo = async (next: string) => {
    act(() => model.write("session", next));
    await settle();
  };
  return { model, hook, files: () => hook.result.current, switchTo, settle };
}

describe.each([
  ["a backend that keeps a workspace per session", () => new WorkspaceBackend()],
  ["a backend with no window model", () => null],
])("each chat's files, against %s", (_name, makeBackend) => {
  it("switching chat swaps the open files, and coming back restores them", async () => {
    const { files, switchTo, settle } = await windowOn(makeBackend());
    act(() => files().open("src/app.py"));
    act(() => files().open("README.md"));
    act(() => files().setQuery("src/"));
    await settle();
    expect(files().tabs).toEqual(["src/app.py", "README.md"]);

    await switchTo("chat-b");
    expect(files().tabs).toEqual([]);
    expect(files().activePath).toBe("");
    expect(files().query).toBe("");
    act(() => files().open("docs/guide.md"));
    await settle();
    expect(files().tabs).toEqual(["docs/guide.md"]);

    await switchTo("chat-a");
    expect(files().tabs).toEqual(["src/app.py", "README.md"]);
    expect(files().activePath).toBe("README.md");
    expect(files().query).toBe("src/");

    await switchTo("chat-b");
    expect(files().tabs).toEqual(["docs/guide.md"]);
    expect(files().activePath).toBe("docs/guide.md");
  });

  it("a new chat starts with no files open", async () => {
    const { files, switchTo, settle } = await windowOn(makeBackend());
    act(() => files().open("a.py"));
    await settle();

    await switchTo("brand-new");

    expect(files().tabs).toEqual([]);
    expect(files().activePath).toBe("");
  });

  it("closing a tab shows its neighbour, and each chat keeps its own scroll offsets", async () => {
    const { files, switchTo, settle } = await windowOn(makeBackend());
    act(() => files().open("a.py"));
    act(() => files().open("b.py"));
    act(() => files().open("c.py"));
    act(() => files().setActive("b.py"));
    files().scrollMemory.set("b.py", 120);
    act(() => files().close("b.py"));
    await settle();
    expect(files().tabs).toEqual(["a.py", "c.py"]);
    expect(files().activePath).toBe("c.py");
    expect(files().scrollMemory.has("b.py")).toBe(false);
    files().scrollMemory.set("c.py", 40);

    await switchTo("chat-b");
    expect(files().scrollMemory.size).toBe(0);
    await switchTo("chat-a");
    expect(files().scrollMemory.get("c.py")).toBe(40);
  });
});

describe("the workspace and the session moving together", () => {
  it("the echo of files written before the switch does not bring them into the next chat", async () => {
    const backend = new WorkspaceBackend();
    const { files, model } = await windowOn(backend);
    backend.hold = true;
    act(() => files().open("left-behind.py"));
    act(() => model.write("session", "chat-b"));
    expect(files().tabs).toEqual([]);

    act(() => backend.deliver());

    expect(files().tabs).toEqual([]);
    expect(model.get("session")).toBe("chat-b");
    expect(backend.kept.get("chat-a")?.files).toEqual(["left-behind.py"]);
  });

  it("a workspace still in its pause is told to the model before the switch, for the chat it belongs to", async () => {
    const backend = new WorkspaceBackend();
    const model = new WindowModel(backend.client(), "w-1", 10_000);
    backend.model = model;
    backend.session = "chat-a";
    await model.hydrate();
    const hook = renderHook(() => useFilesSession(model));
    act(() => hook.result.current.setQuery("src/deep/"));

    act(() => model.write("session", "chat-b"));
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    expect(backend.kept.get("chat-a")?.folder).toBe("src/deep/");
    expect(hook.result.current.query).toBe("");
  });

  it("an older igni without the field keeps the files in the window", async () => {
    const client = {
      rpc: async (_m: string, args: Record<string, unknown> = {}) => {
        if (args.op === "hydrate") return { state: { session: "chat-a" }, rev: 0, unset: [] };
        if (args.field === "workspace") throw new Error("window_model: a window's model has no field 'workspace'");
        return { rev: 1 };
      },
      clientId: "conn-1",
    } as unknown as IgniClient;
    const model = new WindowModel(client, "w-1", 0);
    await model.hydrate();
    const hook = renderHook(() => useFilesSession(model));

    act(() => hook.result.current.open("kept.py"));
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    expect(hook.result.current.tabs).toEqual(["kept.py"]);
  });
});
