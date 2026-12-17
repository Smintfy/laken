// A whole project as one file, to keep as a backup or to move to another browser: plain JSON that
// a person or an agent can read. It holds the records storage keeps, each PNG in base64, so the
// schemas storage reads with judge them too, more strictly. A file is refused whole or read whole.
import { z } from "zod";
import { base64, fromBase64 } from "../agent/reference.ts";
import { DEFAULT_BOARD_TITLE, exportFolderSchema, pageIdSchema } from "./doc.ts";
import type { ArtPreview, Slot } from "./doc.ts";
import { boardRecords, edgeSchema, pageSchema, parseBoard, viewportSchema, writesFor } from "./storage.ts";
import type { StoredBoard, StoredNode } from "./storage.ts";

export const PROJECT_FILE_EXTENSION = ".laken.json";

/** Raised whenever a file of this version would be misread by a Laken that reads only the ones before. */
const VERSION = 2;
const KIND = "project";

const inBase64 = (preview: ArtPreview | null) => preview && { ...preview, png: base64(preview.png) };

/** `node` as JSON holds it: its preview's PNG in base64. */
export const nodeInJson = (node: StoredNode) => (node.kind === "art" ? { ...node, data: { ...node.data, preview: inBase64(node.data.preview) } } : node);

/** `slot` as JSON holds it: the PNG of the copy it keeps in base64. */
export const slotInJson = (slot: Slot) => (slot.fill?.kept ? { ...slot, fill: { ...slot.fill, kept: { ...slot.fill.kept, preview: inBase64(slot.fill.kept.preview) } } } : slot);

/** The records as JSON holds them, read as `from` reads. */
export const jsonRecords = (from: "storage" | "file") => boardRecords(z.base64().transform(fromBase64), from);

/** `board` as a project file. */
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

/** The name a project file of `title` downloads under on `day`, so backups sort by day and do not overwrite each other. */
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
  // Saved before pages: every node is on the one page, and this is its view.
  z.object({ ...board, version: z.literal(1), viewport: viewportSchema.nullable() }),
  z.object({ ...board, version: z.literal(VERSION), pages: z.array(pageSchema).min(1), page: pageIdSchema, viewports: z.record(pageIdSchema, viewportSchema) }),
]);

/** What the file writes first, so a file cut short still shows it was a project. */
const PROJECT_START = /^\s*\{\s*"laken"\s*:\s*"project"/;

/** Where in the file `path` points, as `nodes[3].data.source`. */
function where(path: ReadonlyArray<PropertyKey>): string {
  return path.map((key, i) => (typeof key === "number" ? `[${key}]` : `${i === 0 ? "" : "."}${String(key)}`)).join("") || "its top";
}

type ProjectFile = z.output<typeof fileSchema>;

/** The first of `records` whose key is not `kept`, or is one an earlier record had: -1 when there is none. */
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

/**
 * Where reading the file into `board` lost something, or null when it kept every record. parseBoard
 * drops what does not fit together, as storage needs: a node twice or cut from its lineage, an
 * edge between ports or pages that do not match, a slot named twice or filled from nothing, a page
 * listed twice, and what names a page not listed. In a file, that is damage.
 */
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

/**
 * The project in `text`, trusted as far as a board read back from storage, with the ids the file
 * gives it. Refused, with a sentence for the user, when it is not a project, comes from a newer
 * Laken, or has a record that does not fit.
 */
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
  // Never null: a meta record always gives a board.
  if (board === null) { return { ok: false, error: NOT_A_PROJECT }; }
  const lost = lostAt(file.data, board);
  return lost === null ? { ok: true, board } : { ok: false, error: `The file is damaged at ${lost}.` };
}
