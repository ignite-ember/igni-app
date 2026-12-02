// @vitest-environment jsdom
/**
 * A team run in the transcript: the conversation's own activity form,
 * once per sub-agent, stacked and drawn exactly as a single agent's is —
 * with the v1.0.7 controls and figures back around it: Stop team in a
 * header with the team's totals, and over each agent's form its status
 * word, tool counts, tokens, Stop and Retry (with its prompt editor).
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { activityDisclosure } from "../../chat/activityDisclosure";
import type { ActivityGroup } from "../../chat/activityGroups";
import type { OrchestrateItem } from "../../chat/chatItem";
import { ChatItemIds } from "../../chat/chatItemIds";
import { OrchestrateAgentTree } from "../../chat/orchestrateAgentTree";
import { TeamPanel } from "../../chat/orchestratePanel";
import type { OrchestrateEvent } from "../../protocol/orchestrateEvents";
import { ActivityGroupView } from "./ActivityGroupView";
import { ChatItemView } from "./ChatItemView";

let card = 0;

afterEach(() => cleanup());

/** A team run built from the events a live run sends, on a card of its own. */
function teamOf(events: OrchestrateEvent[]): OrchestrateItem {
  const tree = events.reduce((t, ev) => t.apply(ev), OrchestrateAgentTree.empty(new ChatItemIds()));
  card += 1;
  return { kind: "orchestrate", id: 1, cardId: `c${card}`, agents: tree.agents, order: tree.order, streaming: true };
}

const STARTED: OrchestrateEvent[] = [
  {
    type: "agent_started",
    agent_path: "secrets",
    agent: "secrets",
    parent: null,
    run_id: "run-secrets",
    task: "Find any live keys in the repo, then check whether .env is ignored.",
  },
  { type: "agent_started", agent_path: "deps", agent: "deps", parent: null, run_id: "run-deps" },
  { type: "tool_started", agent_path: "secrets", tool: "rg", tool_call_id: "s-1", args: "{pattern: 'sk-'}" },
];

const DONE: OrchestrateEvent[] = [
  ...STARTED,
  { type: "content_preview", agent_path: "secrets", text: "Found a live key." },
  { type: "tool_completed", agent_path: "secrets", tool: "rg", tool_call_id: "s-1", result: ".env:4", is_error: false },
  { type: "agent_completed", agent_path: "secrets", is_error: false },
];

const forms = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>(".orch-agent-form")];

/** The form's markup with the per-render ids taken out, for comparing two forms. */
const shape = (el: Element) => el.outerHTML.replace(/_r_\w+_/g, "ID");

describe("a team run", () => {
  it("stacks the conversation's own form, once per agent, under the team's head", () => {
    const { container } = render(<ChatItemView item={teamOf(STARTED)} />);
    const stack = container.querySelector(".orchestrate-stack");
    expect([...(stack?.children ?? [])].map((child) => child.className)).toEqual([
      "orchestrate-head orch-team-head",
      "orch-agent-form status-running",
      "orch-agent-form status-running",
    ]);
    expect(container.querySelectorAll(".activity-group")).toHaveLength(2);
    expect(container.querySelector(".orch-totals")?.textContent).toBe("2 agents · 2 running · 1 tool");
  });

  it("draws an agent's form exactly as the chat draws the same group on its own", () => {
    const item = teamOf(DONE);
    const { container } = render(<ChatItemView item={item} />);
    const teamForm = forms(container)[0].querySelector(".activity-group") as Element;

    const group: ActivityGroup = TeamPanel.of(item).cards[0].group;
    const alone = render(<ActivityGroupView group={group} running={false} />);
    const single = alone.container.querySelector(".activity-group") as Element;

    expect(shape(teamForm).replace(/\d+s/g, "Ns")).toBe(shape(single).replace(/\d+s/g, "Ns"));
  });

  it("starts collapsed, with the right-pointing chevron and the latest thought", () => {
    const { container } = render(<ChatItemView item={teamOf(DONE)} />);
    const form = forms(container)[0];
    const head = form.querySelector(".activity-head") as HTMLElement;
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(form.querySelector(".activity-body")?.hasAttribute("hidden")).toBe(true);
    expect(form.querySelector(".activity-thought-line")?.textContent).toContain("Found a live key.");
    expect(form.querySelector(".activity-thinking-toggle")?.textContent).toBe("All thinking");
  });

  it("opens with its own head, the way a single agent's does", () => {
    const item = teamOf(DONE);
    const { container } = render(<ChatItemView item={item} />);
    const head = forms(container)[0].querySelector(".activity-head") as HTMLElement;
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    // The task, the thought and the call.
    expect(forms(container)[0].querySelectorAll(".activity-step")).toHaveLength(3);
    activityDisclosure.set(TeamPanel.of(item).cards[0].group.key, false);
  });

  it("shows a running agent's live step in its head", () => {
    const { container } = render(<ChatItemView item={teamOf(STARTED)} />);
    const running = forms(container)[0];
    expect(running.querySelector(".activity-live-dot")).not.toBeNull();
    expect(running.querySelector(".activity-tool-name")?.textContent).toBe("rg");
  });

  it("shows a failed agent's failure as a single agent's form does", () => {
    const { container } = render(
      <ChatItemView
        item={teamOf([
          ...STARTED,
          { type: "tool_completed", agent_path: "secrets", tool: "rg", tool_call_id: "s-1", result: "Error", is_error: true },
          { type: "agent_completed", agent_path: "secrets", is_error: true },
        ])}
      />,
    );
    const failed = forms(container)[0];
    expect(failed.querySelector(".activity-group")?.classList.contains("failed")).toBe(true);
    expect(failed.querySelector(".activity-chip.activity-failed")).not.toBeNull();
  });

  it("draws nothing before the first agent starts", () => {
    const { container } = render(<ChatItemView item={teamOf([])} />);
    expect(container.innerHTML).toBe("");
  });

  it("names the agent in the first chip of its row, running or done", () => {
    const running = render(<ChatItemView item={teamOf(STARTED)} />);
    const chip = (c: HTMLElement) => forms(c)[0].querySelector(".activity-label > .activity-chip:first-child");
    expect(chip(running.container)?.textContent).toBe("secrets");
    running.unmount();

    const done = render(<ChatItemView item={teamOf(DONE)} />);
    expect(chip(done.container)?.textContent).toBe("secrets");
    expect(forms(done.container)[1].querySelector(".activity-agent-chip")?.textContent).toBe("deps");
  });

  it("opens the task the agent was given, as a thought step opens", () => {
    const item = teamOf(DONE);
    const { container } = render(<ChatItemView item={item} />);
    const form = forms(container)[0];
    fireEvent.click(form.querySelector(".activity-head") as HTMLElement);
    const toggle = form.querySelector(".activity-step .thinking-toggle") as HTMLElement;
    expect(toggle.textContent?.trim()).toBe("Task");
    expect(form.querySelector(".msg-thinking")).toBeNull();
    fireEvent.click(toggle);
    expect(form.querySelector(".msg-thinking")?.textContent).toContain("check whether .env is ignored");
    activityDisclosure.set(TeamPanel.of(item).cards[0].group.key, false);
  });

  it("does not count the task as a thought, nor preview it", () => {
    const { container } = render(<ChatItemView item={teamOf(DONE)} />);
    const form = forms(container)[0];
    expect(form.querySelector(".activity-chips")?.textContent).toContain("1thought");
    expect(form.querySelector(".activity-thought-line")?.textContent).not.toContain("check whether");
  });
});

describe("a team run's controls and figures", () => {
  const team = () => ({ stopTeam: vi.fn(), stopAgent: vi.fn(), retryAgent: vi.fn() });

  const FAILED: OrchestrateEvent[] = [
    ...STARTED,
    { type: "tool_completed", agent_path: "secrets", tool: "rg", tool_call_id: "s-1", result: "Error", is_error: true },
    { type: "agent_completed", agent_path: "secrets", is_error: true, input_tokens: 3200, output_tokens: 410 },
  ];

  it("offers Stop team while the team runs, and it stops the team", () => {
    const h = team();
    render(<ChatItemView item={teamOf(STARTED)} handlers={{ team: h }} />);
    const stop = screen.getByRole("button", { name: "Stop team" });
    fireEvent.click(stop);
    expect(h.stopTeam).toHaveBeenCalledTimes(1);
  });

  it("offers no Stop team once the run has ended", () => {
    const item = teamOf([...DONE, { type: "agent_completed", agent_path: "deps", is_error: false }]);
    render(<ChatItemView item={item} handlers={{ team: team() }} />);
    expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop team" })).toBeNull();
  });

  it("offers each running agent its own Stop, which stops that agent only", () => {
    const h = team();
    render(<ChatItemView item={teamOf(STARTED)} handlers={{ team: h }} />);
    const stop = screen.getByRole("button", { name: "Stop secrets" });
    expect(stop.textContent).toBe("Stop");
    fireEvent.click(stop);
    expect(h.stopAgent).toHaveBeenCalledWith("run-secrets");
    expect(h.stopTeam).not.toHaveBeenCalled();
  });

  it("says each agent's status in words", () => {
    const { container } = render(<ChatItemView item={teamOf(FAILED)} handlers={{ team: team() }} />);
    const words = [...container.querySelectorAll(".orch-agent-status")].map((el) => [el.textContent, el.className]);
    expect(words).toEqual([
      ["error", "orch-agent-status status-error"],
      ["running", "orch-agent-status status-running"],
    ]);
  });

  it("counts an agent's tools and shows its tokens in and out", () => {
    const { container } = render(<ChatItemView item={teamOf(FAILED)} handlers={{ team: team() }} />);
    const bar = forms(container)[0].querySelector(".orch-agent-bar") as HTMLElement;
    expect(bar.querySelector(".count-error")?.textContent).toBe("1✗");
    expect(bar.querySelector(".count-tokens")?.textContent).toBe("↓ 3.2k · ↑ 410");
    const running = render(<ChatItemView item={teamOf(STARTED)} />).container;
    expect(forms(running)[0].querySelector(".count-running")?.textContent).toBe("1●");
  });

  it("offers Retry on a failed agent, with the prompt editor, and retries with the edited task", () => {
    const h = team();
    render(<ChatItemView item={teamOf(FAILED)} handlers={{ team: h }} />);
    expect(screen.queryByRole("button", { name: "Stop secrets" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry deps" })).toBeNull();
    const retry = screen.getByRole("button", { name: "Retry secrets" });
    expect(retry.textContent).toBe("Retry");
    fireEvent.click(retry);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toContain("Find any live keys");
    fireEvent.change(box, { target: { value: "Only check .env" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry secrets with this prompt" }));
    expect(h.retryAgent).toHaveBeenCalledWith("secrets", "Only check .env");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("closes the retry editor on Cancel without retrying", () => {
    const h = team();
    render(<ChatItemView item={teamOf(FAILED)} handlers={{ team: h }} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry secrets" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(h.retryAgent).not.toHaveBeenCalled();
  });
});
