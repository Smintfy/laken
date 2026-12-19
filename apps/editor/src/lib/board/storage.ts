import { z } from "zod";
import { soundDefinitionSchema } from "@laken/sound/core/schema";
import type { SoundFacts } from "@laken/sound/core/stats";
import { AUTHORS, DEFAULT_BOARD_TITLE, EMPTY_BOARD, FIRST_PAGE, FIRST_PAGE_ID, KINDS, SLOT_KINDS, edgeIdSchema, exportFolderSchema, newEdgeId, newNodeId, nodeIdSchema, pageIdSchema, slotNameSchema, takeIdSchema, talks } from "./doc.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import type { ArtData, ArtFields, BoardDoc, BoardNode, Edge, Form, NodeId, NodeKind, NodeOfKind, Page, PageId, Said, Slot, SlotFill, SlotRef, SoundOf, StoredTake, TalkingNode, Viewport } from "./doc.ts";
import { diffDocs } from "./delta.ts";
import { dependents, inputTaken, reaches } from "./graph.ts";
import { findPage } from "./pages.ts";
import { cutAcrossPages, reduce } from "./reduce.ts";
import { artColorsSchema, paletteColorsSchema } from "./palette.ts";
import { compareSlots, emptySlot, filledSlot, keptTakes, slotKey } from "./slots.ts";

/** What a node keeps apart from its record, in its turn file: its conversation, and for art its versions. */
type Kept = Said & Partial<Pick<ArtData, "versions">>;

export type TurnRecord = { id: NodeId } & Kept;

/** A talking node's turn file. */
export function turnRecord(node: TalkingNode): TurnRecord {
  const { turn, inherited } = node.data;
  return node.kind === "art" ? { id: node.id, turn, inherited, versions: node.data.versions } : { id: node.id, turn, inherited };
}

/** A node as its record is written: a talking node without its conversation, art without its versions, a sound without its WAV, which is written beside it. */
export interface StoredForm extends Form {
  art: ArtFields;
  sound: SoundOf<StoredTake>;
}

export type StoredNode = BoardNode<StoredForm>;

export interface BoardMeta {
  title: string;
  edges: ReadonlyArray<Edge>;
  pages: ReadonlyArray<Page>;
  viewports: Readonly<Record<PageId, Viewport>>;
  page: PageId;
  exportFolder: string;
}

export interface StoredBoard {
  title: string;
  edges: Array<Edge>;
  nodes: Array<BoardNode>;
  slots: Array<Slot>;
  exportFolder: string;
  pages: Array<Page>;
  viewports: Readonly<Record<PageId, Viewport>>;
  page: PageId;
}

export interface BoardWrites {
  meta?: BoardMeta;
  nodes: Array<StoredNode>;
  turns: Array<TurnRecord>;
  remove: Array<NodeId>;
  slots: Array<Slot>;
  unslot: Array<SlotRef>;
  /** The WAV of each sound node whose take is new: a node only moved or renamed writes none. */
  wavs: Array<{ id: NodeId; wav: Uint8Array }>;
  /** The WAV of each take a slot newly keeps a copy of, by take id, and the takes no slot keeps any more. */
  keptWavs: Array<{ take: string; wav: Uint8Array }>;
  unkeep: Array<string>;
}

export interface BoardStorage {
  load(): Promise<StoredBoard | null>;
  write(writes: BoardWrites): Promise<void>;
}

export interface BoardState {
  doc: BoardDoc;
  viewports: Readonly<Record<PageId, Viewport>>;
  page: PageId;
}

export function storedNode(node: BoardNode): StoredNode {
  switch (node.kind) {
    case "art": {
      const { title, source, component, unseen, preview, built, lastRun, wrote, colors } = node.data;
      return { ...node, data: { title, source, component, unseen, preview, built, lastRun, wrote, colors } };
    }
    case "sound": {
      const { title, take, lastRun } = node.data;
      return { ...node, data: { title, take: take && { id: take.id, definition: take.definition, facts: take.facts }, lastRun } };
    }
    case "style":
    case "palette":
      return node;
  }
}

function listedViews(pages: ReadonlyArray<Page>, viewports: Readonly<Record<PageId, Viewport>>): Record<PageId, Viewport> {
  return Object.fromEntries(pages.flatMap(({ id }) => (viewports[id] ? [[id, viewports[id]]] : [])));
}

export function diffBoards(saved: BoardState, next: BoardState): BoardWrites | null {
  const delta = diffDocs(saved.doc, next.doc);
  const looked = saved.viewports !== next.viewports || saved.page !== next.page;
  if (delta === null && !looked) { return null; }
  const { title, edges, pages, exportFolder } = next.doc;
  const { viewports, page } = next;
  const meta = looked || delta?.title !== undefined || delta?.exportFolder !== undefined || delta?.edges !== undefined || delta?.pages !== undefined
    ? { title, edges, pages, viewports: listedViews(pages, viewports), page, exportFolder }
    : undefined;
  const kept = keptTakes(saved.doc.slots), keeps = keptTakes(next.doc.slots);
  const writes: BoardWrites = {
    meta, nodes: [], turns: [], remove: [...(delta?.removed ?? [])], slots: [...(delta?.slots ?? [])], unslot: [...(delta?.unslot ?? [])], wavs: [],
    keptWavs: [...keeps].flatMap(([take, wav]) => (kept.has(take) ? [] : [{ take, wav }])),
    unkeep: [...kept.keys()].filter((take) => !keeps.has(take)),
  };
  const said = (node: BoardNode) => talks(node) && writes.turns.push(turnRecord(node));
  const heard = (node: BoardNode) => node.kind === "sound" && node.data.take !== null && writes.wavs.push({ id: node.id, wav: node.data.take.wav });
  for (const node of delta?.added ?? []) {
    writes.nodes.push(storedNode(node));
    said(node);
    heard(node);
  }
  for (const patch of delta?.patched ?? []) {
    const node = next.doc.nodes[patch.id];
    writes.nodes.push(storedNode(node));
    if (patch.data && ("turn" in patch.data || "inherited" in patch.data || "versions" in patch.data)) { said(node); }
    if (patch.kind === "sound" && patch.data && "take" in patch.data) { heard(node); }
  }
  return writes;
}

export function writesFor(board: StoredBoard): BoardWrites {
  const writes = diffBoards({ doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID }, boardState(board));
  const { title, edges, pages, viewports, page, exportFolder } = board;
  return { nodes: [], turns: [], remove: [], slots: [], unslot: [], wavs: [], keptWavs: [], unkeep: [], ...writes, meta: { title, edges, pages, viewports, page, exportFolder } };
}

export function emptyBoard(title: string): StoredBoard {
  return { title, edges: [], nodes: [], slots: [], exportFolder: "", pages: [FIRST_PAGE], viewports: {}, page: FIRST_PAGE_ID };
}

export function boardState(stored: StoredBoard): BoardState {
  const { title, pages, edges, slots, exportFolder, viewports, page } = stored;
  return { doc: { title, pages, nodes: Object.fromEntries(stored.nodes.map((n) => [n.id, n])), edges, slots, exportFolder }, viewports, page };
}

export function storedBoard({ doc, viewports, page }: BoardState): StoredBoard {
  const { title, pages, edges, slots, exportFolder } = doc;
  return { title, edges: [...edges], nodes: Object.values(doc.nodes), slots: [...slots], exportFolder, pages: [...pages], viewports: listedViews(pages, viewports), page };
}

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
    slots: board.slots.map((slot) => (slot.fill === null ? slot : filledSlot(slot.name, { ...slot.fill, node: fresh(slot.fill.node) }))),
  };
}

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
  exportFolder: exportFolderSchema.catch(""),
});
type Meta = z.output<typeof metaSchema>;
const NO_META: Meta = { title: DEFAULT_BOARD_TITLE, edges: [], pages: [], viewports: {}, page: "", exportFolder: "" };
const singlePageMetaSchema = z.object({ viewport: viewportSchema });

function metaPages(meta: Meta, raw: unknown): Pick<StoredBoard, "pages" | "viewports" | "page"> {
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
  const singlePage = listed.length === 0 ? singlePageMetaSchema.safeParse(raw) : undefined;
  if (singlePage?.success) { viewports[FIRST_PAGE_ID] = singlePage.data.viewport; }
  return { pages, viewports, page: pages.find((p) => p.id === meta.page)?.id ?? pages[0].id };
}
const ended = { started: z.number(), ended: z.number() };
const runRecord = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("running"), started: z.number() }),
  z.object({ outcome: z.enum(["done", "stopped"]), ...ended }),
  z.object({ outcome: z.literal("failed"), ...ended, error: z.string() }),
]);

const looseMessage = z.looseObject({ id: z.string(), role: z.enum(["user", "assistant"]), parts: z.array(z.looseObject({ type: z.string() })) });
const messages = z.array(z.custom<StudioUIMessage>((value) => looseMessage.safeParse(value).success));
const versionSchema = z.object({ source: z.string(), by: z.enum(AUTHORS).nullable(), at: z.number().nullable() });

/** A record as read: a sound's WAV is in its take in a project file or a clip, and beside its record in a folder. */
interface RecordForm extends StoredForm {
  sound: SoundOf<StoredTake & { wav?: Uint8Array }>;
}

type KindRecords = { [K in NodeKind]: z.ZodType<NodeOfKind<K, RecordForm>> };

const factsSchema = z.object({
  seconds: z.number(),
  peak: z.number(),
  rms: z.number(),
  clips: z.boolean(),
  silent: z.boolean(),
  outline: z.array(z.number()),
}) satisfies z.ZodType<SoundFacts>;

export function boardRecords(png: z.ZodType<Uint8Array>, from: "storage" | "file") {
  const later = <T extends z.ZodType>(schema: T, fallback: z.util.NoUndefined<z.output<T>>) => (from === "storage" ? schema.catch(fallback) : schema.default(fallback));
  const preview = z.object({ asset: z.string(), w: z.number(), h: z.number(), png }).nullable();
  const takeSchema = z.object({ id: takeIdSchema, definition: soundDefinitionSchema, facts: factsSchema, wav: png.optional() });
  const kinds = {
    art: z.object({
      id: nodeIdSchema,
      kind: z.literal("art"),
      page: later(pageIdSchema, FIRST_PAGE_ID),
      position,
      data: z.object({
        title: z.string(),
        source: z.string(),
        component: later(z.boolean(), false),
        unseen: z.boolean(),
        preview,
        built: z.object({ assets: z.number(), errors: z.number() }).nullable(),
        lastRun: later(runRecord.nullable(), null),
        wrote: later(z.object({ by: z.enum(AUTHORS), at: z.number() }).nullable(), null),
        colors: later(artColorsSchema.nullable(), null),
      }),
    }),
    style: z.object({ id: nodeIdSchema, kind: z.literal("style"), page: later(pageIdSchema, FIRST_PAGE_ID), position, data: z.object({ title: z.string(), text: z.string() }) }),
    palette: z.object({ id: nodeIdSchema, kind: z.literal("palette"), page: pageIdSchema, position, data: z.object({ title: z.string(), colors: paletteColorsSchema }) }),
    sound: z.object({
      id: nodeIdSchema,
      kind: z.literal("sound"),
      page: pageIdSchema,
      position,
      data: z.object({
        title: z.string(),
        take: takeSchema.nullable(),
        lastRun: later(runRecord.nullable(), null),
      }),
    }),
  } satisfies KindRecords;
  return {
    node: z.discriminatedUnion("kind", [kinds.art, kinds.style, kinds.palette, kinds.sound]),
    turn: z.object({ id: nodeIdSchema, turn: messages, inherited: messages.default([]), versions: later(z.array(versionSchema), []) }),
    slot: z.object({
      name: slotNameSchema,
      kind: z.enum(SLOT_KINDS).optional(),
      fill: z.union([
        z.object({
          kind: later(z.literal("art"), "art"),
          node: nodeIdSchema,
          asset: z.string().min(1),
          kept: z.object({ title: z.string(), source: z.string(), preview }).nullable(),
        }),
        z.object({
          kind: z.literal("sound"),
          node: nodeIdSchema,
          kept: z.object({ title: z.string(), take: takeSchema }).nullable(),
        }),
      ]).nullable(),
    }).transform(({ name, kind, fill }) => ({ name, kind: kind ?? fill?.kind ?? "art", fill })).refine(({ kind, fill }) => fill === null || fill.kind === kind, { message: "A slot holds only its own kind", path: ["fill"] }),
  };
}
export type BoardRecords = ReturnType<typeof boardRecords>;
const STORED = boardRecords(z.instanceof(Uint8Array), "storage");

/**
 * The slots as read. A slot written before slots had a kind takes its fill's, and art when empty. A fill whose node is
 * still here follows it; a deleted node's copy stays, and a kept sound needs its WAV, in its take or among `keptWavs`.
 */
function parseSlots(records: ReadonlyArray<unknown>, doc: BoardDoc, slotSchema: BoardRecords["slot"], keptWavs: ReadonlyMap<string, Uint8Array>): Array<Slot> {
  type Read = NonNullable<z.output<BoardRecords["slot"]>["fill"]>;
  const settled = (fill: Read): SlotFill | null => {
    const node = doc.nodes[fill.node];
    if (node !== undefined) { return node.kind === fill.kind ? { ...fill, kept: null } : null; }
    if (fill.kind === "art" || fill.kept === null) { return fill.kind === "art" ? fill.kept && fill : null; }
    const { title, take } = fill.kept;
    const wav = take.wav ?? keptWavs.get(take.id);
    return wav === undefined ? null : { kind: "sound", node: fill.node, kept: { title, take: { id: take.id, definition: take.definition, facts: take.facts, wav } } };
  };
  const slots: Array<Slot> = [];
  for (const record of records) {
    const parsed = slotSchema.safeParse(record);
    if (!parsed.success || slots.some((s) => slotKey(s) === slotKey(parsed.data))) { continue; }
    const { name, kind, fill } = parsed.data;
    const held = fill && settled(fill);
    slots.push(held ? filledSlot(name, held) : emptySlot(name, kind));
  }
  return slots.sort(compareSlots);
}

type RawBoard = { meta: unknown; nodes: Array<unknown>; turns: Array<unknown>; slots: Array<unknown>; wavs?: ReadonlyMap<string, Uint8Array>; keptWavs?: ReadonlyMap<string, Uint8Array> };

const UNSAID: Kept = { turn: [], inherited: [], versions: [] };

/** A sound whose take lost its WAV reads as blank: the WAV is the take, and it is never rendered again. */
function heardNode(node: NodeOfKind<"sound", RecordForm>, wavs: ReadonlyMap<string, Uint8Array>, { turn, inherited }: Kept): BoardNode {
  const { take, title, lastRun } = node.data;
  const wav = take?.wav ?? wavs.get(node.id);
  return { ...node, data: { title, take: take && wav ? { id: take.id, definition: take.definition, facts: take.facts, wav } : null, lastRun, turn, inherited } };
}

export function parseBoard(raw: RawBoard, records: BoardRecords = STORED): StoredBoard | null {
  if (raw.meta === undefined && raw.nodes.length === 0 && raw.slots.length === 0) { return null; }
  return parseBoardRecords(raw, records);
}

export function parseBoardRecords(raw: RawBoard, records: BoardRecords = STORED): StoredBoard {
  const meta = metaSchema.safeParse(raw.meta ?? {}).data ?? NO_META;
  const { pages, viewports, page } = metaPages(meta, raw.meta);
  const said = new Map<NodeId, Kept>();
  for (const record of raw.turns) {
    const parsed = records.turn.safeParse(record);
    if (!parsed.success) { continue; }
    const { id, turn, inherited, versions } = parsed.data;
    said.set(id, { turn, inherited, versions });
  }

  let doc: BoardDoc = { ...EMPTY_BOARD, title: meta.title, pages };
  for (const record of raw.nodes) {
    const parsed = records.node.safeParse(record);
    if (!parsed.success || doc.nodes[parsed.data.id]) { continue; }
    const stored = findPage(doc, parsed.data.page) ? parsed.data : { ...parsed.data, page: pages[0].id };
    const kept = said.get(stored.id) ?? UNSAID;
    const node: BoardNode = stored.kind === "art" ? { ...stored, data: { ...stored.data, turn: kept.turn, inherited: kept.inherited, versions: kept.versions ?? [] } }
      : stored.kind === "sound" ? heardNode(stored, raw.wavs ?? new Map(), kept)
      : stored;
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
      if (input?.lineage) { orphans.push(edge.to.node); }
      continue;
    }
    const output = KINDS[from.kind].outputs.find((o) => o.id === edge.from.port);
    const fits = input && output && output.type === input.type && !edges.some((e) => e.id === edge.id) && !inputTaken(edges, edge.from, edge.to, input);
    if (fits && !reaches(edges, edge.to.node, edge.from.node)) { edges.push(edge); }
  }
  doc = cutAcrossPages({ ...doc, edges, slots: parseSlots(raw.slots, doc, records.slot, raw.keptWavs ?? new Map()) });
  for (const id of [...orphans, ...dependents(doc, orphans)]) { doc = reduce(doc, { type: "node/remove", id }); }

  return { title: doc.title, edges: [...doc.edges], nodes: Object.values(doc.nodes), slots: [...doc.slots], exportFolder: meta.exportFolder, pages, viewports, page };
}

export function metaTitle(meta: unknown): string {
  return metaSchema.safeParse(meta ?? {}).data?.title ?? DEFAULT_BOARD_TITLE;
}

export const LEGACY_KEY = "laken:studio:v1";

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
      data: { title: title || DEFAULT_BOARD_TITLE, source, turn: [], inherited: [], component: false, unseen: true, preview: null, built: null, lastRun: null, versions: [], wrote: null, colors: null },
    }],
  };
}
