/**
 * Whether only the person's phone may allow an approval (igni-core CORE-6).
 *
 * From the group pack's ``require_signed_from_tier`` up, an ask is allowed
 * only by a decision the person signs on their phone, which the backend
 * reads from DocChain: a window's ``confirm`` is refused with
 * ``signature_required``. A window may still reject it. The tier and the
 * signing tier are the ones the request was raised with.
 */

import type { HITLRequest } from "../protocol/messages";

export class PhoneSignature {
  /** The ``error`` code the backend refuses a window's yes with. */
  static readonly REFUSED = "signature_required";

  /** Only the phone may allow ``request``. */
  static needed(request: Pick<HITLRequest, "tier" | "signed_from_tier">): boolean {
    const from = request.signed_from_tier;
    return typeof from === "number" && (request.tier ?? 1) >= from;
  }

  /** What the window says about a request only the phone may allow. */
  static why(request: Pick<HITLRequest, "tier">): string {
    return `This is a tier ${request.tier ?? 1} call: your organisation wants it approved on your phone, where you sign it. You can still reject it here.`;
  }
}
