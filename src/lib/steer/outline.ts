// The board as an outside agent reads it: a header, then one record per node. Pure functions of
// the board's snapshot, its runs and what each node's art file defines.
import type { ArtNode, BoardDoc, BoardNode, NodeId, PageId, SlotFill, SlotName, StyleNode } from "../board/doc.ts";
import { baseOf } from "../board/graph.ts";
import { findPage } from "../board/pages.ts";
import { revOf } from "../board/revision.ts";
import type { Rev } from "../board/revision.ts";
import type { Run } from "../board/runs.ts";
import { slotsByNode } from "../board/slots.ts";
import { artStatus } from "../board/status.ts";
import type { ArtStatus } from "../board/status.ts";
import type { BoardSnapshot } from "../board/store.ts";
import type { Definition } from "../engine/runtime/protocol.ts";
import type { Detail } from "./contract.ts";
import type { Prints } from "./memory.ts";

function statusText(status: ArtStatus): string {
  switch (status.kind) {
    case "working":
      return "working";
    case "failed":
      return `failed: ${status.error}`;
    case "stopped":
      return `stopped (before ${status.model} answered)`;
    case "interrupted":
      return `interrupted (the tab closed or reloaded before ${status.model} answered)`;
    case "done":
      return "done";
    case "unfinished":
      return `unfinished (${status.model} stopped before its answer)`;
    case "unprompted":
      return "made without a prompt";
  }
}

/** A node as other lines name it: kind, id and title. */
export function named(node: BoardNode): string {
  return `${node.kind} ${node.id} ${JSON.stringify(node.data.title)}`;
}

/** The first line about an art node: what it is, where it stands, and what its last build made. */
export function artHeader(node: ArtNode, status: ArtStatus, built = node.data.built): string {
  return `${named(node)}: ${statusText(status)}. ${built ? `${built.assets} assets, ${built.errors} errors` : "Not built yet"}.`;
}

export function styleLine(node: StyleNode): string {
  return `${named(node)}: ${JSON.stringify(node.data.text)}`;
}

/** The prompt that made an art node, as the user typed it. Null when no prompt made it, or the prompt was only references. */
export function promptText(node: ArtNode): string | null {
  const parts = node.data.turn.findLast((m) => m.role === "user")?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();
  return text === "" ? null : text;
}

/** `text` on one line, cut to `max` characters. */
function clip(text: string, max: number): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/**
 * The nodes `ids`, named for an outside agent the user hands them to: the project they are in,
 * then one short line per node with its kind, id, title, page when there are several, place on the
 * board, whether it is a component, and the node it was made from.
 */
export function nodeContext(doc: BoardDoc, project: { id: string; title: string }, ids: ReadonlyArray<NodeId>): string {
  const lines = ids.flatMap((id) => {
    const node = doc.nodes[id];
    if (!node) { return []; }
    const base = baseOf(doc, id);
    const { x, y } = node.position;
    const page = doc.pages.length > 1 ? ` on page ${JSON.stringify(findPage(doc, node.page)?.title)}` : "";
    const component = node.kind === "art" && node.data.component ? ", a component" : "";
    return [`${node.kind} ${id} ${JSON.stringify(clip(node.data.title, 60))}${page} at (${Math.round(x)}, ${Math.round(y)})${component}${base ? `, made from ${base}` : ""}.`];
  });
  return [`Laken project ${JSON.stringify(project.title)} ${project.id}:`, ...lines].join("\n");
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Longest title, style text and error a compact read gives. */
const COMPACT = { title: 60, text: 80, error: 120 } as const;

/** What read_board lists: every node, or the nodes each filter given keeps. */
export interface BoardQuery {
  detail: Detail;
  search?: string;
  selected?: boolean;
  branch?: NodeId;
  page?: PageId;
  /** The prints of an earlier read, to list only what changed since; "unknown" when its cursor was not found. */
  since?: { cursor: string; prints: Prints | "unknown" };
}

/** An art node as one line of read_board. The fields after `errors` come only with full detail. */
interface ArtRecord {
  id: NodeId;
  kind: "art";
  /** Left out while the board has one page. */
  page?: PageId;
  title: string;
  /** A prompt from it makes a new piece that starts from its art, not its next version. */
  component?: true;
  status: ArtStatus["kind"];
  error?: string;
  /** The node it was made from. */
  parent: NodeId | null;
  /** The component it is a new piece of. */
  instanceOf?: NodeId;
  style?: NodeId;
  uses?: Array<NodeId>;
  /** The Assets panel slots it fills. */
  slots?: Array<SlotName>;
  /** The assets and sheets it exports, by name. */
  assets: Array<string>;
  /** Errors in its last build; null before its first. */
  errors: number | null;
  prompt?: string;
  model?: string;
  reply?: string;
  rev?: Rev;
  /** Length of its art file, in characters. */
  chars?: number;
  /** Assets named with a leading "_", which others use and the game does not get. */
  parts?: Array<string>;
  /** Its art has changes Laken's model has not read. */
  unseen?: boolean;
  at?: [number, number];
}

interface StyleRecord {
  id: NodeId;
  kind: "style";
  page?: PageId;
  title: string;
  text: string;
  at?: [number, number];
}

export type NodeRecord = ArtRecord | StyleRecord;

/** The line before the nodes: the board, what the user looks at, and what was listed. */
export interface BoardHeader {
  board: string;
  /** In tab order, each with how many nodes it holds, the one the user has open, and those Claude paints on. */
  pages: Array<{ id: PageId; title: string; nodes: number; open?: true; working?: true }>;
  /** How many slots the board's Assets panel has. */
  slots: number;
  storage: BoardSnapshot["storage"];
  view: { open: NodeId } | { selected: ReadonlyArray<NodeId> };
  nodes: number;
  shown: number;
  since?: string;
  /** The cursor given was not found, so every node is listed. */
  sinceUnknown?: true;
  removed?: Array<NodeId>;
}

/** The edges into `id`'s input `port`, by the node they come from. */
const into = (doc: BoardDoc, id: NodeId, port: string) => doc.edges.filter((e) => e.to.node === id && e.to.port === port).map((e) => e.from.node);

const cut = (text: string, max: number | undefined) => (max === undefined ? text : clip(text, max));

function artRecord(doc: BoardDoc, node: ArtNode, run: Run | undefined, defined: ReadonlyArray<Definition>, slots: ReadonlyArray<SlotName>, detail: Detail): ArtRecord {
  const compact = detail === "compact" ? COMPACT : undefined;
  const status = artStatus(node.data, run?.state);
  const [instanceOf] = into(doc, node.id, "component");
  const [style] = into(doc, node.id, "style");
  const uses = into(doc, node.id, "uses");
  const record: ArtRecord = {
    id: node.id, kind: "art", page: node.page, title: cut(node.data.title, compact?.title),
    ...(node.data.component && { component: true }),
    status: status.kind,
    ...(status.kind === "failed" && { error: cut(status.error, compact?.error) }),
    parent: baseOf(doc, node.id),
    ...(instanceOf && { instanceOf }),
    ...(style && { style }),
    ...(uses.length > 0 && { uses }),
    ...(slots.length > 0 && { slots: [...slots] }),
    assets: defined.flatMap((d) => (d.part ? [] : [d.name])),
    errors: node.data.built?.errors ?? null,
  };
  if (detail !== "full") { return record; }
  const prompt = promptText(node);
  return {
    ...record,
    ...(prompt !== null && prompt !== node.data.title && { prompt }),
    ...("model" in status && { model: status.model }),
    ...(status.kind === "done" && { reply: status.reply }),
    rev: revOf(node.data.source),
    chars: node.data.source.length,
    parts: defined.flatMap((d) => (d.part ? [d.name] : [])),
    unseen: node.data.unseen,
    at: [Math.round(node.position.x), Math.round(node.position.y)],
  };
}

/** What a node's record is made from, besides the node: the board's runs, what each art file defines and the slots each node fills. */
interface Sources {
  runs: ReadonlyMap<NodeId, Run>;
  definitions: ReadonlyMap<NodeId, ReadonlyArray<Definition>>;
  behind: ReadonlyMap<NodeId, ReadonlyArray<SlotName>>;
}

function nodeRecord(doc: BoardDoc, node: BoardNode, { runs, definitions, behind }: Sources, detail: Detail): NodeRecord {
  if (node.kind === "art") { return artRecord(doc, node, runs.get(node.id), definitions.get(node.id) ?? [], behind.get(node.id) ?? [], detail); }
  const compact = detail === "compact" ? COMPACT : undefined;
  const { x, y } = node.position;
  return { id: node.id, kind: "style", page: node.page, title: cut(node.data.title, compact?.title), text: cut(node.data.text, compact?.text), ...(detail === "full" && { at: [Math.round(x), Math.round(y)] }) };
}

/** A node's print: changes when anything read_board says of it changes, its page too, except where it sits. */
function print(record: NodeRecord): string {
  const { at: _at, ...rest } = record;
  return revOf(JSON.stringify(rest));
}

/** Every node, each before the nodes made from it. */
function treeOrder(doc: BoardDoc): Array<BoardNode> {
  const all = Object.values(doc.nodes);
  const children = Map.groupBy(all, (node) => baseOf(doc, node.id));
  const order: Array<BoardNode> = [];
  const walk = (node: BoardNode) => {
    order.push(node);
    for (const child of children.get(node.id) ?? []) { walk(child); }
  };
  for (const root of children.get(null) ?? []) { walk(root); }
  return order;
}

/** `id` and every node made from it, at any depth. */
function branchOf(doc: BoardDoc, id: NodeId): Set<NodeId> {
  const kept = new Set([id]);
  for (const node of treeOrder(doc)) {
    const parent = baseOf(doc, node.id);
    if (parent !== null && kept.has(parent)) { kept.add(node.id); }
  }
  return kept;
}

/**
 * The board as read_board gives it: a header, then the nodes the query keeps in tree order, and the
 * print of every node on the board for the cursor this read hands out.
 */
export function readBoard(snapshot: BoardSnapshot, runs: ReadonlyMap<NodeId, Run>, definitions: ReadonlyMap<NodeId, ReadonlyArray<Definition>>, query: BoardQuery): { header: BoardHeader; records: Array<NodeRecord>; prints: Prints } {
  const { doc, view } = snapshot;
  const order = treeOrder(doc);
  const sources: Sources = { runs, definitions, behind: slotsByNode(doc) };
  const full = new Map(order.map((node) => [node.id, nodeRecord(doc, node, sources, "full")]));
  const prints: Prints = new Map([...full].map(([id, record]) => [id, print(record)]));
  const before = query.since?.prints;
  const looking = view.mode === "focus" ? [view.node] : view.selected;
  const branch = query.branch === undefined ? null : branchOf(doc, query.branch);
  const needle = query.search?.toLowerCase();
  const keep = (node: BoardNode) => {
    if (before !== undefined && before !== "unknown" && before.get(node.id) === prints.get(node.id)) { return false; }
    if (query.selected && !looking.includes(node.id)) { return false; }
    if (branch && !branch.has(node.id)) { return false; }
    if (query.page !== undefined && node.page !== query.page) { return false; }
    if (needle === undefined) { return true; }
    const names = node.kind === "art" ? (definitions.get(node.id) ?? []).map((d) => d.name) : [];
    return [node.data.title, ...names].some((text) => text.toLowerCase().includes(needle));
  };
  // The page goes into every print, so a second page does not change them all, but is said only once there are several.
  const records = order.filter(keep).map((node) => {
    const record = (query.detail === "full" ? full.get(node.id) : undefined) ?? nodeRecord(doc, node, sources, query.detail);
    if (doc.pages.length > 1) { return record; }
    const { page: _page, ...rest } = record;
    return rest;
  });
  const onEach = Map.groupBy(order, (node) => node.page);
  const painting = new Set(order.flatMap((node) => (runs.get(node.id)?.state.status === "working" ? [node.page] : [])));
  const since = query.since;
  const header: BoardHeader = {
    board: doc.title,
    pages: doc.pages.map(({ id, title }) => ({
      id, title, nodes: onEach.get(id)?.length ?? 0,
      ...(id === snapshot.page && { open: true as const }),
      ...(painting.has(id) && { working: true as const }),
    })),
    slots: doc.slots.length,
    storage: snapshot.storage,
    view: view.mode === "focus" ? { open: view.node } : { selected: view.selected },
    nodes: order.length,
    shown: records.length,
    ...(since && { since: since.cursor }),
    ...(since?.prints === "unknown" && { sinceUnknown: true }),
    ...(since && since.prints !== "unknown" && { removed: [...since.prints.keys()].filter((id) => !doc.nodes[id]) }),
  };
  return { header, records, prints };
}

/** What fills a slot: an asset or sheet of an art node on the board, or of a deleted node whose art the slot keeps. */
export function fillText(doc: BoardDoc, fill: SlotFill): string {
  const node = doc.nodes[fill.node];
  if (node?.kind === "art") { return `${fill.asset} of ${named(node)}`; }
  return `${fill.asset} of deleted node ${fill.node} ${JSON.stringify(fill.kept?.title ?? "")} (Laken keeps a copy of its art)`;
}

/** The Assets panel: how many slots, where they export to, then one line per slot with what fills it. */
export function slotsOutline(doc: BoardDoc, runs: ReadonlyMap<NodeId, Run>): string {
  const filled = doc.slots.filter((slot) => slot.fill !== null).length;
  const counts = doc.slots.length === 0 ? "no slots yet" : `${plural(doc.slots.length, "slot")}, ${filled} filled, ${doc.slots.length - filled} empty`;
  const folder = doc.exportFolder === "" ? "LAKEN_EXPORT_DIR itself" : `${doc.exportFolder}, inside LAKEN_EXPORT_DIR`;
  const lines = doc.slots.map(({ name, fill }) => {
    if (fill === null) { return `${name}: empty.`; }
    const painting = runs.get(fill.node)?.state.status === "working" ? ", which is still painting" : "";
    return `${name}: ${fillText(doc, fill)}${painting}.`;
  });
  return [`Assets of ${JSON.stringify(doc.title)}: ${counts}. Export folder: ${folder}.`, ...lines].join("\n");
}
