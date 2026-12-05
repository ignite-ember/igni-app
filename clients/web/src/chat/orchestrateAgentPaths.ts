/**
 * Which agent of one orchestrate card an event's ``agent_path`` names.
 *
 * The backend names one agent two ways. A nested spawn announces itself
 * by its bare name (``agent_started`` carries ``helper``) and then works
 * under its whole path (``researcher.helper``). A sub-team's own path
 * (``team(broadcast:a,b)``) carries what happened to the team as a whole
 * — a cut-off, a cancel, a task with no assignee — and is no agent of
 * its own: its members are.
 */

import type { OrchestrateAgent } from "./orchestrateAgentTree";

/** The last name of a dotted path: ``helper`` of ``researcher.helper``. */
export function leafName(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? path : path.slice(dot + 1);
}

/** The path above ``path``: ``researcher`` of ``researcher.helper``;
 *  ``null`` for a path of one name. */
export function parentPath(path: string): string | null {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? null : path.slice(0, dot);
}

/** A sub-team's label as ``orchestrate_spawn_team`` writes it. */
const TEAM_LABEL = /^team\(/;

export class OrchestrateAgentPaths {
  constructor(
    private readonly agents: Record<string, OrchestrateAgent>,
    private readonly order: readonly string[],
  ) {}

  /** The path of the agent ``path`` names: the agent at it, else the one
   *  the other spelling names, else ``path`` itself (a new agent). */
  resolve(path: string): string {
    if (this.agents[path]) return path;
    return this.otherSpelling(path) ?? path;
  }

  /** The agent a nested spawn announced by its bare name, now named by
   *  its whole ``path``: the one to rename. */
  announcedAs(path: string): string | null {
    if (this.agents[path] || !path.includes(".")) return null;
    const bare = this.agents[leafName(path)];
    return bare && bare.parent === null && bare.tools.length === 0 ? bare.path : null;
  }

  /** Whether ``path`` is a sub-team's own path rather than an agent's. */
  isTeam(path: string): boolean {
    if (TEAM_LABEL.test(leafName(path))) return true;
    return this.order.some((p) => this.agents[p]?.parent === path && p !== path);
  }

  /** The members of the team at ``path`` that are still working. */
  activeMembers(path: string): string[] {
    return this.order.filter((p) => {
      const a = this.agents[p];
      return a && p !== path && (a.parent === path || p.startsWith(`${path}.`)) && isActive(a);
    });
  }

  /** A bare name whose agent already works under its whole path: the
   *  start announced after the work began. */
  private otherSpelling(path: string): string | null {
    if (path.includes(".")) return null;
    const matches = this.order.filter((p) => p.includes(".") && leafName(p) === path);
    return matches.length === 1 ? matches[0] : null;
  }
}

/** Still working: a paused agent waits on a person. */
export function isActive(agent: OrchestrateAgent): boolean {
  return agent.status === "running" || agent.status === "paused";
}
