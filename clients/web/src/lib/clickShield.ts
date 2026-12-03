/**
 * Swallows the clicks that land just after a dialog closes: a second
 * press on its button (a double click, an impatient click while the
 * answer is on its way) would otherwise hit whatever lay beneath it.
 */

/** How long after a dialog closes a click is taken to be meant for it. */
export const CLICK_SHIELD_MS = 400;

const SHIELDED = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"] as const;

export class ClickShield {
  private static lowers: Array<() => void> = [];

  /** Swallow every press and click in the window for the next `ms`. */
  static raise(ms: number = CLICK_SHIELD_MS, target: Window = window): void {
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    for (const type of SHIELDED) target.addEventListener(type, swallow, true);
    const lower = () => {
      target.clearTimeout(timer);
      for (const type of SHIELDED) target.removeEventListener(type, swallow, true);
      ClickShield.lowers = ClickShield.lowers.filter((l) => l !== lower);
    };
    const timer = target.setTimeout(lower, ms);
    ClickShield.lowers.push(lower);
  }

  /** Let clicks through again now. */
  static lowerAll(): void {
    for (const lower of [...ClickShield.lowers]) lower();
  }
}
