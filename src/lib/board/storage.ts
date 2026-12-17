// How the board is kept between visits, minus the browser: what to write after a change, how to
// trust what was read back, and the import of the single-file studio that came before the board.
// storage-idb.ts does the IndexedDB calls.
import { z } from "zod";
import { AUTHORS, DEFAULT_BOARD_TITLE, EMPTY_BOARD, FIRST_PAGE, FIRST_PAGE_ID, KINDS, edgeIdSchema, exportFolderSchema, newEdgeId, newNodeId, nodeIdSchema, pageIdSchema, slotNameSchema } from "./doc.ts";
import type { ArtData, ArtNode, BoardDoc, BoardNode, Edge, NodeId, Page, PageId, Slot, SlotFill, SlotName, StyleNode, Viewport } from "./doc.ts";
import { dependents, inputTaken } from "./graph.ts";
import { findPage } from "./pages.ts";
import { cutAcrossPages, reduce } from "./reduce.ts";
import { compareSlotNames, sameSlotName } from "./slots.ts";

/** An art node's conversation (its turn, and what it was built on) and the art it had before. Any can be megabytes, so they live in a store of their own. */
type Said = Pick<ArtData, "turn" | "inherited" | "versions">;

/** A node as stored, without its conversation. */
export type StoredNode = (Omit<ArtNode, "data"> & { data: Omit<ArtData, keyof Said> }) | StyleNode;

export interface BoardMeta {
  title: string;
  edges: ReadonlyArray<Edge>;
  pages: ReadonlyArray<Page>;
  viewports: Readonly<Record<PageId, Viewport>>;
  page: PageId;
  exportFolder: string;
}

/** A board as read back, nodes joined with their conversations. */
export interface StoredBoard {
  title: string;
  edges: Array<Edge>;
  nodes: Array<BoardNode>;
  /** As the document holds them: in slot-name order, and a kept copy exactly in a fill whose node is not among `nodes`. */
  slots: Array<Slot>;
  exportFolder: string;
  /** In tab order, at least one, each id once; every node is on one of them. */
  pages: Array<Page>;
  /** Where the user left the view of each page that has been shown, by page. */
  viewports: Readonly<Record<PageId, Viewport>>;
  /** The page open last, one of `pages`. */
  page: PageId;
}

export interface BoardWrites {
  meta?: BoardMeta;
  nodes: Array<StoredNode>;
  turns: Array<{ id: NodeId } & Said>;
  /** Nodes to delete, with their turns. */
  remove: Array<NodeId>;
  /** Slots to write whole. A kept copy holds a whole art file, so they live in a store of their own, apart from the meta record every pan rewrites. */
  slots: Array<Slot>;
  /** Slots to delete, by name. */
  unslot: Array<SlotName>;
}

export interface BoardStorage {
  /** Null when there is no board yet. */
  load(): Promise<StoredBoard | null>;
  /** All or nothing. */
  write(writes: BoardWrites): Promise<void>;
}

/** What gets saved: the document, the page open, and where the user left the view of each page. */
export interface BoardState {
  doc: BoardDoc;
  viewports: Readonly<Record<PageId, Viewport>>;
  page: PageId;
}

/** `node` as stored: an art node without its conversation. */
export function storedNode(node: BoardNode): StoredNode {
  switch (node.kind) {
    case "art": {
      const { title, source, component, unseen, preview, built, lastRun, wrote } = node.data;
      return { ...node, data: { title, source, component, unseen, preview, built, lastRun, wrote } };
    }
    case "style":
      return node;
  }
}

/**
 * The views of `pages` only. The store keeps the view of a page it no longer has, so undo can bring
 * the page back as the user left it; storage and a project file hold only listed pages.
 */
function listedViews(pages: ReadonlyArray<Page>, viewports: Readonly<Record<PageId, Viewport>>): Record<PageId, Viewport> {
  return Object.fromEntries(pages.flatMap(({ id }) => (viewports[id] ? [[id, viewports[id]]] : [])));
}

/** What to write to go from `saved` to `next`, comparing by identity. Null when nothing changed. */
export function diffBoards(saved: BoardState, next: BoardState): BoardWrites | null {
  const { title, edges, pages, exportFolder } = next.doc;
  const { viewports, page } = next;
  const meta = saved.doc.title !== title || saved.doc.edges !== edges || saved.doc.pages !== pages || saved.viewports !== viewports || saved.page !== page || saved.doc.exportFolder !== exportFolder
    ? { title, edges, pages, viewports: listedViews(pages, viewports), page, exportFolder }
    : undefined;
  const writes: BoardWrites = { meta, nodes: [], turns: [], remove: [], slots: [], unslot: [] };
  for (const node of Object.values(next.doc.nodes)) {
    const before = saved.doc.nodes[node.id];
    if (before === node) { continue; }
    writes.nodes.push(storedNode(node));
    if (node.kind === "art" && (before?.kind !== "art" || before.data.turn !== node.data.turn || before.data.inherited !== node.data.inherited || before.data.versions !== node.data.versions)) {
      writes.turns.push({ id: node.id, turn: node.data.turn, inherited: node.data.inherited, versions: node.data.versions });
    }
  }
  for (const { id } of Object.values(saved.doc.nodes)) { if (!next.doc.nodes[id]) { writes.remove.push(id); } }
  const before = new Map(saved.doc.slots.map((slot) => [slot.name, slot]));
  for (const slot of next.doc.slots) { if (before.get(slot.name) !== slot) { writes.slots.push(slot); } }
  const kept = new Set(next.doc.slots.map((slot) => slot.name));
  for (const { name } of saved.doc.slots) { if (!kept.has(name)) { writes.unslot.push(name); } }
  return meta || writes.nodes.length || writes.remove.length || writes.slots.length || writes.unslot.length ? writes : null;
}

/** Everything to write to store `board` from nothing. */
export function writesFor(board: StoredBoard): BoardWrites {
  const writes = diffBoards({ doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID }, boardState(board));
  const { title, edges, pages, viewports, page, exportFolder } = board;
  return { nodes: [], turns: [], remove: [], slots: [], unslot: [], ...writes, meta: { title, edges, pages, viewports, page, exportFolder } };
}

/** A board with nothing on it yet. */
export function emptyBoard(title: string): StoredBoard {
  return { title, edges: [], nodes: [], slots: [], exportFolder: "", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID };
}

export function boardState(stored: StoredBoard): BoardState {
  const { title, pages, edges, slots, exportFolder, viewports, page } = stored;
  return { doc: { title, pages, nodes: Object.fromEntries(stored.nodes.map((n) => [n.id, n])), edges, slots, exportFolder }, viewports, page };
}

/** The board as `state` holds it, as storage would read it back. */
export function storedBoard({ doc, viewports, page }: BoardState): StoredBoard {
  const { title, pages, edges, slots, exportFolder } = doc;
  return { title, edges: [...edges], nodes: Object.values(doc.nodes), slots: [...slots], exportFolder, pages: [...pages], viewports: listedViews(pages, viewports), page };
}

/**
 * A copy of `board` whose nodes and edges have new ids, and every reference to a node follows it:
 * edges and slots, a slot whose node is gone included. Ids are unique across every project stored.
 * Page ids stay: they are unique only within their project.
 */
export function freshIds(board: StoredBoard): StoredBoard {
  const ids = new Map<NodeId, NodeId>();
  const fresh = (id: NodeId): NodeId => {
    const next = ids.get(id) ?? newNodeId();
    ids.set(id, next);
    return next;
  };
  return {
    ...board,
    nodes: board.nodes.map((node) => ({ ...node, id: fresh(node.id) })),
    edges: board.edges.map((edge) => ({ id: newEdgeId(), from: { ...edge.from, node: fresh(edge.from.node) }, to: { ...edge.to, node: fresh(edge.to.node) } })),
    slots: board.slots.map((slot) => (slot.fill === null ? slot : { ...slot, fill: { ...slot.fill, node: fresh(slot.fill.node) } })),
  };
}

// The records as storage keeps them. A project file holds the same records, so both are judged by these.
const position = z.object({ x: z.number(), y: z.number() });
const portRef = z.object({ node: nodeIdSchema, port: z.string() });
export const edgeSchema = z.object({ id: edgeIdSchema, from: portRef, to: portRef });
export const viewportSchema = position.extend({ zoom: z.number().positive() });
export const pageSchema = z.object({ id: pageIdSchema, title: z.string() });
const metaSchema = z.object({
  title: z.string().catch(DEFAULT_BOARD_TITLE),
  edges: z.array(z.unknown()).catch([]),
  pages: z.array(z.unknown()).catch([]),
  viewports: z.record(z.string(), z.unknown()).catch({}),
  page: z.string().catch(""),
  // Saved before pages: the view of the board's one page.
  viewport: viewportSchema.nullable().catch(null),
  // Saved before the Assets panel: the slots export into the export folder itself.
  exportFolder: exportFolderSchema.catch(""),
});
type Meta = z.output<typeof metaSchema>;
const NO_META: Meta = { title: DEFAULT_BOARD_TITLE, edges: [], pages: [], viewports: {}, page: "", viewport: null, exportFolder: "" };

/**
 * The pages a meta record gives its board, and where the user left them: each page once, the first
 * kept, or the one first page when it lists none, as before pages, holding the board's one view. A
 * view of a page not listed is dropped, and an open page not listed gives way to the first.
 */
function metaPages(meta: Pick<Meta, "pages" | "viewports" | "page" | "viewport">): Pick<StoredBoard, "pages" | "viewports" | "page"> {
  const listed: Array<Page> = [];
  for (const record of meta.pages) {
    const parsed = pageSchema.safeParse(record);
    if (parsed.success && !listed.some((p) => p.id === parsed.data.id)) { listed.push(parsed.data); }
  }
  const pages = listed.length > 0 ? listed : [FIRST_PAGE];
  const viewports: Record<PageId, Viewport> = {};
  for (const { id } of pages) {
    const view = viewportSchema.safeParse(meta.viewports[id]);
    if (view.success) { viewports[id] = view.data; }
  }
  if (listed.length === 0 && meta.viewport !== null) { viewports[FIRST_PAGE_ID] = meta.viewport; }
  return { pages, viewports, page: pages.find((p) => p.id === meta.page)?.id ?? pages[0].id };
}
const ended = { started: z.number(), ended: z.number() };
const runRecord = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("running"), started: z.number() }),
  z.object({ outcome: z.enum(["done", "stopped"]), ...ended }),
  z.object({ outcome: z.literal("failed"), ...ended, error: z.string() }),
]);

const messages = z.array(z.looseObject({ id: z.string(), role: z.enum(["user", "assistant"]), parts: z.array(z.looseObject({ type: z.string() })) }));
const versionSchema = z.object({ source: z.string(), by: z.enum(AUTHORS).nullable(), at: z.number().nullable() });

/**
 * The records of a board's nodes, turns and slots, with a preview's PNG as `png` reads it: bytes
 * in storage, base64 in a project file. A field Laken added later falls back for a record written
 * before it. Storage falls back for a value that does not fit too, so a record loses only that
 * field; in a file such a value is damage, and only a missing field falls back.
 */
export function boardRecords(png: z.ZodType<Uint8Array>, from: "storage" | "file") {
  const later = <T extends z.ZodType>(schema: T, fallback: z.util.NoUndefined<z.output<T>>) => (from === "storage" ? schema.catch(fallback) : schema.default(fallback));
  const preview = z.object({ asset: z.string(), w: z.number(), h: z.number(), png }).nullable();
  return {
    node: z.discriminatedUnion("kind", [
      z.object({
        id: nodeIdSchema,
        kind: z.literal("art"),
        // Saved before pages: on the one page there was.
        page: later(pageIdSchema, FIRST_PAGE_ID),
        position,
        data: z.object({
          title: z.string(),
          source: z.string(),
          // Saved before components: it is not one.
          component: later(z.boolean(), false),
          unseen: z.boolean(),
          preview,
          built: z.object({ assets: z.number(), errors: z.number() }).nullable(),
          // Saved before Laken kept a run's outcome.
          lastRun: later(runRecord.nullable(), null),
          // Saved before versions were kept: nobody is known to have written the art.
          wrote: later(z.object({ by: z.enum(AUTHORS), at: z.number() }).nullable(), null),
        }),
      }),
      z.object({ id: nodeIdSchema, kind: z.literal("style"), page: later(pageIdSchema, FIRST_PAGE_ID), position, data: z.object({ title: z.string(), text: z.string() }) }),
    ]),
    // Saved before a node could outlive its parent: it was built on nothing. Saved before versions were kept: it has none.
    turn: z.object({ id: nodeIdSchema, turn: messages, inherited: messages.default([]), versions: later(z.array(versionSchema), []) }),
    slot: z.object({
      name: slotNameSchema,
      fill: z.object({
        node: nodeIdSchema,
        asset: z.string().min(1),
        kept: z.object({ title: z.string(), source: z.string(), preview }).nullable(),
      }).nullable(),
    }),
  };
}
const { node: nodeSchema, turn: turnSchema, slot: slotSchema } = boardRecords(z.instanceof(Uint8Array), "storage");

/**
 * The slots from their records, for a board whose nodes are settled: each name once ignoring case,
 * the first kept, in slot-name order. A fill whose node is on the board reads it, so it keeps no
 * copy; a fill whose node is gone without a copy has nothing to give, so its slot is empty again.
 */
function parseSlots(records: ReadonlyArray<unknown>, doc: BoardDoc): Array<Slot> {
  const settled = (fill: SlotFill): SlotFill | null => {
    const node = doc.nodes[fill.node];
    if (node === undefined) { return fill.kept && fill; }
    return node.kind === "art" ? { ...fill, kept: null } : null;
  };
  const slots: Array<Slot> = [];
  for (const record of records) {
    const parsed = slotSchema.safeParse(record);
    if (!parsed.success || slots.some((s) => sameSlotName(s.name, parsed.data.name))) { continue; }
    const { name, fill } = parsed.data;
    slots.push({ name, fill: fill && settled(fill) });
  }
  return slots.sort((a, b) => compareSlotNames(a.name, b.name));
}

/**
 * The board from what the four stores held, or null when they hold no board. Records that do
 * not fit are dropped. An edge whose node is missing is dropped, and so is a node whose lineage it
 * was, with everything made from that node: a version without its history would show a wrong
 * conversation. A node whose parent was deleted keeps that history itself, and has no such edge.
 * A node on a page not listed goes on the first page. An edge between two pages is cut, as moving a
 * node to another page cuts it: a node whose parent is on another page keeps the conversation.
 */
export function parseBoard(raw: { meta: unknown; nodes: Array<unknown>; turns: Array<unknown>; slots: Array<unknown> }): StoredBoard | null {
  if (raw.meta === undefined && raw.nodes.length === 0) { return null; }
  const meta = metaSchema.safeParse(raw.meta ?? {}).data ?? NO_META;
  const { pages, viewports, page } = metaPages(meta);
  const said = new Map<NodeId, Said>();
  for (const record of raw.turns) {
    const parsed = turnSchema.safeParse(record);
    if (!parsed.success) { continue; }
    const { id, turn, inherited, versions } = parsed.data;
    // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- checking parts against today's tool schemas would drop a node's history whenever a tool changes; the chat route validates every message before Claude sees it
    said.set(id, { turn, inherited, versions } as unknown as Said);
  }

  let doc: BoardDoc = { ...EMPTY_BOARD, title: meta.title, pages };
  for (const record of raw.nodes) {
    const parsed = nodeSchema.safeParse(record);
    if (!parsed.success || doc.nodes[parsed.data.id]) { continue; }
    const stored = findPage(doc, parsed.data.page) ? parsed.data : { ...parsed.data, page: pages[0].id };
    const node: BoardNode = stored.kind === "art" ? { ...stored, data: { ...stored.data, ...(said.get(stored.id) ?? { turn: [], inherited: [], versions: [] }) } } : stored;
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
  // The slots first, so a slot whose node goes with its lineage keeps a copy of its art.
  doc = cutAcrossPages({ ...doc, edges, slots: parseSlots(raw.slots, doc) });
  for (const id of [...orphans, ...dependents(doc, orphans)]) { doc = reduce(doc, { type: "node/remove", id }); }

  return { title: doc.title, edges: [...doc.edges], nodes: Object.values(doc.nodes), slots: [...doc.slots], exportFolder: meta.exportFolder, pages, viewports, page };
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
    ...emptyBoard(DEFAULT_BOARD_TITLE),
    nodes: [{
      id: newNodeId(), kind: "art", page: FIRST_PAGE_ID, position: { x: 0, y: 0 },
      data: { title: title || DEFAULT_BOARD_TITLE, source, turn: [], inherited: [], component: false, unseen: true, preview: null, built: null, lastRun: null, versions: [], wrote: null },
    }],
  };
}
