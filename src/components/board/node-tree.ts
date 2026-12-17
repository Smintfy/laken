// The nodes of a page as the sidebar lists them: each version under the node it was prompted from,
// and the components of a project with how many pieces each made. Pure, so it can be tested.
import type { ArtFields, BoardDoc, BoardNode, NodeId, PageId } from "../../lib/board/doc.ts";
import { baseOf, inputSpec } from "../../lib/board/graph.ts";

/** One row of the tree: a node, how deep it sits, and whether versions were made from it. */
export interface TreeRow {
  id: NodeId;
  depth: number;
  parent: boolean;
}

/** Top to bottom, then left to right, as the board shows them: the store keeps nodes in id order, which means nothing to the user. */
const byPlace = <A>(a: BoardNode<A>, b: BoardNode<A>) => a.position.y - b.position.y || a.position.x - b.position.x;

/**
 * The nodes on `page`, each followed by the versions made from it, one level deeper, and those
 * placed as the board places them. The versions of a node in `collapsed` are left out.
 */
export function treeRows<A extends ArtFields>(doc: BoardDoc<A>, page: PageId, collapsed: ReadonlySet<NodeId>): Array<TreeRow> {
  const nodes = Object.values(doc.nodes).filter((node) => node.page === page).toSorted(byPlace);
  const versions = new Map<NodeId | null, Array<NodeId>>();
  for (const node of nodes) {
    const base = baseOf(doc, node.id);
    // A base on another page is not in this list, so its version starts a tree of its own.
    const under = base !== null && doc.nodes[base]?.page === page ? base : null;
    versions.set(under, [...(versions.get(under) ?? []), node.id]);
  }
  const rows: Array<TreeRow> = [];
  const visit = (id: NodeId, depth: number) => {
    const made = versions.get(id) ?? [];
    rows.push({ id, depth, parent: made.length > 0 });
    if (collapsed.has(id)) { return; }
    for (const version of made) { visit(version, depth + 1); }
  };
  for (const root of versions.get(null) ?? []) { visit(root, 0); }
  return rows;
}

/** The nodes `id` was made from, nearest first, as far up as the page goes. */
export function basesOf<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): Array<NodeId> {
  const page = doc.nodes[id]?.page;
  const bases: Array<NodeId> = [];
  for (let at = baseOf(doc, id); at !== null && doc.nodes[at]?.page === page && !bases.includes(at); at = baseOf(doc, at)) { bases.push(at); }
  return bases;
}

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
