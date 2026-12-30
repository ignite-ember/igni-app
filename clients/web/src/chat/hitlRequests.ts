/**
 * The open approvals (the HITL dialog's requirements), written from the
 * run stream, from other views' broadcasts and from the dialog itself —
 * through these methods, never by setting the list directly.
 *
 * The class keeps the list it last wrote, so a caller can read what is
 * left right after a write (``open``), before React renders it.
 */

import type { Dispatch, SetStateAction } from "react";

import type { HITLDecision } from "../protocol/clientMessages";
import type { HITLRequest, RequirementDetails } from "../protocol/messages";
import { withDetails } from "./hitlDetails";

export type OpenApprovals = HITLRequest[] | null;

export class HitlRequests {
  private current: OpenApprovals = null;
  /** What the dialog last answered and the requests it changed the
   *  arguments of, until the backend accepts or refuses the answer. */
  private lastAnswer: { requests: HITLRequest[]; edited: Map<string, Record<string, unknown>> } | null = null;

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

  /** Answered (here, on another view, or by a mode change that released
   *  it): drop it here. An answer the backend took is no longer one it
   *  could refuse, so it is not kept to bring back. */
  resolved(requirementId: string): void {
    if (this.lastAnswer?.requests.some((r) => r.requirement_id === requirementId)) this.lastAnswer = null;
    if (!this.current) return;
    const left = this.current.filter((r) => r.requirement_id !== requirementId);
    this.write(left.length ? left : null);
  }

  clear(): void {
    this.lastAnswer = null;
    this.write(null);
  }

  /** The dialog answered: it closes, and what it answered is kept in
   *  case the backend refuses it — the arguments the person gave, or a
   *  yes only their phone may give. */
  answer(decisions: readonly HITLDecision[]): void {
    const edited = new Map(
      decisions.flatMap((d) => (d.edited_args ? [[d.requirement_id, d.edited_args] as const] : [])),
    );
    this.lastAnswer = this.current ? { requests: this.current, edited } : null;
    this.write(null);
  }

  /** The backend refused the answer (``edit_refused``, or
   *  ``signature_required``): every request of that answer waits again,
   *  the edited ones saying why. ``false`` when there is no answer to
   *  bring back. */
  refused(reason: string): boolean {
    const last = this.lastAnswer;
    if (!last) return false;
    this.lastAnswer = null;
    this.show(
      last.requests.map((r) => ({
        ...r,
        edit_refused: last.edited.has(r.requirement_id) ? reason : undefined,
        edit_draft: last.edited.get(r.requirement_id),
      })),
    );
    return true;
  }

  /** The request ``requirementId`` as the dialog last had it, for the
   *  note a resolved edit leaves; ``undefined`` when it is not known. */
  answered(requirementId: string): HITLRequest | undefined {
    return (
      this.current?.find((r) => r.requirement_id === requirementId) ??
      this.lastAnswer?.requests.find((r) => r.requirement_id === requirementId)
    );
  }

  private write(next: OpenApprovals): void {
    this.current = next;
    this.set(next);
  }
}
