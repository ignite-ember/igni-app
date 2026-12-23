/**
 * Switching the run's model and permission mode from the composer.
 *
 * Both go straight to the backend: a choice made in the UI needs no
 * chat line. A refused model switch is shown in the transcript. A mode
 * goes through ``set_permission_mode``, whose refusal (an organisation's
 * policy) is the chip's to show, beside the choice; a backend without
 * that method is switched through its slash commands, as before.
 */

import { modeSwitch, type PermissionMode } from "../components/composer/permissionModes";
import { RpcError, type IgniClient } from "../protocol/client";
import { MODE_REFUSED, PermissionModeState } from "../protocol/permissionModeState";
import { failureReason, type Failure } from "../protocol/composerWire";
import type { ServerMessage } from "../protocol/messages";
import type { TranscriptView } from "./transcriptView";

export interface RunSettingsSwitcherDeps {
  client: Pick<IgniClient, "switchModel" | "handleCommand" | "rpc">;
  view: Pick<TranscriptView, "info" | "error">;
  refreshStatus: () => Promise<void>;
}

type SwitchOutcome = { ok: true; reply: ServerMessage } | Failure;

/** What a mode pick came to. */
export type ModePick =
  /** The backend runs in the mode now, as it says. */
  | { kind: "set"; state: PermissionModeState }
  /** The policy kept the session out of it: ``reason`` is its sentence. */
  | { kind: "refused"; reason: string }
  /** Sent the old way (a backend without the RPC), or nothing to do. */
  | { kind: "sent" }
  /** It failed for another reason, said in the transcript. */
  | { kind: "failed" };

/** The backend has no such method: it predates it. */
const isUnknownMethod = (e: unknown): boolean =>
  e instanceof RpcError && (e.code === "unknown_method" || /Unknown RPC method/.test(e.message));

export class RunSettingsSwitcher {
  constructor(private readonly deps: RunSettingsSwitcherDeps) {}

  /** The backend's acknowledgement is shown, then the footer catches up. */
  pickModel = async (name: string): Promise<void> => {
    const { client, view, refreshStatus } = this.deps;
    const outcome = await settle(() => client.switchModel(name), String);
    if (!outcome.ok) {
      view.error(outcome.reason);
      return;
    }
    if (outcome.reply.type === "info") view.info(outcome.reply.text);
    void refreshStatus();
  };

  /** The session's mode and what its policy allows; ``null`` from a
   *  backend that cannot say (it predates ``get_permission_mode``). */
  readMode = async (): Promise<PermissionModeState | null> => {
    try {
      return PermissionModeState.parse(await this.deps.client.rpc<unknown>("get_permission_mode"));
    } catch {
      return null;
    }
  };

  /**
   * Switch the session to ``next`` with ``set_permission_mode``. Picking
   * the mode already on does nothing. A refusal comes back to the caller,
   * to say beside the chip; a backend without the method is switched
   * through its slash command ({@link pickModeByCommand}).
   */
  pickMode = async (current: string | undefined, next: PermissionMode): Promise<ModePick> => {
    if ((current ?? "default") === next) return { kind: "sent" };
    try {
      const state = PermissionModeState.parse(
        await this.deps.client.rpc<unknown>("set_permission_mode", { mode: next }),
      );
      void this.deps.refreshStatus();
      if (state) return { kind: "set", state };
      return { kind: "sent" };
    } catch (e) {
      if (isUnknownMethod(e)) {
        this.pickModeByCommand(current, next);
        return { kind: "sent" };
      }
      if (e instanceof RpcError && (e.code === MODE_REFUSED || e.code === "refused"))
        return { kind: "refused", reason: e.message };
      this.deps.view.error(`Mode switch failed: ${e instanceof Error ? e.message : String(e)}`);
      return { kind: "failed" };
    }
  };

  /**
   * Flip an older backend through its slash command. ``current`` is the
   * mode the status reports as the pick is made. The
   * ``permission_mode_changed`` push moves the badge.
   *
   * A mode the backend cannot leave from where it is — ``dontAsk`` has
   * no command — is said so rather than dropped: the pick would
   * otherwise look like it did nothing.
   */
  pickModeByCommand = (current: string | undefined, next: PermissionMode): void => {
    const { client, view } = this.deps;
    const request = modeSwitch(current, next);
    if (request.kind === "unchanged") return;
    if (request.kind === "unreachable") {
      view.info(
        `The backend runs in ${request.from}; igni has no command to leave that mode.`,
      );
      return;
    }
    void settle(() => client.handleCommand(request.command), failureReason).then((outcome) => {
      if (!outcome.ok) view.error(`Mode switch failed: ${outcome.reason}`);
      // A refusal (an organisation's policy) answers, as an error result.
      else if (outcome.reply.type === "command_result" && outcome.reply.kind === "error") {
        view.error(`Mode switch failed: ${outcome.reply.content}`);
      }
    });
  };
}

/** A request whose rejection is an expected outcome, as a result. */
async function settle(
  request: () => Promise<ServerMessage>,
  reasonOf: (e: unknown) => string,
): Promise<SwitchOutcome> {
  try {
    return { ok: true, reply: await request() };
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
}
