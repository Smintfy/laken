// Nodes taken off a board to be put on another: what Copy puts on the clipboard and Paste reads
// back, in this project, another one, or another tab.
import { z } from "zod";
import { base64, fromBase64 } from "../agent/reference.ts";
import { nodeIdSchema } from "./doc.ts";
import type { BoardDoc, BoardNode, Edge, NodeId } from "./doc.ts";
import { baseOf, upstreamFirst } from "./graph.ts";
import { boardState, parseBoard, storedNode } from "./storage.ts";
import type { StoredBoard } from "./storage.ts";
import { builtOn } from "./thread.ts";

/** The clipboard type a clip goes under. */
export const CLIP_TYPE = "application/x-laken-nodes";

/**
 * Nodes that stand on their own, off any board: each after the nodes it has an edge from, with
 * every edge among them and no other. A node whose parent was left out holds the conversation it
 * was built on.
 */
export interface Clip {
  nodes: ReadonlyArray<BoardNode>;
  edges: ReadonlyArray<Edge>;
}

/** `ids` taken off `doc`. Throws for a node that is not on the board. */
export function clipOf(doc: BoardDoc, ids: ReadonlyArray<NodeId>): Clip {
  const missing = ids.find((id) => !doc.nodes[id]);
  if (missing !== undefined) { throw new Error(`node ${missing} is not on the board`); }
  const order = upstreamFirst(doc, ids);
  const taken = new Set(order);
  const nodes = order.map((id): BoardNode => {
    const node = doc.nodes[id];
    const parent = baseOf(doc, id);
    return node.kind === "art" && parent !== null && !taken.has(parent) ? { ...node, data: { ...node.data, inherited: builtOn(doc, id) } } : node;
  });
  return { nodes, edges: doc.edges.filter((e) => taken.has(e.from.node) && taken.has(e.to.node)) };
}

const MARK = { laken: "nodes", version: 1 } as const;
const KEPT_MARK = { laken: "kept-nodes", version: 1 } as const;

/**
 * Nodes a tab copied, named in place of being held: the host keeps them under `clip` from the
 * moment of the copy, so they paste whole, conversations included, even once they are deleted.
 */
export interface KeptClip {
  clip: string;
  ids: ReadonlyArray<NodeId>;
}

const keptSchema = z.object({ laken: z.literal(KEPT_MARK.laken), version: z.literal(KEPT_MARK.version), clip: z.uuid(), ids: z.array(nodeIdSchema).min(1) });

export function encodeKept(kept: KeptClip): string {
  return JSON.stringify({ ...KEPT_MARK, ...kept });
}

/** The kept clip `text` names. Null for text that names none. */
export function decodeKept(text: string): KeptClip | null {
  try {
    const parsed = keptSchema.safeParse(JSON.parse(text));
    return parsed.success ? { clip: parsed.data.clip, ids: parsed.data.ids } : null;
  } catch {
    return null;
  }
}

/** The clip as clipboard text: the records storage keeps, each preview's PNG in base64. */
export function encodeClip(clip: Clip): string {
  const nodes = clip.nodes.map((node) => {
    const stored = storedNode(node);
    if (stored.kind !== "art" || stored.data.preview === null) { return stored; }
    const { preview } = stored.data;
    return { ...stored, data: { ...stored.data, preview: { ...preview, png: base64(preview.png) } } };
  });
  const turns = clip.nodes.flatMap((n) => (n.kind === "art" ? [{ id: n.id, turn: n.data.turn, inherited: n.data.inherited }] : []));
  return JSON.stringify({ ...MARK, edges: clip.edges, nodes, turns });
}

/** A node record with its preview's PNG back in bytes. Throws for a PNG that is not base64. */
const pngInBase64 = z.looseObject({
  data: z.looseObject({ preview: z.looseObject({ png: z.string().transform(fromBase64) }) }),
});
// Any other record is left for parseBoard to judge.
const wire = z.object({
  laken: z.literal(MARK.laken),
  version: z.literal(MARK.version),
  edges: z.array(z.unknown()),
  nodes: z.array(z.union([pngInBase64, z.unknown()])),
  turns: z.array(z.unknown()),
});

/**
 * The clip in `text`, trusted as far as a board read back from storage. Null for text that is not
 * a clip, or holds no node that fits.
 */
export function decodeClip(text: string): Clip | null {
  let board: StoredBoard | null;
  try {
    const parsed = wire.safeParse(JSON.parse(text));
    if (!parsed.success) { return null; }
    const { edges, nodes, turns } = parsed.data;
    board = parseBoard({ meta: { edges }, nodes, turns, slots: [] });
  } catch {
    return null;
  }
  if (board === null || board.nodes.length === 0) { return null; }
  return clipOf(boardState(board).doc, board.nodes.map((n) => n.id));
}
