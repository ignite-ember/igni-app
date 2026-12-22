/** What the Scheduled tasks page shows: a task's state, its tabs, the
 *  orders the Sort menu offers, and how its times read. */

/** One task as `get_scheduled_tasks` sends it. */
export interface ScheduledTask {
  id?: string;
  description?: string;
  scheduled_at?: string;
  status?: string;
  recurrence?: string;
  result?: string;
  error?: string;
  created_at?: string;
  /** The first occurrence's id, shared by every occurrence (igni-core #89). */
  series_id?: string;
  /** How its runs treat approvals; absent from a backend without run modes. */
  permission_mode?: string;
  /** The IANA zone `scheduled_at` is wall time in. */
  time_zone?: string;
  /** When it is due, ISO UTC. */
  due_at?: string;
  /** How many times a failed run is tried again (0–5). */
  retries?: number;
  /** The workflow it starts instead of a prompt; empty for a prompt. */
  workflow?: string;
  /** That workflow's input. */
  workflow_args?: Record<string, unknown>;
  /** The only secrets its runs' shell commands see; ``null`` or absent:
   *  every secret the VM holds. */
  secrets?: string[] | null;
}

export const isLive = (s?: string) => s === "pending" || s === "running";

/** "Next run" while waiting, "Ran" once it has, "Was due" when cancelled first. */
export function whenLabel(status: string): string {
  if (isLive(status)) return "Next run";
  return status === "cancelled" ? "Was due" : "Ran";
}

/** When a task is due: its UTC instant where the backend sends one (its
 *  `scheduled_at` is then wall time in the task's zone), else `scheduled_at`. */
export const dueOf = (t: ScheduledTask): string => t.due_at || t.scheduled_at || "";

/** The task whose runs and mode the backend keeps: its series. */
export const seriesOf = (t: ScheduledTask): string => t.series_id || t.id || "";

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A task's name: its description, or a placeholder for none. */
export const taskName = (t: ScheduledTask) => t.description || "(no description)";

/** Text a model wrote in markdown: a heading, a list, emphasis, a fence,
 *  a link, a quote or a table row. Anything else reads as plain output. */
const MARKDOWN = /^#{1,6}\s|^\s*[-*+]\s|^\s*\d+\.\s|\*\*[^*]+\*\*|^\x60{3}|\[[^\]]+\]\([^)]+\)|^>\s|^\|.*\|\s*$/m;

export const looksLikeMarkdown = (text: string) => MARKDOWN.test(text);

export type FilterKey = "active" | "all" | "completed" | "failed" | "cancelled";

export const FILTERS: { key: FilterKey; label: string; empty: string; match: (s: string) => boolean }[] = [
  { key: "active", label: "Active", empty: "Nothing waiting to run", match: isLive },
  { key: "all", label: "All", empty: "No tasks", match: () => true },
  { key: "completed", label: "Done", empty: "Nothing has finished yet", match: (s) => s === "completed" },
  { key: "failed", label: "Failed", empty: "Nothing has failed", match: (s) => s === "failed" },
  { key: "cancelled", label: "Cancelled", empty: "Nothing cancelled", match: (s) => s === "cancelled" },
];

export type SortKey = "live" | "soonest" | "name";

export const SORTS: { key: SortKey; label: string }[] = [
  { key: "live", label: "Waiting first" },
  { key: "soonest", label: "Soonest first" },
  { key: "name", label: "Name" },
];

export const COMPARE: Record<SortKey, (a: ScheduledTask, b: ScheduledTask) => number> = {
  // Pending/running first, then the latest due time within each band.
  live: (a, b) => {
    const band = (s?: string) => (isLive(s) ? 0 : 1);
    return band(a.status) - band(b.status) || dueOf(b).localeCompare(dueOf(a));
  },
  // A task with no time sinks to the bottom.
  soonest: (a, b) => (dueOf(a) || "￿").localeCompare(dueOf(b) || "￿"),
  name: (a, b) => (a.description || "").localeCompare(b.description || ""),
};
