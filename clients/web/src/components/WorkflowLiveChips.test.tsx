// @vitest-environment jsdom
/**
 * A running workflow scrolled out of view gets a chip just above the
 * composer; the chip brings it back, and goes when the run ends or
 * comes into view.
 */

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { VirtuosoMockContext, type VirtuosoHandle } from "react-virtuoso";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatItem, WorkflowItem } from "../chat/chatItem";
import { ChatItemFactory } from "../chat/chatItemFactory";
import { ChatItemIds } from "../chat/chatItemIds";
import { ChatTranscript } from "../chat/chatTranscript";
import type { TranscriptScroll } from "../chat/useTranscriptScroll";
import { WorkflowRunModel } from "../chat/workflowRun";
import { parseWorkflowEvent, type WorkflowEvent } from "../protocol/workflowEvents";
import { ConversationList } from "./ConversationList";
import { WorkflowLiveChips, workflowInView } from "./WorkflowLiveChips";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Boxes for the scroller (0–120px) and the run's container (at ``runTop``). */
function placeRun(runTop: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const at = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 600, width: 600, height, x: 0, y: top, toJSON: () => ({}) });
    if (this.classList.contains("workflow-run")) return at(runTop, 80) as DOMRect;
    return at(0, 120) as DOMRect;
  });
}

const factory = new ChatItemFactory(new ChatItemIds());

function events(lines: [string, Record<string, unknown>][]): WorkflowEvent[] {
  return lines.flatMap(([type, payload], seq) => parseWorkflowEvent({ workflow_run_id: "wf_c", name: "refactor", ts: 1_000 * seq, seq, type, payload }) ?? []);
}

const RUNNING = events([
  ["workflow_started", { name: "refactor" }],
  ["phase_started", { phase_id: "p1", title: "Assess" }],
  ["phase_completed", { phase_id: "p1", status: "completed" }],
  ["phase_started", { phase_id: "p2", title: "Design" }],
  ["agent_started", { id: "a1", label: "one" }],
  ["agent_completed", { id: "a1", status: "completed" }],
  ["agent_started", { id: "a2", label: "two" }],
]);

const ENDED = [...RUNNING, ...events([["workflow_completed", { status: "completed" }]]).map((e) => ({ ...e, seq: 99 }))];

function workflow(evs: WorkflowEvent[]): WorkflowItem {
  return { kind: "workflow", id: 9_999, run: WorkflowRunModel.fromEvents(evs)!.state };
}

const users = (n: number): ChatItem[] => Array.from({ length: n }, (_, i) => factory.user(`message ${i}`));

function scrollOf(stickToBottom = true): TranscriptScroll {
  return {
    virtuosoRef: createRef<VirtuosoHandle>(),
    topIndexRef: { current: 0 },
    scrollEl: null,
    setScrollEl: () => {},
    tellScroll: () => {},
    follow: { followOutput: false, atBottomStateChange: () => {}, totalListHeightChanged: () => {}, scrollerRef: () => {} },
    scrollToBottom: () => {},
    stickToBottom,
  };
}

function list(items: ChatItem[], stickToBottom = true) {
  return (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 120, itemHeight: 40 }}>
      <ConversationList
        items={items}
        transcript={(its) => new ChatTranscript(its, factory)}
        runPhase="idle"
        processing={false}
        pulsingItemId={null}
        handlers={{}}
        scroll={scrollOf(stickToBottom)}
        atBottomNow={() => true}
      />
    </VirtuosoMockContext.Provider>
  );
}

const chips = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".workflow-live-chip")];

describe("the running workflow's chip", () => {
  it("shows while the run is out of view, naming it and where it is, with a live dot", () => {
    placeRun(800);
    const { container } = render(list([...users(20), workflow(RUNNING)]));
    expect(chips(container).map((c) => c.textContent)).toEqual(["refactor · Design 1/2"]);
    expect(chips(container)[0].querySelector(".activity-live-dot")).not.toBeNull();
    expect(chips(container)[0].className).toContain("button button--secondary button--sm");
  });

  it("is not there while the run is in view, even partly", () => {
    for (const top of [0, 100, -60]) {
      placeRun(top);
      const { container, unmount } = render(list([workflow(RUNNING), ...users(20)]));
      expect(chips(container)).toHaveLength(0);
      unmount();
    }
  });

  it("shows for a run just above or just below the view", () => {
    for (const top of [-80, 120]) {
      placeRun(top);
      const { container, unmount } = render(list([workflow(RUNNING), ...users(20)]));
      expect(chips(container)).toHaveLength(1);
      unmount();
    }
  });

  it("follows a scroll that brings the run into view", async () => {
    placeRun(800);
    const { container } = render(list([...users(20), workflow(RUNNING)]));
    expect(chips(container)).toHaveLength(1);
    placeRun(10);
    fireEvent.scroll(container.querySelector(".conversation")!);
    await waitFor(() => expect(chips(container)).toHaveLength(0));
  });

  it("comes when a run starts out of view, without a scroll", () => {
    placeRun(800);
    const { container, rerender } = render(list(users(20)));
    expect(chips(container)).toHaveLength(0);
    rerender(list([...users(20), workflow(RUNNING)]));
    expect(chips(container)).toHaveLength(1);
  });

  it("goes when the run ends, without a scroll", () => {
    placeRun(800);
    const { container, rerender } = render(list([...users(20), workflow(RUNNING)]));
    expect(chips(container)).toHaveLength(1);
    rerender(list([...users(20), workflow(ENDED)]));
    expect(chips(container)).toHaveLength(0);
  });

  it("sits above the scroll-to-latest button while that shows", () => {
    placeRun(800);
    const { container } = render(list([...users(20), workflow(RUNNING)], false));
    expect(container.querySelector(".workflow-live-chips")?.classList.contains("raised")).toBe(true);
    expect(container.querySelector(".scroll-to-bottom")).not.toBeNull();
  });
});

describe("WorkflowLiveChips", () => {
  it("brings the run's row into view on a click", () => {
    const onJump = vi.fn();
    const run = WorkflowRunModel.fromEvents(RUNNING)!.state;
    const { getByRole } = render(<WorkflowLiveChips runs={[{ row: 7, run }]} onJump={onJump} />);
    fireEvent.click(getByRole("button", { name: "Show refactor · Design 1/2" }));
    expect(onJump).toHaveBeenCalledWith(7);
  });

  it("draws nothing with no run out of view, and sits low by default", () => {
    expect(render(<WorkflowLiveChips runs={[]} onJump={vi.fn()} />).container.innerHTML).toBe("");
    const run = WorkflowRunModel.fromEvents(RUNNING)!.state;
    const { container } = render(<WorkflowLiveChips runs={[{ row: 1, run }]} onJump={vi.fn()} />);
    expect(container.querySelector(".workflow-live-chips")?.classList.contains("raised")).toBe(false);
  });
});

describe("workflowInView", () => {
  it("counts every run as shown before there is a scroller, and an undrawn run as not", () => {
    expect(workflowInView(null, "wf_c")).toBe(true);
    const scroller = document.createElement("div");
    expect(workflowInView(scroller, "wf_c")).toBe(false);
    const other = document.createElement("div");
    other.className = "workflow-run";
    other.dataset.workflowRun = "wf_other";
    scroller.append(other);
    placeRun(0);
    expect(workflowInView(scroller, "wf_c")).toBe(false);
    expect(workflowInView(scroller, "wf_other")).toBe(true);
  });
});
