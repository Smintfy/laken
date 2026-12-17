// The other nodes of the board a prompt brings in, besides the one it is sent from: which may be
// brought in, and which still are. The board, the composer and the prompt all go by these rules.
// A prompt brings in only nodes of the page its own nodes go on, as an edge joins nodes of one page.
import { MAX_ATTACHED_NODES } from "../agent/config.ts";
import type { ArtFields, BoardDoc, BoardNode, NodeId, PageId } from "./doc.ts";
import { findPage } from "./pages.ts";

const isStyle = <A extends ArtFields>(doc: BoardDoc<A>, id: NodeId | null) => id !== null && doc.nodes[id]?.kind === "style";

/**
 * `attached` with `id` brought in, or let go of when it is in already, for a prompt sent from `from`
 * whose nodes go on `page`. A prompt carries one style at most: a style takes the place of the one
 * brought in before, and none comes into a prompt sent from a style. A node not on `page`, the one
 * the prompt is sent from, and one past the limit are refused.
 */
export function toggleAttached<A extends ArtFields>(doc: BoardDoc<A>, from: NodeId | null, attached: ReadonlyArray<NodeId>, id: NodeId, page: PageId): Array<NodeId> {
  // Nodes brought in on another page leave the list: the composer shows none of them, so none may block this one.
  const live = attached.filter((a) => doc.nodes[a]?.page === page);
  if (live.includes(id)) { return live.filter((a) => a !== id); }
  const node = doc.nodes[id];
  if (node?.page !== page || id === from || (node.kind === "style" && isStyle(doc, from))) { return live; }
  const kept = node.kind === "style" ? live.filter((a) => !isStyle(doc, a)) : live;
  return kept.length < MAX_ATTACHED_NODES ? [...kept, id] : live;
}

/**
 * Why `attached` cannot go with a prompt sent from `from` whose nodes go on `page`, or null when it
 * can. The composer only builds lists that can; a list from outside the board may not be one.
 */
export function attachedProblem<A extends ArtFields>(doc: BoardDoc<A>, from: NodeId | null, attached: ReadonlyArray<NodeId>, page: PageId): string | null {
  const gone = attached.filter((id) => doc.nodes[id] === undefined);
  if (gone.length > 0) { return `${gone.join(", ")} ${gone.length === 1 ? "is" : "are"} not on the board`; }
  const elsewhere = attached.find((id) => doc.nodes[id].page !== page);
  if (elsewhere !== undefined) {
    const title = (id: PageId) => JSON.stringify(findPage(doc, id)?.title ?? id);
    return `${elsewhere} is on page ${title(doc.nodes[elsewhere].page)}, and the prompt's nodes go on page ${title(page)}: a prompt brings in only nodes of its own page`;
  }
  if (from !== null && attached.includes(from)) { return `the prompt is sent from ${from}, so it does not bring it in as well`; }
  const twice = attached.find((id, i) => attached.indexOf(id) !== i);
  if (twice !== undefined) { return `${twice} is brought in twice`; }
  if (attached.length > MAX_ATTACHED_NODES) { return `a prompt brings in at most ${MAX_ATTACHED_NODES} nodes`; }
  const styles = attached.filter((id) => isStyle(doc, id));
  if (from !== null && styles.length > 0 && isStyle(doc, from)) { return `the prompt is sent from style ${from}, so it brings in no other style`; }
  if (styles.length > 1) { return `a prompt brings in one style at most, and ${styles.join(" and ")} are all styles`; }
  return null;
}

/**
 * The nodes a prompt sent from `from` whose nodes go on `page` brings in: those of `attached` still
 * on that page, other than `from`, and no style when `from` is one.
 */
export function promptAttachments<A extends ArtFields>(doc: BoardDoc<A>, from: NodeId | null, attached: ReadonlyArray<NodeId>, page: PageId): Array<BoardNode<A>> {
  return attached.flatMap((id) => {
    const node = doc.nodes[id];
    return node?.page === page && id !== from && !(node.kind === "style" && isStyle(doc, from)) ? [node] : [];
  });
}
