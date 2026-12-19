import { slotNameSchema } from "./doc.ts";
import type { ArtNode, BoardDoc, BoardNode, Form, KeptArt, NodeId, Slot, SlotFill, SlotKind, SlotName, SlotRef, SlotTake, SoundNode, TakeFields } from "./doc.ts";
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function compareSlotNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

type Named = { name: string; kind: SlotKind };

export function compareSlots(a: Named, b: Named): number {
  return compareSlotNames(a.name, b.name) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
}

export const sameSlotName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** What tells slots apart: the name ignoring case, and the kind. */
export const slotKey = ({ name, kind }: Named): string => `${kind}:${name.toLowerCase()}`;

export function findSlot<F extends Form>(doc: BoardDoc<F>, name: string, kind: SlotKind): Slot<SlotTake<F>> | undefined {
  return doc.slots.find((slot) => slot.kind === kind && sameSlotName(slot.name, name));
}

export function slotsNamed<F extends Form>(doc: BoardDoc<F>, name: string): Array<Slot<SlotTake<F>>> {
  return doc.slots.filter((slot) => sameSlotName(slot.name, name));
}

/**
 * The slot that filling `name` with a node of `kind` fills: the slot of that name and kind, else an empty slot of
 * that name of the other kind, which takes the node's kind, else none, and a new slot is made.
 */
export function fillTarget<F extends Form>(doc: BoardDoc<F>, name: string, kind: SlotKind): Slot<SlotTake<F>> | undefined {
  return findSlot(doc, name, kind) ?? slotsNamed(doc, name).find((slot) => slot.fill === null);
}

/** How a slot is named to the user or an agent: by its name, and its kind too when a slot of the other kind shares it. */
export function slotLabel<F extends Form>(doc: BoardDoc<F>, { name, kind }: SlotRef): string {
  return slotsNamed(doc, name).length > 1 ? `${name} (${kind})` : name;
}

export const emptySlot = (name: SlotName, kind: SlotKind): Slot<never> => (kind === "art" ? { name, kind, fill: null } : { name, kind, fill: null });

export function filledSlot<T extends TakeFields>(name: SlotName, fill: SlotFill<T>): Slot<T> {
  return fill.kind === "art" ? { name, kind: "art", fill } : { name, kind: "sound", fill };
}

export function withSlot<T extends TakeFields>(slots: ReadonlyArray<Slot<T>>, slot: Slot<T>): Array<Slot<T>> {
  const key = slotKey(slot);
  return [...slots.filter((s) => slotKey(s) !== key), slot].sort(compareSlots);
}

/** The slot name a sound offers: its title in lower case, each run of other characters as one `_`, or `sound` when nothing is left. */
export function soundSlotName(title: string): SlotName {
  const name = title.trim().toLowerCase().replaceAll(/[^\w.-]+/g, "_").replaceAll(/^[_.]+|[_.]+$/g, "").slice(0, 64).replace(/[_.]+$/, "");
  return slotNameSchema.safeParse(name).data ?? slotNameSchema.parse("sound");
}

export function keptOf(node: ArtNode<Form>): KeptArt {
  const { title, source, preview } = node.data;
  return { title, source, preview };
}

/** The slot as it stands once `node` leaves the board: holding a copy of its art, or of its take. A sound with no take keeps nothing. */
function keptSlot(slot: Slot, node: ArtNode | SoundNode): Slot {
  if (slot.fill?.node !== node.id) { return slot; }
  if (slot.kind === "art") { return node.kind === "art" && slot.fill ? { ...slot, fill: { ...slot.fill, kept: keptOf(node) } } : slot; }
  if (node.kind !== "sound" || slot.fill === null) { return slot; }
  const { title, take } = node.data;
  return { ...slot, fill: { ...slot.fill, kept: take && { title, take } } };
}

export function keepCopies(slots: ReadonlyArray<Slot>, node: BoardNode): ReadonlyArray<Slot> {
  if ((node.kind !== "art" && node.kind !== "sound") || !slots.some((s) => s.fill?.node === node.id)) { return slots; }
  return slots.map((s) => keptSlot(s, node));
}

/** What a slot holds: the node behind it, or the copy kept of it once deleted. A sound's take is null only while its node holds none. */
export type SlotHeld<F extends Form = Form> =
  | ({ kind: "art"; node: ArtNode<F> | null } & KeptArt)
  | { kind: "sound"; node: SoundNode<F> | null; title: string; take: SlotTake<F> | null };

export function slotHeld<F extends Form>(doc: BoardDoc<F>, fill: SlotFill<SlotTake<F>>): SlotHeld<F> | null {
  const node = doc.nodes[fill.node];
  if (fill.kind === "art") {
    if (node?.kind === "art") { return { kind: "art", node, ...keptOf(node) }; }
    return fill.kept && { kind: "art", node: null, ...fill.kept };
  }
  if (node?.kind === "sound") { return { kind: "sound", node, title: node.data.title, take: node.data.take }; }
  return fill.kept && { kind: "sound", node: null, title: fill.kept.title, take: fill.kept.take };
}

export function slotsByNode<F extends Form>(doc: BoardDoc<F>): Map<NodeId, Array<SlotName>> {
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
    if (!restored.nodes[node.id]) { slots = keepCopies(slots, node); }
  }
  return slots === restored.slots ? restored : { ...restored, slots };
}

/** The take ids of the sounds slots keep, which their WAVs are stored by. */
export function keptTakes(slots: ReadonlyArray<Slot>): Map<string, Uint8Array> {
  const takes = new Map<string, Uint8Array>();
  for (const { fill } of slots) {
    if (fill?.kind === "sound" && fill.kept) { takes.set(fill.kept.take.id, fill.kept.take.wav); }
  }
  return takes;
}

/** The WAV of take `take`, held by a sound node or kept by a slot, or null. */
export function takeWav(doc: BoardDoc, take: string): Uint8Array | null {
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "sound" && node.data.take?.id === take) { return node.data.take.wav; }
  }
  return keptTakes(doc.slots).get(take) ?? null;
}
