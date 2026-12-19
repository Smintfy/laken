import { NODE_SIZE } from "./doc.ts";
import type { BoardNode, Form, NodeId, NodeKind, PageId, Position } from "./doc.ts";

export type BoardView = { mode: "board"; selected: ReadonlyArray<NodeId>; reveal?: ReadonlyArray<NodeId> } | { mode: "focus"; node: NodeId };

export const BOARD_VIEW: BoardView = { mode: "board", selected: [] };

export const FIRST_SIGHT: Position = { x: NODE_SIZE.art.width / 2, y: NODE_SIZE.art.height / 2 };

export interface Look {
  page: PageId;
  view: BoardView;
}

type Shown = { pages: ReadonlyArray<{ id: PageId }>; nodes: Readonly<Record<NodeId, { kind: NodeKind; page: PageId }>> };

export type Intent =
  | { kind: "made"; ids: ReadonlyArray<NodeId>; from: NodeId | null; nodeKind: NodeKind }
  | { kind: "shown"; ids: ReadonlyArray<NodeId> }
  | { kind: "opened"; node: NodeId }
  | { kind: "paged"; page: PageId }
  | { kind: "restored"; then: BoardView; page: PageId };

/** The kinds that open into a view of their own: art into its studio, a sound beside its conversation. */
export const opens = (kind: NodeKind): boolean => kind === "art" || kind === "sound";

export function activeNode(view: BoardView): NodeId | null {
  if (view.mode === "focus") { return view.node; }
  return view.selected.length === 1 ? view.selected[0] : null;
}

export type EnterAction = { kind: "open"; node: NodeId } | { kind: "play"; node: NodeId; take: string } | null;

/** What Enter does on the board: opens the one art node selected, or plays or stops the one sound selected. */
export function enterAction<F extends Form>(view: BoardView, nodes: Readonly<Record<NodeId, BoardNode<F>>>): EnterAction {
  const active = view.mode === "board" ? activeNode(view) : null;
  const node = active === null ? undefined : nodes[active];
  if (node?.kind === "art") { return { kind: "open", node: node.id }; }
  if (node?.kind === "sound" && node.data.take !== null) { return { kind: "play", node: node.id, take: node.data.take.id }; }
  return null;
}

export function sameView(a: BoardView, b: BoardView): boolean {
  if (a.mode === "focus") { return b.mode === "focus" && a.node === b.node; }
  if (b.mode === "focus" || a.selected.length !== b.selected.length) { return false; }
  const theirs = new Set(b.selected);
  return a.selected.every((id) => theirs.has(id));
}

const hasPage = (doc: Shown, id: PageId) => doc.pages.some((page) => page.id === id);

export function pageLeft(page: PageId, doc: Shown, before: ReadonlyArray<{ id: PageId }>): PageId {
  if (hasPage(doc, page)) { return page; }
  const at = before.findIndex((p) => p.id === page);
  const near = at < 0 ? [] : [...before.slice(at + 1), ...before.slice(0, at).toReversed()];
  return near.find((p) => hasPage(doc, p.id))?.id ?? doc.pages[0].id;
}

export function surviving(look: Look, doc: Shown, before: ReadonlyArray<{ id: PageId }> = []): Look {
  const page = pageLeft(look.page, doc, before);
  const { view } = look;
  const on = (id: NodeId) => doc.nodes[id]?.page === page;
  if (view.mode === "focus") { return on(view.node) ? (page === look.page ? look : { page, view }) : { page, view: BOARD_VIEW }; }
  if (view.selected.every(on) && (view.reveal ?? []).every(on)) { return page === look.page ? look : { page, view }; }
  return { page, view: { mode: "board", selected: view.selected.filter(on), ...(view.reveal && { reveal: view.reveal.filter(on) }) } };
}

export function lookAfter(look: Look, intent: Intent, doc: Shown): Look {
  switch (intent.kind) {
    case "made": {
      const page = doc.nodes[intent.ids[0]]?.page ?? look.page;
      if (intent.ids.length === 1) {
        const [id] = intent.ids;
        return surviving({ page, view: look.view.mode === "focus" && opens(intent.nodeKind) ? { mode: "focus", node: id } : { mode: "board", selected: [id] } }, doc);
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
      return node !== undefined && opens(node.kind) ? { page: node.page, view: { mode: "focus", node: intent.node } } : look;
    }
    case "paged":
      return hasPage(doc, intent.page) ? { page: intent.page, view: BOARD_VIEW } : look;
    case "restored":
      return surviving({ page: hasPage(doc, intent.page) ? intent.page : look.page, view: { mode: "board", selected: intent.then.mode === "focus" ? [intent.then.node] : intent.then.selected } }, doc);
  }
}
