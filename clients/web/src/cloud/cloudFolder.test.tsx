// @vitest-environment jsdom
/**
 * Picking the folder on the cloud side: the composer dock's folder chip
 * and its "Open folder…" open the in-app picker, which lists the VM's
 * folders (`list_dirs`, served by the VM's igni), and the folder picked
 * becomes the session's through `attach_session` on the VM. No native
 * dialog of this computer's is ever opened.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { SessionSwitcher } from "../chat/sessionSwitcher";
import { ShellActions, type ShellActionsDeps } from "../chat/shellActions";
import { ArrayTranscript } from "../chat/transcriptView.test.util";
import { ComposerDock } from "../components/ComposerDock";
import { DirectoryPicker } from "../components/panels/DirectoryPicker";
import { BackendSnapshot } from "./backendState";
import { shellSnapshot } from "./testing";

type Rpc = (method: string, args?: Record<string, unknown>) => Promise<unknown>;

afterEach(() => {
  cleanup();
  delete window.__TAURI__;
  delete window.__IGNI_PICK_DIR__;
  window.history.replaceState(null, "", "/");
});

/** The VM's igni, behind the window's socket. */
function vmClient() {
  const rpc = vi.fn<Rpc>(async (method, args) => {
    if (method === "list_dirs") {
      const path = String(args?.path || "/home/igni/workspace");
      return { path, parent: "/home/igni", dirs: path.endsWith("workspace") ? ["app", "docs"] : [], home: "/home/igni", error: "" };
    }
    if (method === "attach_session") return { session_id: "s-vm", project_dir: args?.project_dir };
    return undefined;
  });
  return { sessionId: "", rpc };
}

function wire(client: ReturnType<typeof vmClient>) {
  const t = new ArrayTranscript();
  const panels: string[] = [];
  const windowModel = {
    get: vi.fn(() => "/home/igni/workspace"),
    write: vi.fn(),
    openPanel: vi.fn((kind: string) => panels.push(kind)),
    closePanel: vi.fn(),
  };
  const sessions = new SessionSwitcher({
    client: client as never,
    windowModel: windowModel as never,
    view: t.view,
    historyLoader: { load: vi.fn(async () => ({ items: [], historyMap: [] })) },
    shell: { setSessions: vi.fn(), refreshStatus: vi.fn(async () => {}), refreshSessions: vi.fn(async () => {}) },
    hitl: { clear: vi.fn() },
    run: { runPhaseRef: { current: "idle" }, setRunPhase: vi.fn() },
  } as never);
  const nativePick = vi.fn(async () => ({ kind: "picked" as const, path: "/Users/me/local" }));
  const deps = {
    client: client as never,
    windowModel: windowModel as never,
    view: { info: vi.fn(), error: vi.fn() } as never,
    controller: { commands: { run: vi.fn() }, sessions, submitter: {}, streamer: {} } as never,
    folderPicker: { pick: nativePick } as never,
    navigator: {} as never,
    seeder: {} as never,
    refreshStatus: async () => undefined,
  } satisfies ShellActionsDeps;
  return { actions: new ShellActions(deps), panels, nativePick };
}

describe("the folder on the cloud side", () => {
  it("opens the VM's folder picker from the dock and attaches the folder on the VM", async () => {
    window.history.replaceState(null, "", "/?side=cloud&backend=cloud-0123456789ab");
    const localDialog = vi.fn(async () => "/Users/me/local");
    window.__IGNI_PICK_DIR__ = localDialog;
    const client = vmClient();
    const { actions, panels, nativePick } = wire(client);
    const backend = BackendSnapshot.parse(shellSnapshot({ side: "cloud", state: "cloud_ready" }))!;

    render(
      <ComposerDock
        backend={backend}
        projectDir="/home/igni/workspace"
        onPickProject={() => void actions.pickProject()}
        sessionId="s1"
        status={null}
      />,
    );
    const chip = screen.getByTitle("Your cloud igni's workspace: /home/igni/workspace");
    expect((chip as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    await waitFor(() => expect(panels).toEqual(["dir-picker"]));
    expect(nativePick).not.toHaveBeenCalled();
    expect(localDialog).not.toHaveBeenCalled();

    cleanup();
    render(
      <DirectoryPicker
        client={client as never}
        title="Lock session to a project folder"
        initialPath="/home/igni/workspace"
        onSelect={actions.attachFolder}
        onCancel={() => {}}
      />,
    );
    await waitFor(() => expect(screen.getByText("app")).toBeTruthy());
    expect(client.rpc).toHaveBeenCalledWith("list_dirs", { path: "/home/igni/workspace", show_hidden: false });
    await act(async () => fireEvent.click(screen.getByText("app")));
    await waitFor(() => expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("/home/igni/workspace/app"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use this folder" })));
    await waitFor(() =>
      expect(client.rpc).toHaveBeenCalledWith("attach_session", { project_dir: "/home/igni/workspace/app" }),
    );
    expect(localDialog).not.toHaveBeenCalled();
  });

  it("still uses this computer's dialog on This computer", async () => {
    window.history.replaceState(null, "", "/?side=local");
    const { actions, panels, nativePick } = wire(vmClient());
    await actions.pickProject();
    expect(nativePick).toHaveBeenCalledWith("/home/igni/workspace");
    expect(panels).toEqual([]);
  });
});
