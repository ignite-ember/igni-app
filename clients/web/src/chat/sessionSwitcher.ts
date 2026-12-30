/**
 * Which session this window shows, and every way that changes: the
 * binding on connect, a pick from the sidebar, a folder attach, and the
 * rotations ``/clear`` and ``/fork`` make.
 *
 * Binding a view sets two things together — the client's session id
 * (what its requests carry) and ``ui.session`` (what the window model
 * and an extension see) — so they are only ever set here.
 */

import type { WindowModel } from "../clientState";
import { isMobileApp } from "../mobile";
import type { IgniClient } from "../protocol/client";
import { AttachSessionResult, SessionIdReply } from "../protocol/rpcResults";
import { Arrivals, type Arrival } from "./arrival";
import type { HistoryLoader } from "./historyLoader";
import type { HitlRequests } from "./hitlRequests";
import { planSessionBinding, type SessionBindingPlan } from "./sessionBinding";
import { SidebarLayout } from "./sidebarLayout";
import type { ShellPort } from "./shellPort";
import type { TranscriptView } from "./transcriptView";
import type { RunControls } from "./useRunPhase";

export interface SessionSwitcherDeps {
  client: Pick<IgniClient, "rpc" | "sessionId">;
  windowModel: Pick<WindowModel, "get" | "write" | "hydrate" | "unset" | "closePanel">;
  view: TranscriptView;
  historyLoader: Pick<HistoryLoader, "load">;
  shell: Pick<ShellPort, "setSessions" | "refreshStatus" | "refreshSessions">;
  /** The open approvals, so a switch can drop the ones asked in the
   *  session this window is leaving. */
  hitl: Pick<HitlRequests, "clear">;
  /** The run phase, so a run left waiting on an approval in that
   *  session stops reading as this window's. */
  run: Pick<RunControls, "runPhaseRef" | "setRunPhase">;
}

/** Where a window is opened from: its ``?dir=`` and a link's page. */
export interface WindowOpening {
  wantedDir: string;
  arrival: Arrival | null;
}

export class SessionSwitcher {
  /** The switch that started last. One that a later switch overtook
   *  while it waited on the backend stops there: its late history would
   *  otherwise show one chat while this window's requests went to
   *  another. */
  private latest = 0;

  constructor(private readonly deps: SessionSwitcherDeps) {}

  /** Starts a switch; the answer says whether it is still the latest. */
  private startSwitch(): () => boolean {
    const mine = ++this.latest;
    return () => mine === this.latest;
  }

  /** On every connect: the window's model, then a session for it, then
   *  that session's history. Landing at the latest message is
   *  ``useTranscriptScroll``'s, once the list renders. */
  async bindOnConnect(opening: WindowOpening): Promise<void> {
    const { client, historyLoader, view } = this.deps;
    const current = this.startSwitch();
    await this.restoreWindow(opening.arrival);
    // An already-bound session wins outright (a reconnect mid-session).
    if (!client.sessionId) await this.adopt(opening.wantedDir, current);
    if (!current()) return;
    this.bindTo(client.sessionId);
    const history = await historyLoader.load(client.sessionId);
    if (current()) view.restore(history);
  }

  /** Bind this view to ``id``, no ``switch_session`` RPC: the backend's
   *  pool resumes it lazily in its own runtime, so other tabs keep
   *  theirs. First contact can take seconds, hence the note.
   *
   *  The session is attached, though, and that is what makes the
   *  backend show again the approval it is waiting on (a ``run_paused``
   *  right after the answer): a run paused on a question is answered in
   *  the session that asked it, so a window that only loaded the
   *  history would leave the question unanswerable. */
  async pick(id: string): Promise<void> {
    const { client, view, historyLoader, shell, windowModel } = this.deps;
    const leaving = client.sessionId;
    const current = this.startSwitch();
    try {
      this.bindTo(id);
      const short = id.slice(0, 8);
      view.reset([view.chatItems.info(`Loading session ${short}…`)]);
      // The approval on screen was asked in the session this window is
      // leaving; answering it here would answer it in the wrong
      // session. The one asked in the session picked comes back with
      // the attach below.
      if (leaving && leaving !== id) this.leavePause();
      await this.attachTo(id, current);
      if (!current()) return;
      const history = await historyLoader.load(id);
      if (!current()) return;
      view.showHistory(history, [view.chatItems.info(`Resumed session ${short}.`)]);
      void shell.refreshStatus();
    } catch (e) {
      if (current()) view.error(String(e));
    }
    if (!current()) return;
    if (!SidebarLayout.opensAt(window.innerWidth)) {
      windowModel.write("sidebar", { ...windowModel.get("sidebar"), open: false });
    }
  }

  /** A fresh session whose tools and $-shell run in ``dir``; the
   *  binding persists with the session. The chat opens empty, on the
   *  welcome page: the composer's folder chip already says where it runs. */
  async attachFolder(dir: string): Promise<void> {
    const { view, shell, windowModel } = this.deps;
    const current = this.startSwitch();
    windowModel.closePanel();
    try {
      const res = await this.attach({ project_dir: dir }, current);
      if (!current()) return;
      this.bindTo(res.sessionId);
      view.reset();
      void shell.refreshSessions();
      void shell.refreshStatus();
    } catch (e) {
      if (current()) view.error(String(e));
    }
  }

  /** ``/clear`` renewed the runtime's session id: follow it. The sidebar
   *  gets an optimistic row, since the backend registers a session only
   *  on its first message; ``refreshSessions`` replaces it later. */
  async followRenewed(): Promise<void> {
    const current = this.startSwitch();
    let renewed = "";
    try {
      renewed = SessionIdReply.parse(await this.deps.client.rpc<unknown>("get_session_id"));
    } catch {
      return;
    }
    if (!renewed || !current()) return;
    this.rotateTo(renewed);
    this.deps.shell.setSessions((prev) => [
      { session_id: renewed, name: "New chat" },
      ...prev.filter((s) => s.session_id !== renewed),
    ]);
  }

  /** ``/fork`` answered with ``newId``: continue there, with the cloned
   *  history before what the person added while it was in flight. */
  async followFork(newId: string): Promise<void> {
    const { view, historyLoader } = this.deps;
    const current = this.startSwitch();
    this.rotateTo(newId);
    try {
      const history = await historyLoader.load(newId);
      if (current()) view.prependHistory(history);
    } catch (e) {
      if (current()) view.error(`Loaded fork id but history fetch failed: ${e}`);
    }
  }

  private async adopt(wantedDir: string, current: () => boolean): Promise<void> {
    const { client, windowModel } = this.deps;
    const plan = planSessionBinding({
      wantedDir,
      storedSession: windowModel.get("session"),
      storedDir: windowModel.get("project_dir"),
    });
    const args = SessionSwitcher.attachArgs(plan);
    let adopted: string;
    try {
      adopted = args ? (await this.attach(args, current)).sessionId : await this.defaultSession(current);
    } catch {
      // An unusable binding falls through to the default session rather
      // than leaving the window dead.
      adopted = await this.defaultSession(current);
    }
    // A chat picked meanwhile keeps the window.
    if (current()) client.sessionId = adopted;
  }

  private static attachArgs(plan: SessionBindingPlan): Record<string, string> | null {
    switch (plan.kind) {
      case "bind-folder":
        return { project_dir: plan.projectDir };
      case "resume-in-folder":
        return { session_id: plan.sessionId, project_dir: plan.projectDir };
      case "resume":
        return { session_id: plan.sessionId };
      case "default":
        return null;
    }
  }

  /** Clears the open approvals before the RPC: the backend re-sends
   *  every pause the attached session waits on, and those merge in.
   *  An overtaken switch leaves the folder to the one that overtook it. */
  private async attach(
    args: Record<string, string>,
    current: () => boolean = () => true,
  ): Promise<AttachSessionResult> {
    this.deps.hitl.clear();
    const res = AttachSessionResult.parse(await this.deps.client.rpc<unknown>("attach_session", args));
    if (current()) this.deps.windowModel.write("project_dir", res.projectDir);
    return res;
  }

  /** Attach the session this window picked, so the backend resumes it
   *  and shows again the approval it is waiting on. Best-effort: a
   *  backend that refuses the attach — a session of another project,
   *  or one that predates the method — still shows the history, and
   *  the approval it is waiting on is asked in the window that has
   *  it. */
  private async attachTo(id: string, current: () => boolean): Promise<void> {
    try {
      await this.attach({ session_id: id }, current);
    } catch {
      // The history is worth showing even when the attach is refused.
    }
  }

  /** The approval on screen, and the paused run it belongs to, stay
   *  with the session being left: here the window goes idle, until the
   *  attach brings back a pause of the session picked. */
  private leavePause(): void {
    const { hitl, run } = this.deps;
    hitl.clear();
    if (run.runPhaseRef.current === "awaiting_approval") run.setRunPhase("idle");
  }

  /** The backend's default session, attached rather than only named:
   *  an attach is what makes the backend show again every approval the
   *  session is waiting on (a ``run_paused`` right after the answer),
   *  which a window that was closed and reopened needs. Every attach
   *  clears the open approvals first, then each re-sent pause (one per
   *  waiting run) merges into them (``HitlRequests.show``), so a reopen
   *  never shows one twice nor drops another run's. A backend that
   *  cannot attach still names its session. */
  private async defaultSession(current: () => boolean): Promise<string> {
    try {
      const attached = (await this.attach({}, current)).sessionId;
      if (attached) return attached;
    } catch {
      // Named below instead.
    }
    return SessionIdReply.parse(await this.deps.client.rpc<unknown>("get_session_id"));
  }

  /** The page it was on, its sidebar and its draft come back with the
   *  model; a link wins over wherever the window last was. */
  private async restoreWindow(arrival: Arrival | null): Promise<void> {
    const { windowModel } = this.deps;
    await windowModel.hydrate();
    // Nothing stored for the sidebar: a wide window opens with it out.
    if (windowModel.unset().includes("sidebar")) {
      windowModel.write("sidebar", {
        ...windowModel.get("sidebar"),
        open: SidebarLayout.opensAt(window.innerWidth),
      });
    }
    if (arrival) {
      windowModel.write("route", Arrivals.route(arrival));
    }
    windowModel.write("focused", document.hasFocus());
  }

  private bindTo(id: string): void {
    this.deps.client.sessionId = id;
    this.deps.windowModel.write("session", id);
  }

  /** Move to a session that replaces this one, carrying the composer
   *  draft: the rotation lands a round trip after the click, and binding
   *  a session shows that session's draft — so anything typed in between
   *  would be blanked. A genuine switch still swaps the draft. */
  private rotateTo(to: string): void {
    const { client, windowModel } = this.deps;
    const from = client.sessionId;
    const draft = windowModel.get("composer");
    this.bindTo(to);
    // On the phone app the approval card takes the composer's place, and
    // the one showing was asked in the session left: answered in the new
    // one it is an unknown requirement there.
    if (isMobileApp() && from && from !== to) this.leavePause();
    // Forced: to this window's eye the draft is already showing.
    if (from && from !== to && draft.text) windowModel.write("composer", draft, { force: true });
  }
}
