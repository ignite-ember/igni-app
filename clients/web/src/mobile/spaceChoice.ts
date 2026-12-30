/**
 * Which of the person's spaces this phone opens (APP-18).
 *
 * A person may keep further spaces besides their own cloud VM, each a
 * machine of its own with its own chats (igni server's `/v1/me/cloud`
 * lists them). The phone opens one at a time: the gateway connects it to
 * a further space when `/v1/connect` names it (`space=<id>`, Fleet's
 * gateway docs, "Spaces"), and to the person's own VM, as before, when
 * it names none. The choice is kept on the phone, for the igni server it
 * was made on, and forgotten when the person signs out (`session.ts`).
 *
 * No imports: `session.ts` reads it as it builds the connect URL, and
 * the Chats panel's list (`PhoneSpaces.tsx`) writes it.
 */

/** Where the chosen space is kept, on this phone. Not a secret: an id. */
export const SPACE_KEY = "igni.mobile.space";

interface Kept {
  /** The igni server the space is one of the person's on. */
  server: string;
  id: string;
}

function storageOf(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The further space kept for `server`; "" for the person's own VM. */
export function keptSpace(server: string, storage?: Storage): string {
  const store = storageOf(storage);
  if (!store || !server) return "";
  try {
    const kept = JSON.parse(store.getItem(SPACE_KEY) ?? "null") as Partial<Kept> | null;
    if (!kept || kept.server !== server || typeof kept.id !== "string") return "";
    return kept.id;
  } catch {
    return "";
  }
}

/** Keep `id` as the space to open on `server`; "" goes back to the person's own VM. */
export function keepSpace(server: string, id: string, storage?: Storage): void {
  const store = storageOf(storage);
  if (!store) return;
  try {
    if (!id) store.removeItem(SPACE_KEY);
    else store.setItem(SPACE_KEY, JSON.stringify({ server, id } satisfies Kept));
  } catch {
    // Storage refused: the phone opens the person's own VM, as before.
  }
}

/** Forget the choice: the person signed out. */
export function forgetSpace(storage?: Storage): void {
  const store = storageOf(storage);
  try {
    store?.removeItem(SPACE_KEY);
  } catch {
    // Nothing kept, or nothing to keep it in.
  }
}

/** The gateway's `/v1/connect` naming the further space `id`; as it was for none. */
export function withSpace(connectUrl: string, id: string): string {
  if (!connectUrl || !id) return connectUrl;
  const url = new URL(connectUrl);
  url.searchParams.set("space", id);
  return url.toString();
}
