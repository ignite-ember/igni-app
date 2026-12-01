/** What a notification's button does, and what it says: always the
 *  thing it opens, by name ("Open chat ‘CV review’"), never a bare verb.
 *  Built only by {@link NotificationActions}, which builds one only
 *  when the thing is there to open. */

/** How long a name may run on the button before it is cut. */
export const NAME_CHARS = 28;

const ELLIPSIS = "…";
/** What joins a run's task name and its time. */
const RUN_TIME_JOIN = " · ";
/** The least of a task's name worth keeping before a run's time. */
const MIN_TASK_CHARS = 6;

/** What the button reaches: a decision waiting on you, a chat, a page,
 *  or the update waiting to install. */
export type ActionKind = "decision" | "chat" | "page" | "update";

export class NotificationAction {
  private constructor(
    readonly kind: ActionKind,
    /** The whole label, every name in full: the tooltip and the
     *  accessible name. */
    readonly label: string,
    /** The label as the button draws it, a long name cut short. */
    readonly text: string,
    private readonly go: () => void,
  ) {}

  /** An action whose label is `before`, `name` in quotes, then `after`.
   *  `cut` shortens the name on the button. */
  static named(
    kind: ActionKind,
    before: string,
    name: string,
    after: string,
    go: () => void,
    cut: (name: string) => string = NotificationAction.cut,
  ): NotificationAction {
    const label = `${before}‘${name}’${after}`;
    const text = `${before}‘${cut(name)}’${after}`;
    return new NotificationAction(kind, label, text, go);
  }

  /** A scheduled run's title ("nightly sync · 29 Nov 03:00") cut in its
   *  task's name, so the time that tells the runs apart stays whole. */
  static cutRun(title: string): string {
    if (title.length <= NAME_CHARS) return title;
    const at = title.lastIndexOf(RUN_TIME_JOIN);
    if (at <= 0) return NotificationAction.cut(title);
    const tail = title.slice(at);
    const room = NAME_CHARS - tail.length;
    if (room < MIN_TASK_CHARS) return NotificationAction.cut(title);
    return title.slice(0, room - 1).trimEnd() + ELLIPSIS + tail;
  }

  /** An action whose label names its object without quotes. */
  static plain(kind: ActionKind, label: string, go: () => void): NotificationAction {
    return new NotificationAction(kind, label, label, go);
  }

  /** `name` cut to {@link NAME_CHARS}, at a word when one ends in its
   *  second half, an ellipsis marking the cut. */
  static cut(name: string): string {
    if (name.length <= NAME_CHARS) return name;
    const head = name.slice(0, NAME_CHARS - 1);
    const space = head.lastIndexOf(" ");
    return (space > NAME_CHARS / 2 ? head.slice(0, space) : head).trimEnd() + ELLIPSIS;
  }

  /** It reaches a decision that is still waiting on the person. */
  get decides(): boolean {
    return this.kind === "decision";
  }

  run(): void {
    this.go();
  }
}
