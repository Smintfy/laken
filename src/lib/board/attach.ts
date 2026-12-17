import { MAX_ATTACHED_NODES } from "../agent/config.ts";
import type { ArtFields, BoardDoc, BoardNode, NodeId, PageId } from "./doc.ts";
import { findPage } from "./pages.ts";

const isStyle = <A extends ArtFields>(doc: BoardDoc<A>, id: NodeId | null) => id !== null && doc.nodes[id]?.kind === "style";

const attachedOnPage = <A extends ArtFields>(doc: BoardDoc<A>, attached: ReadonlyArray<NodeId>, page: PageId) => attached.filter((id) => doc.nodes[id]?.page === page);

export function toggleAttached<A extends ArtFields>(doc: BoardDoc<A>, from: NodeId | null, attached: ReadonlyArray<NodeId>, id: NodeId, page: PageId): Array<NodeId> {
  const here = attachedOnPage(doc, attached, page);
  if (here.includes(id)) { return here.filter((a) => a !== id); }
  const node = doc.nodes[id];
  if (node?.page !== page || id === from || (node.kind === "style" && isStyle(doc, from))) { return here; }
  const kept = node.kind === "style" ? here.filter((a) => !isStyle(doc, a)) : here;
  return kept.length < MAX_ATTACHED_NODES ? [...kept, id] : here;
}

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

export function promptAttachments<A extends ArtFields>(doc: BoardDoc<A>, from: NodeId | null, attached: ReadonlyArray<NodeId>, page: PageId): Array<BoardNode<A>> {
  return attached.flatMap((id) => {
    const node = doc.nodes[id];
    return node?.page === page && id !== from && !(node.kind === "style" && isStyle(doc, from)) ? [node] : [];
  });
}
