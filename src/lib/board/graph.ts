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

/** Every node made from any of `ids`, directly or not, other than `ids` themselves. They cannot outlive them. */
export function dependents(doc: BoardDoc, ids: ReadonlyArray<NodeId>): Array<NodeId> {
  const seen = new Set(ids);
  const queue = [...seen];
  const found: Array<NodeId> = [];
  for (const from of queue) {
    for (const edge of doc.edges) {
      if (edge.from.node !== from || seen.has(edge.to.node) || !intoFixed(doc, edge)) { continue; }
      seen.add(edge.to.node);
      queue.push(edge.to.node);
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

/** A move across the grid of columns and rows: `dx` columns right, `dy` rows down. */
type Step = { dx: number; dy: number };

/** How far round a step turns, starting straight down and going on to the right, up, then left. */
const turn = ({ dx, dy }: Step) => (Math.atan2(dx, dy) + 2 * Math.PI) % (2 * Math.PI);

/** The steps whose squared length is `d`, in turn order. */
function shell(d: number): Array<Step> {
  const steps: Array<Step> = [];
  for (let dx = -Math.floor(Math.sqrt(d)); dx * dx <= d; dx++) {
    const dy = Math.sqrt(d - dx * dx);
    if (Number.isInteger(dy)) { steps.push({ dx, dy }, ...(dy > 0 ? [{ dx, dy: -dy }] : [])); }
  }
  return steps.sort((a, b) => turn(a) - turn(b));
}

/** A column of `count` nodes at the nearest spot to `start`, whole columns and rows away, with room for all of them. */
function nearestFree(doc: BoardDoc, start: Position, count: number): Array<Position> {
  // The board has finitely many nodes, so some spot is free.
  for (let d = 0; ; d++) {
    for (const { dx, dy } of shell(d)) {
      const at = { x: start.x + dx * (NODE_SIZE.width + GAP.x), y: start.y + dy * ROW };
      if (crowding(doc, at, count).length === 0) { return Array.from({ length: count }, (_, i) => ({ x: at.x, y: at.y + i * ROW })); }
    }
  }
}

/** Where `count` new roots go: a column centered on `center`, or the nearest spot to it with room for all of them. */
export function placeInSight(doc: BoardDoc, center: Position, count: number): Array<Position> {
  return nearestFree(doc, { x: center.x - NODE_SIZE.width / 2, y: center.y - (count * ROW - GAP.y) / 2 }, count);
}

/** Where a copy of `id` goes: directly below it, or the nearest free spot around it, trying below, right, above, then left. */
export function placeBeside(doc: BoardDoc, id: NodeId): Position {
  return nearestFree(doc, doc.nodes[id].position, 1)[0];
}
