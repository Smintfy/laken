// A whole project as one file, to keep as a backup or to move to another browser: plain JSON that
// a person or an agent can read. It holds the records storage keeps, each PNG in base64, so the
// schemas storage reads with judge them too. A file is refused whole or read whole.
import { z } from "zod";
import { base64, fromBase64 } from "../agent/reference.ts";
import { DEFAULT_BOARD_TITLE, exportFolderSchema } from "./doc.ts";
import type { ArtPreview } from "./doc.ts";
import { edgeSchema, parseBoard, previewRecords, turnSchema, viewportSchema, writesFor } from "./storage.ts";
import type { StoredBoard } from "./storage.ts";

export const PROJECT_FILE_EXTENSION = ".laken.json";

/** Raised whenever a file of this version would be misread by a Laken that reads only the ones before. */
const VERSION = 1;
const KIND = "project";

const inBase64 = (preview: ArtPreview | null) => preview && { ...preview, png: base64(preview.png) };

/** `board` as a project file. */
export function encodeProject(board: StoredBoard): string {
  const { nodes, turns, slots } = writesFor(board);
  const { title, exportFolder, viewport, edges } = board;
  return JSON.stringify({
    laken: KIND,
    version: VERSION,
    title,
    exportFolder,
    viewport,
    edges,
    nodes: nodes.map((node) => (node.kind === "art" ? { ...node, data: { ...node.data, preview: inBase64(node.data.preview) } } : node)),
    turns,
    slots: slots.map((slot) => (slot.fill?.kept ? { ...slot, fill: { ...slot.fill, kept: { ...slot.fill.kept, preview: inBase64(slot.fill.kept.preview) } } } : slot)),
  }, null, 2);
}

/** The name a project file of `title` downloads under on `day`, so backups sort by day and do not overwrite each other. */
export function projectFileName(title: string, day: Date): string {
  const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  return `${title.trim() || DEFAULT_BOARD_TITLE} ${date}${PROJECT_FILE_EXTENSION}`;
}

const records = previewRecords(z.base64().transform(fromBase64));

const markSchema = z.looseObject({ laken: z.literal(KIND), version: z.number().int().positive() });
const fileSchema = z.object({
  laken: z.literal(KIND),
  version: z.literal(VERSION),
  title: z.string(),
  exportFolder: exportFolderSchema,
  viewport: viewportSchema.nullable(),
  edges: z.array(edgeSchema),
  nodes: z.array(records.node),
  turns: z.array(turnSchema),
  slots: z.array(records.slot),
});

/** What the file writes first, so a file cut short still shows it was a project. */
const PROJECT_START = /^\s*\{\s*"laken"\s*:\s*"project"/;

/** Where in the file `path` points, as `nodes[3].data.source`. */
function where(path: ReadonlyArray<PropertyKey>): string {
  return path.map((key, i) => (typeof key === "number" ? `[${key}]` : `${i === 0 ? "" : "."}${String(key)}`)).join("") || "its top";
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
  const { title, exportFolder, viewport, edges, nodes, turns, slots } = file.data;
  const board = parseBoard({ meta: { title, exportFolder, viewport, edges }, nodes, turns, slots });
  // Never null: a meta record always gives a board.
  return board === null ? { ok: false, error: NOT_A_PROJECT } : { ok: true, board };
}
