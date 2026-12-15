// The other nodes of the board a prompt brings in, besides the one it is sent from: which may be
// brought in, and which still are. The board, the composer and the prompt all go by these rules.
import { MAX_ATTACHED_NODES } from "../agent/config.ts";
import type { BoardDoc, BoardNode, NodeId } from "./doc.ts";

const isStyle = (doc: BoardDoc, id: NodeId | null) => id !== null && doc.nodes[id]?.kind === "style";

/**
 * `attached` with `id` brought in, or let go of when it is in already. A prompt carries one style at
 * most: a style takes the place of the one brought in before, and none comes into a prompt sent from
 * a style. A node not on the board, the one the prompt is sent from, and one past the limit are refused.
 */
export function toggleAttached(doc: BoardDoc, from: NodeId | null, attached: ReadonlyArray<NodeId>, id: NodeId): Array<NodeId> {
  const live = attached.filter((a) => doc.nodes[a] !== undefined);
  if (live.includes(id)) { return live.filter((a) => a !== id); }
  const node = doc.nodes[id];
  if (!node || id === from || (node.kind === "style" && isStyle(doc, from))) { return live; }
  const kept = node.kind === "style" ? live.filter((a) => !isStyle(doc, a)) : live;
  return kept.length < MAX_ATTACHED_NODES ? [...kept, id] : live;
}

/** The nodes a prompt sent from `from` brings in: those of `attached` still on the board, other than `from`, and no style when `from` is one. */
export function promptAttachments(doc: BoardDoc, from: NodeId | null, attached: ReadonlyArray<NodeId>): Array<BoardNode> {
  return attached.flatMap((id) => {
    const node = doc.nodes[id];
    return node && id !== from && !(node.kind === "style" && isStyle(doc, from)) ? [node] : [];
  });
}
