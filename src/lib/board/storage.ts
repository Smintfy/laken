// How the board is kept between visits, minus the browser: what to write after a change, how to
// trust what was read back, and the import of the single-file studio that came before the board.
// storage-idb.ts does the IndexedDB calls.
import { z } from "zod";
import { DEFAULT_BOARD_TITLE, EMPTY_BOARD, KINDS, edgeIdSchema, newNodeId, nodeIdSchema } from "./doc.ts";
import type { ArtData, ArtNode, BoardDoc, BoardNode, Edge, NodeId, StyleNode, Viewport } from "./doc.ts";
import { dependents, inputTaken } from "./graph.ts";
import { reduce } from "./reduce.ts";

/** An art node's conversation: its turn, and what it was built on. Either can be megabytes, so they live in a store of their own. */
type Said = Pick<ArtData, "turn" | "inherited">;

/** A node as stored, without its conversation. */
export type StoredNode = (Omit<ArtNode, "data"> & { data: Omit<ArtData, keyof Said> }) | StyleNode;

export interface BoardMeta {
  title: string;
  edges: ReadonlyArray<Edge>;
  viewport: Viewport | null;
}

/** A board as read back, nodes joined with their conversations. */
export interface StoredBoard {
  title: string;
  edges: Array<Edge>;
  nodes: Array<BoardNode>;
  viewport: Viewport | null;
}

export interface BoardWrites {
  meta?: BoardMeta;
  nodes: Array<StoredNode>;
  turns: Array<{ id: NodeId } & Said>;
  /** Nodes to delete, with their turns. */
  remove: Array<NodeId>;
}

export interface BoardStorage {
  /** Null when there is no board yet. */
  load(): Promise<StoredBoard | null>;
  /** All or nothing. */
  write(writes: BoardWrites): Promise<void>;
}

/** What gets saved: the document and where the user left the view. */
export interface BoardState {
  doc: BoardDoc;
  viewport: Viewport | null;
}

/** `node` as stored: an art node without its conversation. */
export function storedNode(node: BoardNode): StoredNode {
  switch (node.kind) {
    case "art": {
      const { title, source, unseen, preview, built } = node.data;
      return { ...node, data: { title, source, unseen, preview, built } };
    }
    case "style":
      return node;
  }
}

/** What to write to go from `saved` to `next`, comparing by identity. Null when nothing changed. */
export function diffBoards(saved: BoardState, next: BoardState): BoardWrites | null {
  const meta = saved.doc.title !== next.doc.title || saved.doc.edges !== next.doc.edges || saved.viewport !== next.viewport
    ? { title: next.doc.title, edges: next.doc.edges, viewport: next.viewport }
    : undefined;
  const writes: BoardWrites = { meta, nodes: [], turns: [], remove: [] };
  for (const node of Object.values(next.doc.nodes)) {
    const before = saved.doc.nodes[node.id];
    if (before === node) { continue; }
    writes.nodes.push(storedNode(node));
    if (node.kind === "art" && (before?.kind !== "art" || before.data.turn !== node.data.turn || before.data.inherited !== node.data.inherited)) {
      writes.turns.push({ id: node.id, turn: node.data.turn, inherited: node.data.inherited });
    }
  }
  for (const { id } of Object.values(saved.doc.nodes)) { if (!next.doc.nodes[id]) { writes.remove.push(id); } }
  return meta || writes.nodes.length || writes.remove.length ? writes : null;
}

/** Everything to write to store `board` from nothing. */
export function writesFor(board: StoredBoard): BoardWrites {
  const writes = diffBoards({ doc: EMPTY_BOARD, viewport: null }, boardState(board));
  return { nodes: [], turns: [], remove: [], ...writes, meta: { title: board.title, edges: board.edges, viewport: board.viewport } };
}

/** A board with nothing on it yet. */
export function emptyBoard(title: string): StoredBoard {
  return { title, edges: [], nodes: [], viewport: null };
}

export function boardState(stored: StoredBoard): BoardState {
  return {
    doc: { ...EMPTY_BOARD, title: stored.title, nodes: Object.fromEntries(stored.nodes.map((n) => [n.id, n])), edges: stored.edges },
    viewport: stored.viewport,
  };
}

const position = z.object({ x: z.number(), y: z.number() });
const portRef = z.object({ node: nodeIdSchema, port: z.string() });
const edgeSchema = z.object({ id: edgeIdSchema, from: portRef, to: portRef });
const metaSchema = z.object({
  title: z.string().catch(DEFAULT_BOARD_TITLE),
  edges: z.array(z.unknown()).catch([]),
  viewport: position.extend({ zoom: z.number().positive() }).nullable().catch(null),
});
const nodeSchema = z.discriminatedUnion("kind", [
  z.object({
    id: nodeIdSchema,
    kind: z.literal("art"),
    position,
    data: z.object({
      title: z.string(),
      source: z.string(),
      unseen: z.boolean(),
      preview: z.object({ asset: z.string(), w: z.number(), h: z.number(), png: z.instanceof(Uint8Array) }).nullable(),
      built: z.object({ assets: z.number(), errors: z.number() }).nullable(),
    }),
  }),
  z.object({ id: nodeIdSchema, kind: z.literal("style"), position, data: z.object({ title: z.string(), text: z.string() }) }),
]);
const messages = z.array(z.looseObject({ id: z.string(), role: z.enum(["user", "assistant"]), parts: z.array(z.looseObject({ type: z.string() })) }));
// Saved before a node could outlive its parent: it was built on nothing.
const turnSchema = z.object({ id: nodeIdSchema, turn: messages, inherited: messages.default([]) });

/**
 * The board from what the three stores held, or null when they hold no board. Records that do
 * not fit are dropped. An edge whose node is missing is dropped, and so is a node whose lineage it
 * was, with everything made from that node: a version without its history would show a wrong
 * conversation. A node whose parent was deleted keeps that history itself, and has no such edge.
 */
export function parseBoard(raw: { meta: unknown; nodes: Array<unknown>; turns: Array<unknown> }): StoredBoard | null {
  if (raw.meta === undefined && raw.nodes.length === 0) { return null; }
  const meta = metaSchema.safeParse(raw.meta ?? {}).data ?? { title: DEFAULT_BOARD_TITLE, edges: [], viewport: null };
  const said = new Map<NodeId, Said>();
  for (const record of raw.turns) {
    const parsed = turnSchema.safeParse(record);
    if (!parsed.success) { continue; }
    const { id, turn, inherited } = parsed.data;
    // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- checking parts against today's tool schemas would drop a node's history whenever a tool changes; the chat route validates every message before Claude sees it
    said.set(id, { turn, inherited } as unknown as Said);
  }

  let doc: BoardDoc = { ...EMPTY_BOARD, title: meta.title };
  for (const record of raw.nodes) {
    const parsed = nodeSchema.safeParse(record);
    if (!parsed.success || doc.nodes[parsed.data.id]) { continue; }
    const stored = parsed.data;
    const node: BoardNode = stored.kind === "art" ? { ...stored, data: { ...stored.data, ...(said.get(stored.id) ?? { turn: [], inherited: [] }) } } : stored;
    doc = reduce(doc, { type: "node/add", node });
  }

  const orphans: Array<NodeId> = [];
  const edges: Array<Edge> = [];
  for (const record of meta.edges) {
    const parsed = edgeSchema.safeParse(record);
    if (!parsed.success) { continue; }
    const edge = parsed.data;
    const from = doc.nodes[edge.from.node], to = doc.nodes[edge.to.node];
    const input = to && KINDS[to.kind].inputs.find((i) => i.id === edge.to.port);
    if (!from) {
      if (input?.fixed) { orphans.push(edge.to.node); }
      continue;
    }
    const output = KINDS[from.kind].outputs.find((o) => o.id === edge.from.port);
    if (input && output && output.type === input.type && !edges.some((e) => e.id === edge.id) && !inputTaken(edges, edge.from, edge.to, input)) { edges.push(edge); }
  }
  doc = { ...doc, edges };
  for (const id of [...orphans, ...dependents(doc, orphans)]) { doc = reduce(doc, { type: "node/remove", id }); }

  return { title: doc.title, edges: [...doc.edges], nodes: Object.values(doc.nodes), viewport: meta.viewport };
}

/** The title a stored meta record gives its board, as parseBoard reads it. */
export function metaTitle(meta: unknown): string {
  return metaSchema.safeParse(meta ?? {}).data?.title ?? DEFAULT_BOARD_TITLE;
}

/** Where the single-file studio kept its document. */
export const LEGACY_KEY = "laken:studio:v1";

/** The board made from the old studio's document: its file as one node. Null when there is nothing worth keeping. */
export function legacyBoard(stored: string | null): StoredBoard | null {
  let doc: unknown;
  try {
    doc = JSON.parse(stored ?? "null");
  } catch {
    return null;
  }
  const parsed = z.object({ title: z.string().catch(""), source: z.string() }).safeParse(doc);
  if (!parsed.success || parsed.data.source === "") { return null; }
  const { title, source } = parsed.data;
  return {
    title: DEFAULT_BOARD_TITLE,
    edges: [],
    viewport: null,
    nodes: [{
      id: newNodeId(), kind: "art", position: { x: 0, y: 0 },
      data: { title: title || DEFAULT_BOARD_TITLE, source, turn: [], inherited: [], unseen: true, preview: null, built: null },
    }],
  };
}
