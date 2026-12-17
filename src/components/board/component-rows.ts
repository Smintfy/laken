// The components of a project as the sidebar lists them, with how many pieces each made. Pure, so it can be tested.
import type { ArtFields, BoardDoc, BoardNode, NodeId, PageId } from "../../lib/board/doc.ts";
import { inputSpec } from "../../lib/board/graph.ts";

/** Top to bottom, then left to right, as the board shows them: the store keeps nodes in id order, which means nothing to the user. */
const byPlace = <A>(a: BoardNode<A>, b: BoardNode<A>) => a.position.y - b.position.y || a.position.x - b.position.x;

/** A component and how many pieces were made from it. */
export interface ComponentRow {
  id: NodeId;
  pieces: number;
}

/** The components of the board, page by page in page order, each page's placed as the board places them. Pages without one are left out. */
export function componentRows<A extends ArtFields>(doc: BoardDoc<A>): Array<{ page: PageId; components: Array<ComponentRow> }> {
  const pieces = new Map<NodeId, number>();
  for (const edge of doc.edges) {
    const target = doc.nodes[edge.to.node];
    if (target && inputSpec(target, edge.to.port)?.template) { pieces.set(edge.from.node, (pieces.get(edge.from.node) ?? 0) + 1); }
  }
  const components = Object.values(doc.nodes).filter((node) => node.kind === "art" && node.data.component).toSorted(byPlace);
  return doc.pages.flatMap(({ id: page }) => {
    const on = components.filter((node) => node.page === page).map((node) => ({ id: node.id, pieces: pieces.get(node.id) ?? 0 }));
    return on.length > 0 ? [{ page, components: on }] : [];
  });
}
