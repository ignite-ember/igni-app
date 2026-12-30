/**
 * igni mobile's way to DocChain (APP-7), with the phone's igni session.
 *
 * - **Where DocChain is.** igni server lists the extensions switched on
 *   for the person (`GET /v1/extensions`); DocChain's is `igni.docchain`,
 *   and its `service_url` is both DocChain's address and the audience of
 *   the tokens it takes. A server that lists none has no DocChain for
 *   this person, and the phone shows no approvals from it.
 * - **Its token.** DocChain takes only a token igni server issued for its
 *   own URL, so the phone trades its session for one (RFC 8693 token
 *   exchange at `POST /v1/oauth/token`), keeps it until shortly before it
 *   expires, and trades again after a refused call.
 * - **The calls**, with the paths and shapes of the TypeScript DocChain
 *   client (`@ignite-ember/doc-chain`, generated from DocChain's
 *   `openapi.json`), through the phone's native HTTP like every call to
 *   igni server (`session.ts`), so DocChain need not admit the app's
 *   origin. The client itself is not on npm yet; once it is, these five
 *   calls can be its own.
 */
import { http } from "./session";
import type { Http, Session } from "./signIn";
import { fromBase64url } from "./device";

export const DOCCHAIN_EXTENSION = "igni.docchain";
export const TOKEN_EXCHANGE = "urn:ietf:params:oauth:grant-type:token-exchange";
export const ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token";
/** A DocChain token is traded again this long before it expires. */
const EARLY_MS = 60_000;

/** DocChain's `DueDecision`: a head version waiting on a decision. */
export interface DueRow {
  document_id: string;
  slug: string;
  title: string;
  n: number;
  kind: "awaiting" | "expires" | "expired";
  at: string | null;
  approvers: string[];
}

/** DocChain's `FieldValue`, as much of it as the phone reads. */
export interface FieldValue {
  field: { name: string; label?: string; type?: string };
  value: unknown;
  missing?: boolean;
}

/** DocChain's `TypedFields`: a document's type and its head's values. Its
 *  `type` is the whole `DocumentType`, whose name is in its definition. */
export interface TypedFields {
  type: { definition: { name: string } } | null;
  fields: FieldValue[];
}

/** DocChain's `ChainReport`, as much of it as the phone reads. */
export interface ChainReport {
  ok: boolean;
  head_n: number;
  head_hash: string;
}

/** What `approve` and `reject` take: the reason, and with DC-2 the
 *  phone's signature over the decision. */
export interface DecisionBody {
  reason: string;
  device_key_id?: string;
  signed_payload?: string;
  signature?: string;
}

/** A refusal from igni server or DocChain, with its words where it gave any. */
export class DocChainError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(detail || `DocChain answered ${status}.`);
  }
}

/** Who the DocChain token names: what the phone signs as. */
export interface Signer {
  /** The person's igni user id (`sub`). */
  approver: string;
  /** The organisation the token is for (`org`). */
  org: string;
}

function detailOf(body: unknown): string {
  const detail = (body as { detail?: unknown; error_description?: unknown } | null) ?? null;
  if (typeof detail?.detail === "string") return detail.detail;
  if (typeof detail?.error_description === "string") return detail.error_description;
  return "";
}

/** A JWT's claims, unchecked: DocChain checks the token, the phone only
 *  reads whom it names. */
export function claimsOf(token: string): Record<string, unknown> {
  const part = token.split(".")[1] ?? "";
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** DocChain's address for this person, or null where igni server lists none. */
export async function findDocChain(h: Http, s: Session): Promise<string | null> {
  const answer = await h({ method: "GET", url: `${s.server}/v1/extensions`, headers: { Authorization: `Bearer ${s.token}` } });
  if (answer.status === 404) return null;
  if (answer.status !== 200) throw new DocChainError(answer.status, detailOf(answer.body));
  const listed = (answer.body as { extensions?: Array<{ extension_id?: unknown; service_url?: unknown }> } | null)?.extensions;
  const found = listed?.find((e) => e.extension_id === DOCCHAIN_EXTENSION);
  return typeof found?.service_url === "string" && found.service_url ? found.service_url.replace(/\/+$/, "") : null;
}

/** The session traded for a token for DocChain's URL. */
export async function exchange(
  h: Http,
  s: Session,
  audience: string,
  now = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const answer = await h({
    method: "POST",
    url: `${s.server}/v1/oauth/token`,
    form: {
      grant_type: TOKEN_EXCHANGE,
      subject_token: s.token,
      subject_token_type: ACCESS_TOKEN_TYPE,
      audience,
    },
  });
  const body = answer.body as { access_token?: unknown; expires_in?: unknown } | null;
  if (answer.status !== 200 || typeof body?.access_token !== "string") {
    throw new DocChainError(answer.status, detailOf(answer.body));
  }
  const life = typeof body.expires_in === "number" ? body.expires_in * 1000 : 600_000;
  return { token: body.access_token, expiresAt: now + life };
}

/** DocChain for one session: its address, a token for it, and the calls. */
export class DocChain {
  private token = "";
  private expiresAt = 0;

  constructor(
    readonly url: string,
    private readonly session: Session,
    private readonly h: Http = http,
    private readonly now: () => number = Date.now,
  ) {}

  private async bearer(fresh = false): Promise<string> {
    if (fresh || !this.token || this.now() > this.expiresAt - EARLY_MS) {
      const traded = await exchange(this.h, this.session, this.url, this.now());
      this.token = traded.token;
      this.expiresAt = traded.expiresAt;
    }
    return this.token;
  }

  /** Whom DocChain will take this phone's calls as. */
  async signer(): Promise<Signer> {
    const claims = claimsOf(await this.bearer());
    return { approver: String(claims.sub ?? ""), org: String(claims.org ?? "") };
  }

  private async call<T>(method: "GET" | "POST", path: string, json?: unknown): Promise<T> {
    let answer = await this.h({ method, url: `${this.url}${path}`, headers: { Authorization: `Bearer ${await this.bearer()}` }, json });
    if (answer.status === 401) {
      answer = await this.h({ method, url: `${this.url}${path}`, headers: { Authorization: `Bearer ${await this.bearer(true)}` }, json });
    }
    if (answer.status < 200 || answer.status > 299) throw new DocChainError(answer.status, detailOf(answer.body));
    return answer.body as T;
  }

  /** `decisionsDue`: what awaits a decision by this approver. */
  async due(approver: string): Promise<DueRow[]> {
    const q = approver ? `?approver=${encodeURIComponent(approver)}` : "";
    const answer = await this.call<{ rows?: DueRow[] }>("GET", `/v1/docchain/decisions/due${q}`);
    return answer?.rows ?? [];
  }

  /** `chain.fields`: a document's type and its head's values. */
  fields(slug: string): Promise<TypedFields> {
    return this.call<TypedFields>("GET", `/v1/docchain/shared/${encodeURIComponent(slug)}/fields`);
  }

  /** `chain.verify`: the chain checked, with its head's hash. */
  verify(slug: string): Promise<ChainReport> {
    return this.call<ChainReport>("GET", `/v1/docchain/shared/${encodeURIComponent(slug)}/chain`);
  }

  /** `chain.approve` or `chain.reject` of one version. */
  decide(slug: string, n: number, decision: "approve" | "reject", body: DecisionBody): Promise<unknown> {
    return this.call("POST", `/v1/docchain/shared/${encodeURIComponent(slug)}/versions/${n}/${decision}`, body);
  }
}
