import { slotNameSchema } from "../../lib/board/doc.ts";
import type { ArtFields, BoardDoc, NodeId, Slot, SlotName } from "../../lib/board/doc.ts";
import { findSlot, slotArt } from "../../lib/board/slots.ts";

export type Fill = { name: SlotName; node: NodeId; asset: string };

export type NameCheck = { ok: true; name: SlotName } | { ok: false; why: string | null };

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

export const SLOT_MARK: Record<SlotStatus, string | null> = { filled: null, painting: "Painting", empty: "Empty", kept: "Kept", lost: "Lost" };

export function slotFill<A extends ArtFields>(doc: BoardDoc<A>, slot: Slot, painting: (id: NodeId) => boolean): { status: SlotStatus; from: string | null } {
  const { fill } = slot;
  if (fill === null) { return { status: "empty", from: null }; }
  const art = slotArt(doc, fill);
  if (art === null) { return { status: "lost", from: null }; }
  if (art.node === null) { return { status: "kept", from: `Kept from deleted “${art.title}”` }; }
  const from = fill.asset === slot.name ? art.title : `${fill.asset} · ${art.title}`;
  return { status: painting(art.node.id) ? "painting" : "filled", from };
}

export type AddChoice = { asset: string; does: "rename" } | { asset: string; slot: SlotName; does: "new" | "fills" | "added" | "replaces" };

export const ADD_LABEL: Record<AddChoice["does"], string> = { new: "New", fills: "Fills empty", added: "Added", replaces: "Replaces", rename: "Rename to add" };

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

export function fillOf(choice: AddChoice, node: NodeId): Fill | null {
  return choice.does === "rename" || choice.does === "added" ? null : { name: choice.slot, node, asset: choice.asset };
}

export function nameList(names: ReadonlyArray<string>): string {
  if (names.length <= 1) { return names.join(""); }
  if (names.length > 3) { return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`; }
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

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

export const THUMB = 32;

export function thumbSize(w: number, h: number): { width: number; height: number } {
  const fit = THUMB / Math.max(w, h);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export function pngSize(png: Uint8Array): { w: number; h: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { w: view.getUint32(16), h: view.getUint32(20) };
}
