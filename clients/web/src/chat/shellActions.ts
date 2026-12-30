/**
 * What the person does to the shell around the chat — pick a folder, a
 * session, a command, sign in — as methods on one object built once per
 * window. Every method is arrow-bound, so a handler the shell hands its
 * children keeps its identity across renders.
 *
 * Nothing here closes over render-time state: the folder is read from
 * the window model when the picker opens.
 */

import type { WindowModel } from "../clientState";
import { host } from "../lib/host";
import { isMobileApp } from "../mobile";
import type { PageServices } from "../components/AppPages";
import type { IgniClient } from "../protocol/client";
import type { ComposerSeeder } from "./composerSeeder";
import { CONTEXT_ROUTE } from "./pageStack";
import type { ProjectFolderPicker } from "./projectFolderPicker";
import type { TranscriptView } from "./transcriptView";
import type { ChatController } from "./useChatController";
import type { WindowNavigator } from "./windowNavigator";

export interface ShellActionsDeps {
  client: IgniClient;
  windowModel: Pick<WindowModel, "get" | "openPanel">;
  view: Pick<TranscriptView, "info" | "error">;
  controller: Pick<ChatController, "commands" | "sessions" | "submitter" | "streamer">;
  folderPicker: Pick<ProjectFolderPicker, "pick">;
  navigator: Pick<WindowNavigator, "closePages" | "openPage">;
  seeder: Pick<ComposerSeeder, "seed">;
  refreshStatus: () => Promise<void>;
}

/** The parts of {@link PageServices} that change while the window lives. */
export type PageServiceData = Pick<
  PageServices,
  "extensions" | "setExtensions" | "skills" | "maxContext"
>;

export class ShellActions {
  constructor(private readonly deps: ShellActionsDeps) {}

  /** The native dialog when there is one; otherwise the in-app picker.
   *  On the cloud side the folder is the VM's: always the in-app picker,
   *  which lists the VM's folders, and never a dialog on this computer.
   *  igni mobile too: its backend runs on a computer, where a dialog would
   *  open out of the sight of whoever holds the phone. */
  pickProject = async (): Promise<void> => {
    const { folderPicker, windowModel, controller } = this.deps;
    if (host.onCloud || isMobileApp()) {
      windowModel.openPanel("dir-picker");
      return;
    }
    const pick = await folderPicker.pick(windowModel.get("project_dir"));
    if (pick.kind === "picked") void controller.sessions.attachFolder(pick.path);
    else if (pick.kind === "in-app") windowModel.openPanel("dir-picker");
  };

  /** A slash command run for the person, with no chat line of its own. */
  runCommand = (cmd: string): void => {
    void this.deps.controller.commands.run(cmd, false);
  };

  /** A new chat, shown in place of whatever page is open. */
  newChat = (): void => {
    this.deps.navigator.closePages();
    this.runCommand("/clear");
  };

  /** A new chat in `folder` (this folder's when empty), shown in place of whatever page is open. */
  newChatIn = (folder: string): void => {
    if (!folder) return this.newChat();
    this.deps.navigator.closePages();
    this.attachFolder(folder);
  };

  /** Compact the open chat, back on the chat to watch it happen. */
  compact = (): void => {
    this.deps.navigator.closePages();
    this.runCommand("/compact");
  };

  /** Continue the open chat in a new session with its history cloned. */
  fork = (): void => this.runCommand("/fork");

  /** The Context page: what the open chat's context window holds. */
  openContext = (): void => this.deps.navigator.openPage(CONTEXT_ROUTE);

  /** Sign the desktop out. On the cloud side `/logout` would reach the
   *  VM's igni, so the account call goes to this computer's backend; the
   *  shell sees the credentials go and takes the windows to sign-in. */
  logOut = (): void => {
    const onCloud = host.onCloud && host.accountRpc("clear_cloud_credentials");
    if (onCloud) {
      void onCloud.catch((e: unknown) => this.deps.view.error(`Log out failed: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    this.runCommand("/logout");
  };

  submit = (text: string): void => {
    void this.deps.controller.submitter.submit(text);
  };

  attachFolder = (dir: string): void => {
    void this.deps.controller.sessions.attachFolder(dir);
  };

  pickSession = (id: string): void => {
    void this.deps.controller.sessions.pick(id);
  };

  /** Shows a chat in place of whatever page is open: a notification's
   *  "Open run" or "Open chat", or a run picked on its task's page. */
  openChat = (id: string): void => {
    this.deps.navigator.closePages();
    this.pickSession(id);
  };

  openLogin = (): void => this.deps.windowModel.openPanel("login");

  signedIn = (who: string): void => {
    this.deps.view.info(`Logged in as ${who}`);
    void this.deps.refreshStatus();
  };

  loginFailed = (detail: string): void => {
    this.deps.view.error(`Login failed: ${detail}`);
    void this.deps.refreshStatus();
  };

  /** Behind the sign-in wall nothing has changed to refresh. */
  wallLoginFailed = (detail: string): void => {
    this.deps.view.error(`Login failed: ${detail}`);
  };

  /** What a page may do to the window: every action that leaves the
   *  page goes back to the chat first. */
  pageServices = (live: PageServiceData): PageServices => {
    const { client, navigator, seeder, controller } = this.deps;
    return {
      client,
      close: navigator.closePages,
      seed: (text) => {
        navigator.closePages();
        seeder.seed(text);
      },
      compact: this.compact,
      resumeLoop: (prompt) => {
        navigator.closePages();
        void controller.streamer.sendLoopIteration(prompt);
      },
      openChat: this.openChat,
      ...live,
    };
  };
}
