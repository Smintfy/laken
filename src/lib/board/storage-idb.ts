// The board in IndexedDB: database `laken`, a meta record, the nodes, and their turns apart from
// them. Every decision about what to write or trust is in storage.ts; this file only moves records.
import { LEGACY_KEY, legacyBoard, parseBoard, writesFor } from "./storage.ts";
import type { BoardStorage, BoardWrites } from "./storage.ts";

const DB = "laken";
const META_KEY = "board";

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

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore("meta");
    db.createObjectStore("nodes", { keyPath: "id" });
    db.createObjectStore("turns", { keyPath: "id" });
  };
  return result(request);
}

async function put(db: IDBDatabase, { meta, nodes, turns, remove }: BoardWrites): Promise<void> {
  const tx = db.transaction(["meta", "nodes", "turns"], "readwrite");
  if (meta) { tx.objectStore("meta").put(meta, META_KEY); }
  for (const node of nodes) { tx.objectStore("nodes").put(node); }
  for (const turn of turns) { tx.objectStore("turns").put(turn); }
  for (const id of remove) {
    tx.objectStore("nodes").delete(id);
    tx.objectStore("turns").delete(id);
  }
  await committed(tx);
}

export function idbStorage(): BoardStorage {
  const db = open();
  return {
    async load() {
      const tx = (await db).transaction(["meta", "nodes", "turns"], "readonly");
      const [meta, nodes, turns] = await Promise.all([
        result<unknown>(tx.objectStore("meta").get(META_KEY)),
        result<Array<unknown>>(tx.objectStore("nodes").getAll()),
        result<Array<unknown>>(tx.objectStore("turns").getAll()),
      ]);
      const board = parseBoard({ meta, nodes, turns });
      if (board) { return board; }
      const imported = legacyBoard(localStorage.getItem(LEGACY_KEY));
      // Written at once: a later save writes only what changed, and the imported node would never be written.
      if (imported) { await put(await db, writesFor(imported)); }
      return imported;
    },
    async write(writes) {
      await put(await db, writes);
    },
  };
}
