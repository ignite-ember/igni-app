/**
 * A scheduled run's opening prompt, stored wrapped the way the model saw
 * it (igni-core's ``wrap_scheduled_prompt``), reads as the task's
 * description: the wrapper and its two paragraphs of meta are not the
 * person's words.
 */
import { describe, expect, it } from "vitest";

import { ChatItemFactory } from "./chatItemFactory";
import { ChatItemIds } from "./chatItemIds";
import { HistoryTurnMapper } from "./historyTurnMapper";
import { UserMessageText } from "./userMessageText";

const META =
  "This is a scheduled task firing on its own. Nobody is watching and no one will answer a question, " +
  "so do not ask one — make the most reasonable assumption, say which assumption you made, and finish.\n\n" +
  "If the task cannot be completed, report what stopped it. An unfinished report is useful; a question is not.\n\n";

const wrap = (description: string, task = ' task="a1b2c3d4"') => `<scheduled-run${task}>\n${META}${description}\n</scheduled-run>`;

describe("UserMessageText#scheduledRun", () => {
  it("is the description the wrapper holds, with or without a task id", () => {
    expect(new UserMessageText(wrap("nightly sync")).scheduledRun()).toBe("nightly sync");
    expect(new UserMessageText(wrap("nightly sync", "")).scheduledRun()).toBe("nightly sync");
  });

  it("keeps the description's own blank lines", () => {
    expect(new UserMessageText(wrap("pull the repos\n\nthen push")).scheduledRun()).toBe("pull the repos\n\nthen push");
  });

  it("is null for text that is not a scheduled run", () => {
    expect(new UserMessageText("nightly sync").scheduledRun()).toBeNull();
    expect(new UserMessageText(`<scheduled-run>\n${META}never closed`).scheduledRun()).toBeNull();
    expect(new UserMessageText(`see <scheduled-run>\nx\n</scheduled-run>`).scheduledRun()).toBeNull();
  });
});

describe("a run's first message from history", () => {
  const map = (content: string) =>
    new HistoryTurnMapper(new ChatItemFactory(new ChatItemIds())).map({ role: "user", run_id: "r", content });

  it("reads as the description, after the turn's system-context line", () => {
    const item = map(`<system-context>Current datetime: 2026-11-29 03:00 CET</system-context>\n${wrap("nightly sync")}`);
    expect(item).toMatchObject({ kind: "user", text: "nightly sync" });
  });

  it("draws nothing for a wrapper with no description", () => {
    expect(map(`<scheduled-run>\n${META}\n</scheduled-run>`)).toBeNull();
  });

  it("leaves a typed message that mentions the tag alone", () => {
    expect(map("what does <scheduled-run> do?")).toMatchObject({ kind: "user", text: "what does <scheduled-run> do?" });
  });
});
