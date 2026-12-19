import { z } from "zod";
import { base64, fromBase64 } from "../agent/reference.ts";
import { nodeIdSchema, talks } from "./doc.ts";
import type { BoardDoc, BoardNode, Edge, NodeId } from "./doc.ts";
import { baseOf, upstreamFirst } from "./graph.ts";
import { nodeInJson } from "./project-file.ts";
import { boardState, parseBoardRecords, storedNode } from "./storage.ts";
import type { StoredBoard } from "./storage.ts";
import { builtOn } from "./thread.ts";

export const CLIP_TYPE = "application/x-laken-nodes";

export interface Clip {
  nodes: ReadonlyArray<BoardNode>;
  edges: ReadonlyArray<Edge>;
}

export function clipOf(doc: BoardDoc, ids: ReadonlyArray<NodeId>): Clip {
  const missing = ids.find((id) => !doc.nodes[id]);
  if (missing !== undefined) { throw new Error(`node ${missing} is not on the board`); }
  const order = upstreamFirst(doc, ids);
  const taken = new Set(order);
  const nodes = order.map((id): BoardNode => {
    const node = doc.nodes[id];
    const parent = baseOf(doc, id);
    if (parent === null || taken.has(parent)) { return node; }
    const inherited = builtOn(doc, id);
    return node.kind === "art" ? { ...node, data: { ...node.data, inherited } } : node.kind === "sound" ? { ...node, data: { ...node.data, inherited } } : node;
  });
  return { nodes, edges: doc.edges.filter((e) => taken.has(e.from.node) && taken.has(e.to.node)) };
}

const MARK = { laken: "nodes", version: 1 } as const;
const KEPT_MARK = { laken: "kept-nodes", version: 1 } as const;

export interface KeptClip {
  clip: string;
  ids: ReadonlyArray<NodeId>;
}

const keptSchema = z.object({ laken: z.literal(KEPT_MARK.laken), version: z.literal(KEPT_MARK.version), clip: z.uuid(), ids: z.array(nodeIdSchema).min(1) });

export function encodeKept(kept: KeptClip): string {
  return JSON.stringify({ ...KEPT_MARK, ...kept });
}

export function decodeKept(text: string): KeptClip | null {
  try {
    const parsed = keptSchema.safeParse(JSON.parse(text));
    return parsed.success ? { clip: parsed.data.clip, ids: parsed.data.ids } : null;
  } catch {
    return null;
  }
}

export function encodeClip(clip: Clip): string {
  const nodes = clip.nodes.map((node) => {
    const stored = storedNode(node);
    if (node.kind === "sound") { return nodeInJson(stored, node.data.take?.wav); }
    if (stored.kind !== "art" || stored.data.preview === null) { return stored; }
    const { preview } = stored.data;
    return { ...stored, data: { ...stored.data, preview: { ...preview, png: base64(preview.png) } } };
  });
  const turns = clip.nodes.flatMap((n) => (talks(n) ? [{ id: n.id, turn: n.data.turn, inherited: n.data.inherited }] : []));
  return JSON.stringify({ ...MARK, edges: clip.edges, nodes, turns });
}

const pngInBase64 = z.looseObject({
  data: z.looseObject({ preview: z.looseObject({ png: z.string().transform(fromBase64) }) }),
});
const wavInBase64 = z.looseObject({
  data: z.looseObject({ take: z.looseObject({ wav: z.string().transform(fromBase64) }) }),
});
const wire = z.object({
  laken: z.literal(MARK.laken),
  version: z.literal(MARK.version),
  edges: z.array(z.unknown()),
  nodes: z.array(z.union([pngInBase64, wavInBase64, z.unknown()])),
  turns: z.array(z.unknown()),
});

export function decodeClip(text: string): Clip | null {
  let board: StoredBoard;
  try {
    const parsed = wire.safeParse(JSON.parse(text));
    if (!parsed.success) { return null; }
    const { edges, nodes, turns } = parsed.data;
    board = parseBoardRecords({ meta: { edges }, nodes, turns, slots: [] });
  } catch {
    return null;
  }
  if (board.nodes.length === 0) { return null; }
  return clipOf(boardState(board).doc, board.nodes.map((n) => n.id));
}
