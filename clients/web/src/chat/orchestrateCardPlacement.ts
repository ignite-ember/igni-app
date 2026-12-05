/**
 * Where a nested spawn's card sits in the transcript: under the card of
 * the agent that spawned it, after that card's other children.
 *
 * Every spawn has a card of its own, appended when its first event
 * arrives. A nested spawn's card would land after whatever card came in
 * between (a sibling spawned in the same turn); its agent's path
 * (``researcher.helper``) names the parent, so it moves up under it.
 */

import type { ChatItem } from "./chatItem";

/** An orchestrate card whose first agent was spawned under ``parent``. */
function spawnedUnder(it: ChatItem, parent: string): boolean {
  if (it.kind !== "orchestrate") return false;
  const root = it.order[0] ?? "";
  return root === parent || root.startsWith(`${parent}.`);
}

export class NestedCardPlacement {
  constructor(private readonly items: ChatItem[]) {}

  /** The items with the card ``cardItemId`` under its parent's card;
   *  the same array when it has no parent on another card or is there. */
  place(cardItemId: number): ChatItem[] {
    const { items } = this;
    const at = items.findIndex((it) => it.id === cardItemId);
    const card = items[at];
    if (card?.kind !== "orchestrate") return items;
    const root = card.order[0];
    const parent = root ? card.agents[root]?.parent : null;
    if (!parent) return items;
    const owner = items.findIndex((it, i) => i !== at && it.kind === "orchestrate" && !!it.agents[parent]);
    if (owner < 0) return items;
    let end = owner + 1;
    while (end < items.length && end !== at && spawnedUnder(items[end], parent)) end++;
    if (end === at) return items;
    const rest = [...items.slice(0, at), ...items.slice(at + 1)];
    const to = at < end ? end - 1 : end;
    return [...rest.slice(0, to), card, ...rest.slice(to)];
  }
}
