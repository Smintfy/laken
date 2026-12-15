// Every change to the board document goes through here. Async work (a build, a step of Claude's)
// may finish after its node was removed, so moving or patching a missing node does nothing.
// Anything that would corrupt the document throws.
import { KINDS } from "./doc.ts";
import type { ArtData, BoardDoc, BoardNode, Edge, EdgeId, NodeId, Position, StyleData } from "./doc.ts";
import { baseOf, canConnect, inputTaken } from "./graph.ts";
import { builtOn } from "./thread.ts";

export type BoardAction =
  | { type: "board/rename"; title: string }
  /** The only way to wire a fixed input: together with the node it belongs to. Every edge leads into the node. */
  | { type: "node/add"; node: BoardNode; edges?: ReadonlyArray<Edge> }
  | { type: "node/move"; id: NodeId; position: Position }
  /** Art only. Undo leaves art as it is, but takes back what a node was built on together with its edges. */
  | { type: "art/patch"; id: NodeId; patch: Partial<Omit<ArtData, "inherited">> }
  | { type: "style/patch"; id: NodeId; patch: Partial<StyleData> }
  /** Takes the node and every edge that touches it, and nothing else. Each node made from it keeps the conversation it was built on. */
  | { type: "node/remove"; id: NodeId }
  | { type: "edge/add"; edge: Edge }
  | { type: "edge/remove"; id: EdgeId };

function checkNewEdge(doc: BoardDoc, edge: Edge): void {
  if (doc.edges.some((e) => e.id === edge.id)) { throw new Error(`edge ${edge.id} is already on the board`); }
  const from = doc.nodes[edge.from.node], to = doc.nodes[edge.to.node];
  if (!from || !to) { throw new Error(`edge ${edge.id} names a node that is not on the board`); }
  const output = KINDS[from.kind].outputs.find((o) => o.id === edge.from.port);
  const input = KINDS[to.kind].inputs.find((i) => i.id === edge.to.port);
  if (!output || !input) { throw new Error(`edge ${edge.id} names a port its node does not have`); }
  if (output.type !== input.type) { throw new Error(`edge ${edge.id} joins ${output.type} to ${input.type}`); }
  if (inputTaken(doc.edges, edge.from, edge.to, input)) { throw new Error(`edge ${edge.id} leads into '${edge.to.port}', which is already connected`); }
}

function withNode(doc: BoardDoc, node: BoardNode): BoardDoc {
  return { ...doc, nodes: { ...doc.nodes, [node.id]: node } };
}

/** `data` with `patch` applied, or null when the patch changes nothing. */
function patched<D extends object>(data: D, patch: Partial<NoInfer<D>>): D | null {
  const before = new Map(Object.entries(data));
  return Object.entries(patch).every(([key, value]) => before.get(key) === value) ? null : { ...data, ...patch };
}

export function reduce(doc: BoardDoc, action: BoardAction): BoardDoc {
  switch (action.type) {
    case "board/rename":
      return action.title === doc.title ? doc : { ...doc, title: action.title };

    case "node/add": {
      const { node, edges = [] } = action;
      if (doc.nodes[node.id]) { throw new Error(`node ${node.id} is already on the board`); }
      const next = withNode(doc, node);
      if (edges.length === 0) { return next; }
      const all = [...next.edges];
      for (const edge of edges) {
        if (edge.to.node !== node.id) { throw new Error(`edge ${edge.id} must lead into the node it is added with`); }
        checkNewEdge({ ...next, edges: all }, edge);
        all.push(edge);
      }
      return { ...next, edges: all };
    }

    case "node/move": {
      const node = doc.nodes[action.id];
      if (!node || (node.position.x === action.position.x && node.position.y === action.position.y)) { return doc; }
      return withNode(doc, { ...node, position: action.position });
    }

    case "art/patch": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "art") { return doc; }
      const data = patched(node.data, action.patch);
      return data ? withNode(doc, { ...node, data }) : doc;
    }

    case "style/patch": {
      const node = doc.nodes[action.id];
      if (node?.kind !== "style") { return doc; }
      const data = patched(node.data, action.patch);
      return data ? withNode(doc, { ...node, data }) : doc;
    }

    case "node/remove": {
      if (!doc.nodes[action.id]) { return doc; }
      const nodes: Record<NodeId, BoardNode> = {};
      for (const node of Object.values(doc.nodes)) {
        if (node.id === action.id) { continue; }
        nodes[node.id] = node.kind === "art" && baseOf(doc, node.id) === action.id ? { ...node, data: { ...node.data, inherited: builtOn(doc, node.id) } } : node;
      }
      const edges = doc.edges.filter((e) => e.from.node !== action.id && e.to.node !== action.id);
      return { ...doc, nodes, edges };
    }

    case "edge/add": {
      checkNewEdge(doc, action.edge);
      const check = canConnect(doc, action.edge.from, action.edge.to);
      if (!check.ok) { throw new Error(check.reason); }
      return { ...doc, edges: [...doc.edges, action.edge] };
    }

    case "edge/remove": {
      const edge = doc.edges.find((e) => e.id === action.id);
      if (!edge) { return doc; }
      const target = doc.nodes[edge.to.node];
      if (target && KINDS[target.kind].inputs.find((i) => i.id === edge.to.port)?.fixed) {
        throw new Error(`edge ${edge.id} is a node's lineage; it goes only with the node`);
      }
      return { ...doc, edges: doc.edges.filter((e) => e !== edge) };
    }
  }
}
