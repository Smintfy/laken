// What one viewer looks at on a board, and how a change to the board moves it. Each tab has a view
// of its own, and so does an outside agent; a change says what it made, and every viewer applies
// these same rules to its own view.
import { NODE_SIZE } from "./doc.ts";
import type { NodeId, NodeKind, Position } from "./doc.ts";

/**
 * Only an art node opens: the focus view is its studio. On the board any number of nodes are
 * selected, each once. `reveal` is what an action of several just made or moved, or several nodes
 * shown to the user, which the board brings into sight along with a node selected alone.
 */
export type BoardView = { mode: "board"; selected: ReadonlyArray<NodeId>; reveal?: ReadonlyArray<NodeId> } | { mode: "focus"; node: NodeId };

export const BOARD_VIEW: BoardView = { mode: "board", selected: [] };

/** Until the board is measured, a new root goes at the origin. */
export const FIRST_SIGHT: Position = { x: NODE_SIZE.width / 2, y: NODE_SIZE.height / 2 };

/** What a view needs of a board: which nodes are on it, and of what kind. */
type Nodes = { nodes: Readonly<Record<NodeId, { kind: NodeKind }>> };

/**
 * What a change asks a viewer to look at.
 * - `made`: nodes it made from `from`. One becomes the active node; several go to the board with `from` selected, all in sight.
 * - `shown`: nodes it copied, tidied, or points the user at: selected, and several brought into sight.
 * - `opened`: an art node to open.
 * - `restored`: undo or redo went back to when the viewer looked at `then`.
 */
export type Intent =
  | { kind: "made"; ids: ReadonlyArray<NodeId>; from: NodeId | null; nodeKind: NodeKind }
  | { kind: "shown"; ids: ReadonlyArray<NodeId> }
  | { kind: "opened"; node: NodeId }
  | { kind: "restored"; then: BoardView };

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

/**
 * `view` without the nodes that are no longer on `doc`: the very same view when they all are, and
 * the board when the open node is gone.
 */
export function surviving(view: BoardView, doc: Nodes): BoardView {
  const on = (id: NodeId) => doc.nodes[id] !== undefined;
  if (view.mode === "focus") { return on(view.node) ? view : BOARD_VIEW; }
  if (view.selected.every(on) && (view.reveal ?? []).every(on)) { return view; }
  return { mode: "board", selected: view.selected.filter(on), ...(view.reveal && { reveal: view.reveal.filter(on) }) };
}

/** `ids` on `doc`, each once. */
function present(ids: ReadonlyArray<NodeId>, doc: Nodes): Array<NodeId> {
  return [...new Set(ids)].filter((id) => doc.nodes[id] !== undefined);
}

/** The view after `intent`, on `doc` as the change left it. */
export function viewAfter(view: BoardView, intent: Intent, doc: Nodes): BoardView {
  switch (intent.kind) {
    case "made": {
      if (intent.ids.length === 1) {
        // An open art node gives way to the one made; anything else is selected on the board.
        const [id] = intent.ids;
        return surviving(view.mode === "focus" && intent.nodeKind === "art" ? { mode: "focus", node: id } : { mode: "board", selected: [id] }, doc);
      }
      return surviving({ mode: "board", selected: intent.from === null ? [] : [intent.from], reveal: intent.ids }, doc);
    }
    case "shown": {
      const shown = present(intent.ids, doc);
      return { mode: "board", selected: shown, ...(shown.length > 1 && { reveal: shown }) };
    }
    case "opened":
      return doc.nodes[intent.node]?.kind === "art" ? { mode: "focus", node: intent.node } : view;
    case "restored":
      // Going back is not making something new to bring into sight; a node that was open counts as selected.
      return surviving({ mode: "board", selected: intent.then.mode === "focus" ? [intent.then.node] : intent.then.selected }, doc);
  }
}
