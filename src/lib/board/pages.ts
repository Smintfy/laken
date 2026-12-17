// The pages of a board, read off its document: what one page holds, what a new page is called, and
// which page undo and redo leave the user on. Pure functions; reduce.ts changes the pages.
import type { BoardDoc, BoardNode, NodeId, Page, PageId } from "./doc.ts";

export function findPage(doc: Pick<BoardDoc, "pages">, id: PageId): Page | undefined {
  return doc.pages.find((page) => page.id === id);
}

/**
 * `doc` with only the nodes on `page` and the edges between them, and everything else as it is: what
 * the page shows, and what a new node on it makes room among. The very same document when every
 * node is on `page`.
 */
export function onPage<A>(doc: BoardDoc<A>, page: PageId): BoardDoc<A> {
  const all = Object.values(doc.nodes);
  if (all.every((node) => node.page === page)) { return doc; }
  const nodes: Record<NodeId, BoardNode<A>> = {};
  for (const node of all) { if (node.page === page) { nodes[node.id] = node; } }
  return { ...doc, nodes, edges: doc.edges.filter((e) => nodes[e.from.node] !== undefined && nodes[e.to.node] !== undefined) };
}

const sameTitle = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

/** The title of a page added after `pages`: "Page N", for the smallest N past their count that no page has, case and accents ignored. */
export function nextPageTitle(pages: ReadonlyArray<Page>): string {
  // Finitely many pages, so some number is free.
  for (let n = pages.length + 1; ; n++) {
    const title = `Page ${n}`;
    if (!pages.some((page) => sameTitle(page.title, title))) { return title; }
  }
}

/**
 * Whether a node differs between two boards in what undo takes back of it: its page, its place, for
 * a style its look, and for art whether it is a component. Art itself is never history.
 */
function moved(a: BoardNode, b: BoardNode): boolean {
  if (a.page !== b.page || a.position.x !== b.position.x || a.position.y !== b.position.y) { return true; }
  if (a.kind === "style" && b.kind === "style") { return a.data !== b.data; }
  return a.kind === "art" && b.kind === "art" && a.data.component !== b.data.component;
}

/** The pages a change between `live` and `restored` touches: a page that comes back, where a node came or went, and where one moved from and to. */
function touched(live: BoardDoc, restored: BoardDoc): Set<PageId> {
  const pages = new Set(restored.pages.flatMap((page) => (findPage(live, page.id) ? [] : [page.id])));
  for (const node of Object.values(restored.nodes)) {
    const now = live.nodes[node.id];
    if (now === undefined || moved(now, node)) { pages.add(node.page).add(now?.page ?? node.page); }
  }
  for (const node of Object.values(live.nodes)) { if (restored.nodes[node.id] === undefined) { pages.add(node.page); } }
  return pages;
}

/**
 * The page undo or redo leaves the user on, going from `live` to `restored` with `open` open, so
 * they see what changed: `open` when `restored` has it and the change touches it or no page; else
 * the first page in tab order the change touches; else `open` when `restored` has it; else `then`,
 * the page open when `restored` was, when it has it; else the first.
 */
export function pageToShow(live: BoardDoc, restored: BoardDoc, open: PageId, then: PageId): PageId {
  const changed = touched(live, restored);
  const has = (id: PageId) => findPage(restored, id) !== undefined;
  if (has(open) && (changed.size === 0 || changed.has(open))) { return open; }
  return restored.pages.find((page) => changed.has(page.id))?.id ?? [open, then].find(has) ?? restored.pages[0].id;
}

/** `page`, for new nodes to go on. Throws, saying why, when it has been removed: they go on no page their asker did not pick. */
export function addingTo(doc: Pick<BoardDoc, "pages">, page: PageId): PageId {
  if (!findPage(doc, page)) { throw new Error("That page was removed, so nothing was added to it."); }
  return page;
}

/**
 * The page the nodes of a prompt sent from `from` go on: the page of `from`, or with no node to send
 * from, `page` when given and else the open page. Throws when `page` is not the page of `from`: a
 * node and the nodes made from it are on one page.
 */
export function promptPage({ doc, page: open }: { doc: { nodes: Readonly<Record<NodeId, { id: NodeId; page: PageId }>> }; page: PageId }, from: NodeId | null, page?: PageId): PageId {
  const parent = from === null ? undefined : doc.nodes[from];
  if (parent === undefined) { return page ?? open; }
  if (page !== undefined && page !== parent.page) { throw new Error(`node ${parent.id} is on page ${parent.page}, so the nodes made from it go there, not on page ${page}`); }
  return parent.page;
}
