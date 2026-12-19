import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, toEdgeId, toNodeId } from "../../src/lib/board/doc.ts";
import { soundDefinitionSchema } from "@laken/sound/core/schema";
import type { ArtData, ArtNode, BoardDoc, Edge, NodeId, PageId, PaletteData, PaletteNode, SoundData, SoundNode, SoundTake, StyleData, StyleNode } from "../../src/lib/board/doc.ts";
import { NO_COLORS } from "../../src/lib/board/palette.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { slotKey } from "../../src/lib/board/slots.ts";
import { parseBoard } from "../../src/lib/board/storage.ts";
import type { BoardStorage } from "../../src/lib/board/storage.ts";

export const id = toNodeId;

export function art(name: string, data: Partial<ArtData> = {}, position = { x: 0, y: 0 }, page: PageId = FIRST_PAGE_ID): ArtNode {
  return { id: id(name), kind: "art", page, position, data: { title: name, source: "", turn: [], inherited: [], component: false, unseen: false, preview: null, built: null, lastRun: null, versions: [], wrote: null, colors: null, ...data } };
}

export function style(name: string, data: Partial<StyleData> = {}, position = { x: 0, y: 0 }, page: PageId = FIRST_PAGE_ID): StyleNode {
  return { id: id(name), kind: "style", page, position, data: { title: name, text: "", ...data } };
}

export function palette(name: string, data: Partial<PaletteData> = {}, position = { x: 0, y: 0 }, page: PageId = FIRST_PAGE_ID): PaletteNode {
  return { id: id(name), kind: "palette", page, position, data: { title: name, colors: NO_COLORS, ...data } };
}

export function sound(name: string, data: Partial<SoundData> = {}, position = { x: 0, y: 0 }, page: PageId = FIRST_PAGE_ID): SoundNode {
  return { id: id(name), kind: "sound", page, position, data: { title: name, take: null, lastRun: null, turn: [], inherited: [], ...data } };
}

/** A take whose WAV is a few made-up bytes, not a render: only the host renders. */
export function take(name: string, definition: unknown = { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 } }, wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3])): SoundTake {
  const outline = Array.from({ length: 64 }, (_, i) => Math.round(Math.abs(Math.sin(i / 4)) * 100) / 100);
  return { id: name, definition: soundDefinitionSchema.parse(definition), facts: { seconds: 0.3, peak: 0.5, rms: 0.2, clips: false, silent: false, outline }, wav };
}

export function paletteEdge(from: string, to: string): Edge {
  return { id: toEdgeId(`${from}=>${to}`), from: { node: id(from), port: "palette" }, to: { node: id(to), port: "palette" } };
}

export function artData(doc: BoardDoc, nid: NodeId): ArtData {
  const node = doc.nodes[nid];
  if (node.kind !== "art") { throw new Error(`node ${nid} is a ${node.kind} node`); }
  return node.data;
}

export function baseEdge(from: string, to: string): Edge {
  return { id: toEdgeId(`${from}->${to}`), from: { node: id(from), port: "art" }, to: { node: id(to), port: "base" } };
}

export function styleEdge(from: string, to: string): Edge {
  return { id: toEdgeId(`${from}~>${to}`), from: { node: id(from), port: "style" }, to: { node: id(to), port: "style" } };
}

export function componentEdge(from: string, to: string): Edge {
  return { id: toEdgeId(`${from}#>${to}`), from: { node: id(from), port: "art" }, to: { node: id(to), port: "component" } };
}

export function usesEdge(from: string, to: string): Edge {
  return { id: toEdgeId(`${from}=>${to}`), from: { node: id(from), port: "art" }, to: { node: id(to), port: "uses" } };
}

export function board(...entries: Array<[ArtNode, string?]>): BoardDoc {
  return entries.reduce<BoardDoc>(
    (doc, [node, parent]) => reduce(doc, { type: "node/add", node, edges: parent ? [baseEdge(parent, node.id)] : [] }),
    EMPTY_BOARD,
  );
}

export function styled(look: Partial<StyleData> = {}, chef = { x: 304, y: 0 }): BoardDoc {
  const doc = reduce(EMPTY_BOARD, { type: "node/add", node: style("look", look) });
  return reduce(doc, { type: "node/add", node: art("chef", {}, chef), edges: [styleEdge("look", "chef")] });
}

export const say = (role: "user" | "assistant", text: string, n = text): StudioUIMessage => ({ id: n, role, parts: [{ type: "text", text }] });

export const talk = (...names: Array<string>): Array<StudioUIMessage> => names.flatMap((n) => [say("user", `draw ${n}`), say("assistant", `drew ${n}`)]);

export function keptStorage(): BoardStorage {
  let meta: unknown;
  const nodes = new Map<string, unknown>();
  const turns = new Map<string, unknown>();
  const slots = new Map<string, unknown>();
  const wavs = new Map<string, Uint8Array>();
  return {
    load: async () => parseBoard({ meta, nodes: [...nodes.values()], turns: [...turns.values()], slots: [...slots.values()], wavs }),
    write: async (writes) => {
      if (writes.meta) { meta = structuredClone(writes.meta); }
      for (const node of writes.nodes) { nodes.set(node.id, structuredClone(node)); }
      for (const turn of writes.turns) { turns.set(turn.id, structuredClone(turn)); }
      for (const { id: nid, wav } of writes.wavs) { wavs.set(nid, wav.slice()); }
      for (const nid of writes.remove) {
        nodes.delete(nid);
        turns.delete(nid);
        wavs.delete(nid);
      }
      for (const ref of writes.unslot) { slots.delete(slotKey(ref)); }
      for (const slot of writes.slots) { slots.set(slotKey(slot), structuredClone(slot)); }
    },
  };
}
