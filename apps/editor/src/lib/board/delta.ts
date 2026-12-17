import type { ArtData, ArtFields, BoardDoc, BoardNode, Edge, NodeId, Page, PageId, Position, Slot, SlotName, StyleData } from "./doc.ts";
import { compareSlotNames } from "./slots.ts";
import { turnDigest } from "./status.ts";
import type { TurnDigest } from "./status.ts";

export type ArtCard = ArtFields & { digest: TurnDigest };

export type ViewDoc = BoardDoc<ArtCard>;

export type NodePatch<A = ArtData> =
  | { id: NodeId; kind: "art"; page?: PageId; position?: Position; data?: Partial<A> }
  | { id: NodeId; kind: "style"; page?: PageId; position?: Position; data?: Partial<StyleData> };

export interface DocDelta<A = ArtData> {
  title?: string;
  exportFolder?: string;
  pages?: ReadonlyArray<Page>;
  edges?: ReadonlyArray<Edge>;
  added: ReadonlyArray<BoardNode<A>>;
  patched: ReadonlyArray<NodePatch<A>>;
  removed: ReadonlyArray<NodeId>;
  slots: ReadonlyArray<Slot>;
  unslot: ReadonlyArray<SlotName>;
}

function isKeyOf<T extends object>(value: T, key: PropertyKey): key is keyof T {
  return key in value;
}

function changed<T extends object>(before: T, after: T): Partial<T> | undefined {
  const fields: Partial<T> = {};
  for (const key of Object.keys(after)) {
    if (isKeyOf(after, key) && !Object.is(before[key], after[key])) { fields[key] = after[key]; }
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
}

function samePosition(a: Position, b: Position): boolean {
  return a === b || (a.x === b.x && a.y === b.y);
}

function sameItems<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): boolean {
  return a === b || (a.length === b.length && a.every((item, i) => item === b[i]));
}

function isEmpty<A>(delta: DocDelta<A>): boolean {
  return delta.title === undefined && delta.exportFolder === undefined && delta.pages === undefined && delta.edges === undefined
    && delta.added.length + delta.patched.length + delta.removed.length + delta.slots.length + delta.unslot.length === 0;
}

export function diffDocs<A extends object>(before: BoardDoc<A>, after: BoardDoc<A>): DocDelta<A> | null {
  const added: Array<BoardNode<A>> = [];
  const patched: Array<NodePatch<A>> = [];
  for (const node of Object.values(after.nodes)) {
    const was = before.nodes[node.id];
    if (was === node) { continue; }
    if (was === undefined) {
      added.push(node);
      continue;
    }
    const moved = { ...(was.page !== node.page && { page: node.page }), ...(!samePosition(was.position, node.position) && { position: node.position }) };
    const at = moved.page !== undefined || moved.position !== undefined ? moved : undefined;
    if (node.kind === "art" && was.kind === "art") {
      const data = was.data === node.data ? undefined : changed(was.data, node.data);
      if (at || data) { patched.push({ id: node.id, kind: "art", ...at, ...(data && { data }) }); }
    } else if (node.kind === "style" && was.kind === "style") {
      const data = was.data === node.data ? undefined : changed(was.data, node.data);
      if (at || data) { patched.push({ id: node.id, kind: "style", ...at, ...(data && { data }) }); }
    }
  }
  const removed = Object.values(before.nodes).filter((node) => after.nodes[node.id] === undefined).map((node) => node.id);
  const had = new Map(before.slots.map((slot) => [slot.name, slot]));
  const slots = after.slots.filter((slot) => had.get(slot.name) !== slot);
  const kept = new Set(after.slots.map((slot) => slot.name));
  const unslot = before.slots.filter((slot) => !kept.has(slot.name)).map((slot) => slot.name);
  const delta: DocDelta<A> = {
    ...(before.title !== after.title && { title: after.title }),
    ...(before.exportFolder !== after.exportFolder && { exportFolder: after.exportFolder }),
    ...(!sameItems(before.pages, after.pages) && { pages: after.pages }),
    ...(!sameItems(before.edges, after.edges) && { edges: after.edges }),
    added, patched, removed, slots, unslot,
  };
  return isEmpty(delta) ? null : delta;
}

export function applyDelta<A extends object>(doc: BoardDoc<A>, delta: DocDelta<A>): BoardDoc<A> {
  const nodes: Record<NodeId, BoardNode<A>> = { ...doc.nodes };
  for (const id of delta.removed) { Reflect.deleteProperty(nodes, id); }
  for (const node of delta.added) { nodes[node.id] = node; }
  for (const patch of delta.patched) {
    const node = nodes[patch.id];
    if (node === undefined) { continue; }
    const at = { page: patch.page ?? node.page, position: patch.position ?? node.position };
    if (node.kind === "art" && patch.kind === "art") {
      nodes[patch.id] = { ...node, ...at, data: patch.data ? { ...node.data, ...patch.data } : node.data };
    } else if (node.kind === "style" && patch.kind === "style") {
      nodes[patch.id] = { ...node, ...at, data: patch.data ? { ...node.data, ...patch.data } : node.data };
    }
  }
  let { slots } = doc;
  if (delta.slots.length > 0 || delta.unslot.length > 0) {
    const named = new Map(doc.slots.map((slot) => [slot.name, slot]));
    for (const name of delta.unslot) { named.delete(name); }
    for (const slot of delta.slots) { named.set(slot.name, slot); }
    slots = [...named.values()].sort((a, b) => compareSlotNames(a.name, b.name));
  }
  return {
    title: delta.title ?? doc.title,
    exportFolder: delta.exportFolder ?? doc.exportFolder,
    pages: delta.pages ?? doc.pages,
    edges: delta.edges ?? doc.edges,
    nodes,
    slots,
  };
}

export function cardOf(art: ArtData): ArtCard {
  const { title, source, component, unseen, preview, built, lastRun, wrote, turn } = art;
  return { title, source, component, unseen, preview, built, lastRun, wrote, digest: turnDigest(turn) };
}

const cards = new WeakMap<BoardNode, BoardNode<ArtCard>>();

function lightNode(node: BoardNode): BoardNode<ArtCard> {
  if (node.kind !== "art") { return node; }
  let card = cards.get(node);
  if (card === undefined) {
    card = { ...node, data: cardOf(node.data) };
    cards.set(node, card);
  }
  return card;
}

export function lightDoc(doc: BoardDoc): ViewDoc {
  const nodes: Record<NodeId, BoardNode<ArtCard>> = {};
  for (const node of Object.values(doc.nodes)) { nodes[node.id] = lightNode(node); }
  return { ...doc, nodes };
}

function lightArt(patch: Partial<ArtData>): Partial<ArtCard> | undefined {
  const { turn, inherited: _inherited, versions: _versions, ...rest } = patch;
  const light: Partial<ArtCard> = turn === undefined ? rest : { ...rest, digest: turnDigest(turn) };
  return Object.keys(light).length > 0 ? light : undefined;
}

export function lighten(delta: DocDelta): DocDelta<ArtCard> | null {
  const patched: Array<NodePatch<ArtCard>> = [];
  for (const patch of delta.patched) {
    if (patch.kind === "style") {
      patched.push(patch);
      continue;
    }
    const data = patch.data && lightArt(patch.data);
    const { data: _data, ...at } = patch;
    if (at.page !== undefined || at.position !== undefined || data) { patched.push({ ...at, ...(data && { data }) }); }
  }
  const light: DocDelta<ArtCard> = { ...delta, added: delta.added.map(lightNode), patched };
  return isEmpty(light) ? null : light;
}
