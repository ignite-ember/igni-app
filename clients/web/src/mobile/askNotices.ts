/**
 * An ask arriving while igni mobile is open (SRV-5).
 *
 * When an agent's ask starts waiting in DocChain, igni server tells each
 * approver with an `approval` notification from DocChain's extension, and
 * wakes their notification stream with an `approval` event within
 * seconds. igni follows that stream and moves its counts
 * (`notifications_changed`); here a rise in DocChain's unread count reads
 * the asks again at once, rather than at the next minute's read
 * (approvals.ts). Push, for a closed app, is APP-12's.
 *
 * On the phone the ask itself waits under Waiting on You, and counts on
 * the Inbox tab as waiting. So, once the asks are read again, the
 * `approval` notifications that announced them are marked read, and the
 * Inbox's list leaves them out (`isAskNotice`): one ask counts once and
 * shows once. Nothing changes for the desktop or the web.
 */
import { useEffect, useMemo } from "react";

import type { FloorNotification, NotificationCounts } from "../notifications/model";
import type { IgniClient } from "../protocol/client";
import { refreshApprovals } from "./approvals";

/** DocChain's extension, which the notification comes from. */
export const DOCCHAIN = "igni.docchain";
/** The kind igni server gives a notification of an ask waiting. */
export const APPROVAL = "approval";

/** Whether a notification is one announcing an ask that the phone shows under Waiting on You. */
export function isAskNotice(row: Pick<FloorNotification, "source" | "kind">): boolean {
  return row.source === DOCCHAIN && row.kind === APPROVAL;
}

type Client = Pick<IgniClient, "rpc">;

/**
 * igni's counts, as they come: each time DocChain's unread count moves up
 * from what was last seen (the first count included, when it isn't zero),
 * the asks are read again and their notices marked read.
 */
export class AskNoticeFollower {
  private before = 0;
  private busy: Promise<void> | null = null;

  constructor(private readonly client: Client) {}

  /** The counts moved; answers the catching up it started, if any. */
  counts(counts: NotificationCounts): Promise<void> | null {
    const now = counts.by_source[DOCCHAIN] ?? 0;
    const rose = now > this.before;
    this.before = now;
    if (!rose || this.busy) return null;
    this.busy = this.caughtUp()
      .catch(() => {
        // The minute's read, or the next count, catches up.
      })
      .finally(() => (this.busy = null));
    return this.busy;
  }

  /** Read the asks again, then mark read the notifications that announced them. */
  private async caughtUp(): Promise<void> {
    await refreshApprovals();
    const listed = await this.client.rpc<{ notifications?: FloorNotification[] }>("notifications_list");
    const ids = (listed?.notifications ?? []).filter((row) => isAskNotice(row) && !row.read).map((row) => row.id);
    if (ids.length) await this.client.rpc("notifications_mark_read", { ids });
  }
}

/** On the phone (`on`), follow the window's notification counts for asks arriving. */
export function useAskArrivals(client: Client, counts: NotificationCounts, on: boolean): void {
  const follower = useMemo(() => new AskNoticeFollower(client), [client]);
  useEffect(() => {
    if (on) void follower.counts(counts);
  }, [follower, counts, on]);
}
