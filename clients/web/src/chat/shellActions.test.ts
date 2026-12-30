// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import type { FolderPick } from "./projectFolderPicker";
import { ShellActions } from "./shellActions";

const mobile = vi.hoisted(() => ({ app: false }));
vi.mock("../mobile", async (actual) => ({
  ...(await actual<typeof import("../mobile")>()),
  isMobileApp: () => mobile.app,
}));

function setup(pick: FolderPick = { kind: "cancelled" }) {
  const deps = {
    client: {} as never,
    windowModel: { get: vi.fn(() => "/current"), openPanel: vi.fn() },
    view: { info: vi.fn(), error: vi.fn() },
    controller: {
      commands: { run: vi.fn(async () => {}) },
      sessions: { attachFolder: vi.fn(async () => {}), pick: vi.fn(async () => {}) },
      submitter: { submit: vi.fn(async () => {}) },
      streamer: { sendLoopIteration: vi.fn(async () => {}) },
    },
    folderPicker: { pick: vi.fn(async () => pick) },
    navigator: { closePages: vi.fn(), openPage: vi.fn() },
    seeder: { seed: vi.fn() },
    refreshStatus: vi.fn(async () => {}),
  };
  return { deps, actions: new ShellActions(deps as never) };
}

describe("ShellActions.pickProject", () => {
  it("attaches the folder the dialog picked, starting from the current one", async () => {
    const { deps, actions } = setup({ kind: "picked", path: "/new" });
    await actions.pickProject();
    expect(deps.folderPicker.pick).toHaveBeenCalledWith("/current");
    expect(deps.controller.sessions.attachFolder).toHaveBeenCalledWith("/new");
  });

  it("opens the in-app picker when no dialog could", async () => {
    const { deps, actions } = setup({ kind: "in-app" });
    await actions.pickProject();
    expect(deps.windowModel.openPanel).toHaveBeenCalledWith("dir-picker");
    expect(deps.controller.sessions.attachFolder).not.toHaveBeenCalled();
  });

  it("on the cloud side opens the in-app picker over the VM's folders, never a dialog", async () => {
    window.history.replaceState(null, "", "/?side=cloud");
    try {
      const { deps, actions } = setup({ kind: "picked", path: "/Users/me/local" });
      await actions.pickProject();
      expect(deps.folderPicker.pick).not.toHaveBeenCalled();
      expect(deps.windowModel.openPanel).toHaveBeenCalledWith("dir-picker");
      expect(deps.controller.sessions.attachFolder).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("in igni mobile opens the in-app picker, never a dialog on the backend's computer", async () => {
    mobile.app = true;
    try {
      const { deps, actions } = setup({ kind: "picked", path: "/Users/me/local" });
      await actions.pickProject();
      expect(deps.folderPicker.pick).not.toHaveBeenCalled();
      expect(deps.windowModel.openPanel).toHaveBeenCalledWith("dir-picker");
    } finally {
      mobile.app = false;
    }
  });

  it("does nothing when the person cancelled", async () => {
    const { deps, actions } = setup({ kind: "cancelled" });
    await actions.pickProject();
    expect(deps.windowModel.openPanel).not.toHaveBeenCalled();
    expect(deps.controller.sessions.attachFolder).not.toHaveBeenCalled();
  });
});

describe("ShellActions", () => {
  it("runs commands without a chat line of their own", () => {
    const { deps, actions } = setup();
    actions.newChat();
    actions.logOut();
    actions.runCommand("/tools");
    expect(deps.controller.commands.run.mock.calls).toEqual([
      ["/clear", false],
      ["/logout", false],
      ["/tools", false],
    ]);
  });

  it("starts a new chat in place of the page that is open", () => {
    const { deps, actions } = setup();
    actions.newChat();
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(1);
    expect(deps.controller.commands.run.mock.calls).toEqual([["/clear", false]]);
  });

  it("starts a new chat in a folder in place of the page that is open", () => {
    const { deps, actions } = setup();
    actions.newChatIn("/work/app");
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(1);
    expect(deps.controller.sessions.attachFolder).toHaveBeenCalledWith("/work/app");
    actions.newChatIn("");
    expect(deps.controller.commands.run.mock.calls).toEqual([["/clear", false]]);
  });

  it("compacts the open chat from the chat, not from a page over it", () => {
    const { deps, actions } = setup();
    actions.compact();
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(1);
    expect(deps.controller.commands.run.mock.calls).toEqual([["/compact", false]]);
  });

  it("forks the open chat with /fork", () => {
    const { deps, actions } = setup();
    actions.fork();
    expect(deps.controller.commands.run.mock.calls).toEqual([["/fork", false]]);
  });

  it("opens the Context page", () => {
    const { deps, actions } = setup();
    actions.openContext();
    expect(deps.navigator.openPage).toHaveBeenCalledWith({ kind: "context", label: "Context" });
    expect(deps.controller.commands.run).not.toHaveBeenCalled();
  });

  it("says who signed in, and refreshes the status after either answer", () => {
    const { deps, actions } = setup();
    actions.signedIn("a@b");
    actions.loginFailed("denied");
    expect(deps.view.info).toHaveBeenCalledWith("Logged in as a@b");
    expect(deps.view.error).toHaveBeenCalledWith("Login failed: denied");
    expect(deps.refreshStatus).toHaveBeenCalledTimes(2);
  });

  it("only reports a failed login behind the wall", () => {
    const { deps, actions } = setup();
    actions.wallLoginFailed("denied");
    expect(deps.view.error).toHaveBeenCalledWith("Login failed: denied");
    expect(deps.refreshStatus).not.toHaveBeenCalled();
  });

  it("gives pages services that go back to the chat first", () => {
    const { deps, actions } = setup();
    const services = actions.pageServices({
      extensions: [],
      setExtensions: vi.fn(),
      skills: [],
      maxContext: 1000,
    });
    services.seed("/skill");
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(1);
    expect(deps.seeder.seed).toHaveBeenCalledWith("/skill");
    services.compact();
    expect(deps.controller.commands.run).toHaveBeenCalledWith("/compact", false);
    services.resumeLoop("again");
    expect(deps.controller.streamer.sendLoopIteration).toHaveBeenCalledWith("again");
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(3);
    expect(services.close).toBe(deps.navigator.closePages);
    expect(services.maxContext).toBe(1000);
    services.openChat("run-1");
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(4);
    expect(deps.controller.sessions.pick).toHaveBeenCalledWith("run-1");
  });

  it("opens a chat from a notification in place of the open page", () => {
    const { deps, actions } = setup();
    actions.openChat("run-1");
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(1);
    expect(deps.controller.sessions.pick).toHaveBeenCalledWith("run-1");
    actions.pickSession("c-2");
    expect(deps.navigator.closePages).toHaveBeenCalledTimes(1);
  });
});
