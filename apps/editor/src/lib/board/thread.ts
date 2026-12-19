import type { StudioUIMessage } from "../agent/tools.ts";
import { talks } from "./doc.ts";
import type { BoardDoc, NodeId } from "./doc.ts";
import { lineage } from "./graph.ts";

export function thread(doc: BoardDoc, id: NodeId): Array<StudioUIMessage> {
  return lineage(doc, id).flatMap((node) => (talks(node) ? [...node.data.inherited, ...node.data.turn] : []));
}

export function builtOn(doc: BoardDoc, id: NodeId): Array<StudioUIMessage> {
  const node = doc.nodes[id];
  const all = thread(doc, id);
  return node !== undefined && talks(node) ? all.slice(0, all.length - node.data.turn.length) : all;
}
