// What changed between two boards, by identity: the one diff that what storage writes and what a
// tab is sent are both made from. A tab holds cards in place of art: no conversation and no
// versions, which can be megabytes and which it reads only for the node it shows.
import type { ArtData, ArtFields, BoardDoc, BoardNode, Edge, NodeId, Page, PageId, Position, Slot, SlotName, StyleData } from "./doc.ts";
import { compareSlotNames } from "./slots.ts";
import { turnDigest } from "./status.ts";
import type { TurnDigest } from "./status.ts";

/** An art node as a tab holds it: its art without its conversation and versions, and what its card shows of its turn. */
export type ArtCard = ArtFields & { digest: TurnDigest };

/** A board as a tab holds it. */
export type ViewDoc = BoardDoc<ArtCard>;

/** A node's fields that changed: a move carries no art, and a change to art carries no position. */
export type NodePatch<A = ArtData> =
  | { id: NodeId; kind: "art"; page?: PageId; position?: Position; data?: Partial<A> }
  | { id: NodeId; kind: "style"; page?: PageId; position?: Position; data?: Partial<StyleData> };

export interface DocDelta<A = ArtData> {
  title?: string;
  exportFolder?: string;
  /** All of them in tab order, when one was added, renamed or removed. */
  pages?: ReadonlyArray<Page>;
  /** All of them, when any changed. */
  edges?: ReadonlyArray<Edge>;
  added: ReadonlyArray<BoardNode<A>>;
  patched: ReadonlyArray<NodePatch<A>>;
  removed: ReadonlyArray<NodeId>;
  /** Slots that are new or changed, whole. */
  slots: ReadonlyArray<Slot>;
  /** Slots that are gone, by name. */
  unslot: ReadonlyArray<SlotName>;
}

/** The fields of `after` whose values are not the very ones `before` has. Undefined when none. */
function changed<T extends object>(before: T, after: T): Partial<T> | undefined {
  const was = new Map(Object.entries(before));
  const fields = Object.entries(after).filter(([key, value]) => !Object.is(was.get(key), value));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every entry is a field of `after`, a T, with its own value
  return fields.length > 0 ? (Object.fromEntries(fields) as Partial<T>) : undefined;
}

function samePosition(a: Position, b: Position): boolean {
  return a === b || (a.x === b.x && a.y === b.y);
}

function sameItems<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): boolean {
  return a === b || (a.length === b.length && a.every((item, i) => item === b[i]));
}

/** Whether `delta` changes nothing. */
function isEmpty<A>(delta: DocDelta<A>): boolean {
  return delta.title === undefined && delta.exportFolder === undefined && delta.pages === undefined && delta.edges === undefined
    && delta.added.length + delta.patched.length + delta.removed.length + delta.slots.length + delta.unslot.length === 0;
}

/** What changed from `before` to `after`, comparing by identity. Null when nothing did. */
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

/** `doc` with `delta` applied. Nodes it does not touch keep their identity. Applying a delta twice gives what applying it once does. */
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

/** `art` as a tab holds it. */
export function cardOf(art: ArtData): ArtCard {
  const { title, source, component, unseen, preview, built, lastRun, wrote, turn } = art;
  return { title, source, component, unseen, preview, built, lastRun, wrote, digest: turnDigest(turn) };
}

/** Each node's card, made once: a node not changed since keeps its card, as a tab's board does. */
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

/** `doc` as a tab holds it. */
export function lightDoc(doc: BoardDoc): ViewDoc {
  const nodes: Record<NodeId, BoardNode<ArtCard>> = {};
  for (const node of Object.values(doc.nodes)) { nodes[node.id] = lightNode(node); }
  return { ...doc, nodes };
}

/** A patch of art as a tab gets it: no conversation or versions, and the digest again when the turn changed. Undefined when nothing a tab holds changed. */
function lightArt(patch: Partial<ArtData>): Partial<ArtCard> | undefined {
  const { turn, inherited: _inherited, versions: _versions, ...rest } = patch;
  const light: Partial<ArtCard> = turn === undefined ? rest : { ...rest, digest: turnDigest(turn) };
  return Object.keys(light).length > 0 ? light : undefined;
}

/** `delta` as a tab gets it. Null when it changed nothing a tab holds. */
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
