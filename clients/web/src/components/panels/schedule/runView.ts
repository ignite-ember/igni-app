/** How a scheduled task's run mode and its runs read on the task's page. */

import type { RunMode, RunOutcome, ScheduledRun } from "../../../protocol/scheduledRuns";

export interface RunModeOption {
  value: RunMode;
  label: string;
  /** One line: what a run in this mode does at an approval. */
  desc: string;
}

/** The three run modes, in the order the control lists them. */
export const RUN_MODE_OPTIONS: readonly RunModeOption[] = [
  {
    value: "default",
    label: "Execute",
    desc: "Pauses the run at anything that needs approval and asks you.",
  },
  {
    value: "bypassPermissions",
    label: "Auto",
    desc: "Runs without asking. Your deny rules and secret protection still apply.",
  },
  {
    value: "dontAsk",
    label: "Don't ask",
    desc: "Never asks: anything without an allow rule is refused, and the run goes on.",
  },
];

/** A permission mode by its run-mode name; an unknown one by its own. */
export function modeLabel(mode: string): string {
  return RUN_MODE_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
}

/** What a run's outcome says on its row. */
export const OUTCOME_LABEL: Record<RunOutcome, string> = {
  running: "Running",
  succeeded: "Finished",
  failed: "Failed",
  waiting: "Needs you",
  gave_up: "Gave up",
};

/** "42s", "3m 05s", "1h 02m"; empty for a run with no time yet. */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) return "";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "812 tokens", "12.4k tokens"; empty for none. */
export function formatTokens(tokens: number): string {
  if (!(tokens > 0)) return "";
  if (tokens < 1000) return `${tokens} tokens`;
  return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}k tokens`;
}

/** What a clamped run says: the mode the organisation held it to. */
export function clampNote(run: Pick<ScheduledRun, "clamped" | "effectiveMode">): string {
  if (!run.clamped) return "";
  return `clamped to ${modeLabel(run.effectiveMode || "default")} by your organisation's policy`;
}

/** The note under the mode control when the policy held the latest run
 *  back from the mode its task asks; empty otherwise. */
export function policyNote(runs: readonly Pick<ScheduledRun, "clamped" | "effectiveMode" | "mode">[]): string {
  const latest = runs[0];
  if (!latest?.clamped) return "";
  return (
    `Your organisation's policy does not allow ${modeLabel(latest.mode)} now, ` +
    `so the last run ran as ${modeLabel(latest.effectiveMode || "default")}.`
  );
}
