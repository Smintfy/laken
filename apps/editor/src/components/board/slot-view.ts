import { slotNameSchema } from "../../lib/board/doc.ts";
import type { BoardDoc, Form, NodeId, Slot, SlotKind, SlotName, SlotTake, SoundNode, TakeFields } from "../../lib/board/doc.ts";
import { fillTarget, findSlot, slotHeld, slotLabel, soundSlotName } from "../../lib/board/slots.ts";

/** A slot to fill: art names one of its assets, and a sound, one file, names none. */
export type Fill = { name: SlotName; node: NodeId; asset?: string };

export type NameCheck = { ok: true; name: SlotName } | { ok: false; why: string | null };

/** Whether `typed` can name a slot of `kind`: a slot of the other kind may share it. */
export function checkSlotName<F extends Form>(doc: BoardDoc<F>, typed: string, kind: SlotKind, self?: Slot<TakeFields>): NameCheck {
  const name = typed.trim();
  if (name === "") { return { ok: false, why: null }; }
  const parsed = slotNameSchema.safeParse(name);
  if (!parsed.success) { return { ok: false, why: name.length > 64 ? "Use at most 64 characters" : "Use letters, digits, _, -, . and spaces, not starting with a dot" }; }
  const other = findSlot(doc, name, kind);
  if (other !== undefined && other !== self) { return { ok: false, why: `${other.name} is already in Assets` }; }
  return { ok: true, name: parsed.data };
}

export type SlotStatus = "filled" | "painting" | "working" | "empty" | "kept" | "lost";

export const SLOT_MARK: Record<SlotStatus, string | null> = { filled: null, painting: "Painting", working: "Working", empty: "Empty", kept: "Kept", lost: "Lost" };

export function slotFill<F extends Form>(doc: BoardDoc<F>, slot: Slot<SlotTake<F>>, working: (id: NodeId) => boolean): { status: SlotStatus; from: string | null } {
  const { fill } = slot;
  if (fill === null) { return { status: "empty", from: null }; }
  const held = slotHeld(doc, fill);
  if (held === null) { return { status: "lost", from: null }; }
  if (held.node === null) { return { status: "kept", from: `Kept from deleted “${held.title}”` }; }
  if (held.kind === "sound") { return { status: working(held.node.id) ? "working" : held.take === null ? "empty" : "filled", from: held.title }; }
  const from = fill.kind === "art" && fill.asset !== slot.name ? `${fill.asset} · ${held.title}` : held.title;
  return { status: working(held.node.id) ? "painting" : "filled", from };
}

export type AddChoice = { asset: string; does: "rename" } | { asset: string; slot: SlotName; does: "new" | "fills" | "added" | "replaces" };

export const ADD_LABEL: Record<AddChoice["does"], string> = { new: "New", fills: "Fills empty", added: "Added", replaces: "Replaces", rename: "Rename to add" };

export function addChoices<F extends Form>(doc: BoardDoc<F>, node: NodeId, assets: ReadonlyArray<string>): Array<AddChoice> {
  return assets.map((asset): AddChoice => {
    const slot = fillTarget(doc, asset, "art");
    if (slot === undefined) {
      const name = slotNameSchema.safeParse(asset);
      return name.success ? { asset, slot: name.data, does: "new" } : { asset, does: "rename" };
    }
    const { fill } = slot;
    if (fill === null) { return { asset, slot: slot.name, does: "fills" }; }
    return { asset, slot: slot.name, does: fill.node === node && fill.kind === "art" && fill.asset === asset ? "added" : "replaces" };
  });
}

/** The one slot a sound offers: named after its title, and what adding it there does. */
export function soundChoice<F extends Form>(doc: BoardDoc<F>, node: SoundNode<F>): { slot: SlotName; does: Exclude<AddChoice["does"], "rename"> } {
  const name = soundSlotName(node.data.title);
  const slot = fillTarget(doc, name, "sound");
  if (slot === undefined) { return { slot: name, does: "new" }; }
  if (slot.fill === null) { return { slot: slot.name, does: "fills" }; }
  return { slot: slot.name, does: slot.fill.node === node.id ? "added" : "replaces" };
}

export function fillOf(choice: AddChoice, node: NodeId): Fill | null {
  return choice.does === "rename" || choice.does === "added" ? null : { name: choice.slot, node, asset: choice.asset };
}

export function nameList(names: ReadonlyArray<string>): string {
  if (names.length <= 1) { return names.join(""); }
  if (names.length > 3) { return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`; }
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function replaceQuestion<F extends Form>(doc: BoardDoc<F>, fills: ReadonlyArray<Fill>): { title: string; text: string } | null {
  const replaced: Array<string> = [];
  const lines: Array<string> = [];
  for (const { name, node, asset } of fills) {
    const kind = doc.nodes[node]?.kind;
    const slot = kind === "art" || kind === "sound" ? fillTarget(doc, name, kind) : undefined;
    const held = slot?.fill ? slotHeld(doc, slot.fill) : null;
    if (!slot?.fill || held === null || (slot.fill.node === node && (slot.fill.kind === "sound" || slot.fill.asset === asset))) { continue; }
    const what = slot.fill.kind === "sound" || slot.fill.asset === slot.name ? `“${held.title}”` : `${slot.fill.asset} of “${held.title}”`;
    const label = slotLabel(doc, slot);
    replaced.push(label);
    lines.push(held.node ? `${label} holds ${what} now, and the board keeps that node.` : `${label} holds a copy of ${what}, whose node was deleted. Undo brings the copy back.`);
  }
  return replaced.length === 0 ? null : { title: `Replace ${nameList(replaced)}?`, text: lines.join(" ") };
}

export const THUMB = 32;
const THUMB_BARS = THUMB / 2;

/** The outline in fewer bars, each the loudest of those it covers, so a thumb's bars stay whole pixels. */
export function coarseOutline(outline: ReadonlyArray<number>, bars = THUMB_BARS): ReadonlyArray<number> {
  if (outline.length <= bars) { return outline; }
  return Array.from({ length: bars }, (_, i) => Math.max(...outline.slice(Math.floor((i * outline.length) / bars), Math.floor(((i + 1) * outline.length) / bars))));
}


export function thumbSize(w: number, h: number): { width: number; height: number } {
  const fit = THUMB / Math.max(w, h);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export function pngSize(png: Uint8Array): { w: number; h: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { w: view.getUint32(16), h: view.getUint32(20) };
}
