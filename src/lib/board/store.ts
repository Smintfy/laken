// The board the user works on: the document, what they are looking at, and keeping both in the
// browser. The React layer subscribes to it; every change to the document goes through `dispatch`.
import type { Variations } from "../agent/config.ts";
import { promptAttachments } from "./attach.ts";
import { DEFAULT_STYLE_TITLE, EMPTY_BOARD, NODE_SIZE, newEdgeId, newNodeId } from "./doc.ts";
import type { ArtData, BoardDoc, BoardNode, NodeId, NodeKind, PortRef, Position, Viewport } from "./doc.ts";
import { placeBeside, placeChildren, placeInSight } from "./graph.ts";
import { reduce } from "./reduce.ts";
import type { BoardAction } from "./reduce.ts";
import { boardState, diffBoards } from "./storage.ts";
import type { BoardState, BoardStorage } from "./storage.ts";

/**
 * Only an art node opens: the focus view is its studio. `made` is what a prompt of several just
 * made, which the board brings into sight along with the selected node.
 */
export type BoardView = { mode: "board"; selected: NodeId | null; made?: ReadonlyArray<NodeId> } | { mode: "focus"; node: NodeId };

export interface BoardSnapshot {
  /** The stored board has been read. Nothing can change before then. */
  ready: boolean;
  doc: BoardDoc;
  viewport: Viewport | null;
  /** The board point in the middle of what the user can see of the board, clear of what covers it. New roots go there. Not saved. */
  sight: Position;
  view: BoardView;
  /**
   * Whether the board is being kept. "unreadable": the stored board could not be read, so nothing
   * is saved over it. "failing": the last save did not go through; the next change tries again.
   */
  storage: "ok" | "unreadable" | "failing";
}

/** The node a prompt builds on: the selected one on the board, or the open one. */
export function activeNode(view: BoardView): NodeId | null {
  return view.mode === "board" ? view.selected : view.node;
}

/** The view with `id` as the active node: an open art node gives way to it, and anything else is selected on the board. */
function activating(view: BoardView, id: NodeId, kind: NodeKind): BoardView {
  return view.mode === "focus" && kind === "art" ? { mode: "focus", node: id } : { mode: "board", selected: id };
}

/** An edge into a prompt's node: the output it comes from and the input it goes into. */
type Link = { from: PortRef; input: string };

/** How a node a prompt brings in is wired into the node it makes: art into `uses`, a style into `style`. */
function broughtIn(node: BoardNode): Link {
  switch (node.kind) {
    case "art":
      return { from: { node: node.id, port: "art" }, input: "uses" };
    case "style":
      return { from: { node: node.id, port: "style" }, input: "style" };
  }
}

/** What a prompt's node starts with when it is made from `parent`: its art, and the link from `parent`, if any. */
function seed(parent: BoardNode | null, title: string): { data: ArtData; link: Link | null } {
  const empty: ArtData = { title, source: "", turn: [], unseen: false, preview: null, built: null };
  if (parent === null) { return { data: empty, link: null }; }
  switch (parent.kind) {
    case "art": {
      const { source, preview, built, unseen } = parent.data;
      return { data: { ...empty, source, preview, built, unseen }, link: { from: { node: parent.id, port: "art" }, input: "base" } };
    }
    case "style":
      return { data: empty, link: broughtIn(parent) };
  }
}

/** Until the board is measured, a new root goes at the origin. */
const FIRST_SIGHT = { x: NODE_SIZE.width / 2, y: NODE_SIZE.height / 2 };

/** A drag moves a node every frame; this collects the frames into one write. */
const SAVE_DELAY_MS = 300;

export class BoardStore {
  private snapshot: BoardSnapshot = { ready: false, doc: EMPTY_BOARD, viewport: null, sight: FIRST_SIGHT, view: { mode: "board", selected: null }, storage: "ok" };
  private listeners = new Set<() => void>();
  /** What storage holds: the state of the last save that went through. Null until loaded, and for good if loading failed. */
  private saved: BoardState | null = null;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private writing: Promise<void> = Promise.resolve();
  private readonly storage: BoardStorage;

  constructor(storage: BoardStorage) {
    this.storage = storage;
    storage.load().then(
      (stored) => {
        const state = stored ? boardState(stored) : { doc: EMPTY_BOARD, viewport: null };
        this.saved = state;
        this.set({ ready: true, ...state });
      },
      (error: unknown) => {
        // Saving over a board that could not be read would destroy it.
        // oxlint-disable-next-line no-console -- the UI shows that the board is not saved; the console keeps the cause
        console.error("[board] the saved board could not be read; changes will not be saved", error);
        this.set({ ready: true, storage: "unreadable" });
      },
    );
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): BoardSnapshot => this.snapshot;

  dispatch(action: BoardAction): void {
    this.commit([action]);
  }

  select(id: NodeId | null): void {
    this.setView({ mode: "board", selected: id !== null && this.snapshot.doc.nodes[id] ? id : null });
  }

  focus(id: NodeId): void {
    if (this.snapshot.doc.nodes[id]?.kind === "art") { this.setView({ mode: "focus", node: id }); }
  }

  /** Back to the board, with the node that was open selected. */
  unfocus(): void {
    const { view } = this.snapshot;
    if (view.mode === "focus") { this.setView({ mode: "board", selected: view.node }); }
  }

  setViewport(viewport: Viewport): void {
    this.set({ viewport });
    this.scheduleSave();
  }

  setSight(at: Position): void {
    const { sight } = this.snapshot;
    if (at.x !== sight.x || at.y !== sight.y) { this.set({ sight: at }); }
  }

  /** A new root made by hand. It becomes the active node. */
  addArt(seed: { title: string; source: string }): NodeId {
    const id = newNodeId();
    const data: ArtData = { ...seed, turn: [], unseen: seed.source !== "", preview: null, built: null };
    this.commit([{ type: "node/add", node: { id, kind: "art", position: placeInSight(this.snapshot.doc, this.snapshot.sight, 1)[0], data } }], activating(this.snapshot.view, id, "art"));
    return id;
  }

  /** A new style made by hand, with no instructions yet. It becomes the selected node. */
  addStyle(): NodeId {
    const id = newNodeId();
    this.commit([{ type: "node/add", node: { id, kind: "style", position: placeInSight(this.snapshot.doc, this.snapshot.sight, 1)[0], data: { title: DEFAULT_STYLE_TITLE, text: "" } } }], activating(this.snapshot.view, id, "style"));
    return id;
  }

  /**
   * The nodes a prompt makes, one per run: children of art `from` that start as a copy of its art
   * with no turn of their own, empty pieces wired from style `from`, or empty roots. Each is also
   * wired from the nodes of `attached` the prompt brings in. One node becomes the active one. Of
   * several, none does: the view goes to the board with `from` selected, so all of them are in sight.
   */
  branch(from: NodeId | null, title: string, count: Variations, attached: ReadonlyArray<NodeId> = []): Array<NodeId> {
    const { doc, view, sight } = this.snapshot;
    if (from !== null && !doc.nodes[from]) { throw new Error(`node ${from} is not on the board`); }
    const parent = from === null ? null : doc.nodes[from];
    const { data, link } = seed(parent, title);
    const links = [...(link ? [link] : []), ...promptAttachments(doc, from, attached).map(broughtIn)];
    const positions = parent === null ? placeInSight(doc, sight, count) : placeChildren(doc, parent.id, count);
    const ids = positions.map(() => newNodeId());
    const adds = positions.map((position, i): BoardAction => ({
      type: "node/add",
      node: { id: ids[i], kind: "art", position, data },
      edges: links.map((l) => ({ id: newEdgeId(), from: l.from, to: { node: ids[i], port: l.input } })),
    }));
    this.commit(adds, ids.length === 1 ? activating(view, ids[0], "art") : { mode: "board", selected: from, made: ids });
    return ids;
  }

  /** A new root with the same art and no history, so a fresh conversation starts from it; or a copy of a style. */
  duplicate(id: NodeId): NodeId {
    const node = this.snapshot.doc.nodes[id];
    if (!node) { throw new Error(`node ${id} is not on the board`); }
    const copy = newNodeId();
    const position = placeBeside(this.snapshot.doc, id);
    switch (node.kind) {
      case "art": {
        const { title, source, preview, built } = node.data;
        this.commit([{ type: "node/add", node: { id: copy, kind: "art", position, data: { title, source, preview, built, turn: [], unseen: source !== "" } } }], activating(this.snapshot.view, copy, "art"));
        break;
      }
      case "style":
        this.commit([{ type: "node/add", node: { id: copy, kind: "style", position, data: node.data } }], activating(this.snapshot.view, copy, "style"));
        break;
    }
    return copy;
  }

  /** Removes the node and everything made from it. */
  remove(id: NodeId): void {
    this.dispatch({ type: "node/remove", id });
  }

  /** Write what has changed now, instead of after the delay. */
  flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    // One save at a time, each diffed against the last that went through, so a failed one is retried whole.
    this.writing = this.writing.then(async () => {
      if (!this.saved) { return; }
      const next: BoardState = { doc: this.snapshot.doc, viewport: this.snapshot.viewport };
      const writes = diffBoards(this.saved, next);
      if (!writes) { return; }
      try {
        await this.storage.write(writes);
        this.saved = next;
        if (this.snapshot.storage !== "ok") { this.set({ storage: "ok" }); }
      } catch (error) {
        // oxlint-disable-next-line no-console -- the UI shows that saving fails; the console keeps the cause
        console.error("[board] saving the board failed", error);
        if (this.snapshot.storage !== "failing") { this.set({ storage: "failing" }); }
      }
    });
    return this.writing;
  }

  /** Applies `actions` as one change, which shows `view`, or the board when the node it shows is gone. */
  private commit(actions: ReadonlyArray<BoardAction>, view: BoardView = this.snapshot.view): void {
    if (!this.snapshot.ready) { throw new Error("the board is still loading"); }
    const doc = actions.reduce((next, action) => reduce(next, action), this.snapshot.doc);
    if (doc === this.snapshot.doc) { return; }
    const shown = activeNode(view);
    this.set({ doc, view: shown !== null && !doc.nodes[shown] ? { mode: "board", selected: null } : view });
    this.scheduleSave();
  }

  private setView(view: BoardView): void {
    const current = this.snapshot.view;
    if (view.mode === current.mode && activeNode(view) === activeNode(current)) { return; }
    this.set({ view });
  }

  private scheduleSave(): void {
    if (this.saved && this.saveTimer === undefined) { this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS); }
  }

  private set(change: Partial<BoardSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) { listener(); }
  }
}
