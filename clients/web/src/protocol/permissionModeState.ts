/** A session's permission mode as ``get_permission_mode`` and
 *  ``set_permission_mode`` answer it: the mode it runs in, the one it
 *  started in, the modes the organisation's policy lets it switch to, and
 *  what locks the rest. */

import { PERMISSION_MODE_NAMES, type PermissionModeName } from "./messages";
import { WirePayload } from "./wirePayload";

/** The code ``set_permission_mode`` refuses a switch with. */
export const MODE_REFUSED = "mode_refused";

const isMode = (raw: unknown): raw is PermissionModeName =>
  typeof raw === "string" && (PERMISSION_MODE_NAMES as readonly string[]).includes(raw);

export class PermissionModeState {
  constructor(
    readonly mode: PermissionModeName,
    readonly startedIn: PermissionModeName,
    /** The modes the session may switch to; ``null`` when the backend
     *  does not say, and every mode is offered. */
    readonly allowed: readonly PermissionModeName[] | null,
    /** Who limits the modes: the organisation's managed settings, its
     *  group's policy, or nobody (``null``). */
    readonly lockedBy: "organisation" | "group" | null,
  ) {}

  /** Who locks the rest, as the chip says it. */
  get lockedByText(): string {
    if (this.lockedBy === "group") return "your group's policy";
    return "your organisation's settings";
  }

  /** Whether ``mode`` may be picked: allowed, or the one already on. */
  permits(mode: string): boolean {
    return this.allowed === null || mode === this.mode || (this.allowed as readonly string[]).includes(mode);
  }

  /** The state in an answer, or ``null`` for one that is not a state. */
  static parse(raw: unknown): PermissionModeState | null {
    if (!WirePayload.isRecord(raw) || !isMode(raw.mode)) return null;
    const allowed = Array.isArray(raw.allowed) ? raw.allowed.filter(isMode) : null;
    return new PermissionModeState(
      raw.mode,
      isMode(raw.started_in) ? raw.started_in : raw.mode,
      allowed,
      raw.locked_by === "organisation" || raw.locked_by === "group" ? raw.locked_by : null,
    );
  }
}
