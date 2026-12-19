import { KINDS, NODE_SIZE } from "./doc.ts";
import type { BoardDoc, BoardNode, Edge, Form, InputSpec, NodeId, NodeKind, PortRef, Position } from "./doc.ts";
const GAP = { x: 96, y: 96 } as const;

export const inputSpec = (node: Pick<BoardNode, "kind">, port: string) => KINDS[node.kind].inputs.find((i) => i.id === port);
export const outputSpec = (node: Pick<BoardNode, "kind">, port: string) => KINDS[node.kind].outputs.find((o) => o.id === port);

function intoLineage<F extends Form>(doc: BoardDoc<F>, edge: Edge): boolean {
  const target = doc.nodes[edge.to.node];
  return target !== undefined && inputSpec(target, edge.to.port)?.lineage === true;
}

function intoChild<F extends Form>(doc: BoardDoc<F>, edge: Edge): boolean {
  const target = doc.nodes[edge.to.node];
  return target !== undefined && inputSpec(target, edge.to.port)?.multiple !== true;
}

export function baseOf<F extends Form>(doc: BoardDoc<F>, id: NodeId): NodeId | null {
  return doc.edges.find((e) => e.to.node === id && intoLineage(doc, e))?.from.node ?? null;
}

export function lineage<F extends Form>(doc: BoardDoc<F>, id: NodeId): Array<BoardNode<F>> {
  const chain: Array<BoardNode<F>> = [];
  const seen = new Set<NodeId>();
  for (let at: NodeId | null = id; at !== null && !seen.has(at); at = baseOf(doc, at)) {
    const node: BoardNode<F> | undefined = doc.nodes[at];
    if (!node) { break; }
    seen.add(at);
    chain.unshift(node);
  }
  return chain;
}

export function dependents<F extends Form>(doc: BoardDoc<F>, ids: ReadonlyArray<NodeId>): Array<NodeId> {
  const seen = new Set(ids);
  const queue = [...seen];
  const found: Array<NodeId> = [];
  for (const from of queue) {
    for (const edge of doc.edges) {
      if (edge.from.node !== from || seen.has(edge.to.node) || !intoLineage(doc, edge)) { continue; }
      seen.add(edge.to.node);
      queue.push(edge.to.node);
      found.push(edge.to.node);
    }
  }
  return found;
}

export function inputTaken(edges: ReadonlyArray<Edge>, from: PortRef, to: PortRef, input: InputSpec): boolean {
  return edges.some((e) => e.to.node === to.node && e.to.port === to.port && (!input.multiple || (e.from.node === from.node && e.from.port === from.port)));
}

export function reaches(edges: ReadonlyArray<Edge>, from: NodeId, to: NodeId): boolean {
  const queue = [from];
  const seen = new Set(queue);
  for (const at of queue) {
    if (at === to) { return true; }
    for (const edge of edges) {
      if (edge.from.node === at && !seen.has(edge.to.node)) {
        seen.add(edge.to.node);
        queue.push(edge.to.node);
      }
    }
  }
  return false;
}

export function canConnect<F extends Form>(doc: BoardDoc<F>, from: PortRef, to: PortRef): { ok: true } | { ok: false; reason: string } {
  const source = doc.nodes[from.node], target = doc.nodes[to.node];
  if (!source || !target) { return { ok: false, reason: "that node is not on the board" }; }
  const output = outputSpec(source, from.port), input = inputSpec(target, to.port);
  if (!output) { return { ok: false, reason: `${source.kind} nodes have no output '${from.port}'` }; }
  if (!input) { return { ok: false, reason: `${target.kind} nodes have no input '${to.port}'` }; }
  if (input.lineage) { return { ok: false, reason: `'${to.port}' is set when the node is made and cannot be rewired` }; }
  if (output.type !== input.type) { return { ok: false, reason: `'${from.port}' gives ${output.type}, but '${to.port}' takes ${input.type}` }; }
  if (inputTaken(doc.edges, from, to, input)) { return { ok: false, reason: `'${to.port}' is already connected` }; }
  if (reaches(doc.edges, to.node, from.node)) { return { ok: false, reason: "that would make a loop" }; }
  return { ok: true };
}

export function outputSource<F extends Form>(doc: BoardDoc<F>, id: NodeId): string | null {
  const node = doc.nodes[id];
  if (!node) { return null; }
  switch (node.kind) {
    case "art":
      return node.data.source;
    case "style":
    case "palette":
    case "sound":
      return null;
  }
}

const WIDTH = NODE_SIZE.art.width;

const heightOf = (kind: NodeKind) => NODE_SIZE[kind].height;

/** Where a node stands and what kind it is, which sizes its card. */
export type Spot = Pick<BoardNode, "position" | "kind">;

function crowding<F extends Form>(doc: BoardDoc<F>, at: Position, height: number): Array<BoardNode<F>> {
  return Object.values(doc.nodes).filter((n) =>
    Math.abs(n.position.x - at.x) < WIDTH + GAP.x && n.position.y < at.y + height + GAP.y && at.y < n.position.y + heightOf(n.kind) + GAP.y);
}

const extent = (count: number, kind: NodeKind) => count * heightOf(kind) + (count - 1) * GAP.y;

const column = (top: Position, count: number, kind: NodeKind) => Array.from({ length: count }, (_, i) => ({ x: top.x, y: top.y + i * (heightOf(kind) + GAP.y) }));

function freeBelow<F extends Form>(doc: BoardDoc<F>, start: Position, count: number, kind: NodeKind): Array<Position> {
  let at = start;
  for (let near = crowding(doc, at, extent(count, kind)); near.length; near = crowding(doc, at, extent(count, kind))) {
    at = { x: at.x, y: Math.max(...near.map((n) => n.position.y + heightOf(n.kind))) + GAP.y };
  }
  return column(at, count, kind);
}

export function placeChildren<F extends Form>(doc: BoardDoc<F>, parent: NodeId, count: number, kind: NodeKind): Array<Position> {
  const { position } = doc.nodes[parent];
  const children = doc.edges.filter((e) => e.from.node === parent && intoChild(doc, e)).map((e) => doc.nodes[e.to.node]);
  const y = children.length
    ? Math.max(...children.map((c) => c.position.y + heightOf(c.kind))) + GAP.y
    : position.y + heightOf(doc.nodes[parent].kind) / 2 - extent(count, kind) / 2;
  return freeBelow(doc, { x: position.x + WIDTH + GAP.x, y }, count, kind);
}

type Step = { dx: number; dy: number };

const turn = ({ dx, dy }: Step) => (Math.atan2(dx, dy) + 2 * Math.PI) % (2 * Math.PI);

function shell(d: number): Array<Step> {
  const steps: Array<Step> = [];
  for (let dx = -Math.floor(Math.sqrt(d)); dx * dx <= d; dx++) {
    const dy = Math.sqrt(d - dx * dx);
    if (Number.isInteger(dy)) { steps.push({ dx, dy }, ...(dy > 0 ? [{ dx, dy: -dy }] : [])); }
  }
  return steps.sort((a, b) => turn(a) - turn(b));
}

export function placeShape<F extends Form>(doc: BoardDoc<F>, shape: ReadonlyArray<Spot>): Array<Position> {
  const row = Math.max(...shape.map((s) => heightOf(s.kind))) + GAP.y;
  for (let d = 0; ; d++) {
    for (const { dx, dy } of shell(d)) {
      const moved = shape.map((s) => ({ x: s.position.x + dx * (WIDTH + GAP.x), y: s.position.y + dy * row }));
      if (moved.every((at, i) => crowding(doc, at, heightOf(shape[i].kind)).length === 0)) { return moved; }
    }
  }
}

export function placeLeftOf<F extends Form>(doc: BoardDoc<F>, ids: ReadonlyArray<NodeId>, kind: NodeKind): Position | null {
  const at = ids.flatMap((id) => (doc.nodes[id] ? [doc.nodes[id].position] : []));
  if (at.length === 0) { return null; }
  return placeShape(doc, [{ kind, position: { x: Math.min(...at.map((p) => p.x)) - WIDTH - GAP.x, y: at.reduce((sum, p) => sum + p.y, 0) / at.length } }])[0];
}

export function placeInSight<F extends Form>(doc: BoardDoc<F>, center: Position, count: number, kind: NodeKind): Array<Position> {
  return placeShapeInSight(doc, center, column({ x: 0, y: 0 }, count, kind).map((position) => ({ position, kind })));
}

export function placeShapeInSight<F extends Form>(doc: BoardDoc<F>, center: Position, shape: ReadonlyArray<Spot>): Array<Position> {
  const xs = shape.map((s) => s.position.x), tops = shape.map((s) => s.position.y), bottoms = shape.map((s) => s.position.y + heightOf(s.kind));
  const dx = center.x - (Math.min(...xs) + Math.max(...xs) + WIDTH) / 2;
  const dy = center.y - (Math.min(...tops) + Math.max(...bottoms)) / 2;
  return placeShape(doc, shape.map((s) => ({ kind: s.kind, position: { x: s.position.x + dx, y: s.position.y + dy } })));
}

export function placeCopies<F extends Form>(doc: BoardDoc<F>, ids: ReadonlyArray<NodeId>): Array<Position> {
  return placeShape(doc, ids.map((id) => doc.nodes[id]));
}

export function upstreamFirst<F extends Form>(doc: BoardDoc<F>, ids: ReadonlyArray<NodeId>): Array<NodeId> {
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

const byPlace = (a: Pick<BoardNode, "id" | "position">, b: Pick<BoardNode, "id" | "position">) => a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : 1);

export function tidied<F extends Form>(doc: BoardDoc<F>, ids: ReadonlyArray<NodeId>): Map<NodeId, Position> {
  const nodes = [...new Set(ids)].flatMap((id) => (doc.nodes[id] ? [doc.nodes[id]] : []));
  const chosen = new Set(nodes.map((n) => n.id));
  const edges = doc.edges.filter((e) => chosen.has(e.from.node) && chosen.has(e.to.node));
  const into = (id: NodeId) => edges.filter((e) => e.to.node === id);
  const out = (id: NodeId) => edges.filter((e) => e.from.node === id);

  const depths = new Map<NodeId, number>();
  const depth = (id: NodeId): number => {
    const known = depths.get(id);
    if (known !== undefined) { return known; }
    const found = Math.max(0, ...into(id).map((e) => depth(e.from.node) + 1));
    depths.set(id, found);
    return found;
  };
  const column = (id: NodeId) => (into(id).length === 0 && out(id).length > 0 ? Math.min(...out(id).map((e) => depth(e.to.node))) - 1 : depth(id));

  const children = new Map<NodeId | null, Array<NodeId>>();
  for (const node of [...nodes].sort(byPlace)) {
    const parent = KINDS[node.kind].inputs.flatMap((input) => into(node.id).filter((e) => e.to.port === input.id)).at(0)?.from.node ?? null;
    children.set(parent, [...(children.get(parent) ?? []), node.id]);
  }

  const left = Math.min(...nodes.map((n) => n.position.x)), top = Math.min(...nodes.map((n) => n.position.y));
  const height = (id: NodeId) => heightOf(doc.nodes[id].kind);
  type Laid = { ys: Map<NodeId, number>; height: number };
  const stack = (ids: ReadonlyArray<NodeId>): Laid & { centers: Array<number> } => {
    const ys = new Map<NodeId, number>();
    const centers: Array<number> = [];
    let next = 0;
    for (const id of ids) {
      const laid = lay(id);
      for (const [node, y] of laid.ys) { ys.set(node, next + y); }
      centers.push(next + (laid.ys.get(id) ?? 0) + height(id) / 2);
      next += laid.height + GAP.y;
    }
    return { ys, centers, height: next - GAP.y };
  };
  const lay = (id: NodeId): Laid => {
    const kids = children.get(id) ?? [];
    if (kids.length === 0) { return { ys: new Map([[id, 0]]), height: height(id) }; }
    const below = stack(kids);
    const y = (Math.min(...below.centers) + Math.max(...below.centers)) / 2 - height(id) / 2;
    const lift = Math.min(0, y);
    const ys = new Map([...below.ys, [id, y] as const].map(([node, at]) => [node, at - lift]));
    return { ys, height: Math.max(below.height, y + height(id)) - lift };
  };
  const placed = new Map<NodeId, Position>();
  for (const [id, y] of stack(children.get(null) ?? []).ys) { placed.set(id, { x: left + column(id) * (WIDTH + GAP.x), y: top + y }); }
  return placed;
}
