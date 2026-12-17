import { DEFAULT_BOARD_TITLE } from "./doc.ts";
import { newProjectId, projectIdSchema, toProjectId } from "./projects.ts";
import type { ProjectEntry, ProjectId } from "./projects.ts";
import { LEGACY_KEY, emptyBoard, legacyBoard, metaTitle, parseBoard, writesFor } from "./storage.ts";
import type { StoredBoard } from "./storage.ts";

const DB = "laken";
const STORES = ["meta", "nodes", "turns", "slots"];
const BOARD_KEY = "board";

export interface KeptProjects {
  list(): Promise<ReadonlyArray<ProjectEntry>>;
  load(id: ProjectId): Promise<StoredBoard | null>;
}

export function storedProjects(records: ReadonlyArray<{ key: unknown; meta: unknown }>): Array<ProjectEntry> {
  return records.flatMap(({ key, meta }) => {
    const id = projectIdSchema.safeParse(key);
    return id.success ? [{ id: id.data, title: metaTitle(meta) }] : [];
  });
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tagAll(store: IDBObjectStore, project: ProjectId, done?: (found: boolean) => void): void {
  let found = false;
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor === null) {
      done?.(found);
      return;
    }
    const record: unknown = cursor.value;
    if (typeof record === "object" && record !== null) { cursor.update({ ...record, project }); }
    found = true;
    cursor.continue();
  };
}

function boardToProject(transaction: IDBTransaction): void {
  const project = newProjectId();
  const meta = transaction.objectStore("meta");
  const nodes = transaction.objectStore("nodes");
  const turns = transaction.objectStore("turns");
  nodes.createIndex("project", "project");
  turns.createIndex("project", "project");
  tagAll(turns, project);
  const board = meta.get(BOARD_KEY);
  board.onsuccess = () => tagAll(nodes, project, (hasNodes) => {
    const kept: unknown = board.result;
    if (kept !== undefined) { meta.put(kept, project); }
    else if (hasNodes) { meta.put(writesFor(emptyBoard(DEFAULT_BOARD_TITLE)).meta, project); }
    meta.delete(BOARD_KEY);
  });
}

function connect(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB, 4);
  request.onupgradeneeded = ({ oldVersion }) => {
    const db = request.result;
    if (oldVersion === 0) {
      db.createObjectStore("meta");
      db.createObjectStore("nodes", { keyPath: "id" }).createIndex("project", "project");
      db.createObjectStore("turns", { keyPath: "id" }).createIndex("project", "project");
    } else if (oldVersion === 1) {
      // Thrown, the upgrade is aborted and version 1 stays as it was.
      if (request.transaction === null) { throw new Error("the upgrade has no transaction"); }
      boardToProject(request.transaction);
    }
    if (oldVersion < 3) { db.createObjectStore("slots", { keyPath: ["project", "name"] }).createIndex("project", "project"); }
    // Version 4 changed no store: its meta records hold pages. A browser that ran that Laken is at
    // version 4, and a database opens at no version below its own.
  };
  const blocked = new Promise<never>((_, reject) => {
    request.onblocked = () => reject(new Error("a tab of an older Laken holds this browser's projects"));
  });
  return Promise.race([result(request), blocked]).then((db) => {
    db.onversionchange = () => db.close();
    return db;
  });
}

async function projectIdFromText(text: string): Promise<ProjectId> {
  const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return toProjectId(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`);
}

export async function legacyProjects(text: string | null): Promise<KeptProjects | null> {
  const legacy = legacyBoard(text);
  if (legacy === null || text === null) { return null; }
  const id = await projectIdFromText(text);
  return { list: async () => [{ id, title: legacy.title }], load: async () => legacy };
}

export async function keptProjects(): Promise<KeptProjects> {
  const db = await connect();
  const meta = db.transaction(STORES, "readonly").objectStore("meta");
  const [keys, records] = await Promise.all([result(meta.getAllKeys()), result<Array<unknown>>(meta.getAll())]);
  const listed = storedProjects(keys.map((key, i) => ({ key, meta: records[i] })));
  const legacy = listed.length === 0 ? await legacyProjects(localStorage.getItem(LEGACY_KEY)) : null;
  if (legacy !== null) { return legacy; }
  return {
    list: async () => listed,
    async load(id) {
      const tx = db.transaction(STORES, "readonly");
      const [kept, nodes, turns, slots] = await Promise.all([
        result<unknown>(tx.objectStore("meta").get(id)),
        result<Array<unknown>>(tx.objectStore("nodes").index("project").getAll(id)),
        result<Array<unknown>>(tx.objectStore("turns").index("project").getAll(id)),
        result<Array<unknown>>(tx.objectStore("slots").index("project").getAll(id)),
      ]);
      return parseBoard({ meta: kept, nodes, turns, slots });
    },
  };
}
