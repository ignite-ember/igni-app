/**
 * What is waiting on you, in a sheet down the right.
 *
 * It opens over the app and closes again, and what was underneath is
 * still there: "is anybody waiting on me" gets asked between other
 * pieces of work and should be answerable without abandoning them.
 *
 * Like every page, its header row stays put and the list fades under it
 * (`FadeScroll`). The list is the floor's, not an extension's: igni's
 * backend merges what igni server delivered with what extensions on
 * this machine told it (igni server's `docs/service-identity.md` §10).
 * Opening a row follows what it reaches ({@link NotificationActions})
 * and marks it read where it lives; the backend knows which.
 */
import { useEffect, useState } from "react";

import type { CategoryKey } from "../notifications/category";
import { CategoryFilter } from "../notifications/categoryFilter";
import type { FloorNotification, NotificationCounts } from "../notifications/model";
import type { NotificationAction } from "../notifications/notificationAction";
import { NotificationActions } from "../notifications/notificationActions";
import { NotificationCategories } from "../notifications/categories";
import { useFloorNotifications } from "../notifications/useFloorNotifications";
import type { IgniClient } from "../protocol/client";
import { CategoryChips } from "./CategoryChips";
import { CloseIcon } from "./Icons";
import { NotificationList } from "./NotificationList";
import { Button } from "./page/Button";
import { FadeScroll } from "./page/FadeScroll";
import { PageEmpty } from "./page/PageEmpty";
import { isAskNotice, usePhoneLayout, IosScreen, IosSegmented, NavButton, PhoneApprovalsInbox } from "../mobile";
import { PageLoading } from "./page/PageLoading";
import { PageTabs } from "./page/PageTabs";

type Show = "all" | "unread";

const TABS = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
] as const;

export function NotificationsPanel({
  client,
  sourceName,
  actions = NotificationActions.NONE,
  onCountsChanged,
  onClose,
}: {
  client: IgniClient;
  /** The extension's name, for its id. */
  sourceName?: (source: string) => string;
  /** What each row reaches. Following one closes the panel on the way,
   *  so it does not cover the answer. */
  actions?: NotificationActions;
  /** The counts, every time this learns them — marking something read
   *  moves every badge, not only this list. */
  onCountsChanged?: (counts: NotificationCounts) => void;
  onClose: () => void;
}) {
  const feed = useFloorNotifications(client, onCountsChanged);
  // igni mobile's Inbox tab: a screen of its own, not a sheet over the chat.
  const phone = usePhoneLayout();
  const [show, setShow] = useState<Show>("all");
  const [category, setCategory] = useState<CategoryKey | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // On the phone an ask shows under Waiting on You, not again as the
  // notification that announced it (mobile/askNotices.ts).
  const rows = phone ? feed.rows.filter((row) => !isAskNotice(row)) : feed.rows;
  const filter = new CategoryFilter(rows, (row) => NotificationCategories.forFloor(row, actions.forFloor(row)));
  const only = filter.active(category);
  const shown = filter.apply(show === "unread" ? rows.filter((row) => !row.read) : rows, only);
  const follow = (row: FloorNotification, action: NotificationAction) => {
    // Opening it is what reading it means.
    if (!row.read) void feed.markRead([row.id]);
    action.run();
    onClose();
  };

  const chrome = (
    <div className="notify-head">
      <div className="notify-titlebar">
        <div className="notify-heading">
          <h2 className="notify-title">Notifications</h2>
          <span className="notify-count">
            {feed.unread ? `${feed.unread} unread` : "nothing unread"}
          </span>
        </div>
        {!!feed.unread && (
          <Button size="sm" title="Mark everything as read" onClick={() => void feed.markAllRead()}>
            Mark all read
          </Button>
        )}
        <Button variant="icon" size="md" label="Close notifications" title="Close (Esc)" onClick={onClose}>
          <CloseIcon />
        </Button>
      </div>
      <PageTabs tabs={TABS} current={show} onSelect={setShow} />
      <CategoryChips chips={filter.chips()} current={only} onSelect={setCategory} />
    </div>
  );

  const body = (
    <>
      {feed.failed && (
        <p className="notify-error" role="status">
          {feed.failed}
        </p>
      )}
      {feed.loaded ? (
        <NotificationList
          rows={shown}
          sourceName={sourceName}
          actions={actions}
          onFollow={follow}
          onMarkRead={(row) => void feed.markRead([row.id])}
          empty={
            show === "unread" && feed.rows.length ? (
              <PageEmpty
                title="Nothing unread"
                hint="Everything here has been read."
                action={<Button size="sm" onClick={() => setShow("all")}>Show all</Button>}
              />
            ) : undefined
          }
        />
      ) : (
        <PageLoading label="Reading notifications…" />
      )}
    </>
  );

  if (phone) {
    return (
      <div className="notify-panel notify-panel--ios" role="region" aria-label="Inbox">
        <IosScreen
          title="Inbox"
          trailing={
            feed.unread ? (
              <NavButton onClick={() => void feed.markAllRead()}>Mark All Read</NavButton>
            ) : undefined
          }
        >
          <p className="ios-large-subtitle">{feed.unread ? `${feed.unread} unread` : "Nothing unread"}</p>
          {/* What waits on the person's signed decision, first (APP-7). */}
          <PhoneApprovalsInbox />
          <div className="ios-control-slot">
            <IosSegmented options={TABS} value={show} onChange={setShow} label="Show" />
          </div>
          <CategoryChips chips={filter.chips()} current={only} onSelect={setCategory} />
          {body}
        </IosScreen>
      </div>
    );
  }

  return (
    <>
      {/* Dimmed rather than blocked: what is underneath is still the
          thing being worked on. */}
      <div className="notify-backdrop" onClick={onClose} />
      {/* A <div>, not an <aside>: `role="dialog"` is not allowed on
          <aside>. R683. */}
      <div className="notify-panel" role="dialog" aria-label="Notifications" aria-modal="false">
        <FadeScroll chrome={chrome} className="notify-body">
          {body}
        </FadeScroll>
      </div>
    </>
  );
}
