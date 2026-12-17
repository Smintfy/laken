// The Assets panel read off the board document: which art each slot names, and which slots each
// node is behind. Pure functions; reduce.ts changes the slots.
import type { ArtNode, ArtFields, BoardDoc, KeptArt, NodeId, Slot, SlotFill, SlotName } from "./doc.ts";

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Slot-name order: numbers by value, case and accents ignored, then by code unit, so no two names tie. */
export function compareSlotNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Whether two names write one file on a case-blind disk. */
export const sameSlotName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The slot named `name`, ignoring case. */
export function findSlot<A extends ArtFields>(doc: BoardDoc<A>, name: string): Slot | undefined {
  return doc.slots.find((slot) => sameSlotName(slot.name, name));
}

/** Inserts `slot`, or replaces the slot of its name ignoring case, keeping slot-name order. */
export function withSlot(slots: ReadonlyArray<Slot>, slot: Slot): Array<Slot> {
  return [...slots.filter((s) => !sameSlotName(s.name, slot.name)), slot].sort((a, b) => compareSlotNames(a.name, b.name));
}

/** What a slot keeps of `node`'s art. */
export function keptOf(node: ArtNode<ArtFields>): KeptArt {
  const { title, source, preview } = node.data;
  return { title, source, preview };
}

/** `slots` with each fill from `node` keeping the art `node` has now, as it leaves the board. The same array when no slot is filled from it. */
export function keepCopies(slots: ReadonlyArray<Slot>, node: ArtNode<ArtFields>): ReadonlyArray<Slot> {
  if (!slots.some((s) => s.fill?.node === node.id)) { return slots; }
  const kept = keptOf(node);
  return slots.map((s) => (s.fill?.node === node.id ? { ...s, fill: { ...s.fill, kept } } : s));
}

/** The art behind a fill. `node` is null once the node is gone and the slot reads its kept copy. */
export type SlotArt<A extends ArtFields = ArtFields> = KeptArt & { node: ArtNode<A> | null };

/** The art behind a fill: its node's, while the node is on the board, else the copy the slot kept. Null when neither is there, which never happens in a document reduce made. */
export function slotArt<A extends ArtFields>(doc: BoardDoc<A>, fill: SlotFill): SlotArt<A> | null {
  const node = doc.nodes[fill.node];
  if (node?.kind === "art") { return { node, ...keptOf(node) }; }
  return fill.kept && { node: null, ...fill.kept };
}

/** The slots each art node on the board is behind, by node, in slot-name order. */
export function slotsByNode(doc: BoardDoc<ArtFields>): Map<NodeId, Array<SlotName>> {
  const behind = new Map<NodeId, Array<SlotName>>();
  for (const { name, fill } of doc.slots) {
    if (fill === null || fill.kept !== null) { continue; }
    behind.set(fill.node, [...(behind.get(fill.node) ?? []), name]);
  }
  return behind;
}

/**
 * `restored` with a kept copy for each slot whose node it lacks but `live` has: that node is
 * leaving now, with the art it has now, which may be newer than the copy `restored` was saved
 * with. The same document when nothing changes.
 */
export function settleSlots(restored: BoardDoc, live: BoardDoc): BoardDoc {
  let slots = restored.slots;
  for (const node of Object.values(live.nodes)) {
    if (node.kind === "art" && !restored.nodes[node.id]) { slots = keepCopies(slots, node); }
  }
  return slots === restored.slots ? restored : { ...restored, slots };
}
