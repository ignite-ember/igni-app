// @vitest-environment jsdom
/**
 * The conversation's own controls — the button back to the latest
 * message.
 *
 * Contracts worth pinning:
 *   • It is the kit's bare icon button, drawn with the app's own
 *     arrow icon, and it names its target: "Scroll to latest".
 *   • It shows only when the view has left the bottom, and it goes
 *     back there.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { VirtuosoMockContext } from "react-virtuoso";

import type { TranscriptScroll } from "../chat/useTranscriptScroll";
import { ConversationList } from "./ConversationList";

afterEach(cleanup);

function fakeScroll(stickToBottom: boolean, scrollToBottom = vi.fn()) {
  return {
    virtuosoRef: { current: null },
    topIndexRef: { current: 0 },
    scrollEl: null,
    setScrollEl: () => {},
    tellScroll: () => {},
    follow: {
      followOutput: false,
      atBottomStateChange: () => {},
      totalListHeightChanged: () => {},
      scrollerRef: () => {},
    },
    scrollToBottom,
    stickToBottom,
  } as unknown as TranscriptScroll;
}

function renderList(scroll: TranscriptScroll) {
  return render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 4000, itemHeight: 40 }}>
      <ConversationList
        items={[]}
        transcript={(() => ({ assistantTextForStats: () => "" })) as never}
        runPhase="idle"
        processing={false}
        pulsingItemId={null}
        handlers={{} as never}
        scroll={scroll}
        atBottomNow={() => true}
      />
    </VirtuosoMockContext.Provider>,
  );
}

describe("the scroll-to-latest button", () => {
  it("is the kit's bare icon, named for where it goes", () => {
    renderList(fakeScroll(false));
    const button = screen.getByRole("button", { name: "Scroll to latest" });
    expect(button.className).toBe("button button--icon button--sm scroll-to-bottom");
    expect(button.getAttribute("title")).toBe("Scroll to latest");
    expect(button.querySelector("svg")).toBeTruthy();
  });

  it("goes back to the latest message", () => {
    const scrollToBottom = vi.fn();
    renderList(fakeScroll(false, scrollToBottom));
    fireEvent.click(screen.getByRole("button", { name: "Scroll to latest" }));
    expect(scrollToBottom).toHaveBeenCalledTimes(1);
  });

  it("is gone while the view is at the bottom", () => {
    renderList(fakeScroll(true));
    expect(screen.queryByRole("button", { name: "Scroll to latest" })).toBeNull();
  });
});
