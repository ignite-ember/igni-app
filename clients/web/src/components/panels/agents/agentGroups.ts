/** The agents as groups — one section per source — searched and ordered.
 *
 *  The page is not one long grid of every agent whatever it is: it is
 *  a list of sections, one per source, and each section holds the rows
 *  of that source, one under the other. Which agents are in which group, in
 *  what order, and how many there are, is decided here — the
 *  components only draw it.
 */

import {
  agentSource,
  SOURCE_LABELS,
  type AgentRow,
  type AgentSort,
  type AgentSource,
} from "./agentRecord";

/** The order the sections stack in: this session's own agents
 *  first, the project's next, the built-in ones last. */
export const GROUP_ORDER: readonly AgentSource[] = [
  "session",
  "project",
  "personal",
  "user",
  "plugin",
  "builtin",
];

/** One section: where its agents come from, and which ones. */
export interface AgentGroup {
  source: AgentSource;
  label: string;
  agents: AgentRow[];
  count: number;
}

/** The agents of the page, grouped by source, searched and ordered. */
export class AgentGroups {
  private readonly groups: AgentGroup[];

  constructor(agents: readonly AgentRow[], query = "", sort: AgentSort = "name") {
    const q = query.trim().toLowerCase();
    const kept = agents.filter((a) => matches(a, q));
    this.groups = GROUP_ORDER.flatMap((source) => {
      const own = kept.filter((a) => agentSource(a) === source);
      if (own.length === 0) return [];
      const ordered = [...own].sort(comparator(sort));
      return [{ source, label: SOURCE_LABELS[source], agents: ordered, count: ordered.length }];
    });
  }

  /** The sections, in the order they stack down the page. */
  get list(): AgentGroup[] {
    return this.groups;
  }

  /** How many agents the sections hold between them. */
  get total(): number {
    return this.groups.reduce((n, g) => n + g.count, 0);
  }
}

/** Whether an agent answers the search: by its name, by what it says,
 *  or by the name of the group it sits in — "plugin" finds them all. */
function matches(a: AgentRow, q: string): boolean {
  if (!q) return true;
  return (
    (a.name ?? "").toLowerCase().includes(q) ||
    (a.description ?? "").toLowerCase().includes(q) ||
    SOURCE_LABELS[agentSource(a)].toLowerCase().includes(q)
  );
}

/** The order the agents of a group are drawn in. */
function comparator(sort: AgentSort): (a: AgentRow, b: AgentRow) => number {
  const byName = (a: AgentRow, b: AgentRow) => (a.name ?? "").localeCompare(b.name ?? "");
  if (sort === "model") {
    return (a, b) => (a.model ?? "").localeCompare(b.model ?? "") || byName(a, b);
  }
  return byName;
}
