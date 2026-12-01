/**
 * UI sandbox for the Agents page (``?demo=agents``, see main.tsx).
 *
 * Renders the real panel with canned data, so the page can be seen
 * without a backend: a panel per source, a project wide enough for
 * its row of cards to scroll sideways, an agent made this session with
 * its keep and discard actions, the empty pool, and an agent's own
 * page one level down. The mock client answers the panel's own reads,
 * so keeping or discarding an agent does what it says.
 */

import { useMemo, useState } from "react";

import type { PageRoute } from "../chat/pageStack";
import type { IgniClient } from "../protocol/client";
import { AgentsPanel } from "../components/panels/AgentsPanel";
import { PageContext } from "../components/PageShell";
import type { AgentRow } from "../components/panels/agents/agentRecord";
import { ThemeToggle } from "../components/ThemeToggle";
import { AGENTS, NO_AGENTS } from "./fixtures/agents";

/** A client that answers the panel's reads and keeps the pool it was
 *  given, so a discarded agent really goes away. */
function mockClient(rows: AgentRow[]): IgniClient {
  const pool = [...rows];
  return {
    rpc: async (method: string, args?: Record<string, string>) => {
      if (method === "get_agent_details") return [...pool];
      const index = pool.findIndex((a) => a.name === args?.name);
      if (method === "discard_ephemeral_agent") {
        if (index >= 0) pool.splice(index, 1);
        return { ok: true };
      }
      if (method === "promote_ephemeral_agent") {
        if (index >= 0) {
          pool[index] = {
            ...pool[index],
            is_ephemeral: false,
            source_path:
              args?.target === "personal"
                ? "/work/acme-web/.igni/agents.local"
                : "/work/acme-web/.igni/agents",
          };
        }
        return { ok: true };
      }
      return { ok: true };
    },
  } as unknown as IgniClient;
}

export function AgentsDemo() {
  const [empty, setEmpty] = useState(false);
  const client = useMemo(() => mockClient(empty ? NO_AGENTS : AGENTS), [empty]);
  const route: PageRoute = { kind: "agents", label: "Agents" };
  const page = { trail: [route], onCrumb: () => {}, onBack: () => {}, onClose: () => {} };

  return (
    <div className="shell">
      <main className="main main--paged">
        <header className="app-header">
          <div className="demo-panels-switch">
            <button className={empty ? "" : "active"} onClick={() => setEmpty(false)}>
              Agents
            </button>
            <button className={empty ? "active" : ""} onClick={() => setEmpty(true)}>
              Empty pool
            </button>
          </div>
          <div className="header-spacer" />
          <ThemeToggle />
        </header>
        <PageContext.Provider value={page}>
          {/* Keyed by the pool, so switching it takes the page back to
              the list rather than leaving it on an agent's own page. */}
          <AgentsPanel key={empty ? "empty" : "agents"} client={client} onClose={() => {}} />
        </PageContext.Provider>
      </main>
    </div>
  );
}
