import type { ArtNode, BoardDoc, Form, KeptArt, NodeId, Slot, SlotFill, SlotName } from "./doc.ts";
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function compareSlotNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export const sameSlotName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function findSlot<F extends Form>(doc: BoardDoc<F>, name: string): Slot | undefined {
  return doc.slots.find((slot) => sameSlotName(slot.name, name));
}

export function withSlot(slots: ReadonlyArray<Slot>, slot: Slot): Array<Slot> {
  return [...slots.filter((s) => !sameSlotName(s.name, slot.name)), slot].sort((a, b) => compareSlotNames(a.name, b.name));
}

export function keptOf(node: ArtNode<Form>): KeptArt {
  const { title, source, preview } = node.data;
  return { title, source, preview };
}

export function keepCopies(slots: ReadonlyArray<Slot>, node: ArtNode<Form>): ReadonlyArray<Slot> {
  if (!slots.some((s) => s.fill?.node === node.id)) { return slots; }
  const kept = keptOf(node);
  return slots.map((s) => (s.fill?.node === node.id ? { ...s, fill: { ...s.fill, kept } } : s));
}

export type SlotArt<F extends Form = Form> = KeptArt & { node: ArtNode<F> | null };

export function slotArt<F extends Form>(doc: BoardDoc<F>, fill: SlotFill): SlotArt<F> | null {
  const node = doc.nodes[fill.node];
  if (node?.kind === "art") { return { node, ...keptOf(node) }; }
  return fill.kept && { node: null, ...fill.kept };
}

export function slotsByNode(doc: BoardDoc<Form>): Map<NodeId, Array<SlotName>> {
  const behind = new Map<NodeId, Array<SlotName>>();
  for (const { name, fill } of doc.slots) {
    if (fill === null || fill.kept !== null) { continue; }
    behind.set(fill.node, [...(behind.get(fill.node) ?? []), name]);
  }
  return behind;
}

export function settleSlots(restored: BoardDoc, live: BoardDoc): BoardDoc {
  let slots = restored.slots;
  for (const node of Object.values(live.nodes)) {
    if (node.kind === "art" && !restored.nodes[node.id]) { slots = keepCopies(slots, node); }
  }
  return slots === restored.slots ? restored : { ...restored, slots };
}
