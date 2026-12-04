/**
 * The open approvals (the HITL dialog's requirements), written from the
 * run stream, from other views' broadcasts and from the dialog itself —
 * through these methods, never by setting the list directly.
 *
 * The class keeps the list it last wrote, so a caller can read what is
 * left right after a write (``open``), before React renders it.
 */

import type { Dispatch, SetStateAction } from "react";

import type { HITLRequest, RequirementDetails } from "../protocol/messages";
import { withDetails } from "./hitlDetails";

export type OpenApprovals = HITLRequest[] | null;

export class HitlRequests {
  private current: OpenApprovals = null;

  constructor(private readonly set: Dispatch<SetStateAction<OpenApprovals>>) {}

  /** The approvals open as of the last write. */
  get open(): OpenApprovals {
    return this.current;
  }

  /** A run paused on these. Merged by ``requirement_id`` into what is
   *  open: a team's members pause one by one, each ``run_paused`` naming
   *  only its own, so one batch never closes another's. */
  show(requirements: HITLRequest[]): void {
    const merged = [...(this.current ?? [])];
    for (const r of requirements) {
      const at = merged.findIndex((o) => o.requirement_id === r.requirement_id);
      if (at === -1) merged.push(r);
      else merged[at] = r;
    }
    this.write(merged.length ? merged : null);
  }

  /** The safety check's reason for one, arriving after its dialog. */
  addDetails(update: Pick<RequirementDetails, "requirement_id" | "details">): void {
    this.write(withDetails(this.current, update));
  }

  /** Answered elsewhere (another view, or a mode change that released
   *  it): drop it here. */
  resolved(requirementId: string): void {
    if (!this.current) return;
    const left = this.current.filter((r) => r.requirement_id !== requirementId);
    this.write(left.length ? left : null);
  }

  clear(): void {
    this.write(null);
  }

  private write(next: OpenApprovals): void {
    this.current = next;
    this.set(next);
  }
}
