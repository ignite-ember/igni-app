# Unreleased

What is merged on main since the last release. At the release it moves into `docs/releases/v<version>.md`.

## What changed

### Your cloud says when it is waiting for room

**When your organisation's cloud has no room to start your igni, the app now says so and keeps your place in line**,
instead of "Your cloud is busy" and a retry every few seconds. It needs Fleet 0.1.17 or later, whose gateway queues a
wake when a limit your organisation set is reached or the servers are full.

- The waking overlay reads **"Waiting for room — position 4"**, with ", about 2 min" only when the gateway has an
  estimate (it needs a few minutes of history first), and one sentence for why: your organisation's limit on
  workspaces running at once, a limit your organisation set for an app or a workspace profile, or the servers being
  full. The overlay shows at once, the chat stays behind it, and you can keep typing.
- The status line's chip reads **Cloud · waiting…**, and its tooltip gives the same reason.
- The wait lasts up to your organisation's longest wait (15 minutes unless an administrator changed it). If no room
  frees in that time, the banner says **"Your cloud had no room for 15 minutes."** and the app tries again on its
  usual schedule; **Use this computer** stays offered where your organisation allows it.
- A gateway that answers a sign-in with "no room" after queueing it is asked again no sooner than it says.

With an older gateway nothing changes: the app offers the queue, the gateway ignores the offer, and a busy cloud reads
"Your cloud is busy" as before. The gateway's queue messages are the desktop's own: they never reach the chat or a
model.
