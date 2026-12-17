// A project's board as plain JSON files in a folder of its own, which the host alone writes. A
// save is all or nothing: every changed file is written beside its place first, then a journal of
// the renames that put them there, and only then the renames. A crash before the journal leaves the
// board as it was; after it, the next load finishes the save.
import { mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { jsonRecords, nodeInJson, slotInJson } from "../lib/board/project-file.ts";
import { parseBoard, viewportSchema } from "../lib/board/storage.ts";
import type { BoardMeta, BoardStorage, BoardWrites, StoredBoard } from "../lib/board/storage.ts";
import { compareSlotNames } from "../lib/board/slots.ts";
import { pathNames } from "../lib/file-name.ts";

const KIND = "project-folder";
/** Raised whenever a folder of this version would be misread by a Laken that reads only the ones before. */
const VERSION = 2;

const PROJECT = "project.json";
const VIEW = "view.json";
const SLOTS = "slots.json";
const JOURNAL = "journal.json";
const NODES = "nodes";
const TURNS = "turns";
const TEMP = ".tmp";

/** An id the board or the host minted, which names a file or folder. Anything else is refused before it reaches a path. */
const STEM = /^[\dA-Za-z][\w-]{0,127}$/;

export const isStem = (name: string): boolean => STEM.test(name);

export function stem(id: string): string {
  if (!isStem(id)) { throw new Error(`"${id}" cannot name a file`); }
  return id;
}

/** A save between its files and their renames: each of `renames` waits at `<path>.<batch>.tmp`. Paths are relative to the project's folder. */
export interface Journal {
  batch: string;
  renames: Array<string>;
  unlinks: Array<string>;
}

const relative = z.string().refine((path) => pathNames(path) !== null);
const journalSchema = z.object({ batch: z.string().regex(STEM), renames: z.array(relative), unlinks: z.array(relative) });
const markSchema = z.looseObject({ laken: z.literal(KIND), version: z.number() });
// Where the board was last looked at: the page and each page's view, or the one view of a folder saved before pages.
const viewSchema = z.object({ page: z.string().optional(), viewports: z.record(z.string(), z.unknown()).optional(), viewport: viewportSchema.nullable().optional() });
const named = z.looseObject({ name: z.string() });
const listed = z.array(z.unknown());
const RECORDS = jsonRecords("storage");

const temp = (path: string, batch: string) => `${path}.${batch}${TEMP}`;

/** Writes `text` at `path` and waits until the disk has it. */
export async function writeDurable(path: string, text: string): Promise<void> {
  const handle = await open(path, "w");
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Waits until the disk has every name made, renamed or removed in folder `dir`. */
export async function syncFolder(dir: string): Promise<void> {
  let handle;
  try {
    handle = await open(dir, "r");
    await handle.sync();
  } catch (error) {
    // Windows opens no folder as a file; its renames are on disk when they return.
    if (!isCode(error, "EISDIR", "EPERM", "EACCES")) { throw error; }
  } finally {
    await handle?.close();
  }
}

/** `text` written at `path` whole or not at all: beside it first, then renamed into place. */
export async function replaceDurable(path: string, text: string, dir: string): Promise<void> {
  const beside = temp(path, crypto.randomUUID());
  await writeDurable(beside, text);
  await rename(beside, path);
  await syncFolder(dir);
}

/** `work` on each of `items`, a few at a time, so a big board does not run out of open files. */
async function each<T, R>(items: ReadonlyArray<T>, work: (item: T) => Promise<R>): Promise<Array<R>> {
  const results: Array<R> = [];
  for (let i = 0; i < items.length; i += 32) { results.push(...await Promise.all(items.slice(i, i + 32).map(work))); }
  return results;
}

export function isCode(error: unknown, ...codes: Array<string>): boolean {
  return error instanceof Error && "code" in error && typeof error.code === "string" && codes.includes(error.code);
}

/** The JSON in file `path` as `schema` reads it, or undefined when there is none, it is not JSON or it does not fit. */
export async function readJson<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S> | undefined> {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isCode(error, "ENOENT")) { return undefined; }
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  return schema.safeParse(json).data;
}

export async function names(dir: string): Promise<Array<string>> {
  try {
    return await readdir(dir);
  } catch (error) {
    if (isCode(error, "ENOENT")) { return []; }
    throw error;
  }
}

/**
 * The records in folder `dir`, one per `<id>.json`, in id order as a store keyed by id lists them.
 * A record that is not JSON, or names another id than its file, is left out.
 */
async function readRecords(dir: string): Promise<Array<{ id: string }>> {
  const files = (await names(dir)).filter((name) => name.endsWith(".json")).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const records = await each(files, async (name) => {
    const record = await readJson(join(dir, name), z.looseObject({ id: z.string() }));
    return record?.id === name.slice(0, -".json".length) ? [record] : [];
  });
  return records.flat();
}

/** The files of `writes`, by path, and the paths they delete. The slots are written whole, over `stored`. */
function files(writes: BoardWrites, stored: ReadonlyArray<unknown>): { put: Map<string, string>; unlinks: Array<string> } {
  const put = new Map<string, string>();
  if (writes.meta) {
    const { title, exportFolder, pages, edges, page, viewports } = writes.meta;
    put.set(PROJECT, JSON.stringify({ laken: KIND, version: VERSION, title, exportFolder, pages, edges }));
    put.set(VIEW, JSON.stringify({ page, viewports }));
  }
  for (const node of writes.nodes) { put.set(`${NODES}/${stem(node.id)}.json`, JSON.stringify(nodeInJson(node))); }
  for (const turn of writes.turns) { put.set(`${TURNS}/${stem(turn.id)}.json`, JSON.stringify(turn)); }
  if (writes.slots.length > 0 || writes.unslot.length > 0) {
    const gone = new Set<string>([...writes.unslot, ...writes.slots.map((slot) => slot.name)]);
    const kept = stored.flatMap((record) => {
      const name = named.safeParse(record).data?.name;
      return name === undefined || gone.has(name) ? [] : [{ name, record }];
    });
    const slots = [...kept, ...writes.slots.map((slot) => ({ name: slot.name, record: slotInJson(slot) }))];
    put.set(SLOTS, JSON.stringify(slots.toSorted((a, b) => compareSlotNames(a.name, b.name)).map((slot) => slot.record)));
  }
  const unlinks = writes.remove.flatMap((id) => [`${NODES}/${stem(id)}.json`, `${TURNS}/${stem(id)}.json`]);
  return { put, unlinks };
}

/**
 * Writes each file of `writes` beside its place in folder `dir`, which must exist: a project
 * removed while its board saves is not made again. Null when there is nothing to write. Nothing
 * changes until the journal is committed.
 */
export async function stage(dir: string, writes: BoardWrites): Promise<Journal | null> {
  const stored = writes.slots.length > 0 || writes.unslot.length > 0 ? await readJson(join(dir, SLOTS), listed) : undefined;
  const { put, unlinks } = files(writes, stored ?? []);
  if (put.size === 0 && unlinks.length === 0) { return null; }
  const batch = crypto.randomUUID();
  for (const folder of [NODES, TURNS]) {
    try {
      await mkdir(join(dir, folder));
    } catch (error) {
      if (isCode(error, "ENOENT")) { throw new Error(`${dir} is gone`, { cause: error }); }
      if (!isCode(error, "EEXIST")) { throw error; }
    }
  }
  await each([...put], ([path, text]) => writeDurable(join(dir, temp(path, batch)), text));
  await Promise.all([dir, join(dir, NODES), join(dir, TURNS)].map(syncFolder));
  return { batch, renames: [...put.keys()], unlinks };
}

/** The point of no return: once the journal is on disk, the save happens, now or at the next load. */
export function commit(dir: string, journal: Journal): Promise<void> {
  return replaceDurable(join(dir, JOURNAL), JSON.stringify(journal), dir);
}

/** Puts each file of `journal` in place and deletes what it deletes, then the journal. Done again, it changes nothing more. */
export async function finish(dir: string, journal: Journal): Promise<void> {
  for (const path of journal.renames) {
    try {
      await rename(join(dir, temp(path, journal.batch)), join(dir, path));
    } catch (error) {
      // Renamed before a crash.
      if (!isCode(error, "ENOENT")) { throw error; }
    }
  }
  await each(journal.unlinks, (path) => rm(join(dir, path), { force: true }));
  // The renames are on disk before the journal that would redo them goes.
  await Promise.all([dir, join(dir, NODES), join(dir, TURNS)].map(syncFolder));
  await rm(join(dir, JOURNAL), { force: true });
}

/** Finishes a save the journal committed, and deletes the files of one that never was. */
async function recover(dir: string): Promise<void> {
  const journal = await readJson(join(dir, JOURNAL), journalSchema);
  if (journal) { await finish(dir, journal); }
  await rm(join(dir, JOURNAL), { force: true });
  for (const folder of [dir, join(dir, NODES), join(dir, TURNS)]) {
    await each((await names(folder)).filter((name) => name.endsWith(TEMP)), (name) => rm(join(folder, name), { force: true }));
  }
}

/** Raised when a folder was written by a newer Laken: reading on would lose what it added, and saving would overwrite it. */
export class NewerFolderError extends Error {
  constructor(dir: string) {
    super(`${dir} was saved by a newer version of Laken`);
    this.name = "NewerFolderError";
  }
}

/** The board kept in folder `dir`. The caller writes one save at a time, as BoardStore does. */
export function fileBoardStorage(dir: string): BoardStorage {
  /** The meta of a folder an earlier version wrote, until a save says it is of this version. */
  let older: BoardMeta | null = null;
  return {
    async load(): Promise<StoredBoard | null> {
      await recover(dir);
      const project = await readJson(join(dir, PROJECT), z.looseObject({}));
      const mark = markSchema.safeParse(project);
      if (mark.success && mark.data.version > VERSION) { throw new NewerFolderError(dir); }
      const [nodes, turns, slots, view] = await Promise.all([readRecords(join(dir, NODES)), readRecords(join(dir, TURNS)), readJson(join(dir, SLOTS), listed), readJson(join(dir, VIEW), viewSchema)]);
      const meta = project && { ...project, ...view };
      const board = parseBoard({ meta, nodes, turns, slots: slots ?? [] }, RECORDS);
      older = board !== null && mark.success && mark.data.version < VERSION ? { title: board.title, edges: board.edges, pages: board.pages, viewports: board.viewports, page: board.page, exportFolder: board.exportFolder } : null;
      return board;
    },
    async write(writes: BoardWrites): Promise<void> {
      // A save may write into any file what only this version reads: the first one into an older folder says so in the same journal.
      const journal = await stage(dir, older !== null && writes.meta === undefined ? { ...writes, meta: older } : writes);
      if (journal === null) { return; }
      await commit(dir, journal);
      await finish(dir, journal);
      older = null;
    },
  };
}
