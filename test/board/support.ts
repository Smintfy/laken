import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { EMPTY_BOARD, toEdgeId, toNodeId } from "../../src/lib/board/doc.ts";
import type { ArtData, ArtNode, BoardDoc, Edge } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";

export const id = toNodeId;

export function art(name: string, data: Partial<ArtData> = {}, position = { x: 0, y: 0 }): ArtNode {
  return { id: id(name), kind: "art", position, data: { title: name, source: "", turn: [], unseen: false, preview: null, built: null, ...data } };
}

export function baseEdge(from: string, to: string): Edge {
  return { id: toEdgeId(`${from}->${to}`), from: { node: id(from), port: "art" }, to: { node: id(to), port: "base" } };
}

/** A board from `[node, parent?]` pairs, in order. */
export function board(...entries: Array<[ArtNode, string?]>): BoardDoc {
  return entries.reduce<BoardDoc>(
    (doc, [node, parent]) => reduce(doc, { type: "node/add", node, edge: parent ? baseEdge(parent, node.id) : undefined }),
    EMPTY_BOARD,
  );
}

export const say = (role: "user" | "assistant", text: string, n = text): StudioUIMessage => ({ id: n, role, parts: [{ type: "text", text }] });
