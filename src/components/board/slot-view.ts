// How the Assets panel and the Add to Assets menu show slots: the words for what fills them and
// for what adding art does, and the size of a slot's thumbnail. Pure, so it can be tested.
import { slotNameSchema } from "../../lib/board/doc.ts";
import type { ArtFields, BoardDoc, NodeId, Slot, SlotName } from "../../lib/board/doc.ts";
import { findSlot, slotArt } from "../../lib/board/slots.ts";

/** One slot filled from a node's asset, as Add to Assets and Fill from selection make them. */
export type Fill = { name: SlotName; node: NodeId; asset: string };

/** A name as typed into the panel: the slot name, or why it is none. `why` is null for an empty field, which needs no telling. */
export type NameCheck = { ok: true; name: SlotName } | { ok: false; why: string | null };

/** Checks `typed` as the name of a new slot, or as the new name of `self`. Spaces around it are dropped. */
export function checkSlotName<A extends ArtFields>(doc: BoardDoc<A>, typed: string, self?: Slot): NameCheck {
  const name = typed.trim();
  if (name === "") { return { ok: false, why: null }; }
  const parsed = slotNameSchema.safeParse(name);
  if (!parsed.success) { return { ok: false, why: name.length > 64 ? "Use at most 64 characters" : "Use letters, digits, _, -, . and spaces, not starting with a dot" }; }
  const other = findSlot(doc, name);
  if (other !== undefined && other !== self) { return { ok: false, why: `${other.name} is already in Assets` }; }
  return { ok: true, name: parsed.data };
}

export type SlotStatus = "filled" | "painting" | "empty" | "kept" | "lost";

/** The word at the end of a slot's row. A filled slot is the usual case and says nothing. */
export const SLOT_MARK: Record<SlotStatus, string | null> = { filled: null, painting: "Painting", empty: "Empty", kept: "Kept", lost: "Lost" };

/** What fills a slot: its status, and what the row's tooltip names. */
export function slotFill<A extends ArtFields>(doc: BoardDoc<A>, slot: Slot, painting: (id: NodeId) => boolean): { status: SlotStatus; from: string | null } {
  const { fill } = slot;
  if (fill === null) { return { status: "empty", from: null }; }
  const art = slotArt(doc, fill);
  if (art === null) { return { status: "lost", from: null }; }
  if (art.node === null) { return { status: "kept", from: `Kept from deleted “${art.title}”` }; }
  const from = fill.asset === slot.name ? art.title : `${fill.asset} · ${art.title}`;
  return { status: painting(art.node.id) ? "painting" : "filled", from };
}

/**
 * What adding one of a node's assets to Assets does. `slot` is the slot it goes into: the one of
 * the asset's name, ignoring case, or a new one. An asset whose name no slot can have adds nothing.
 */
export type AddChoice = { asset: string; does: "rename" } | { asset: string; slot: SlotName; does: "new" | "fills" | "added" | "replaces" };

/** The mark beside each asset in the Add to Assets menu. Added: the slot holds this very asset of the node already. */
export const ADD_LABEL: Record<AddChoice["does"], string> = { new: "New", fills: "Fills empty", added: "Added", replaces: "Replaces", rename: "Rename to add" };

/** What adding each of `assets` of node `node` to Assets does, in the same order. */
export function addChoices<A extends ArtFields>(doc: BoardDoc<A>, node: NodeId, assets: ReadonlyArray<string>): Array<AddChoice> {
  return assets.map((asset): AddChoice => {
    const slot = findSlot(doc, asset);
    if (slot === undefined) {
      const name = slotNameSchema.safeParse(asset);
      return name.success ? { asset, slot: name.data, does: "new" } : { asset, does: "rename" };
    }
    const { fill } = slot;
    if (fill === null) { return { asset, slot: slot.name, does: "fills" }; }
    return { asset, slot: slot.name, does: fill.node === node && fill.asset === asset ? "added" : "replaces" };
  });
}

/** The fill a choice makes, or null for one that adds nothing. */
export function fillOf(choice: AddChoice, node: NodeId): Fill | null {
  return choice.does === "rename" || choice.does === "added" ? null : { name: choice.slot, node, asset: choice.asset };
}

/** `a`, `a and b`, `a, b and c`, or `a, b and 3 more`. */
export function nameList(names: ReadonlyArray<string>): string {
  if (names.length <= 1) { return names.join(""); }
  if (names.length > 3) { return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`; }
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The question to ask before `fills` go in: one sentence for each slot that holds other art, and
 * where that art stays. Null when none does, which needs no asking.
 */
export function replaceQuestion<A extends ArtFields>(doc: BoardDoc<A>, fills: ReadonlyArray<Fill>): { title: string; text: string } | null {
  const replaced: Array<string> = [];
  const lines: Array<string> = [];
  for (const { name, node, asset } of fills) {
    const slot = findSlot(doc, name);
    const art = slot?.fill ? slotArt(doc, slot.fill) : null;
    if (!slot?.fill || art === null || (slot.fill.node === node && slot.fill.asset === asset)) { continue; }
    const what = slot.fill.asset === slot.name ? `“${art.title}”` : `${slot.fill.asset} of “${art.title}”`;
    replaced.push(slot.name);
    lines.push(art.node ? `${slot.name} holds ${what} now, and the board keeps that node.` : `${slot.name} holds a copy of ${what}, whose node was deleted. Undo brings the copy back.`);
  }
  return replaced.length === 0 ? null : { title: `Replace ${nameList(replaced)}?`, text: lines.join(" ") };
}

/** The edge of a slot's thumbnail, in pixels. */
export const THUMB = 32;

/** The size art of `w` x `h` is shown at in a thumbnail: enlarged by a whole number when it fits, so pixels stay square, else fitted. */
export function thumbSize(w: number, h: number): { width: number; height: number } {
  const fit = THUMB / Math.max(w, h);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** The width and height a PNG's header gives. */
export function pngSize(png: Uint8Array): { w: number; h: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { w: view.getUint32(16), h: view.getUint32(20) };
}
