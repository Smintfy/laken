import { z } from "zod";
import { base64, fromBase64 } from "../agent/reference.ts";
import { DEFAULT_BOARD_TITLE, exportFolderSchema, pageIdSchema } from "./doc.ts";
import type { ArtPreview, Slot } from "./doc.ts";
import { boardRecords, edgeSchema, pageSchema, parseBoard, viewportSchema, writesFor } from "./storage.ts";
import type { StoredBoard, StoredNode } from "./storage.ts";

export const PROJECT_FILE_EXTENSION = ".laken.json";

const VERSION = 2;
const KIND = "project";

const inBase64 = (preview: ArtPreview | null) => preview && { ...preview, png: base64(preview.png) };

export const nodeInJson = (node: StoredNode) => (node.kind === "art" ? { ...node, data: { ...node.data, preview: inBase64(node.data.preview) } } : node);

export const slotInJson = (slot: Slot) => (slot.fill?.kept ? { ...slot, fill: { ...slot.fill, kept: { ...slot.fill.kept, preview: inBase64(slot.fill.kept.preview) } } } : slot);

export const jsonRecords = (from: "storage" | "file") => boardRecords(z.base64().transform(fromBase64), from);

export function encodeProject(board: StoredBoard): string {
  const { nodes, turns, slots } = writesFor(board);
  const { title, exportFolder, pages, page, viewports, edges } = board;
  return JSON.stringify({
    laken: KIND,
    version: VERSION,
    title,
    exportFolder,
    pages,
    page,
    viewports,
    edges,
    nodes: nodes.map(nodeInJson),
    turns,
    slots: slots.map(slotInJson),
  }, null, 2);
}

export function projectFileName(title: string, day: Date): string {
  const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  return `${title.trim() || DEFAULT_BOARD_TITLE} ${date}${PROJECT_FILE_EXTENSION}`;
}

const records = jsonRecords("file");

const markSchema = z.looseObject({ laken: z.literal(KIND), version: z.number().int().positive() });
const board = {
  laken: z.literal(KIND),
  title: z.string(),
  exportFolder: exportFolderSchema,
  edges: z.array(edgeSchema),
  nodes: z.array(records.node),
  turns: z.array(records.turn),
  slots: z.array(records.slot),
};
const fileSchema = z.discriminatedUnion("version", [
  z.object({ ...board, version: z.literal(1), viewport: viewportSchema.nullable() }),
  z.object({ ...board, version: z.literal(VERSION), pages: z.array(pageSchema).min(1), page: pageIdSchema, viewports: z.record(pageIdSchema, viewportSchema) }),
]);

const PROJECT_START = /^\s*\{\s*"laken"\s*:\s*"project"/;

function where(path: ReadonlyArray<PropertyKey>): string {
  return path.map((key, i) => (typeof key === "number" ? `[${key}]` : `${i === 0 ? "" : "."}${String(key)}`)).join("") || "its top";
}

type ProjectFile = z.output<typeof fileSchema>;

function firstLost<T>(records: ReadonlyArray<T>, key: (record: T) => string, kept: ReadonlySet<string>): number {
  const seen = new Set<string>();
  return records.findIndex((record) => {
    const k = key(record);
    const lost = !kept.has(k) || seen.has(k);
    seen.add(k);
    return lost;
  });
}

const ids = (records: ReadonlyArray<{ id: string }>): ReadonlySet<string> => new Set(records.map((r) => r.id));

function lostAt(file: ProjectFile, board: StoredBoard): string | null {
  const art = new Set(board.nodes.flatMap((n) => (n.kind === "art" ? [n.id] : [])));
  const slots = new Map(board.slots.map((slot) => [slot.name, slot]));
  if (file.version === VERSION) {
    const pages = ids(board.pages);
    const page = firstLost(file.pages, (p) => p.id, pages);
    if (page !== -1) { return `pages[${page}]`; }
    if (!pages.has(file.page)) { return "page"; }
    const view = Object.keys(file.viewports).find((id) => !pages.has(id));
    if (view !== undefined) { return `viewports.${view}`; }
    const away = file.nodes.findIndex((n) => !pages.has(n.page));
    if (away !== -1) { return `nodes[${away}].page`; }
  }
  const node = firstLost(file.nodes, (n) => n.id, ids(board.nodes));
  if (node !== -1) { return `nodes[${node}]`; }
  const edge = firstLost(file.edges, (e) => e.id, ids(board.edges));
  if (edge !== -1) { return `edges[${edge}]`; }
  const turn = firstLost(file.turns, (t) => t.id, art);
  if (turn !== -1) { return `turns[${turn}]`; }
  if (file.turns.length !== art.size) { return "turns"; }
  const slot = firstLost(file.slots, (s) => s.name, new Set(slots.keys()));
  if (slot !== -1) { return `slots[${slot}]`; }
  const emptied = file.slots.findIndex((s) => s.fill !== null && slots.get(s.name)?.fill === null);
  return emptied === -1 ? null : `slots[${emptied}].fill`;
}

export type ReadProject = { ok: true; board: StoredBoard } | { ok: false; error: string };

const NOT_A_PROJECT = "This file is not a Laken project.";

export function decodeProject(text: string): ReadProject {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: PROJECT_START.test(text) ? "The file is damaged: it is cut short or is not valid JSON." : NOT_A_PROJECT };
  }
  const mark = markSchema.safeParse(json);
  if (!mark.success) { return { ok: false, error: NOT_A_PROJECT }; }
  if (mark.data.version > VERSION) { return { ok: false, error: "This project was saved by a newer version of Laken. Update Laken to import it." }; }
  const file = fileSchema.safeParse(json);
  if (!file.success) { return { ok: false, error: `The file is damaged at ${where(file.error.issues[0].path)}.` }; }
  const { title, exportFolder, edges, nodes, turns, slots } = file.data;
  const shown = file.data.version === 1 ? { viewport: file.data.viewport } : { pages: file.data.pages, page: file.data.page, viewports: file.data.viewports };
  const board = parseBoard({ meta: { title, exportFolder, edges, ...shown }, nodes, turns, slots });
  if (board === null) { return { ok: false, error: NOT_A_PROJECT }; }
  const lost = lostAt(file.data, board);
  return lost === null ? { ok: true, board } : { ok: false, error: `The file is damaged at ${lost}.` };
}
