import { useCallback, useEffect, useState } from "react";
import type { IgniClient } from "../protocol/client";

export interface GroupPolicy {
  group_id: string | null;
  group_name: string | null;
  fetched_at: string | null;
  entry_count: number;
  default_model: string | null;
}

type Tone = "muted" | "good";

export interface GroupBadge {
  label: string;
  tone: Tone;
  detail: string;
}

/**
 * What the footer pill says.
 *
 * Somebody whose agents come from their organisation should be able to
 * see whose they are without asking an admin, so the group's name is the
 * label.
 *
 * There is nothing to act on here any more. The pill used to show a
 * count of pending conflicts — the group had changed something under a
 * local edit and was waiting on "yours or theirs" — and clicking opened
 * a panel to answer them. Group entries are now read from the policy
 * cache and a same-named project file simply outranks them, so nothing
 * is copied into the project and nothing can diverge. No copy, no
 * conflict, no question.
 */
export function classify(policy: GroupPolicy | null): GroupBadge {
  if (!policy || !policy.group_name) {
    return {
      label: "none",
      tone: "muted",
      detail: "You are not in a group — agents come from this machine",
    };
  }

  const parts = [`${policy.entry_count} entries`];
  if (policy.default_model) parts.push(policy.default_model);
  return {
    label: policy.group_name,
    tone: "good",
    detail: parts.join(" · "),
  };
}

/** How soon a group policy that could not be asked for is asked again. */
export const GROUP_RETRY_MS = 3_000;

/** How often the group policy is asked for once it is known. */
export const GROUP_POLL_MS = 60_000;

/**
 * The group this person is in, polled, as a badge the account row shows.
 *
 * A call that fails (the socket not open yet, a reconnect) keeps what
 * was known and asks again soon; `refreshKey` changing asks at once
 * (the backend's status arriving, the group's pack applied).
 */
export function useGroupBadge(client: Pick<IgniClient, "rpc">, refreshKey = ""): GroupBadge {
  const [policy, setPolicy] = useState<GroupPolicy | null>(null);
  const [failures, setFailures] = useState(0);

  const refresh = useCallback(async () => {
    try {
      setPolicy(await client.rpc<GroupPolicy>("get_group_policy"));
      setFailures(0);
    } catch {
      setFailures((n) => n + 1);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
    // The pack is revalidated when a dialogue starts and on a
    // five-minute timer, so a slow poll; nothing here changes second to
    // second.
    const interval = setInterval(() => void refresh(), GROUP_POLL_MS);
    return () => clearInterval(interval);
  }, [refresh, refreshKey]);

  useEffect(() => {
    if (failures === 0) return;
    const timer = setTimeout(() => void refresh(), GROUP_RETRY_MS);
    return () => clearTimeout(timer);
  }, [failures, refresh]);

  return classify(policy);
}
