/**
 * A stand-in `IgniClient` for the gallery: it answers the reads a
 * component makes from a table of canned replies, and every other call
 * resolves to nothing, so a page draws populated without a backend.
 */

import { BackendCalls } from "../../protocol/backendCalls";
import { IgniClient } from "../../protocol/client";

/** A canned reply, or a function of the call's arguments. */
export type FixtureAnswer = unknown | ((args: Record<string, unknown>) => unknown);

/** The client: `answers` by RPC method; an unknown method answers `{}`. */
export function fixtureClient(answers: Record<string, FixtureAnswer> = {}): IgniClient {
  const rpc = async (method: string, args: Record<string, unknown> = {}) => {
    const answer = answers[method];
    if (typeof answer === "function") return (answer as (a: Record<string, unknown>) => unknown)(args);
    if (answer !== undefined) return structuredClone(answer);
    return {};
  };
  const calls = Object.assign(new BackendCalls({ rpc }), {
    completeFiles: async () => ({ matches: [] as string[], total: 0 }),
  });
  const base = Object.assign(Object.create(IgniClient.prototype) as IgniClient, {
    rpc,
    calls,
    clientId: "gallery",
    sessionId: "gallery-session",
    generation: 1,
    onEvent: () => () => {},
    onStateChange: () => () => {},
  });
  // Every other method a component reaches for (`cancel`,
  // `handleCommand`, …) is a no-op that resolves, never the real one,
  // which would open a socket.
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (typeof prop === "symbol" || Object.prototype.hasOwnProperty.call(target, prop)) {
        return Reflect.get(target, prop, receiver);
      }
      if (prop === "then") return undefined;
      return () => Promise.resolve({});
    },
  });
}
