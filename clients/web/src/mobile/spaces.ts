/**
 * The person's spaces, as igni server lists them (APP-18).
 *
 * `GET /v1/me/cloud` answers `spaces`: the person's own VM first
 * (`is_default`), then each further space, every one with the profile it
 * runs on. Read as igni-sdk's cloud-discovery contract says: fields this
 * app does not know are ignored, and a space it cannot read is left out
 * rather than failing the list.
 */
import { bearer, type Http } from "./signIn";

export interface Space {
  id: string;
  name: string;
  /** The person's own VM: opened with no `space` named. */
  isDefault: boolean;
  /** The profile it runs on, by name; "" when igni server named none. */
  profile: string;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The spaces in `/v1/me/cloud`'s answer, the default first, as igni server ordered them. */
export function spacesFrom(body: unknown): Space[] {
  const listed = (body as { spaces?: unknown } | null)?.spaces;
  if (!Array.isArray(listed)) return [];
  const spaces: Space[] = [];
  for (const entry of listed as unknown[]) {
    const s = (entry ?? {}) as Record<string, unknown>;
    const id = text(s.id);
    const name = text(s.name);
    if (!id || !name) continue;
    const profile = (s.profile ?? {}) as Record<string, unknown>;
    spaces.push({ id, name, isDefault: s.is_default === true, profile: text(profile.name) });
  }
  return spaces;
}

/** The person's spaces at `server`, or `null` when igni server could not say. */
export async function spacesOf(http: Http, server: string, token: string): Promise<Space[] | null> {
  try {
    const answer = await http({ method: "GET", url: `${server}/v1/me/cloud`, headers: bearer(token), timeout: 15_000 });
    return answer.status === 200 ? spacesFrom(answer.body) : null;
  } catch {
    return null;
  }
}

/**
 * The space this phone has open: the kept one while it is still one of
 * the person's, else their own VM. `stale` says the kept one is gone
 * (deleted, or never theirs), so the gateway refuses to open it.
 */
export function openSpace(spaces: Space[], kept: string): { id: string; stale: boolean } {
  const own = spaces.find((s) => s.isDefault)?.id ?? "";
  if (!kept) return { id: own, stale: false };
  if (spaces.some((s) => s.id === kept && !s.isDefault)) return { id: kept, stale: false };
  return { id: own, stale: true };
}
