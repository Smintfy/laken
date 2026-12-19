import type { ArtData, ArtFields, BoardDoc, BoardNode, Edge, Form, FullForm, NodeData, NodeId, NodeKind, Page, PageId, Position, Said, Slot, SlotRef, SlotTake, SoundData, SoundFields, SoundNode, TakeFields } from "./doc.ts";
import { compareSlots, slotKey } from "./slots.ts";
import { turnDigest } from "./status.ts";
import type { TurnDigest } from "./status.ts";

export type ArtCard = ArtFields & { digest: TurnDigest };

export type SoundCard = SoundFields & { digest: TurnDigest };

/** What a tab holds: a talking node with a digest of its turn in place of its conversation, art without its versions, a sound without its definition and WAV, which a tab asks for only to play it. */
export interface CardForm extends Form {
  art: ArtCard;
  sound: SoundCard;
}

/** The tab's reading of a blank sound, the same as the host's: no take and no turn. */
export const isBlankSoundCard = (node: BoardNode<CardForm> | undefined): node is SoundNode<CardForm> => node?.kind === "sound" && node.data.take === null && node.data.digest.messages === 0;

export type ViewDoc = BoardDoc<CardForm>;

export type NodePatch<F extends Form = FullForm> = { [K in NodeKind]: { id: NodeId; kind: K; page?: PageId; position?: Position; data?: Partial<NodeData<F>[K]> } }[NodeKind];

export interface DocDelta<F extends Form = FullForm> {
  title?: string;
  exportFolder?: string;
  pages?: ReadonlyArray<Page>;
  edges?: ReadonlyArray<Edge>;
  /** Nodes new to the board, and nodes that replace one of another kind under the same id, whole. */
  added: ReadonlyArray<BoardNode<F>>;
  patched: ReadonlyArray<NodePatch<F>>;
  removed: ReadonlyArray<NodeId>;
  slots: ReadonlyArray<Slot<SlotTake<F>>>;
  unslot: ReadonlyArray<SlotRef>;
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

function isEmpty<F extends Form>(delta: DocDelta<F>): boolean {
  return delta.title === undefined && delta.exportFolder === undefined && delta.pages === undefined && delta.edges === undefined
    && delta.added.length + delta.patched.length + delta.removed.length + delta.slots.length + delta.unslot.length === 0;
}

export function diffDocs<F extends Form>(before: BoardDoc<F>, after: BoardDoc<F>): DocDelta<F> | null {
  const added: Array<BoardNode<F>> = [];
  const patched: Array<NodePatch<F>> = [];
  for (const node of Object.values(after.nodes)) {
    const was = before.nodes[node.id];
    if (was === node) { continue; }
    if (was === undefined || was.kind !== node.kind) {
      added.push(node);
      continue;
    }
    const moved = { ...(was.page !== node.page && { page: node.page }), ...(!samePosition(was.position, node.position) && { position: node.position }) };
    const at = moved.page !== undefined || moved.position !== undefined ? moved : undefined;
    const data = was.data === node.data ? undefined : changed<object>(was.data, node.data);
    if (at || data) { patched.push({ id: node.id, kind: node.kind, ...at, ...(data && { data }) }); }
  }
  const removed = Object.values(before.nodes).filter((node) => after.nodes[node.id] === undefined).map((node) => node.id);
  const had = new Map(before.slots.map((slot) => [slotKey(slot), slot]));
  const slots = after.slots.filter((slot) => had.get(slotKey(slot)) !== slot);
  const kept = new Set(after.slots.map(slotKey));
  const unslot = before.slots.filter((slot) => !kept.has(slotKey(slot))).map(({ name, kind }) => ({ name, kind }));
  const delta: DocDelta<F> = {
    ...(before.title !== after.title && { title: after.title }),
    ...(before.exportFolder !== after.exportFolder && { exportFolder: after.exportFolder }),
    ...(!sameItems(before.pages, after.pages) && { pages: after.pages }),
    ...(!sameItems(before.edges, after.edges) && { edges: after.edges }),
    added, patched, removed, slots, unslot,
  };
  return isEmpty(delta) ? null : delta;
}

export function applyDelta<F extends Form>(doc: BoardDoc<F>, delta: DocDelta<F>): BoardDoc<F> {
  const nodes: Record<NodeId, BoardNode<F>> = { ...doc.nodes };
  for (const id of delta.removed) { Reflect.deleteProperty(nodes, id); }
  for (const node of delta.added) { nodes[node.id] = node; }
  for (const patch of delta.patched) {
    const node = nodes[patch.id];
    if (node === undefined || node.kind !== patch.kind) { continue; }
    const at = { page: patch.page ?? node.page, position: patch.position ?? node.position };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a node keeps its kind for good, so a patch of its kind holds fields of its data
    nodes[patch.id] = { ...node, ...at, data: patch.data ? { ...node.data, ...patch.data } : node.data } as BoardNode<F>;
  }
  let { slots } = doc;
  if (delta.slots.length > 0 || delta.unslot.length > 0) {
    const keyed = new Map(doc.slots.map((slot) => [slotKey(slot), slot]));
    for (const ref of delta.unslot) { keyed.delete(slotKey(ref)); }
    for (const slot of delta.slots) { keyed.set(slotKey(slot), slot); }
    slots = [...keyed.values()].sort(compareSlots);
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
  const { title, source, component, unseen, preview, built, lastRun, wrote, colors, turn } = art;
  return { title, source, component, unseen, preview, built, lastRun, wrote, colors, digest: turnDigest(turn) };
}

const heardOf = (take: TakeFields | null): TakeFields | null => take && { id: take.id, facts: take.facts };

export function soundCard({ title, take, lastRun, turn }: SoundData): SoundCard {
  return { title, take: heardOf(take), lastRun, digest: turnDigest(turn) };
}

const cards = new WeakMap<BoardNode, BoardNode<CardForm>>();

function lightNode(node: BoardNode): BoardNode<CardForm> {
  if (node.kind !== "art" && node.kind !== "sound") { return node; }
  let card = cards.get(node);
  if (card === undefined) {
    card = node.kind === "art" ? { ...node, data: cardOf(node.data) } : { ...node, data: soundCard(node.data) };
    cards.set(node, card);
  }
  return card;
}

/** A slot as a tab holds it: a kept sound without its definition and WAV. */
function lightSlot(slot: Slot): Slot<TakeFields> {
  if (slot.kind === "art" || slot.fill === null || slot.fill.kept === null) { return slot; }
  const { title, take } = slot.fill.kept;
  return { ...slot, fill: { ...slot.fill, kept: { title, take: { id: take.id, facts: take.facts } } } };
}

export function lightDoc(doc: BoardDoc): ViewDoc {
  const nodes: Record<NodeId, BoardNode<CardForm>> = {};
  for (const node of Object.values(doc.nodes)) { nodes[node.id] = lightNode(node); }
  return { ...doc, nodes, slots: doc.slots.map(lightSlot) };
}

function lightSaid<D extends Partial<Said>>(patch: D): Omit<D, keyof Said> & { digest?: TurnDigest } {
  const { turn, inherited: _inherited, ...rest } = patch;
  return turn === undefined ? rest : { ...rest, digest: turnDigest(turn) };
}

const filled = <T extends object>(data: T): T | undefined => (Object.keys(data).length > 0 ? data : undefined);

function lightPatch(patch: NodePatch): NodePatch<CardForm> | null {
  switch (patch.kind) {
    case "art": {
      const { data, ...at } = patch;
      const { versions: _versions, ...rest } = data ?? {};
      const light = filled(lightSaid(rest));
      return at.page !== undefined || at.position !== undefined || light ? { ...at, ...(light && { data: light }) } : null;
    }
    case "sound": {
      const { data, ...at } = patch;
      const { take, ...rest } = data ?? {};
      const light = filled({ ...lightSaid(rest), ...(take !== undefined && { take: heardOf(take) }) });
      return at.page !== undefined || at.position !== undefined || light ? { ...at, ...(light && { data: light }) } : null;
    }
    case "style":
    case "palette":
      return patch;
  }
}

export function lighten(delta: DocDelta): DocDelta<CardForm> | null {
  const patched = delta.patched.flatMap((patch) => lightPatch(patch) ?? []);
  const light: DocDelta<CardForm> = { ...delta, added: delta.added.map(lightNode), patched, slots: delta.slots.map(lightSlot) };
  return isEmpty(light) ? null : light;
}
