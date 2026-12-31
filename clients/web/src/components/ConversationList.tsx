import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

import { activityDisclosure } from "../chat/activityDisclosure";
import { TranscriptRows } from "../chat/activityGroups";
import { liveStepIndexes } from "../chat/activitySteps";
import type { ChatItem } from "../chat/chatItem";
import type { ChatTranscript } from "../chat/chatTranscript";
import { liveWorkflowsOutOfView } from "../chat/workflowPanel";
import { isProcessing, phaseLabel, shouldShowSpinner, type RunPhase } from "../chat/runPhase";
import { AT_BOTTOM_THRESHOLD, type TranscriptScroll } from "../chat/useTranscriptScroll";
import { ActivityGroupView } from "./chatItems/ActivityGroupView";
import { ChatItemView } from "./chatItems/ChatItemView";
import type { ChatItemHandlers } from "./chatItems/handlers";
import { ArrowDownIcon } from "./Icons";
import { Button } from "./page/Button";
import { WorkflowLiveChips, workflowInView } from "./WorkflowLiveChips";
import { isMobileApp } from "../mobile";

/** Room above the first message, so its edit/delete chip clears the
 *  frosted header's drag region, plus 20px of air. Same as
 *  ``.conversation > .col``'s top padding. */
const HEADER_SPACER_PX = 98;

/** How far past the viewport Virtuoso renders, each way. */
const OVERSCAN = { top: 400, bottom: 800 } as const;

/** On a phone, 35 screens each way: all of most chats. A row that comes in
 *  above while a finger scrolls has a guessed height until it is measured,
 *  and what is on screen is a frame out of place by the difference (246 px
 *  on an iPhone, for each row). Rows already there move nothing, and iOS
 *  scrolls them at its own 120 frames a second. */
const PHONE_OVERSCAN = { top: 30_000, bottom: 30_000 } as const;

/** The typing indicator under the last message while a run is live. */
function TypingFooter({ runPhase }: { runPhase: RunPhase }) {
  if (!shouldShowSpinner(runPhase)) return null;
  return (
    <div className="chat-row">
      <div className="typing-indicator" aria-live="polite">
        <span className="typing-dots">
          <span />
          <span />
          <span />
        </span>
        <span className="typing-label">{phaseLabel(runPhase)}</span>
        {isProcessing(runPhase) && <span className="typing-hint">Esc to cancel</span>}
      </div>
    </div>
  );
}

/**
 * ``handle`` with item indexes in place of row indexes: the scroll and
 * search hooks name items, the list draws rows.
 */
function itemIndexHandle(handle: () => VirtuosoHandle | null, rowOf: (item: number) => number): VirtuosoHandle {
  type Location = Parameters<VirtuosoHandle["scrollToIndex"]>[0];
  const toRow = (loc: Location): Location => {
    if (typeof loc === "number") return rowOf(loc);
    if (typeof loc === "object" && typeof loc.index === "number") return { ...loc, index: rowOf(loc.index) };
    return loc;
  };
  return {
    scrollToIndex: (loc) => handle()?.scrollToIndex(toRow(loc)),
    scrollIntoView: (loc) =>
      handle()?.scrollIntoView(typeof loc.index === "number" ? { ...loc, index: rowOf(loc.index) } : loc),
    scrollTo: (opts) => handle()?.scrollTo(opts),
    scrollBy: (opts) => handle()?.scrollBy(opts),
    getState: (cb) => handle()?.getState(cb),
    autoscrollToBottom: () => handle()?.autoscrollToBottom(),
  };
}

/**
 * The conversation as a virtualized list, and the button back to its
 * end when the person has scrolled away from it.
 *
 * Following the tail is Virtuoso's ``followOutput``, gated on its "at
 * bottom" agreeing with the page (``chat/followOutput``), and never
 * ``smooth`` so streaming does not visibly chase tokens.
 *
 * Its rows are the items with each run of tools and thinking gathered
 * into one activity group (``chat/activityGroups``).
 */
export function ConversationList({
  items,
  transcript,
  runPhase,
  processing,
  pulsingItemId,
  handlers,
  scroll,
  atBottomNow,
  awaitingApproval = false,
}: {
  items: ChatItem[];
  transcript: (items: ChatItem[]) => ChatTranscript;
  runPhase: RunPhase;
  processing: boolean;
  pulsingItemId: number | null;
  handlers: ChatItemHandlers;
  scroll: TranscriptScroll;
  /** ``ui.scroll.at_bottom`` as the model has it now. */
  atBottomNow: () => boolean;
  /** An approval waits in the composer for the running turn. */
  awaitingApproval?: boolean;
}) {
  const view = useMemo(() => transcript(items), [transcript, items]);
  const rows = useMemo(() => TranscriptRows.of(items), [items]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const listRef = useRef<VirtuosoHandle>(null);
  useImperativeHandle(
    scroll.virtuosoRef,
    () => itemIndexHandle(() => listRef.current, (i) => rowsRef.current.rowOfItem(i)),
    [],
  );
  // A run paused on an approval is still the turn's: its group stays live.
  const live = processing || awaitingApproval;
  // When each group and step ran, read off the rows as they are rebuilt.
  const clocks = useMemo(() => {
    const now = Date.now();
    const out = new Map<string, { start: number; end: number | null }>();
    for (const row of rows.rows) {
      if (row.kind !== "activity") continue;
      const running = live && row.group.tail;
      const clock = activityDisclosure.clock(row.group.key, running, now);
      activityDisclosure.stepClocks(row.group.key, liveStepIndexes(row.group.items, running), now);
      if (clock) out.set(row.group.key, { ...clock });
    }
    return out;
  }, [rows, live]);
  const searchGroup = pulsingItemId === null ? null : rows.groupOfItemId(pulsingItemId)?.key;
  // Stable unless the footer would change, so a streamed token or a
  // status tick does not hand Virtuoso a new Footer to remount.
  const components = useMemo(
    () => ({
      // igni mobile adds the status bar's height (`--conversation-head-space`
      // in theme.css): there the chat runs up under it.
      Header: () => (
        <div aria-hidden="true" style={{ height: `var(--conversation-head-space, ${HEADER_SPACER_PX}px)` }} />
      ),
      Footer: () => <TypingFooter runPhase={runPhase} />,
    }),
    [runPhase],
  );
  const { follow } = scroll;
  // The running workflows out of view, by id: a string, so a scroll
  // that changes nothing about them renders nothing.
  const [scrollerEl, setScrollerEl] = useState<HTMLElement | null>(null);
  const [hiddenRuns, setHiddenRuns] = useState("");
  const measureHiddenRuns = useCallback(() => {
    const hidden = liveWorkflowsOutOfView(rowsRef.current.rows, (id) => workflowInView(scrollerEl, id));
    setHiddenRuns(hidden.map((w) => w.run.workflowRunId).join(" "));
  }, [scrollerEl]);
  // A run that starts or ends without a scroll, and every scroll.
  useEffect(measureHiddenRuns, [rows, measureHiddenRuns]);
  useEffect(() => {
    if (!scrollerEl) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measureHiddenRuns);
    };
    scrollerEl.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scrollerEl.removeEventListener("scroll", onScroll);
    };
  }, [scrollerEl, measureHiddenRuns]);
  const hiddenIds = new Set(hiddenRuns.split(" "));
  const liveChips = liveWorkflowsOutOfView(rows.rows, (id) => !hiddenIds.has(id));

  return (
    <>
      <Virtuoso
        ref={listRef}
        className="conversation"
        data={rows.rows}
        // By id, so React reuses rows across edits and ChatItemView's memo holds.
        computeItemKey={(_idx, row) => row.key}
        followOutput={follow.followOutput}
        totalListHeightChanged={follow.totalListHeightChanged}
        atBottomThreshold={AT_BOTTOM_THRESHOLD}
        atBottomStateChange={follow.atBottomStateChange}
        rangeChanged={(range) => {
          scroll.topIndexRef.current = rowsRef.current.itemOfRow(range.startIndex);
        }}
        // Come to rest: where the top of the view is, once per stop.
        isScrolling={(moving) => {
          if (!moving) scroll.tellScroll(atBottomNow());
        }}
        scrollerRef={(el) => {
          follow.scrollerRef(el);
          scroll.setScrollEl(el as HTMLElement | null);
          setScrollerEl(el instanceof HTMLElement ? el : null);
        }}
        increaseViewportBy={isMobileApp() ? PHONE_OVERSCAN : OVERSCAN}
        itemContent={(_row, row) => {
          if (row.kind === "activity") {
            const { group } = row;
            const running = live && group.tail;
            const clock = clocks.get(group.key);
            return (
              <div className="chat-row">
                <ActivityGroupView
                  group={group}
                  running={running}
                  forceOpen={searchGroup === group.key}
                  startedAt={clock?.start ?? null}
                  endedAt={clock?.end ?? null}
                  handlers={handlers}
                />
              </div>
            );
          }
          const { item, index: idx } = row;
          // The blinking caret, on the live tail's reply only.
          const isStreamingTail = processing && idx === items.length - 1 && item.kind === "assistant";
          const isSearchTarget = item.id === pulsingItemId;
          return (
            <div
              className={`chat-row${isStreamingTail ? " streaming" : ""}${isSearchTarget ? " search-target" : ""}`}
            >
              <ChatItemView
                item={item}
                copyResponseText={item.kind === "stats" ? view.assistantTextForStats(idx) : undefined}
                handlers={handlers}
              />
            </div>
          );
        }}
        components={components}
      />
      <WorkflowLiveChips
        runs={liveChips}
        raised={!scroll.stickToBottom}
        onJump={(row) => listRef.current?.scrollToIndex({ index: row, align: "start", behavior: "smooth" })}
      />
      {!scroll.stickToBottom && (
        <Button
          variant="icon"
          size="sm"
          className="scroll-to-bottom"
          label="Scroll to latest"
          title="Scroll to latest"
          onClick={scroll.scrollToBottom}
        >
          <ArrowDownIcon size={14} />
        </Button>
      )}
    </>
  );
}
