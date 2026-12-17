import { DEFAULT_BOARD_TITLE } from "../board/doc.ts";
import { encodeProject } from "../board/project-file.ts";
import { LEGACY_KEY } from "../board/storage.ts";
import { keptProjects } from "../board/storage-idb.ts";
import type { KeptProjects } from "../board/storage-idb.ts";
import { ask } from "./client.ts";
import type { Link } from "./client.ts";

const ADOPTED_KEY = "laken:adopted";
const LAST_OPEN_KEY = "laken:project";

export async function adopt(link: Link, kept: KeptProjects): Promise<number> {
  let moved = 0;
  for (const { id } of await kept.list()) {
    const board = await kept.load(id);
    if (board === null || (board.nodes.length === 0 && board.slots.length === 0 && board.title === DEFAULT_BOARD_TITLE)) { continue; }
    const adopted = await ask(link, { kind: "adopt", id, file: encodeProject(board) });
    if (adopted.kind === "adopted") { moved++; }
    // oxlint-disable-next-line no-console
    if (adopted.kind === "refused") { console.error(`[adopt] the host refused project ${id}: ${adopted.error}`); }
  }
  return moved;
}

export async function adoptBrowserProjects(link: Link): Promise<{ moved: number; open: string | null }> {
  if (localStorage.getItem(ADOPTED_KEY) !== null) { return { moved: 0, open: null }; }
  const named = (await indexedDB.databases()).some((db) => db.name === "laken");
  const moved = named || localStorage.getItem(LEGACY_KEY) !== null ? await adopt(link, await keptProjects()) : 0;
  localStorage.setItem(ADOPTED_KEY, new Date().toISOString());
  return { moved, open: moved > 0 ? localStorage.getItem(LAST_OPEN_KEY) : null };
}
