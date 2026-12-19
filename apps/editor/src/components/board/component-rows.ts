import type { BoardDoc, BoardNode, Form, NodeId, PageId } from "../../lib/board/doc.ts";
import { inputSpec } from "../../lib/board/graph.ts";

const byPlace = <F extends Form>(a: BoardNode<F>, b: BoardNode<F>) => a.position.y - b.position.y || a.position.x - b.position.x;

export interface ComponentRow {
  id: NodeId;
  pieces: number;
}

export function componentRows<F extends Form>(doc: BoardDoc<F>): Array<{ page: PageId; components: Array<ComponentRow> }> {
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
