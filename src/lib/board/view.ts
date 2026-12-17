// What one viewer looks at on a board, and how a change to the board moves it. Each tab has a page
// open and a view of its own, and so does an outside agent; a change says what it made, and every
// viewer applies these same rules to its own.
import { NODE_SIZE } from "./doc.ts";
import type { NodeId, NodeKind, PageId, Position } from "./doc.ts";

/**
 * Only an art node opens: the focus view is its studio. On the board any number of nodes are
 * selected, each once. `reveal` is what an action of several just made or moved, or several nodes
 * shown to the user, which the board brings into sight along with a node selected alone.
 */
export type BoardView = { mode: "board"; selected: ReadonlyArray<NodeId>; reveal?: ReadonlyArray<NodeId> } | { mode: "focus"; node: NodeId };

export const BOARD_VIEW: BoardView = { mode: "board", selected: [] };

/** Until the board is measured, a new root goes at the origin. */
export const FIRST_SIGHT: Position = { x: NODE_SIZE.width / 2, y: NODE_SIZE.height / 2 };

/** What one viewer looks at: the page open, whose nodes alone the board shows, and what is selected or open on it. */
export interface Look {
  page: PageId;
  view: BoardView;
}

/** What a look needs of a board: its pages, and which nodes are on it, of what kind and on which page. */
type Shown = { pages: ReadonlyArray<{ id: PageId }>; nodes: Readonly<Record<NodeId, { kind: NodeKind; page: PageId }>> };

/**
 * What a change asks a viewer to look at.
 * - `made`: nodes it made from `from`, on one page, which opens. One becomes the active node; several go to the board with `from` selected, all in sight.
 * - `shown`: nodes it copied, tidied, or points the user at: the page of the first opens, with those on it selected, and several brought into sight.
 * - `opened`: an art node to open, on its page.
 * - `paged`: a page to open, with nothing selected.
 * - `restored`: undo or redo went back to when the viewer looked at `then`, and `page` shows what changed.
 */
export type Intent =
  | { kind: "made"; ids: ReadonlyArray<NodeId>; from: NodeId | null; nodeKind: NodeKind }
  | { kind: "shown"; ids: ReadonlyArray<NodeId> }
  | { kind: "opened"; node: NodeId }
  | { kind: "paged"; page: PageId }
  | { kind: "restored"; then: BoardView; page: PageId };

/** The node a prompt builds on: the one node selected on the board, or the open one. None, and several, give null. */
export function activeNode(view: BoardView): NodeId | null {
  if (view.mode === "focus") { return view.node; }
  return view.selected.length === 1 ? view.selected[0] : null;
}

/** Whether two views show the same: the same open node, or the same nodes selected. What the board brings into sight does not count. */
export function sameView(a: BoardView, b: BoardView): boolean {
  if (a.mode === "focus") { return b.mode === "focus" && a.node === b.node; }
  if (b.mode === "focus" || a.selected.length !== b.selected.length) { return false; }
  const theirs = new Set(b.selected);
  return a.selected.every((id) => theirs.has(id));
}

const hasPage = (doc: Shown, id: PageId) => doc.pages.some((page) => page.id === id);

/**
 * The page open once `page` may be gone from `doc`: `page` while it is there. Else the nearest page
 * still there that was right of it among `before`, the pages when it was last seen, or the nearest
 * left of it when none is; the first when `before` does not have it.
 */
export function pageLeft(page: PageId, doc: Shown, before: ReadonlyArray<{ id: PageId }>): PageId {
  if (hasPage(doc, page)) { return page; }
  const at = before.findIndex((p) => p.id === page);
  const near = at < 0 ? [] : [...before.slice(at + 1), ...before.slice(0, at).toReversed()];
  return near.find((p) => hasPage(doc, p.id))?.id ?? doc.pages[0].id;
}

/**
 * `look` on `doc`: its page, or the one that takes its place when it is gone (see pageLeft), and its
 * view without the nodes that are no longer on that page. The very same look when nothing went, and
 * the board when the open node did.
 */
export function surviving(look: Look, doc: Shown, before: ReadonlyArray<{ id: PageId }> = []): Look {
  const page = pageLeft(look.page, doc, before);
  const { view } = look;
  const on = (id: NodeId) => doc.nodes[id]?.page === page;
  if (view.mode === "focus") { return on(view.node) ? (page === look.page ? look : { page, view }) : { page, view: BOARD_VIEW }; }
  if (view.selected.every(on) && (view.reveal ?? []).every(on)) { return page === look.page ? look : { page, view }; }
  return { page, view: { mode: "board", selected: view.selected.filter(on), ...(view.reveal && { reveal: view.reveal.filter(on) }) } };
}

/** The look after `intent`, on `doc` as the change left it. */
export function lookAfter(look: Look, intent: Intent, doc: Shown): Look {
  switch (intent.kind) {
    case "made": {
      const page = doc.nodes[intent.ids[0]]?.page ?? look.page;
      if (intent.ids.length === 1) {
        // An open art node gives way to the one made; anything else is selected on the board.
        const [id] = intent.ids;
        return surviving({ page, view: look.view.mode === "focus" && intent.nodeKind === "art" ? { mode: "focus", node: id } : { mode: "board", selected: [id] } }, doc);
      }
      return surviving({ page, view: { mode: "board", selected: intent.from === null ? [] : [intent.from], reveal: intent.ids } }, doc);
    }
    case "shown": {
      const first = intent.ids.find((id) => doc.nodes[id] !== undefined);
      const page = first === undefined ? look.page : doc.nodes[first].page;
      const shown = [...new Set(intent.ids)].filter((id) => doc.nodes[id]?.page === page);
      return { page, view: { mode: "board", selected: shown, ...(shown.length > 1 && { reveal: shown }) } };
    }
    case "opened": {
      const node = doc.nodes[intent.node];
      return node?.kind === "art" ? { page: node.page, view: { mode: "focus", node: intent.node } } : look;
    }
    case "paged":
      return hasPage(doc, intent.page) ? { page: intent.page, view: BOARD_VIEW } : look;
    case "restored":
      // Going back is not making something new to bring into sight; a node that was open counts as selected.
      return surviving({ page: hasPage(doc, intent.page) ? intent.page : look.page, view: { mode: "board", selected: intent.then.mode === "focus" ? [intent.then.node] : intent.then.selected } }, doc);
  }
}
