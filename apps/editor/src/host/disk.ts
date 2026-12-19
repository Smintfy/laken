import { mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { jsonRecords, nodeInJson, slotInJson } from "../lib/board/project-file.ts";
import { parseBoard, viewportSchema } from "../lib/board/storage.ts";
import type { BoardMeta, BoardStorage, BoardWrites, StoredBoard } from "../lib/board/storage.ts";
import { SLOT_KINDS } from "../lib/board/doc.ts";
import { compareSlots, slotKey } from "../lib/board/slots.ts";
import { pathNames } from "../lib/file-name.ts";

const KIND = "project-folder";
const VERSION = 6;

const PROJECT = "project.json";
const VIEW = "view.json";
const SLOTS = "slots.json";
const JOURNAL = "journal.json";
const NODES = "nodes";
const TURNS = "turns";
const SOUNDS = "sounds";
const KEPT = "kept";
const FOLDERS = [NODES, TURNS, SOUNDS, KEPT];
const TEMP = ".tmp";

const STEM = /^[\dA-Za-z][\w-]{0,127}$/;

export const isStem = (name: string): boolean => STEM.test(name);

export function stem(id: string): string {
  if (!isStem(id)) { throw new Error(`"${id}" cannot name a file`); }
  return id;
}

export interface Journal {
  batch: string;
  renames: Array<string>;
  unlinks: Array<string>;
}

const relative = z.string().refine((path) => pathNames(path) !== null);
const journalSchema = z.object({ batch: z.string().regex(STEM), renames: z.array(relative), unlinks: z.array(relative) });
const markSchema = z.looseObject({ laken: z.literal(KIND), version: z.number() });
const viewSchema = z.object({ page: z.string().optional(), viewports: z.record(z.string(), z.unknown()).optional(), viewport: viewportSchema.nullable().optional() });
const named = z.looseObject({ name: z.string(), kind: z.enum(SLOT_KINDS).optional(), fill: z.looseObject({ kind: z.enum(SLOT_KINDS).optional() }).nullable().optional() });
const listed = z.array(z.unknown());
const RECORDS = jsonRecords("storage");

const temp = (path: string, batch: string) => `${path}.${batch}${TEMP}`;

export async function writeDurable(path: string, text: string | Uint8Array): Promise<void> {
  const handle = await open(path, "w");
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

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

export async function replaceDurable(path: string, text: string, dir: string): Promise<void> {
  const beside = temp(path, crypto.randomUUID());
  await writeDurable(beside, text);
  await rename(beside, path);
  await syncFolder(dir);
}

async function each<T, R>(items: ReadonlyArray<T>, work: (item: T) => Promise<R>): Promise<Array<R>> {
  const results: Array<R> = [];
  for (let i = 0; i < items.length; i += 32) { results.push(...await Promise.all(items.slice(i, i + 32).map(work))); }
  return results;
}

export function isCode(error: unknown, ...codes: Array<string>): boolean {
  return error instanceof Error && "code" in error && typeof error.code === "string" && codes.includes(error.code);
}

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

/** Each WAV in `dir`, by its file's stem: a sound's by node id, a slot's kept copy by take id. A record says what each is, and the WAV sits beside it as a file any player opens. */
async function readWavs(dir: string): Promise<Map<string, Uint8Array>> {
  const files = (await names(dir)).filter((name) => name.endsWith(".wav") && isStem(name.slice(0, -".wav".length)));
  const read = await each(files, async (name) => {
    try {
      return [[name.slice(0, -".wav".length), new Uint8Array(await readFile(join(dir, name)))] as const];
    } catch (error) {
      if (isCode(error, "ENOENT")) { return []; }
      throw error;
    }
  });
  return new Map(read.flat());
}

async function readRecords(dir: string): Promise<Array<{ id: string }>> {
  const files = (await names(dir)).filter((name) => name.endsWith(".json")).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const records = await each(files, async (name) => {
    const record = await readJson(join(dir, name), z.looseObject({ id: z.string() }));
    return record?.id === name.slice(0, -".json".length) ? [record] : [];
  });
  return records.flat();
}

function files(writes: BoardWrites, stored: ReadonlyArray<unknown>): { put: Map<string, string | Uint8Array>; unlinks: Array<string> } {
  const put = new Map<string, string | Uint8Array>();
  if (writes.meta) {
    const { title, exportFolder, pages, edges, page, viewports } = writes.meta;
    put.set(PROJECT, JSON.stringify({ laken: KIND, version: VERSION, title, exportFolder, pages, edges }));
    put.set(VIEW, JSON.stringify({ page, viewports }));
  }
  for (const node of writes.nodes) { put.set(`${NODES}/${stem(node.id)}.json`, JSON.stringify(nodeInJson(node))); }
  for (const turn of writes.turns) { put.set(`${TURNS}/${stem(turn.id)}.json`, JSON.stringify(turn)); }
  for (const { id, wav } of writes.wavs) { put.set(`${SOUNDS}/${stem(id)}.wav`, wav); }
  for (const { take, wav } of writes.keptWavs) { put.set(`${KEPT}/${stem(take)}.wav`, wav); }
  if (writes.slots.length > 0 || writes.unslot.length > 0) {
    const gone = new Set<string>([...writes.unslot, ...writes.slots].map(slotKey));
    const kept = stored.flatMap((record) => {
      const read = named.safeParse(record).data;
      if (read === undefined) { return []; }
      const ref = { name: read.name, kind: read.kind ?? read.fill?.kind ?? "art" };
      return gone.has(slotKey(ref)) ? [] : [{ ref, record }];
    });
    const slots = [...kept, ...writes.slots.map((slot) => ({ ref: slot, record: slotInJson(slot, false) }))];
    put.set(SLOTS, JSON.stringify(slots.toSorted((a, b) => compareSlots(a.ref, b.ref)).map((slot) => slot.record)));
  }
  const unlinks = [
    ...writes.remove.flatMap((id) => [`${NODES}/${stem(id)}.json`, `${TURNS}/${stem(id)}.json`, `${SOUNDS}/${stem(id)}.wav`]),
    ...writes.unkeep.map((take) => `${KEPT}/${stem(take)}.wav`),
  ];
  return { put, unlinks };
}

export async function stage(dir: string, writes: BoardWrites): Promise<Journal | null> {
  const stored = writes.slots.length > 0 || writes.unslot.length > 0 ? await readJson(join(dir, SLOTS), listed) : undefined;
  const { put, unlinks } = files(writes, stored ?? []);
  if (put.size === 0 && unlinks.length === 0) { return null; }
  const batch = crypto.randomUUID();
  for (const folder of FOLDERS) {
    try {
      await mkdir(join(dir, folder));
    } catch (error) {
      if (isCode(error, "ENOENT")) { throw new Error(`${dir} is gone`, { cause: error }); }
      if (!isCode(error, "EEXIST")) { throw error; }
    }
  }
  await each([...put], ([path, text]) => writeDurable(join(dir, temp(path, batch)), text));
  await Promise.all([dir, ...FOLDERS.map((folder) => join(dir, folder))].map(syncFolder));
  return { batch, renames: [...put.keys()], unlinks };
}

export function commit(dir: string, journal: Journal): Promise<void> {
  return replaceDurable(join(dir, JOURNAL), JSON.stringify(journal), dir);
}

export async function finish(dir: string, journal: Journal): Promise<void> {
  for (const path of journal.renames) {
    try {
      await rename(join(dir, temp(path, journal.batch)), join(dir, path));
    } catch (error) {
      if (!isCode(error, "ENOENT")) { throw error; }
    }
  }
  await each(journal.unlinks, (path) => rm(join(dir, path), { force: true }));
  const named = FOLDERS.filter((folder) => [...journal.renames, ...journal.unlinks].some((path) => path.startsWith(`${folder}/`)));
  await Promise.all([dir, ...named.map((folder) => join(dir, folder))].map(syncFolder));
  await rm(join(dir, JOURNAL), { force: true });
}

async function recover(dir: string): Promise<void> {
  const journal = await readJson(join(dir, JOURNAL), journalSchema);
  if (journal) { await finish(dir, journal); }
  await rm(join(dir, JOURNAL), { force: true });
  for (const folder of [dir, ...FOLDERS.map((name) => join(dir, name))]) {
    await each((await names(folder)).filter((name) => name.endsWith(TEMP)), (name) => rm(join(folder, name), { force: true }));
  }
}

export class NewerFolderError extends Error {
  constructor(dir: string) {
    super(`${dir} was saved by a newer version of Laken`);
    this.name = "NewerFolderError";
  }
}

function rewritingOlderMeta(writes: BoardWrites, older: BoardMeta | null): BoardWrites {
  return older !== null && writes.meta === undefined ? { ...writes, meta: older } : writes;
}

export function fileBoardStorage(dir: string): BoardStorage {
  let older: BoardMeta | null = null;
  return {
    async load(): Promise<StoredBoard | null> {
      await recover(dir);
      const project = await readJson(join(dir, PROJECT), z.looseObject({}));
      const mark = markSchema.safeParse(project);
      if (mark.success && mark.data.version > VERSION) { throw new NewerFolderError(dir); }
      const [nodes, turns, slots, view, wavs, keptWavs] = await Promise.all([
        readRecords(join(dir, NODES)), readRecords(join(dir, TURNS)), readJson(join(dir, SLOTS), listed), readJson(join(dir, VIEW), viewSchema), readWavs(join(dir, SOUNDS)), readWavs(join(dir, KEPT)),
      ]);
      const meta = project && { ...project, ...view };
      const board = parseBoard({ meta, nodes, turns, slots: slots ?? [], wavs, keptWavs }, RECORDS);
      older = board !== null && mark.success && mark.data.version < VERSION ? { title: board.title, edges: board.edges, pages: board.pages, viewports: board.viewports, page: board.page, exportFolder: board.exportFolder } : null;
      return board;
    },
    async write(writes: BoardWrites): Promise<void> {
      const journal = await stage(dir, rewritingOlderMeta(writes, older));
      if (journal === null) { return; }
      await commit(dir, journal);
      await finish(dir, journal);
      older = null;
    },
  };
}
