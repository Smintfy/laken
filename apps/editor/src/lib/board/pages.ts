import type { BoardDoc, BoardNode, NodeId, Page, PageId } from "./doc.ts";

export function findPage(doc: Pick<BoardDoc, "pages">, id: PageId): Page | undefined {
  return doc.pages.find((page) => page.id === id);
}

export function onPage<A>(doc: BoardDoc<A>, page: PageId): BoardDoc<A> {
  const all = Object.values(doc.nodes);
  if (all.every((node) => node.page === page)) { return doc; }
  const nodes: Record<NodeId, BoardNode<A>> = {};
  for (const node of all) { if (node.page === page) { nodes[node.id] = node; } }
  return { ...doc, nodes, edges: doc.edges.filter((e) => nodes[e.from.node] !== undefined && nodes[e.to.node] !== undefined) };
}

const sameTitle = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

export function nextPageTitle(pages: ReadonlyArray<Page>): string {
  for (let n = pages.length + 1; ; n++) {
    const title = `Page ${n}`;
    if (!pages.some((page) => sameTitle(page.title, title))) { return title; }
  }
}

function moved(a: BoardNode, b: BoardNode): boolean {
  if (a.page !== b.page || a.position.x !== b.position.x || a.position.y !== b.position.y) { return true; }
  if (a.kind === "style" && b.kind === "style") { return a.data !== b.data; }
  return a.kind === "art" && b.kind === "art" && a.data.component !== b.data.component;
}

function touched(live: BoardDoc, restored: BoardDoc): Set<PageId> {
  const pages = new Set(restored.pages.flatMap((page) => (findPage(live, page.id) ? [] : [page.id])));
  for (const node of Object.values(restored.nodes)) {
    const now = live.nodes[node.id];
    if (now === undefined || moved(now, node)) { pages.add(node.page).add(now?.page ?? node.page); }
  }
  for (const node of Object.values(live.nodes)) { if (restored.nodes[node.id] === undefined) { pages.add(node.page); } }
  return pages;
}

export function pageToShow(live: BoardDoc, restored: BoardDoc, open: PageId, then: PageId): PageId {
  const changed = touched(live, restored);
  const has = (id: PageId) => findPage(restored, id) !== undefined;
  if (has(open) && (changed.size === 0 || changed.has(open))) { return open; }
  return restored.pages.find((page) => changed.has(page.id))?.id ?? [open, then].find(has) ?? restored.pages[0].id;
}

export function addingTo(doc: Pick<BoardDoc, "pages">, page: PageId): PageId {
  if (!findPage(doc, page)) { throw new Error("That page was removed, so nothing was added to it."); }
  return page;
}

export function promptPage({ doc, page: open }: { doc: { nodes: Readonly<Record<NodeId, { id: NodeId; page: PageId }>> }; page: PageId }, from: NodeId | null, page?: PageId): PageId {
  const parent = from === null ? undefined : doc.nodes[from];
  if (parent === undefined) { return page ?? open; }
  if (page !== undefined && page !== parent.page) { throw new Error(`node ${parent.id} is on page ${parent.page}, so the nodes made from it go there, not on page ${page}`); }
  return parent.page;
}
