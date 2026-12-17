import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, toEdgeId, toNodeId } from "../../src/lib/board/doc.ts";
import type { ArtData, ArtNode, BoardDoc, Edge, NodeId, PageId, StyleData, StyleNode } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { parseBoard } from "../../src/lib/board/storage.ts";
import type { BoardStorage } from "../../src/lib/board/storage.ts";

export const id = toNodeId;

export function art(name: string, data: Partial<ArtData> = {}, position = { x: 0, y: 0 }, page: PageId = FIRST_PAGE_ID): ArtNode {
  return { id: id(name), kind: "art", page, position, data: { title: name, source: "", turn: [], inherited: [], component: false, unseen: false, preview: null, built: null, lastRun: null, versions: [], wrote: null, ...data } };
}

export function style(name: string, data: Partial<StyleData> = {}, position = { x: 0, y: 0 }, page: PageId = FIRST_PAGE_ID): StyleNode {
  return { id: id(name), kind: "style", page, position, data: { title: name, text: "", ...data } };
}

/** The data of art node `nid` on `doc`. Throws for a node of another kind. */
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

/** A board from `[node, parent?]` pairs, in order. */
export function board(...entries: Array<[ArtNode, string?]>): BoardDoc {
  return entries.reduce<BoardDoc>(
    (doc, [node, parent]) => reduce(doc, { type: "node/add", node, edges: parent ? [baseEdge(parent, node.id)] : [] }),
    EMPTY_BOARD,
  );
}

/** Style `look` and the piece `chef` drawn in it. */
export function styled(look: Partial<StyleData> = {}, chef = { x: 304, y: 0 }): BoardDoc {
  const doc = reduce(EMPTY_BOARD, { type: "node/add", node: style("look", look) });
  return reduce(doc, { type: "node/add", node: art("chef", {}, chef), edges: [styleEdge("look", "chef")] });
}

export const say = (role: "user" | "assistant", text: string, n = text): StudioUIMessage => ({ id: n, role, parts: [{ type: "text", text }] });

/** A turn for each of `names`, in order: the user asks for it, and Claude draws it. */
export const talk = (...names: Array<string>): Array<StudioUIMessage> => names.flatMap((n) => [say("user", `draw ${n}`), say("assistant", `drew ${n}`)]);

/** A board storage that keeps its records in memory, applying each write as a store keyed by id would. */
export function keptStorage(): BoardStorage {
  let meta: unknown;
  const nodes = new Map<string, unknown>();
  const turns = new Map<string, unknown>();
  const slots = new Map<string, unknown>();
  return {
    load: async () => parseBoard({ meta, nodes: [...nodes.values()], turns: [...turns.values()], slots: [...slots.values()] }),
    write: async (writes) => {
      if (writes.meta) { meta = structuredClone(writes.meta); }
      for (const node of writes.nodes) { nodes.set(node.id, structuredClone(node)); }
      for (const turn of writes.turns) { turns.set(turn.id, structuredClone(turn)); }
      for (const nid of writes.remove) {
        nodes.delete(nid);
        turns.delete(nid);
      }
      for (const name of writes.unslot) { slots.delete(name); }
      for (const slot of writes.slots) { slots.set(slot.name, structuredClone(slot)); }
    },
  };
}
