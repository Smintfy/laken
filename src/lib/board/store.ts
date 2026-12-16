// A board's document, the history of its structure and keeping it: the one place a board changes.
// Every change to the document goes through `reduce`; undo and redo go back to documents it made.
// Whoever asks for a change says what they were looking at and where their new roots go, and a
// change that makes or shows nodes answers with what it made, for each viewer to apply to its own
// view (view.ts).
import { promptAttachments } from "./attach.ts";
import { clipOf } from "./clip.ts";
import type { Clip } from "./clip.ts";
import { DEFAULT_STYLE_TITLE, EMPTY_BOARD, NODE_SIZE, newEdgeId, newNodeId } from "./doc.ts";
import type { ArtData, BoardDoc, BoardNode, NodeId, PortRef, Position, SlotName, Viewport } from "./doc.ts";
import { placeChildren, placeCopies, placeInSight, placeShapeInSight, tidied } from "./graph.ts";
import { History } from "./history.ts";
import type { Entry } from "./history.ts";
import { reduce } from "./reduce.ts";
import type { BoardAction, SlotAction } from "./reduce.ts";
import { settleSlots } from "./slots.ts";
import { boardState, diffBoards } from "./storage.ts";
import type { BoardState, BoardStorage } from "./storage.ts";
import { BOARD_VIEW } from "./view.ts";
import type { BoardView, Intent } from "./view.ts";

/** Who changes a board: a tab, an outside agent, or the server itself (a model's run, a build). */
export type Actor = { kind: "tab"; session: string } | { kind: "agent" } | { kind: "host" };

function actorKey(by: Actor): string {
  return by.kind === "tab" ? `tab:${by.session}` : by.kind;
}

/** Until the board is measured, a new root goes at the origin. */
export const FIRST_SIGHT: Position = { x: NODE_SIZE.width / 2, y: NODE_SIZE.height / 2 };

/**
 * Who asks for a change, what they were looking at, which undo goes back to, and the board point
 * in the middle of what they can see, where their new roots go.
 */
export interface Asker {
  by: Actor;
  view: BoardView;
  sight: Position;
}

/** The server writing art: a model's step, a build. Art is never an undo step, so its view does not matter. */
export const HOST: Asker = { by: { kind: "host" }, view: BOARD_VIEW, sight: FIRST_SIGHT };

/** What a change gave, and what it asks its asker, and whoever follows them, to look at. */
export interface Committed<T> {
  value: T;
  intent: Intent | null;
}

export interface StoreSnapshot {
  /** The stored board has been read. Nothing can change before then. */
  ready: boolean;
  doc: BoardDoc;
  /** Where the board was last looked at, kept so the next viewer starts there. Not a step of the history. */
  viewport: Viewport | null;
  /**
   * Whether the board is being kept. "unreadable": the stored board could not be read, so nothing
   * is saved over it. "failing": the last save did not go through; the next change tries again.
   */
  storage: "ok" | "unreadable" | "failing";
}

/** What the board was, and what the one who changed it looked at then, kept for undo and redo to go back to. */
type Moment = { doc: BoardDoc; view: BoardView };

/**
 * How an action enters the history. A run of changes joins only changes by the same actor, so an agent's move never joins a user's drag. Art is written by Claude, by builds and in the code editor,
 * which has an undo of its own; the board's undo takes back structure only, so art is never a step.
 * What a node was built on is structure: only removing and adding nodes write it.
 */
function entryOf(action: BoardAction, by: Actor): Entry {
  const join = (key: string): Entry => ({ join: `${actorKey(by)}:${key}` });
  switch (action.type) {
    case "board/rename":
      return join("title");
    // A drag moves each of its nodes every frame.
    case "node/move":
      return join("move");
    case "style/patch":
      return join(`style:${action.id}`);
    case "art/patch":
      return "none";
    case "export/folder":
      return join("export-folder");
    // Each a step, so a slot replaced by mistake is one undo away.
    case "slot/add":
    case "slot/fill":
    case "slot/clear":
    case "slot/remove":
    case "slot/rename":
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
 * conversation too.
 */
function withLiveArt(doc: BoardDoc, live: BoardDoc): BoardDoc {
  const nodes: Record<NodeId, BoardNode> = {};
  for (const node of Object.values(doc.nodes)) {
    const now = live.nodes[node.id];
    nodes[node.id] = node.kind === "art" && now?.kind === "art" && now.data !== node.data ? { ...node, data: { ...now.data, inherited: node.data.inherited } } : node;
  }
  return { ...doc, nodes };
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
  const empty: ArtData = { title, source: "", turn: [], inherited: [], unseen: false, preview: null, built: null, lastRun: null, versions: [], wrote: null };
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

/** A drag moves a node every frame; this collects the frames into one write. */
const SAVE_DELAY_MS = 300;

export class BoardStore {
  private snapshot: StoreSnapshot = { ready: false, doc: EMPTY_BOARD, viewport: null, storage: "ok" };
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

  getSnapshot = (): StoreSnapshot => this.snapshot;

  dispatch(action: BoardAction, asker: Asker = HOST): void {
    this.commit([action], entryOf(action, asker.by), asker);
  }

  /** Takes back the last change to the board's structure, whoever made it. Art stays as it is now. Null when there is nothing to undo. */
  undo(asker: Asker): Intent | null {
    return this.restore(this.history.undo({ doc: this.snapshot.doc, view: asker.view }));
  }

  /** Makes again the change undo took back last. Art stays as it is now. */
  redo(asker: Asker): Intent | null {
    return this.restore(this.history.redo({ doc: this.snapshot.doc, view: asker.view }));
  }

  /** Ends a gesture, such as a drag or typing in a field: the next one is a step of its own. */
  seal(): void {
    this.history.seal();
  }

  setViewport(viewport: Viewport): void {
    this.set({ viewport });
    this.scheduleSave();
  }

  /** A new root made by hand. `id` may be given by the asker, so a second ask with it is refused, not done twice. */
  addArt(seed: { title: string; source: string }, asker: Asker, id: NodeId = newNodeId()): Committed<NodeId> {
    const data: ArtData = { ...seed, turn: [], inherited: [], unseen: seed.source !== "", preview: null, built: null, lastRun: null, versions: [], wrote: null };
    this.commit([{ type: "node/add", node: { id, kind: "art", position: placeInSight(this.snapshot.doc, asker.sight, 1)[0], data } }], "step", asker);
    return { value: id, intent: { kind: "made", ids: [id], from: null, nodeKind: "art" } };
  }

  /** A new style made by hand, with no instructions yet. */
  addStyle(asker: Asker, id: NodeId = newNodeId()): Committed<NodeId> {
    this.commit([{ type: "node/add", node: { id, kind: "style", position: placeInSight(this.snapshot.doc, asker.sight, 1)[0], data: { title: DEFAULT_STYLE_TITLE, text: "" } } }], "step", asker);
    return { value: id, intent: { kind: "made", ids: [id], from: null, nodeKind: "style" } };
  }

  /**
   * The nodes a prompt makes, one per id: children of art `from` that start as a copy of its art
   * with no turn of their own, empty pieces wired from style `from`, or empty roots. Each is also
   * wired from the nodes of `attached` the prompt brings in.
   */
  branch(from: NodeId | null, title: string, ids: ReadonlyArray<NodeId>, attached: ReadonlyArray<NodeId>, asker: Asker): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    if (ids.length === 0) { throw new Error("a prompt makes at least one node"); }
    if (from !== null && !doc.nodes[from]) { throw new Error(`node ${from} is not on the board`); }
    const parent = from === null ? null : doc.nodes[from];
    const { data, link } = seed(parent, title);
    const links = [...(link ? [link] : []), ...promptAttachments(doc, from, attached).map(broughtIn)];
    const positions = parent === null ? placeInSight(doc, asker.sight, ids.length) : placeChildren(doc, parent.id, ids.length);
    const adds = positions.map((position, i): BoardAction => ({
      type: "node/add",
      node: { id: ids[i], kind: "art", position, data },
      edges: links.map((l) => ({ id: newEdgeId(), from: l.from, to: { node: ids[i], port: l.input } })),
    }));
    this.commit(adds, "step", asker);
    return { value: [...ids], intent: { kind: "made", ids, from, nodeKind: "art" } };
  }

  /**
   * An exact copy of each node, history included, made in one change. The copies are linked only
   * among themselves: an edge into a copy comes from the copy of its node, and an edge from a node
   * left out is dropped. A copy whose parent is left out keeps the conversation it was built on. The
   * copies keep the originals' layout. `copies`, if given, are their ids, in the order of `ids`
   * without repeats.
   */
  duplicate(ids: ReadonlyArray<NodeId>, asker: Asker, copies?: ReadonlyArray<NodeId>): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    const originals = [...new Set(ids)];
    const clip = clipOf(doc, originals);
    return this.addCopies(clip, placeCopies(doc, clip.nodes.map((n) => n.id)), originals, copies, asker);
  }

  /**
   * A copy of each node of `clip`, made in one change as a duplicate is, laid out as the clip and
   * moved together to the middle of what the asker can see, or the nearest spot with room for them.
   * `copies`, if given, are their ids, in the order of the clip's nodes.
   */
  paste(clip: Clip, asker: Asker, copies?: ReadonlyArray<NodeId>): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    return this.addCopies(clip, placeShapeInSight(doc, asker.sight, clip.nodes.map((n) => n.position)), clip.nodes.map((n) => n.id), copies, asker);
  }

  /** Removes the nodes, and only them, in one change. A node made from one of them keeps the conversation it was built on. */
  remove(ids: ReadonlyArray<NodeId>, asker: Asker): void {
    this.commit(ids.map((id): BoardAction => ({ type: "node/remove", id })), "step", asker);
  }

  /** Changes the Assets panel's slots in one step, as one call of an outside agent does. */
  changeSlots(actions: ReadonlyArray<SlotAction>, asker: Asker): void {
    this.commit(actions, "step", asker);
  }

  /** Fills several slots in one step: Add all of a node's assets. */
  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset: string }>, asker: Asker): void {
    this.changeSlots(fills.map((fill): SlotAction => ({ type: "slot/fill", ...fill })), asker);
  }

  /** Tidies the nodes up in one change. No other node moves. */
  tidy(ids: ReadonlyArray<NodeId>, asker: Asker): Committed<undefined> {
    const moves = [...tidied(this.snapshot.doc, ids)].map(([id, position]): BoardAction => ({ type: "node/move", id, position }));
    this.commit(moves, "step", asker);
    return { value: undefined, intent: { kind: "shown", ids } };
  }

  /** Write what has changed now, instead of after the delay. */
  flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    // One save at a time, each diffed against the last that went through, so a failed one is retried whole.
    this.writing = this.writing.then(async () => {
      if (this.closed || !this.saved) { return; }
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
   * between the copies, in one change. Gives the copies of `shown`, in its order, named by `copies` when given.
   */
  private addCopies(clip: Clip, positions: ReadonlyArray<Position>, shown: ReadonlyArray<NodeId>, copies: ReadonlyArray<NodeId> | undefined, asker: Asker): Committed<Array<NodeId>> {
    if (copies !== undefined && copies.length !== shown.length) { throw new Error(`${copies.length} ids were given for ${shown.length} copies`); }
    const named = new Map(shown.map((id, i) => [id, copies?.[i] ?? newNodeId()]));
    for (const node of clip.nodes) { if (!named.has(node.id)) { named.set(node.id, newNodeId()); } }
    const copied = (id: NodeId) => named.get(id) ?? id;
    const adds = clip.nodes.map((node, i): BoardAction => ({
      type: "node/add",
      node: { ...node, id: copied(node.id), position: positions[i] },
      edges: clip.edges.filter((e) => e.to.node === node.id).map((e) => ({ id: newEdgeId(), from: { ...e.from, node: copied(e.from.node) }, to: { ...e.to, node: copied(node.id) } })),
    }));
    this.commit(adds, "step", asker);
    const made = shown.map(copied);
    return { value: made, intent: { kind: "shown", ids: made } };
  }

  /** Applies `actions` as one change, which enters the history as `entry`, keeping what the asker looked at before it. */
  private commit(actions: ReadonlyArray<BoardAction>, entry: Entry, asker: Asker): void {
    const before = this.snapshot;
    if (!before.ready) { throw new Error("the board is still loading"); }
    const doc = actions.reduce((next, action) => reduce(next, action), before.doc);
    if (doc === before.doc) { return; }
    this.history.record({ doc: before.doc, view: asker.view }, entry);
    this.set({ doc });
    this.scheduleSave();
  }

  /**
   * Goes back or forward to `moment`, keeping the art the board holds now. A slot whose node goes
   * keeps that art too. Null is nowhere to go.
   */
  private restore(moment: Moment | null): Intent | null {
    if (moment === null) { return null; }
    const live = this.snapshot.doc;
    this.set({ doc: settleSlots(withLiveArt(moment.doc, live), live) });
    this.scheduleSave();
    return { kind: "restored", then: moment.view };
  }

  private scheduleSave(): void {
    if (!this.closed && this.saved && this.saveTimer === undefined) { this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS); }
  }

  private set(change: Partial<StoreSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) { listener(); }
  }
}
