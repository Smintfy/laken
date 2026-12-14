// The board the user works on: the document, what they are looking at, and keeping both in the
// browser. The React layer subscribes to it; every change to the document goes through `dispatch`.
import { EMPTY_BOARD, newEdgeId, newNodeId } from "./doc.ts";
import type { ArtData, BoardDoc, NodeId, Viewport } from "./doc.ts";
import { placeChild, placeRoot } from "./graph.ts";
import { reduce } from "./reduce.ts";
import type { BoardAction } from "./reduce.ts";
import { boardState, diffBoards } from "./storage.ts";
import type { BoardState, BoardStorage } from "./storage.ts";

export type BoardView = { mode: "board"; selected: NodeId | null } | { mode: "focus"; node: NodeId };

export interface BoardSnapshot {
  /** The stored board has been read. Nothing can change before then. */
  ready: boolean;
  doc: BoardDoc;
  viewport: Viewport | null;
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

/** A drag moves a node every frame; this collects the frames into one write. */
const SAVE_DELAY_MS = 300;

export class BoardStore {
  private snapshot: BoardSnapshot = { ready: false, doc: EMPTY_BOARD, viewport: null, view: { mode: "board", selected: null }, storage: "ok" };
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
    this.commit(action, null);
  }

  select(id: NodeId | null): void {
    this.setView({ mode: "board", selected: id !== null && this.snapshot.doc.nodes[id] ? id : null });
  }

  focus(id: NodeId): void {
    if (this.snapshot.doc.nodes[id]) { this.setView({ mode: "focus", node: id }); }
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

  /** A new root made by hand. It becomes the active node. */
  addArt(seed: { title: string; source: string }): NodeId {
    const id = newNodeId();
    const data: ArtData = { ...seed, turn: [], unseen: seed.source !== "", preview: null, built: null };
    this.commit({ type: "node/add", node: { id, kind: "art", position: placeRoot(this.snapshot.doc), data } }, id);
    return id;
  }

  /**
   * The node a prompt makes, and the active one from now on: a child of `from` that starts as a
   * copy of its art with no turn of its own, or an empty root.
   */
  branch(from: NodeId | null, title: string): NodeId {
    if (from === null) {
      const id = newNodeId();
      this.commit({ type: "node/add", node: { id, kind: "art", position: placeRoot(this.snapshot.doc), data: { title, source: "", turn: [], unseen: false, preview: null, built: null } } }, id);
      return id;
    }
    const { doc } = this.snapshot;
    const parent = doc.nodes[from];
    if (!parent) { throw new Error(`node ${from} is not on the board`); }
    const id = newNodeId();
    const { source, preview, built, unseen } = parent.data;
    this.commit({
      type: "node/add",
      node: { id, kind: "art", position: placeChild(doc, from), data: { title, source, preview, built, unseen, turn: [] } },
      edge: { id: newEdgeId(), from: { node: from, port: "art" }, to: { node: id, port: "base" } },
    }, id);
    return id;
  }

  /** A new root with the same art and no history: a fresh conversation starts from it. */
  duplicate(id: NodeId): NodeId {
    const node = this.snapshot.doc.nodes[id];
    if (!node) { throw new Error(`node ${id} is not on the board`); }
    const copy = newNodeId();
    const { title, source, preview, built } = node.data;
    this.commit({ type: "node/add", node: { id: copy, kind: "art", position: placeRoot(this.snapshot.doc), data: { title, source, preview, built, turn: [], unseen: source !== "" } } }, copy);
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

  private commit(action: BoardAction, activate: NodeId | null): void {
    if (!this.snapshot.ready) { throw new Error("the board is still loading"); }
    const doc = reduce(this.snapshot.doc, action);
    if (doc === this.snapshot.doc) { return; }
    let { view } = this.snapshot;
    if (activate !== null) { view = view.mode === "board" ? { mode: "board", selected: activate } : { mode: "focus", node: activate }; }
    const shown = activeNode(view);
    if (shown !== null && !doc.nodes[shown]) { view = { mode: "board", selected: null }; }
    this.set({ doc, view });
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
