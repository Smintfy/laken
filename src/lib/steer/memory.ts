// What steering keeps between calls, per board and in the host's memory only: the cursors read_board
// gave out, and what each art node's file defines. A restart forgets both: a cursor from before it is
// unknown, and each file is loaded again.
import type { AgentBoard as Board } from "../board/agent-board.ts";
import type { NodeId } from "../board/doc.ts";
import type { Definition } from "../engine/runtime/protocol.ts";

/** The cursors one board keeps; the oldest goes past this many. */
const MAX_CURSORS = 16;

/** Each node's print at one read: a node whose print differs later has changed. */
export type Prints = ReadonlyMap<NodeId, string>;

interface BoardMemory {
  cursors: Map<string, Prints>;
  /** The definitions of each node's art, with the source they were read from. */
  definitions: Map<NodeId, { source: string; definitions: Promise<ReadonlyArray<Definition>> }>;
}

const boards = new WeakMap<Board, BoardMemory>();

function memoryOf(board: Board): BoardMemory {
  let memory = boards.get(board);
  if (!memory) {
    memory = { cursors: new Map(), definitions: new Map() };
    boards.set(board, memory);
  }
  return memory;
}

/** Keeps `prints` under a new cursor and returns it. */
export function remember(board: Board, prints: Prints): string {
  const { cursors } = memoryOf(board);
  const cursor = crypto.randomUUID().slice(0, 8);
  cursors.set(cursor, prints);
  for (const old of cursors.keys()) {
    if (cursors.size <= MAX_CURSORS) { break; }
    cursors.delete(old);
  }
  return cursor;
}

/** The prints kept under `cursor`, or undefined when this host did not give it out or has dropped it. */
export function recall(board: Board, cursor: string): Prints | undefined {
  return memoryOf(board).cursors.get(cursor);
}

/** What the art file `source` of node `id` defines; none when it does not load. Read once per source. */
export function definitionsOf(board: Board, id: NodeId, source: string): Promise<ReadonlyArray<Definition>> {
  const { definitions } = memoryOf(board);
  const known = definitions.get(id);
  if (known?.source === source) { return known.definitions; }
  const read = source.trim() === "" ? Promise.resolve([]) : board.client.definitions(source).catch((): Array<Definition> => []);
  definitions.set(id, { source, definitions: read });
  return read;
}
