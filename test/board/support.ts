import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, toEdgeId, toNodeId } from "../../src/lib/board/doc.ts";
import type { ArtData, ArtNode, BoardDoc, Edge, NodeId, PageId, StyleData, StyleNode } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";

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
