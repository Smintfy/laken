// Questions about the shape of a board: lineage, what depends on what, which edges may be drawn,
// and where a new node goes. Pure functions of the document.
import { KINDS, NODE_SIZE } from "./doc.ts";
import type { ArtFields, BoardDoc, BoardNode, Edge, InputSpec, NodeId, PortRef, Position } from "./doc.ts";

const GAP = { x: 96, y: 96 } as const;

export const inputSpec = (node: Pick<BoardNode, "kind">, port: string) => KINDS[node.kind].inputs.find((i) => i.id === port);
export const outputSpec = (node: Pick<BoardNode, "kind">, port: string) => KINDS[node.kind].outputs.find((o) => o.id === port);

/** The edge into a node's fixed input, which makes it part of a lineage. */
function intoFixed<A extends ArtFields>(doc: BoardDoc<A>, edge: Edge): boolean {
  const target = doc.nodes[edge.to.node];
  return target !== undefined && inputSpec(target, edge.to.port)?.fixed === true;
}

/** The node this one was made from, or null for a root. */
export function baseOf<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): NodeId | null {
  return doc.edges.find((e) => e.to.node === id && intoFixed(doc, e))?.from.node ?? null;
}

/** The nodes from the root down to `id`, along `base` edges. Empty when `id` is not on the board. */
export function lineage<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): Array<BoardNode<A>> {
  const chain: Array<BoardNode<A>> = [];
  const seen = new Set<NodeId>();
  for (let at: NodeId | null = id; at !== null && !seen.has(at); at = baseOf(doc, at)) {
    const node: BoardNode<A> | undefined = doc.nodes[at];
    if (!node) { break; }
    seen.add(at);
    chain.unshift(node);
  }
  return chain;
}

/** Every node made from any of `ids`, directly or not, other than `ids` themselves. */
export function dependents<A extends ArtFields>(doc: BoardDoc<A>, ids: ReadonlyArray<NodeId>): Array<NodeId> {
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
function reaches<A extends ArtFields>(doc: BoardDoc<A>, from: NodeId, to: NodeId): boolean {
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
export function canConnect<A extends ArtFields>(doc: BoardDoc<A>, from: PortRef, to: PortRef): { ok: true } | { ok: false; reason: string } {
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
export function outputSource<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): string | null {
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
function crowding<A extends ArtFields>(doc: BoardDoc<A>, at: Position, count: number): Array<BoardNode<A>> {
  return Object.values(doc.nodes).filter((n) =>
    Math.abs(n.position.x - at.x) < NODE_SIZE.width + GAP.x && n.position.y > at.y - ROW && n.position.y < at.y + count * ROW);
}

/** A column of `count` nodes at the first spot at or below `start` with room for all of them, moving down past each node in the way. */
function freeBelow<A extends ArtFields>(doc: BoardDoc<A>, start: Position, count: number): Array<Position> {
  let at = start;
  for (let near = crowding(doc, at, count); near.length; near = crowding(doc, at, count)) {
    at = { x: at.x, y: Math.max(...near.map((n) => n.position.y)) + ROW };
  }
  return column(at, count);
}

/** A column of `count` nodes from `top` down. */
const column = (top: Position, count: number) => Array.from({ length: count }, (_, i) => ({ x: top.x, y: top.y + i * ROW }));

/**
 * Where `count` nodes made from `parent` go: a column to its right, below the children it already
 * has, or centered on it when it has none.
 */
export function placeChildren<A extends ArtFields>(doc: BoardDoc<A>, parent: NodeId, count: number): Array<Position> {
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

/**
 * Where nodes laid out as `shape` go, in the same order: moved together the fewest whole columns and
 * rows to where none of them is crowded, trying below, right, above, then left.
 */
export function placeShape<A extends ArtFields>(doc: BoardDoc<A>, shape: ReadonlyArray<Position>): Array<Position> {
  // The board has finitely many nodes, so some spot is free.
  for (let d = 0; ; d++) {
    for (const { dx, dy } of shell(d)) {
      const moved = shape.map((p) => ({ x: p.x + dx * (NODE_SIZE.width + GAP.x), y: p.y + dy * ROW }));
      if (moved.every((at) => crowding(doc, at, 1).length === 0)) { return moved; }
    }
  }
}

/** Where `count` new roots go: a column centered on `center`, or the nearest spot to it with room for all of them. */
export function placeInSight<A extends ArtFields>(doc: BoardDoc<A>, center: Position, count: number): Array<Position> {
  return placeShapeInSight(doc, center, column({ x: 0, y: 0 }, count));
}

/**
 * Where nodes laid out as `shape` go, in the same order: moved together so the middle of the room
 * they take is at `center`, or to the nearest spot to it with room for all of them.
 */
export function placeShapeInSight<A extends ArtFields>(doc: BoardDoc<A>, center: Position, shape: ReadonlyArray<Position>): Array<Position> {
  const xs = shape.map((p) => p.x), ys = shape.map((p) => p.y);
  const dx = center.x - (Math.min(...xs) + Math.max(...xs) + NODE_SIZE.width) / 2;
  const dy = center.y - (Math.min(...ys) + Math.max(...ys) + NODE_SIZE.height) / 2;
  return placeShape(doc, shape.map((p) => ({ x: p.x + dx, y: p.y + dy })));
}

/**
 * Where copies of `ids` go, in the same order: laid out as the originals are, and moved together to
 * the nearest spot with room for all of them, trying below, right, above, then left.
 */
export function placeCopies<A extends ArtFields>(doc: BoardDoc<A>, ids: ReadonlyArray<NodeId>): Array<Position> {
  return placeShape(doc, ids.map((id) => doc.nodes[id].position));
}

/** `ids`, each once, each after those of them it has an edge from. */
export function upstreamFirst<A extends ArtFields>(doc: BoardDoc<A>, ids: ReadonlyArray<NodeId>): Array<NodeId> {
  const pending = new Set(ids);
  const order: Array<NodeId> = [];
  const visit = (id: NodeId) => {
    if (!pending.delete(id)) { return; }
    for (const edge of doc.edges) { if (edge.to.node === id) { visit(edge.from.node); } }
    order.push(id);
  };
  for (const id of ids) { visit(id); }
  return order;
}

/** Top to bottom, then left to right. */
const byPlace = (a: Pick<BoardNode, "id" | "position">, b: Pick<BoardNode, "id" | "position">) => a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : 1);

/**
 * Where each of `ids` goes to tidy them up: trees that grow right, each node centered on its
 * children, which keep their order top to bottom. A node's parent is the node on its first input
 * that has an edge, in the order its kind lists them. Each node is a column right of the rightmost
 * node it takes an edge from, and a root a column left of the leftmost node it feeds. Only edges
 * between `ids` count, and their top-left corner stays put.
 */
export function tidied<A extends ArtFields>(doc: BoardDoc<A>, ids: ReadonlyArray<NodeId>): Map<NodeId, Position> {
  const nodes = [...new Set(ids)].flatMap((id) => (doc.nodes[id] ? [doc.nodes[id]] : []));
  const chosen = new Set(nodes.map((n) => n.id));
  const edges = doc.edges.filter((e) => chosen.has(e.from.node) && chosen.has(e.to.node));
  const into = (id: NodeId) => edges.filter((e) => e.to.node === id);
  const out = (id: NodeId) => edges.filter((e) => e.from.node === id);

  /** The most edges on a path into `id`. The board has no loops, so this ends. */
  const depths = new Map<NodeId, number>();
  const depth = (id: NodeId): number => {
    const known = depths.get(id);
    if (known !== undefined) { return known; }
    const found = Math.max(0, ...into(id).map((e) => depth(e.from.node) + 1));
    depths.set(id, found);
    return found;
  };
  const column = (id: NodeId) => (into(id).length === 0 && out(id).length > 0 ? Math.min(...out(id).map((e) => depth(e.to.node))) - 1 : depth(id));

  // The roots are the children of null.
  const children = new Map<NodeId | null, Array<NodeId>>();
  for (const node of [...nodes].sort(byPlace)) {
    const parent = KINDS[node.kind].inputs.flatMap((input) => into(node.id).filter((e) => e.to.port === input.id)).at(0)?.from.node ?? null;
    children.set(parent, [...(children.get(parent) ?? []), node.id]);
  }

  const left = Math.min(...nodes.map((n) => n.position.x)), top = Math.min(...nodes.map((n) => n.position.y));
  const placed = new Map<NodeId, Position>();
  let free = 0;
  /** Places `id` and the tree under it, and gives its row: a leaf takes the next free row, and a parent the middle of its children's. */
  const place = (id: NodeId): number => {
    const rows = (children.get(id) ?? []).map((child) => place(child));
    const row = rows.length === 0 ? free++ : (Math.min(...rows) + Math.max(...rows)) / 2;
    // Some node is in column 0 and some in row 0, so the top-left corner stays where it was.
    placed.set(id, { x: left + column(id) * (NODE_SIZE.width + GAP.x), y: top + row * ROW });
    return row;
  };
  for (const root of children.get(null) ?? []) { place(root); }
  return placed;
}
