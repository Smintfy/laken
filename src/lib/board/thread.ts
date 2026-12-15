import type { StudioUIMessage } from "../agent/tools.ts";
import type { BoardDoc, NodeId } from "./doc.ts";
import { lineage } from "./graph.ts";

/** The conversation that led to a node: the turn of every art node from its root down to it. */
export function thread(doc: BoardDoc, id: NodeId): Array<StudioUIMessage> {
  return lineage(doc, id).flatMap((node) => (node.kind === "art" ? node.data.turn : []));
}
