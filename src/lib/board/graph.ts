// Questions about the shape of a board: lineage, what depends on what, which edges may be drawn,
// and where a new node goes. Pure functions of the document.
import { KINDS, NODE_SIZE } from "./doc.ts";
import type { BoardDoc, BoardNode, Edge, InputSpec, NodeId, PortRef, Position } from "./doc.ts";

const GAP = { x: 64, y: 32 } as const;

const inputSpec = (node: BoardNode, port: string) => KINDS[node.kind].inputs.find((i) => i.id === port);
const outputSpec = (node: BoardNode, port: string) => KINDS[node.kind].outputs.find((o) => o.id === port);

/** The edge into a node's fixed input, which makes it part of a lineage. */
function intoFixed(doc: BoardDoc, edge: Edge): boolean {
  const target = doc.nodes[edge.to.node];
  return target !== undefined && inputSpec(target, edge.to.port)?.fixed === true;
}

/** The node this one was made from, or null for a root. */
export function baseOf(doc: BoardDoc, id: NodeId): NodeId | null {
  return doc.edges.find((e) => e.to.node === id && intoFixed(doc, e))?.from.node ?? null;
}

/** The nodes from the root down to `id`, along `base` edges. Empty when `id` is not on the board. */
export function lineage(doc: BoardDoc, id: NodeId): Array<BoardNode> {
  const chain: Array<BoardNode> = [];
  const seen = new Set<NodeId>();
  for (let at: NodeId | null = id; at !== null && !seen.has(at); at = baseOf(doc, at)) {
    const node: BoardNode | undefined = doc.nodes[at];
    if (!node) { break; }
    seen.add(at);
    chain.unshift(node);
  }
  return chain;
}

/** Every node made from `id`, directly or not. They cannot outlive it. */
export function dependents(doc: BoardDoc, id: NodeId): Array<NodeId> {
  const found: Array<NodeId> = [];
  const seen = new Set<NodeId>([id]);
  for (let i = -1; i < found.length; i++) {
    const from = i < 0 ? id : found[i];
    for (const edge of doc.edges) {
      if (edge.from.node !== from || seen.has(edge.to.node) || !intoFixed(doc, edge)) { continue; }
      seen.add(edge.to.node);
      found.push(edge.to.node);
    }
  }
  return found;
}

/** An edge from `from` into `to` would be one too many: the input takes one edge and has it, or that very edge is there already. */
export function inputTaken(edges: ReadonlyArray<Edge>, from: PortRef, to: PortRef, input: InputSpec): boolean {
  return edges.some((e) => e.to.node === to.node && e.to.port === to.port && (!input.multiple || (e.from.node === from.node && e.from.port === from.port)));
}

/** `to` can be reached from `from` along edges. */
function reaches(doc: BoardDoc, from: NodeId, to: NodeId): boolean {
  const queue = [from];
  const seen = new Set(queue);
  for (const at of queue) {
    if (at === to) { return true; }
    for (const edge of doc.edges) {
      if (edge.from.node === at && !seen.has(edge.to.node)) {
        seen.add(edge.to.node);
        queue.push(edge.to.node);
      }
    }
  }
  return false;
}

/** Whether the user may draw an edge from an output to an input. */
export function canConnect(doc: BoardDoc, from: PortRef, to: PortRef): { ok: true } | { ok: false; reason: string } {
  const source = doc.nodes[from.node], target = doc.nodes[to.node];
  if (!source || !target) { return { ok: false, reason: "that node is not on the board" }; }
  const output = outputSpec(source, from.port), input = inputSpec(target, to.port);
  if (!output) { return { ok: false, reason: `${source.kind} nodes have no output '${from.port}'` }; }
  if (!input) { return { ok: false, reason: `${target.kind} nodes have no input '${to.port}'` }; }
  if (input.fixed) { return { ok: false, reason: `'${to.port}' is set when the node is made and cannot be rewired` }; }
  if (output.type !== input.type) { return { ok: false, reason: `'${from.port}' gives ${output.type}, but '${to.port}' takes ${input.type}` }; }
  if (inputTaken(doc.edges, from, to, input)) { return { ok: false, reason: `'${to.port}' is already connected` }; }
  if (reaches(doc, to.node, from.node)) { return { ok: false, reason: "that would make a loop" }; }
  return { ok: true };
}

/** The art file at a node's output. Null when the node is not on the board or gives no art. */
export function outputSource(doc: BoardDoc, id: NodeId): string | null {
  const node = doc.nodes[id];
  if (!node) { return null; }
  switch (node.kind) {
    case "art":
      return node.data.source;
    case "style":
      return null;
  }
}

/** From one node in a column to the next. */
const ROW = NODE_SIZE.height + GAP.y;

/** Nodes closer than a node and a gap to a column of `count` nodes that starts at `at`. */
function crowding(doc: BoardDoc, at: Position, count: number): Array<BoardNode> {
  return Object.values(doc.nodes).filter((n) =>
    Math.abs(n.position.x - at.x) < NODE_SIZE.width + GAP.x && n.position.y > at.y - ROW && n.position.y < at.y + count * ROW);
}

/** A column of `count` nodes at the first spot at or below `start` with room for all of them, moving down past each node in the way. */
function freeBelow(doc: BoardDoc, start: Position, count: number): Array<Position> {
  let at = start;
  for (let near = crowding(doc, at, count); near.length; near = crowding(doc, at, count)) {
    at = { x: at.x, y: Math.max(...near.map((n) => n.position.y)) + ROW };
  }
  return Array.from({ length: count }, (_, i) => ({ x: at.x, y: at.y + i * ROW }));
}

/**
 * Where `count` nodes made from `parent` go: a column to its right, below the children it already
 * has, or centered on it when it has none.
 */
export function placeChildren(doc: BoardDoc, parent: NodeId, count: number): Array<Position> {
  const { position } = doc.nodes[parent];
  // Nodes its art was only brought into are not its children.
  const children = doc.edges.filter((e) => e.from.node === parent && !inputSpec(doc.nodes[e.to.node], e.to.port)?.multiple).map((e) => doc.nodes[e.to.node].position.y);
  const y = children.length ? Math.max(...children) + ROW : position.y - ((count - 1) * ROW) / 2;
  return freeBelow(doc, { x: position.x + NODE_SIZE.width + GAP.x, y }, count);
}

/** Where `count` new roots go: a column on the left, in the first spot with room for all of them. */
export function placeRoots(doc: BoardDoc, count: number): Array<Position> {
  const xs = Object.values(doc.nodes).map((n) => n.position.x);
  return freeBelow(doc, { x: xs.length ? Math.min(...xs) : 0, y: 0 }, count);
}
