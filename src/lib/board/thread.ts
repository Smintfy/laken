import type { StudioUIMessage } from "../agent/tools.ts";
import type { BoardDoc, NodeId } from "./doc.ts";
import { lineage } from "./graph.ts";

/** The conversation that led to a node: what its root was built on, then the turn of every art node from the root down to it. */
export function thread(doc: BoardDoc, id: NodeId): Array<StudioUIMessage> {
  return lineage(doc, id).flatMap((node) => (node.kind === "art" ? [...node.data.inherited, ...node.data.turn] : []));
}

/** The conversation a node was built on: its thread without its own turn. */
export function builtOn(doc: BoardDoc, id: NodeId): Array<StudioUIMessage> {
  const node = doc.nodes[id];
  const all = thread(doc, id);
  return node?.kind === "art" ? all.slice(0, all.length - node.data.turn.length) : all;
}
