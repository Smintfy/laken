// The projects in IndexedDB: database `laken`, a meta record for each project under its id, and
// the nodes, their turns and the slots apart from them, each tagged with its project and found by it. Which
// project was open last is in localStorage. The tabs tell each other of a change to the list over a
// BroadcastChannel. Every decision about what to write or trust is in storage.ts and projects.ts;
// this file only moves records.
import { DEFAULT_BOARD_TITLE } from "./doc.ts";
import { ProjectGoneError, newProjectId, storedProjects } from "./projects.ts";
import type { ProjectId, ProjectsEvents, ProjectsStorage } from "./projects.ts";
import { LEGACY_KEY, emptyBoard, legacyBoard, metaTitle, parseBoard, writesFor } from "./storage.ts";
import type { BoardWrites } from "./storage.ts";

const DB = "laken";
const STORES = ["meta", "nodes", "turns", "slots"];
/** Where version 1, which kept one board, kept its meta record. */
const BOARD_KEY = "board";
const LAST_OPEN_KEY = "laken:project";
const CHANNEL = "laken:projects";

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error("the save was aborted"));
  });
}

/** Queues `writes` to the board of `project` in `transaction`. */
function put(transaction: IDBTransaction, project: ProjectId, { meta, nodes, turns, remove, slots, unslot }: BoardWrites): void {
  if (meta) { transaction.objectStore("meta").put(meta, project); }
  for (const node of nodes) { transaction.objectStore("nodes").put({ ...node, project }); }
  for (const turn of turns) { transaction.objectStore("turns").put({ ...turn, project }); }
  for (const id of remove) {
    transaction.objectStore("nodes").delete(id);
    transaction.objectStore("turns").delete(id);
  }
  for (const slot of slots) { transaction.objectStore("slots").put({ ...slot, project }); }
  for (const name of unslot) { transaction.objectStore("slots").delete([project, name]); }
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
    else if (hasNodes) { put(transaction, project, writesFor(emptyBoard(DEFAULT_BOARD_TITLE))); }
    meta.delete(BOARD_KEY);
  });
}

function connect(events: ProjectsEvents): Promise<IDBDatabase> {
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
    // Version 4 changes no store. Its meta records hold pages, which a tab still on version 3 would
    // save over without them: the upgrade has that tab save what it has, close, and ask for a reload.
  };
  // A tab on an older version keeps the database open at it. The upgrade goes on once that tab reloads or closes.
  request.onblocked = () => events.blocked();
  return result(request).then((db) => {
    // Another tab upgrades the database, and waits until this one lets go. A connection still runs transactions until it is closed, so what is unsaved is saved first.
    db.onversionchange = () => void events.outdated().finally(() => db.close());
    return db;
  });
}

export function idbProjects(): ProjectsStorage {
  // Connected by the first open, so its events hear of a blocked upgrade from the start.
  let connection: Promise<IDBDatabase> | undefined;
  const db = () => connection ?? Promise.reject(new Error("the projects are not open yet"));
  const channel = new BroadcastChannel(CHANNEL);
  // Heard by every other tab, never by this one.
  const changed = () => channel.postMessage(null);
  return {
    async open(events) {
      connection ??= connect(events);
      // One transaction to read and write, so two tabs opening an empty database make one first project.
      const tx = (await connection).transaction(STORES, "readwrite");
      const meta = tx.objectStore("meta");
      const [keys, records] = await Promise.all([result(meta.getAllKeys()), result<Array<unknown>>(meta.getAll())]);
      const projects = storedProjects(keys.map((key, i) => ({ key, meta: records[i] })));
      const made = projects.length === 0;
      if (made) {
        const board = legacyBoard(localStorage.getItem(LEGACY_KEY)) ?? emptyBoard(DEFAULT_BOARD_TITLE);
        const id = newProjectId();
        // Written at once: a later save writes only what changed, and an imported node would never be written.
        put(tx, id, writesFor(board));
        projects.push({ id, title: board.title });
      }
      await committed(tx);
      if (made) { changed(); }
      return projects;
    },
    async create(id, board) {
      const tx = (await db()).transaction(STORES, "readwrite");
      put(tx, id, writesFor(board));
      await committed(tx);
      changed();
    },
    async remove(id) {
      const tx = (await db()).transaction(STORES, "readwrite");
      tx.objectStore("meta").delete(id);
      const tagged = ["nodes", "turns", "slots"].map((name) => tx.objectStore(name));
      const keys = await Promise.all(tagged.map((store) => result(store.index("project").getAllKeys(id))));
      for (const [i, store] of tagged.entries()) {
        for (const key of keys[i]) { store.delete(key); }
      }
      await committed(tx);
      changed();
    },
    board: (id) => ({
      async load() {
        const tx = (await db()).transaction(STORES, "readonly");
        const [meta, nodes, turns, slots] = await Promise.all([
          result<unknown>(tx.objectStore("meta").get(id)),
          result<Array<unknown>>(tx.objectStore("nodes").index("project").getAll(id)),
          result<Array<unknown>>(tx.objectStore("turns").index("project").getAll(id)),
          result<Array<unknown>>(tx.objectStore("slots").index("project").getAll(id)),
        ]);
        return parseBoard({ meta, nodes, turns, slots });
      },
      async write(writes) {
        const tx = (await db()).transaction(STORES, "readwrite");
        // Every project has a meta record from the start. Read in the transaction that writes, so a removal cannot land in between.
        const stored = await result<unknown>(tx.objectStore("meta").get(id));
        if (stored === undefined) {
          tx.abort();
          throw new ProjectGoneError(id);
        }
        put(tx, id, writes);
        await committed(tx);
        if (writes.meta && writes.meta.title !== metaTitle(stored)) { changed(); }
      },
    }),
    watch(listener) {
      channel.addEventListener("message", listener);
      return () => channel.removeEventListener("message", listener);
    },
    lastOpen: () => localStorage.getItem(LAST_OPEN_KEY),
    setLastOpen: (id) => localStorage.setItem(LAST_OPEN_KEY, id),
  };
}
