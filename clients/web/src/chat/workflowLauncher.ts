/**
 * Starting a workflow run, from ``/workflows <name> [--secrets=A,B|none]
 * [json-args]`` or a card's Rerun — one path, so both open the card the same way: when
 * ``run_workflow`` answers, under the run id it answered with.
 *
 * ``/workflows`` never reaches the backend's command dispatcher; this
 * client intercepts it.
 */

import type { IgniClient } from "../protocol/client";
import { RunWorkflowResult } from "../protocol/rpcResults";
import { WirePayload } from "../protocol/wirePayload";

export type WorkflowCommand =
  /** Not a ``/workflows`` command. */
  | { kind: "none" }
  /** No name: the listing, which is a page. */
  | { kind: "list" }
  | {
      kind: "run";
      name: string;
      args: Record<string, unknown>;
      /** The only secrets the run's shell commands see (``[]``: none);
       *  absent: what the workflow itself names, else every one. */
      secrets?: string[];
    }
  | { kind: "invalid"; error: string };

const WORKFLOWS_COMMAND = /^\/workflows(?:\s+(\S+))?(?:\s+--secrets=(\S*))?(?:\s+(\{[\s\S]*\}))?$/;

/** A secret's name, as igni takes it. */
const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class WorkflowLauncher {
  constructor(private readonly client: Pick<IgniClient, "rpc" | "sessionId">) {}

  static parseCommand(text: string): WorkflowCommand {
    const match = WORKFLOWS_COMMAND.exec(text.trim());
    if (!match) return { kind: "none" };
    const [, name, rawSecrets, rawArgs] = match;
    if (!name) return { kind: "list" };
    let secrets: string[] | undefined;
    if (rawSecrets !== undefined) {
      secrets = rawSecrets === "none" ? [] : rawSecrets.split(",").filter(Boolean);
      const bad = secrets.find((s) => !SECRET_NAME.test(s));
      if (bad !== undefined || (rawSecrets !== "none" && !secrets.length))
        return { kind: "invalid", error: `not a secret name: ${bad ?? "(empty)"}` };
    }
    const withSecrets = secrets === undefined ? {} : { secrets };
    if (!rawArgs) return { kind: "run", name, args: {}, ...withSecrets };
    try {
      const parsed: unknown = JSON.parse(rawArgs);
      return { kind: "run", name, args: WirePayload.isRecord(parsed) ? parsed : {}, ...withSecrets };
    } catch (err) {
      return { kind: "invalid", error: String(err) };
    }
  }

  /** Start ``name`` in this window's session. Throws when the backend
   *  refuses, as the RPC does. */
  async start(
    name: string,
    args: Record<string, unknown> = {},
    secrets?: string[],
  ): Promise<RunWorkflowResult> {
    return RunWorkflowResult.parse(
      await this.client.rpc<unknown>("run_workflow", {
        name,
        args,
        session_id: this.client.sessionId,
        // Left out, the workflow's own ``meta.secrets`` or every secret.
        ...(secrets ? { secrets } : {}),
      }),
    );
  }

  /** The command that runs ``name`` with ``secrets`` (``null``: as the
   *  workflow says). */
  static command(name: string, secrets: string[] | null = null): string {
    if (secrets === null) return `/workflows ${name}`;
    return `/workflows ${name} --secrets=${secrets.length ? secrets.join(",") : "none"}`;
  }
}
