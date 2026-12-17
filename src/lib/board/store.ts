// The board the user works on: the document, what they are looking at, the history of the user's
// changes, and keeping the board in the browser. The React layer subscribes to it. Every change to
// the document goes through `reduce`; undo and redo go back to documents it made.
import type { Variations } from "../agent/config.ts";
import { promptAttachments } from "./attach.ts";
import { clipOf } from "./clip.ts";
import type { Clip } from "./clip.ts";
import { DEFAULT_STYLE_TITLE, EMPTY_BOARD, FIRST_PAGE_ID, NODE_SIZE, artStructure, newEdgeId, newNodeId, newPageId } from "./doc.ts";
import type { ArtData, BoardDoc, BoardNode, NodeId, NodeKind, PageId, PortRef, Position, SlotName, Viewport } from "./doc.ts";
import { placeChildren, placeCopies, placeInSight, placeShape, placeShapeInSight, tidied } from "./graph.ts";
import { History } from "./history.ts";
import type { Entry } from "./history.ts";
import { findPage, nextPageTitle, onPage, pageToShow } from "./pages.ts";
import { reduce } from "./reduce.ts";
import type { BoardAction, SlotAction } from "./reduce.ts";
import { settleSlots } from "./slots.ts";
import { boardState, diffBoards } from "./storage.ts";
import type { BoardState, BoardStorage } from "./storage.ts";

/**
 * Only an art node opens: the focus view is its studio. On the board any number of nodes are
 * selected, each once. `reveal` is what an action of several just made or moved, or several nodes
 * shown to the user, which the board brings into sight along with a node selected alone.
 */
export type BoardView = { mode: "board"; selected: ReadonlyArray<NodeId>; reveal?: ReadonlyArray<NodeId> } | { mode: "focus"; node: NodeId };

export interface BoardSnapshot {
  /** The stored board has been read. Nothing can change before then. */
  ready: boolean;
  doc: BoardDoc;
  /** The page open: the board shows only its nodes, and only they are selected. */
  page: PageId;
  /** Where the user left the view of each page, by page. A page without one fits its nodes when it opens. */
  viewports: Readonly<Record<PageId, Viewport>>;
  /** The board point in the middle of what the user can see of the board, clear of what covers it. New roots go there. Not saved. */
  sight: Position;
  view: BoardView;
  /**
   * Whether the board is being kept. "unreadable": the stored board could not be read, so nothing
   * is saved over it. "failing": the last save did not go through; the next change tries again.
   */
  storage: "ok" | "unreadable" | "failing";
}

/** The node a prompt builds on: the one node selected on the board, or the open one. None, and several, give null. */
export function activeNode(view: BoardView): NodeId | null {
  if (view.mode === "focus") { return view.node; }
  return view.selected.length === 1 ? view.selected[0] : null;
}

/**
 * The page the nodes of a prompt sent from `from` go on: the page of `from`, or with no node to send
 * from, `page` when given and else the open page. Throws when `page` is not the page of `from`: a
 * node and the nodes made from it are on one page.
 */
export function promptPage({ doc, page: open }: Pick<BoardSnapshot, "doc" | "page">, from: NodeId | null, page?: PageId): PageId {
  const parent = from === null ? undefined : doc.nodes[from];
  if (parent === undefined) { return page ?? open; }
  if (page !== undefined && page !== parent.page) { throw new Error(`node ${parent.id} is on page ${parent.page}, so the nodes made from it go there, not on page ${page}`); }
  return parent.page;
}

/** The view with `id` as the active node: an open art node gives way to it, and anything else is selected on the board. */
function activating(view: BoardView, id: NodeId, kind: NodeKind): BoardView {
  return view.mode === "focus" && kind === "art" ? { mode: "focus", node: id } : { mode: "board", selected: [id] };
}

/** Whether two views show the same: the same open node, or the same nodes selected. What the board brings into sight does not count. */
function sameView(a: BoardView, b: BoardView): boolean {
  if (a.mode === "focus") { return b.mode === "focus" && a.node === b.node; }
  if (b.mode === "focus" || a.selected.length !== b.selected.length) { return false; }
  const theirs = new Set(b.selected);
  return a.selected.every((id) => theirs.has(id));
}

/**
 * `view` without the nodes that are no longer on `page` of `doc`: the very same view when they all
 * are, and the board when the open node is gone.
 */
function surviving(view: BoardView, doc: BoardDoc, page: PageId): BoardView {
  const on = (id: NodeId) => doc.nodes[id]?.page === page;
  if (view.mode === "focus") { return on(view.node) ? view : { mode: "board", selected: [] }; }
  if (view.selected.every(on) && (view.reveal ?? []).every(on)) { return view; }
  return { mode: "board", selected: view.selected.filter(on), ...(view.reveal && { reveal: view.reveal.filter(on) }) };
}

/** What the board showed at one time, and the page open then, kept for undo and redo to go back to. */
type Moment = { doc: BoardDoc; view: BoardView; page: PageId };

/**
 * How an action enters the history. Art is written by Claude, by builds and in the code editor,
 * which has an undo of its own; the board's undo takes back structure only, so art is never a step.
 * What a node was built on is structure: only removing and adding nodes write it. So is being a component.
 */
function entryOf(action: BoardAction): Entry {
  switch (action.type) {
    case "board/rename":
      return { join: "title" };
    // A drag moves each of its nodes every frame.
    case "node/move":
      return { join: "move" };
    case "style/patch":
      return { join: `style:${action.id}` };
    case "art/patch":
      return "none";
    case "export/folder":
      return { join: "export-folder" };
    // Each a step, so a slot replaced by mistake is one undo away.
    case "page/rename":
      return { join: `page-title:${action.id}` };
    case "page/add":
    case "page/remove":
    case "node/page":
    case "slot/add":
    case "slot/fill":
    case "slot/clear":
    case "slot/remove":
    case "slot/rename":
    case "art/component":
    case "node/add":
    case "node/remove":
    case "edge/add":
    case "edge/remove":
      return "step";
  }
}

/**
 * `doc` with the art its nodes have on `live`. A node not on `live` keeps the art it had when it
 * went, as nothing can write to it while it is gone. What a node was built on stays as `doc` has
 * it, to match the edges `doc` has: a node linked to its parent again must not hold its parent's
 * conversation too. Whether it is a component stays as `doc` has it too.
 */
function withLiveArt(doc: BoardDoc, live: BoardDoc): BoardDoc {
  const nodes: Record<NodeId, BoardNode> = {};
  for (const node of Object.values(doc.nodes)) {
    const now = live.nodes[node.id];
    nodes[node.id] = node.kind === "art" && now?.kind === "art" && now.data !== node.data
      ? { ...node, data: { ...now.data, ...artStructure(node.data) } }
      : node;
  }
  return { ...doc, nodes };
}

/**
 * The view undo and redo leave the user on: the board, with what was selected then, a node that
 * was open counting as selected. It has no `reveal`: going back is not making something new to bring
 * into sight.
 */
function restoredView(then: BoardView): BoardView {
  return { mode: "board", selected: then.mode === "focus" ? [then.node] : then.selected };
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
  const empty: ArtData = { title, source: "", turn: [], inherited: [], component: false, unseen: false, preview: null, built: null, lastRun: null, versions: [], wrote: null };
  if (parent === null) { return { data: empty, link: null }; }
  switch (parent.kind) {
    case "art": {
      const { source, preview, built, unseen, component } = parent.data;
      const from = { node: parent.id, port: "art" };
      // A new piece from a component starts no conversation from it: its art goes to Claude with the prompt, so none of it is unseen.
      return component
        ? { data: { ...empty, source, preview, built }, link: { from, input: "component" } }
        : { data: { ...empty, source, preview, built, unseen }, link: { from, input: "base" } };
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
  private snapshot: BoardSnapshot = { ready: false, doc: EMPTY_BOARD, page: FIRST_PAGE_ID, viewports: {}, sight: FIRST_SIGHT, view: { mode: "board", selected: [] }, storage: "ok" };
  private listeners = new Set<() => void>();
  /** What storage holds: the state of the last save that went through. Null until loaded, and for good if loading failed. */
  private saved: BoardState | null = null;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private writing: Promise<void> = Promise.resolve();
  /** The board is no longer kept: nothing is saved again, even when a write that was under way goes through. */
  private closed = false;
  private readonly history = new History<Moment>();
  private readonly storage: BoardStorage;

  constructor(storage: BoardStorage) {
    this.storage = storage;
    storage.load().then(
      (stored) => {
        const state: BoardState = stored ? boardState(stored) : { doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID };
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
    this.commit([action], entryOf(action));
  }

  /** Takes back the user's last change to the board. Art stays as it is now. */
  undo(): void {
    this.restore(this.history.undo(this.moment()));
  }

  /** Makes again the change undo took back last. Art stays as it is now. */
  redo(): void {
    this.restore(this.history.redo(this.moment()));
  }

  /** Ends a gesture, such as a drag or typing in a field: the next one is a step of its own. */
  seal(): void {
    this.history.seal();
  }

  /** Selects `ids` on the board: those on the open page, each once. */
  select(ids: ReadonlyArray<NodeId>): void {
    const { doc, page } = this.snapshot;
    this.setView({ mode: "board", selected: [...new Set(ids)].filter((id) => doc.nodes[id]?.page === page) });
  }

  /**
   * Opens the page of the first of `ids` on the board, selects those of them on it, and brings them
   * all into sight, even when they are selected already: the board shows the user what someone
   * points them at. Gives the nodes shown.
   */
  show(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    const { doc } = this.snapshot;
    const first = ids.find((id) => doc.nodes[id] !== undefined);
    const page = first === undefined ? this.snapshot.page : doc.nodes[first].page;
    const shown = [...new Set(ids)].filter((id) => doc.nodes[id]?.page === page);
    this.open(page, { mode: "board", selected: shown, ...(shown.length > 1 && { reveal: shown }) });
    return shown;
  }

  /** Opens art node `id` in its studio, on its page. */
  focus(id: NodeId): void {
    const node = this.snapshot.doc.nodes[id];
    if (node?.kind === "art") { this.open(node.page, { mode: "focus", node: id }); }
  }

  /** Opens page `id`, with nothing selected. No step of the history, but kept for the next visit. */
  switchPage(id: PageId): void {
    if (!findPage(this.snapshot.doc, id)) { throw new Error(`page ${id} is not on the board`); }
    if (id !== this.snapshot.page) { this.open(id, { mode: "board", selected: [] }); }
  }

  /** A new page after the others, titled `title` or else "Page N", made in one step. It opens, with nothing selected. */
  addPage(title?: string): PageId {
    const page = { id: newPageId(), title: title ?? nextPageTitle(this.snapshot.doc.pages) };
    this.commit([{ type: "page/add", page }], "step", { mode: "board", selected: [] }, page.id);
    return page.id;
  }

  /**
   * Removes page `id` and the nodes on it in one step. When it is open, the page right of it opens,
   * or the one left of it when it is the last. The only page cannot be removed.
   */
  removePage(id: PageId): void {
    const { doc, page, view } = this.snapshot;
    const at = doc.pages.findIndex((p) => p.id === id);
    if (at < 0) { return; }
    if (doc.pages.length === 1) { throw new Error("the only page cannot be removed"); }
    const next = page === id ? doc.pages[at === doc.pages.length - 1 ? at - 1 : at + 1].id : page;
    this.commit([{ type: "page/remove", id }], "step", page === id ? { mode: "board", selected: [] } : view, next);
  }

  /**
   * Moves the nodes to page `to`, or to a new page "Page N" when it is null, in one step: they keep
   * their ids, history and slots, and their layout, moved together to the nearest spot with room
   * among the nodes there. Every link to a node left behind is cut, and a node whose parent stays
   * behind keeps the conversation it was built on. A node on that page already stays where it is.
   * The open page stays open, and what is selected or open there stays unless it moved. Gives the
   * page and the nodes moved.
   */
  moveToPage(ids: ReadonlyArray<NodeId>, to: PageId | null): { page: PageId; moved: Array<NodeId> } {
    const { doc } = this.snapshot;
    const page = to ?? newPageId();
    const made = to === null ? { id: page, title: nextPageTitle(doc.pages) } : null;
    const moving = new Set(ids.filter((id) => doc.nodes[id] !== undefined && doc.nodes[id].page !== page));
    const moved = [...moving];
    const staying: Record<NodeId, BoardNode> = {};
    for (const node of Object.values(doc.nodes)) { if (node.page === page && !moving.has(node.id)) { staying[node.id] = node; } }
    const positions = placeShape({ ...doc, nodes: staying }, moved.map((id) => doc.nodes[id].position));
    this.commit([
      ...(made ? [{ type: "page/add" as const, page: made }] : []),
      { type: "node/page", page, nodes: moved.map((id, i) => ({ id, position: positions[i] })) },
    ], "step");
    return { page, moved };
  }

  /** Back to the board, with the node that was open selected. */
  unfocus(): void {
    const { view } = this.snapshot;
    if (view.mode === "focus") { this.setView({ mode: "board", selected: [view.node] }); }
  }

  /** Where the user left the view of `page`. The board of a page that just closed may report it late, so it names its page. */
  setViewport(page: PageId, viewport: Viewport): void {
    this.set({ viewports: { ...this.snapshot.viewports, [page]: viewport } });
    this.scheduleSave();
  }

  setSight(at: Position): void {
    const { sight } = this.snapshot;
    if (at.x !== sight.x || at.y !== sight.y) { this.set({ sight: at }); }
  }

  /** A new root made by hand, on the open page. It becomes the active node. */
  addArt(seed: { title: string; source: string }): NodeId {
    const { doc, page, sight, view } = this.snapshot;
    const id = newNodeId();
    const data: ArtData = { ...seed, turn: [], inherited: [], component: false, unseen: seed.source !== "", preview: null, built: null, lastRun: null, versions: [], wrote: null };
    this.commit([{ type: "node/add", node: { id, kind: "art", page, position: placeInSight(onPage(doc, page), sight, 1)[0], data } }], "step", activating(view, id, "art"));
    return id;
  }

  /** A new style made by hand, with no instructions yet, on `page`: the open page unless another is named, which opens. It becomes the selected node. */
  addStyle(page: PageId = this.snapshot.page): NodeId {
    const { doc, sight, view } = this.snapshot;
    const id = newNodeId();
    const node: BoardNode = { id, kind: "style", page, position: placeInSight(onPage(doc, page), sight, 1)[0], data: { title: DEFAULT_STYLE_TITLE, text: "" } };
    this.commit([{ type: "node/add", node }], "step", activating(view, id, "style"), page);
    return id;
  }

  /**
   * The nodes a prompt makes, one per run: children of art `from` that start as a copy of its art
   * with no turn of their own, new pieces of component `from` that start as a copy of its art with
   * none of its conversation, empty pieces wired from style `from`, or empty roots. Each is also
   * wired from the nodes of `attached` the prompt brings in. They go on the page of `from`, or for a
   * new piece on `page`, else the open page; that page opens, so the board follows a prompt sent
   * from elsewhere. One node becomes the active one. Of several, none does: the view goes to the
   * board with `from` selected, so all of them are in sight.
   */
  branch(from: NodeId | null, title: string, count: Variations, attached: ReadonlyArray<NodeId> = [], page?: PageId): Array<NodeId> {
    const { doc, view, sight } = this.snapshot;
    if (from !== null && !doc.nodes[from]) { throw new Error(`node ${from} is not on the board`); }
    const parent = from === null ? null : doc.nodes[from];
    const on = promptPage(this.snapshot, from, page);
    const room = onPage(doc, on);
    const { data, link } = seed(parent, title);
    const links = [...(link ? [link] : []), ...promptAttachments(doc, from, attached, on).map(broughtIn)];
    const positions = parent === null ? placeInSight(room, sight, count) : placeChildren(room, parent.id, count);
    const ids = positions.map(() => newNodeId());
    const adds = positions.map((position, i): BoardAction => ({
      type: "node/add",
      node: { id: ids[i], kind: "art", page: on, position, data },
      edges: links.map((l) => ({ id: newEdgeId(), from: l.from, to: { node: ids[i], port: l.input } })),
    }));
    this.commit(adds, "step", ids.length === 1 ? activating(view, ids[0], "art") : { mode: "board", selected: from === null ? [] : [from], reveal: ids }, on);
    return ids;
  }

  /**
   * An exact copy of each node, history included, made in one change. The copies are linked only
   * among themselves: an edge into a copy comes from the copy of its node, and an edge from a node
   * left out is dropped. A copy whose parent is left out keeps the conversation it was built on. Each
   * copy goes on its original's page, and the copies on a page keep the originals' layout. The board
   * opens the page of the first, and shows the copies there selected, bringing several into sight.
   */
  duplicate(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    const { doc } = this.snapshot;
    const clip = clipOf(doc, ids);
    const placed = new Map([...Map.groupBy(clip.nodes, (n) => n.page)].flatMap(([page, nodes]) => {
      const at = placeCopies(onPage(doc, page), nodes.map((n) => n.id));
      return nodes.map((n, i) => [n.id, at[i]] as const);
    }));
    return this.addCopies(clip, clip.nodes.map((n) => placed.get(n.id) ?? n.position), [...new Set(ids)], ids.length > 0 ? doc.nodes[ids[0]].page : this.snapshot.page);
  }

  /**
   * A copy of each node of `clip` on the open page, whatever page the clip names, made in one change
   * as a duplicate is, laid out as the clip and moved together to the middle of what the user can
   * see, or the nearest spot with room for them.
   */
  paste(clip: Clip): Array<NodeId> {
    const { doc, sight, page } = this.snapshot;
    const here = { ...clip, nodes: clip.nodes.map((node) => ({ ...node, page })) };
    return this.addCopies(here, placeShapeInSight(onPage(doc, page), sight, clip.nodes.map((n) => n.position)), clip.nodes.map((n) => n.id), page);
  }

  /** Marks art node `id` as a component, or takes the mark away, as one step. */
  setComponent(id: NodeId, component: boolean): void {
    this.dispatch({ type: "art/component", id, component });
  }

  /** Removes the nodes, and only them, in one change. A node made from one of them keeps the conversation it was built on. */
  remove(ids: ReadonlyArray<NodeId>): void {
    this.commit(ids.map((id): BoardAction => ({ type: "node/remove", id })), "step");
  }

  /** Changes the Assets panel's slots in one step, as one call of an outside agent does. */
  changeSlots(actions: ReadonlyArray<SlotAction>): void {
    this.commit(actions, "step");
  }

  /** Fills several slots in one step: Add all of a node's assets. */
  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset: string }>): void {
    this.changeSlots(fills.map((fill): SlotAction => ({ type: "slot/fill", ...fill })));
  }

  /** Tidies the nodes up in one change, keeps them selected, and brings them all into sight. No other node moves. */
  tidy(ids: ReadonlyArray<NodeId>): void {
    const moves = [...tidied(onPage(this.snapshot.doc, this.snapshot.page), ids)].map(([id, position]): BoardAction => ({ type: "node/move", id, position }));
    this.commit(moves, "step", { mode: "board", selected: ids, reveal: ids });
  }

  /** Write what has changed now, instead of after the delay. */
  flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    // One save at a time, each diffed against the last that went through, so a failed one is retried whole.
    this.writing = this.writing.then(async () => {
      if (this.closed || !this.saved) { return; }
      const { doc, viewports, page } = this.snapshot;
      const next: BoardState = { doc, viewports, page };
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

  /**
   * Stops keeping the board for good, as when its project is deleted: no change is saved after
   * this. Resolves when the write under way, if any, is done.
   */
  close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    return this.writing;
  }

  /**
   * Adds a copy of each node of `clip` at `positions`, in the same order, with the clip's edges
   * between the copies, in one change. Gives the copies of `shown`, which the board shows selected
   * on `page`.
   */
  private addCopies(clip: Clip, positions: ReadonlyArray<Position>, shown: ReadonlyArray<NodeId>, page: PageId): Array<NodeId> {
    const copies = new Map(clip.nodes.map((n) => [n.id, newNodeId()]));
    const copied = (id: NodeId) => copies.get(id) ?? id;
    const adds = clip.nodes.map((node, i): BoardAction => ({
      type: "node/add",
      node: { ...node, id: copied(node.id), position: positions[i] },
      edges: clip.edges.filter((e) => e.to.node === node.id).map((e) => ({ id: newEdgeId(), from: { ...e.from, node: copied(e.from.node) }, to: { ...e.to, node: copied(node.id) } })),
    }));
    const made = shown.map(copied);
    this.commit(adds, "step", { mode: "board", selected: made, ...(made.length > 1 && { reveal: made }) }, page);
    return made;
  }

  /**
   * Applies `actions` as one change, which enters the history as `entry`, then opens `page`, or the
   * first page when the change took it, and shows `view` without the nodes not on it.
   */
  private commit(actions: ReadonlyArray<BoardAction>, entry: Entry, view: BoardView = this.snapshot.view, page: PageId = this.snapshot.page): void {
    const before = this.snapshot;
    if (!before.ready) { throw new Error("the board is still loading"); }
    const doc = actions.reduce((next, action) => reduce(next, action), before.doc);
    if (doc === before.doc) { return; }
    this.history.record(this.moment(), entry);
    const open = findPage(doc, page) ? page : doc.pages[0].id;
    this.set({ doc, page: open, view: surviving(view, doc, open) });
    this.scheduleSave();
  }

  /**
   * Goes back or forward to `moment`, keeping the art the board holds now. A slot whose node goes
   * keeps that art too. It opens the page that shows what changed. Null is nowhere to go.
   */
  private restore(moment: Moment | null): void {
    if (moment === null) { return; }
    const live = this.snapshot.doc;
    const doc = settleSlots(withLiveArt(moment.doc, live), live);
    const page = pageToShow(live, doc, this.snapshot.page, moment.page);
    this.set({ doc, page, view: surviving(restoredView(moment.view), doc, page) });
    this.scheduleSave();
  }

  private setView(view: BoardView): void {
    if (sameView(view, this.snapshot.view)) { return; }
    this.set({ view });
  }

  private moment(): Moment {
    const { doc, view, page } = this.snapshot;
    return { doc, view, page };
  }

  /** Shows `view` on `page`. Opening a page is no step of the history, but it is kept for the next visit. */
  private open(page: PageId, view: BoardView): void {
    if (page === this.snapshot.page) {
      this.set({ view });
      return;
    }
    this.set({ page, view });
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (!this.closed && this.saved && this.saveTimer === undefined) { this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS); }
  }

  private set(change: Partial<BoardSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) { listener(); }
  }
}
