// The projects a browser kept in IndexedDB before the host kept them: database `laken`, a meta
// record for each project under its id, and the nodes, their turns and the slots apart from them,
// each tagged with its project and found by it. Read once, to move them to the host (live/adopt.ts).
import { DEFAULT_BOARD_TITLE } from "./doc.ts";
import { newProjectId, projectIdSchema, toProjectId } from "./projects.ts";
import type { ProjectEntry, ProjectId } from "./projects.ts";
import { LEGACY_KEY, emptyBoard, legacyBoard, metaTitle, parseBoard, writesFor } from "./storage.ts";
import type { StoredBoard } from "./storage.ts";

const DB = "laken";
const STORES = ["meta", "nodes", "turns", "slots"];
/** Where version 1, which kept one board, kept its meta record. */
const BOARD_KEY = "board";

export interface KeptProjects {
  list(): Promise<ReadonlyArray<ProjectEntry>>;
  load(id: ProjectId): Promise<StoredBoard | null>;
}

/** The projects storage holds, from each meta record and the key it is under. A key that is no project id is skipped. */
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

/** Tags every record of `store` with `project`, then tells `done` whether there were any. */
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

/**
 * Version 1 kept one board. It becomes a project: its meta record moves under the project's id, or
 * an empty board's is written when only its nodes were kept, so the project is listed. Its nodes
 * and turns are tagged with the project. Nothing kept, no project is made.
 */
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

/** The database at version 4, upgraded from an older one. Refused while a tab of an older Laken holds it at its version. */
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
    // Version 3 keeps the Assets panel's slots, each under its project and name.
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

/**
 * The single-file studio's document `text` (legacyBoard) as the one project, or null when it holds
 * no board. Its id is drawn from the text, so every tab that moves it names the same project, and
 * the host makes it once.
 */
export async function legacyProjects(text: string | null): Promise<KeptProjects | null> {
  const legacy = legacyBoard(text);
  if (legacy === null || text === null) { return null; }
  const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = toProjectId(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`);
  return { list: async () => [{ id, title: legacy.title }], load: async () => legacy };
}

/**
 * The projects this browser kept. With none in IndexedDB, the single-file studio's document, when
 * one is kept, is the one project.
 */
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
