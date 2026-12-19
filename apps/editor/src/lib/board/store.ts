import { paletteCode } from "../agent/palette-note.ts";
import { promptAttachments, promptPalette } from "./attach.ts";
import { clipOf } from "./clip.ts";
import type { Clip } from "./clip.ts";
import { DEFAULT_PALETTE_TITLE, DEFAULT_SOUND_TITLE, DEFAULT_STYLE_TITLE, EMPTY_BOARD, FIRST_PAGE_ID, artStructure, blankSound, isBlankSound, newEdgeId, newNodeId, newPageId } from "./doc.ts";
import type { ArtData, ArtNode, BoardDoc, BoardNode, NodeId, PageId, PaletteNode, PortRef, Position, SlotName, SoundNode, SoundTake, Viewport } from "./doc.ts";
import { placeChildren, placeCopies, placeInSight, placeLeftOf, placeShape, placeShapeInSight, tidied } from "./graph.ts";
import { History } from "./history.ts";
import type { Entry } from "./history.ts";
import { addingTo, findPage, nextPageTitle, onPage, pageToShow, promptPage } from "./pages.ts";
import type { PromptKind } from "./prompt-kind.ts";
import { reduce } from "./reduce.ts";
import type { BoardAction, SlotAction } from "./reduce.ts";
import { NO_COLORS, startsFromPalette } from "./palette.ts";
import type { PaletteColors } from "./palette.ts";
import { settleSlots } from "./slots.ts";
import { boardState, diffBoards } from "./storage.ts";
import type { BoardState, BoardStorage } from "./storage.ts";
import { BOARD_VIEW, FIRST_SIGHT, pageLeft } from "./view.ts";
import type { BoardView, Intent } from "./view.ts";

export type Actor = { kind: "tab"; session: string } | { kind: "agent" } | { kind: "host" };

function actorKey(by: Actor): string {
  return by.kind === "tab" ? `tab:${by.session}` : by.kind;
}


export interface Asker {
  by: Actor;
  page: PageId;
  view: BoardView;
  sight: Position;
}

export const HOST: Asker = { by: { kind: "host" }, page: FIRST_PAGE_ID, view: BOARD_VIEW, sight: FIRST_SIGHT };

export function openPage(asker: Asker, doc: Pick<BoardDoc, "pages">): PageId {
  return doc.pages.some((page) => page.id === asker.page) ? asker.page : doc.pages[0].id;
}

export interface Committed<T> {
  value: T;
  intent: Intent | null;
}

export interface StoreSnapshot {
  ready: boolean;
  doc: BoardDoc;
  page: PageId;
  viewports: Readonly<Record<PageId, Viewport>>;
  storage: "ok" | "unreadable" | "failing";
}

type Moment = { doc: BoardDoc; view: BoardView; page: PageId };

function entryOf(action: BoardAction, by: Actor): Entry {
  const join = (key: string): Entry => ({ join: `${actorKey(by)}:${key}` });
  switch (action.type) {
    case "board/rename":
      return join("title");
    case "node/move":
      return join("move");
    case "style/patch":
      return join(`style:${action.id}`);
    case "palette/patch":
      return join(`palette:${action.id}`);
    case "sound/rename":
      return join(`sound:${action.id}`);
    case "art/patch":
    case "run/patch":
    case "art/sound":
    case "sound/take":
      return "none";
    case "export/folder":
      return join("export-folder");
    case "page/rename":
      return join(`page-title:${action.id}`);
    case "page/add":
    case "page/remove":
    case "node/page":
    case "art/component":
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

function withLive(node: BoardNode, now: BoardNode | undefined): BoardNode {
  if (now === undefined || now.data === node.data) { return node; }
  if (now.kind !== node.kind) { return { ...now, page: node.page, position: node.position }; }
  if (node.kind === "art" && now.kind === "art") { return { ...node, data: { ...now.data, ...artStructure(node.data) } }; }
  if (node.kind === "sound" && now.kind === "sound") { return { ...node, data: { ...now.data, title: node.data.title, inherited: node.data.inherited } }; }
  return node;
}

/**
 * Undo and redo take back structure and names, never art, a sound's take or a conversation: a node
 * that is still there keeps what it holds now, and one a run turned into a sound stays a sound.
 */
function withLiveArt(doc: BoardDoc, live: BoardDoc): BoardDoc {
  const nodes: Record<NodeId, BoardNode> = {};
  for (const node of Object.values(doc.nodes)) { nodes[node.id] = withLive(node, live.nodes[node.id]); }
  return { ...doc, nodes };
}

type Link = { from: PortRef; input: string };

function broughtIn(node: BoardNode): Link {
  switch (node.kind) {
    case "art":
      return { from: { node: node.id, port: "art" }, input: "uses" };
    case "style":
      return { from: { node: node.id, port: "style" }, input: "style" };
    case "palette":
      return { from: { node: node.id, port: "palette" }, input: "palette" };
    case "sound":
      throw new Error(`sound ${node.id} cannot be brought into a prompt`);
  }
}

type Seed = { data: ArtData; link: Link | null };

function instanceSeed(component: ArtNode, empty: ArtData): Seed {
  const { source, preview, built, colors } = component.data;
  return { data: { ...empty, source, preview, built, colors }, link: { from: { node: component.id, port: "art" }, input: "component" } };
}

function seed(parent: BoardNode | null, title: string): Seed {
  const empty: ArtData = { title, source: "", turn: [], inherited: [], component: false, unseen: false, preview: null, built: null, lastRun: null, versions: [], wrote: null, colors: null };
  if (parent === null) { return { data: empty, link: null }; }
  switch (parent.kind) {
    case "art": {
      if (parent.data.component) { return instanceSeed(parent, empty); }
      const { source, preview, built, unseen, colors } = parent.data;
      return { data: { ...empty, source, preview, built, unseen, colors }, link: { from: { node: parent.id, port: "art" }, input: "base" } };
    }
    case "style":
      return { data: empty, link: broughtIn(parent) };
    case "palette":
      return { data: empty, link: null };
    case "sound":
      throw new Error(`sound ${parent.id} makes sounds, not art`);
  }
}

/** The link a new sound takes from what it was prompted from: a sound is its lineage, a style its look. */
function soundLink(parent: BoardNode | null): Link | null {
  switch (parent?.kind) {
    case "sound":
      return { from: { node: parent.id, port: "sound" }, input: "base" };
    case "style":
      return broughtIn(parent);
    case "art":
    case "palette":
      throw new Error(`${parent.kind} ${parent.id} makes art, not sounds`);
    case undefined:
      return null;
  }
}

function paletteLinks(doc: BoardDoc, arts: ReadonlyArray<NodeId>, palette: Pick<PaletteNode, "id" | "page"> | null): Array<BoardAction> {
  const actions: Array<BoardAction> = [];
  for (const id of new Set(arts)) {
    const art = doc.nodes[id];
    if (art?.kind !== "art") { throw new Error(`node ${id} is not an art node on the board`); }
    if (palette !== null && art.page !== palette.page) { throw new Error(`art ${id} is on page ${art.page} and palette ${palette.id} on page ${palette.page}: a palette links only art of its own page`); }
    const has = doc.edges.find((e) => e.to.node === id && e.to.port === "palette");
    if ((has?.from.node ?? null) === (palette?.id ?? null)) { continue; }
    if (has) { actions.push({ type: "edge/remove", id: has.id }); }
    if (palette !== null) { actions.push({ type: "edge/add", edge: { id: newEdgeId(), from: { node: palette.id, port: "palette" }, to: { node: id, port: "palette" } } }); }
  }
  return actions;
}

const SAVE_DELAY_MS = 300;

type Saved = { kind: "loading" } | { kind: "unreadable" } | { kind: "saved"; state: BoardState };

export class BoardStore {
  private snapshot: StoreSnapshot = { ready: false, doc: EMPTY_BOARD, page: FIRST_PAGE_ID, viewports: {}, storage: "ok" };
  private listeners = new Set<() => void>();
  private saved: Saved = { kind: "loading" };
  private saveTimer?: ReturnType<typeof setTimeout>;
  private writing: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly history = new History<Moment>();
  private readonly storage: BoardStorage;

  constructor(storage: BoardStorage) {
    this.storage = storage;
    storage.load().then(
      (stored) => {
        const state: BoardState = stored ? boardState(stored) : { doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID };
        this.saved = { kind: "saved", state };
        this.set({ ready: true, ...state });
      },
      (error: unknown) => {
        // oxlint-disable-next-line no-console -- the UI shows that the board is not saved; the console keeps the cause
        console.error("[board] the saved board could not be read; changes will not be saved", error);
        this.saved = { kind: "unreadable" };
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

  undo(asker: Asker): Intent | null {
    return this.restore(this.history.undo(this.moment(asker)), asker);
  }

  redo(asker: Asker): Intent | null {
    return this.restore(this.history.redo(this.moment(asker)), asker);
  }

  seal(): void {
    this.history.seal();
  }

  keepPage(page: PageId): void {
    if (page === this.snapshot.page || !findPage(this.snapshot.doc, page)) { return; }
    this.set({ page });
    this.scheduleSave();
  }

  setViewport(page: PageId, viewport: Viewport): void {
    const was = this.snapshot.viewports[page];
    if ((was && was.x === viewport.x && was.y === viewport.y && was.zoom === viewport.zoom) || !findPage(this.snapshot.doc, page)) { return; }
    this.set({ viewports: { ...this.snapshot.viewports, [page]: viewport } });
    this.scheduleSave();
  }

  addArt(seed: { title: string; source: string }, asker: Asker, id: NodeId = newNodeId()): Committed<NodeId> {
    const { doc } = this.snapshot;
    const page = addingTo(doc, asker.page);
    const data: ArtData = { ...seed, turn: [], inherited: [], component: false, unseen: seed.source !== "", preview: null, built: null, lastRun: null, versions: [], wrote: null, colors: null };
    this.commit([{ type: "node/add", node: { id, kind: "art", page, position: placeInSight(onPage(doc, page), asker.sight, 1, "art")[0], data } }], "step", asker);
    return { value: id, intent: { kind: "made", ids: [id], from: null, nodeKind: "art" } };
  }

  addStyle(asker: Asker, id: NodeId = newNodeId(), page: PageId = asker.page): Committed<NodeId> {
    const on = addingTo(this.snapshot.doc, page);
    const node: BoardNode = { id, kind: "style", page: on, position: placeInSight(onPage(this.snapshot.doc, on), asker.sight, 1, "style")[0], data: { title: DEFAULT_STYLE_TITLE, text: "" } };
    this.commit([{ type: "node/add", node }], "step", asker);
    return { value: id, intent: { kind: "made", ids: [id], from: null, nodeKind: "style" } };
  }

  addSound(asker: Asker, seed: { id?: NodeId; page?: PageId; title?: string; take?: SoundTake } = {}): Committed<NodeId> {
    const { doc } = this.snapshot;
    const { id = newNodeId(), title = DEFAULT_SOUND_TITLE, take = null } = seed;
    const on = addingTo(doc, seed.page ?? asker.page);
    const node: SoundNode = { id, kind: "sound", page: on, position: placeInSight(onPage(doc, on), asker.sight, 1, "sound")[0], data: { ...blankSound(title), take } };
    this.commit([{ type: "node/add", node }], "step", asker);
    return { value: id, intent: { kind: "made", ids: [id], from: null, nodeKind: "sound" } };
  }

  /** Stores a rendered take: in the sound node `id`, or in a new sound node when there is no `id`. */
  writeSound(asker: Asker, { id, page, title, take }: { id?: NodeId; page?: PageId; title?: string; take: SoundTake }): Committed<NodeId> {
    if (id === undefined) { return this.addSound(asker, { page, title, take }); }
    const node = this.snapshot.doc.nodes[id];
    if (node?.kind !== "sound") { throw new Error(node === undefined ? `node ${id} is not on the board` : `node ${id} is a ${node.kind} node, not a sound`); }
    this.commit([{ type: "sound/take", id, take }, ...(title === undefined ? [] : [{ type: "sound/rename" as const, id, title }])], "step", asker);
    return { value: id, intent: { kind: "shown", ids: [id] } };
  }

  addPalette(asker: Asker, seed: { id?: NodeId; page?: PageId; title?: string; colors?: PaletteColors; link?: ReadonlyArray<NodeId> } = {}): Committed<NodeId> {
    const { doc } = this.snapshot;
    const { id = newNodeId(), title = DEFAULT_PALETTE_TITLE, colors = NO_COLORS, link = [] } = seed;
    const on = addingTo(doc, seed.page ?? asker.page);
    const room = onPage(doc, on);
    const position = placeLeftOf(room, link, "palette") ?? placeInSight(room, asker.sight, 1, "palette")[0];
    const node: PaletteNode = { id, kind: "palette", page: on, position, data: { title, colors } };
    this.commit([{ type: "node/add", node }, ...paletteLinks(doc, link, node)], "step", asker);
    return { value: id, intent: { kind: "made", ids: [id], from: null, nodeKind: "palette" } };
  }

  linkPalette(arts: ReadonlyArray<NodeId>, palette: NodeId | null, asker: Asker): void {
    const { doc } = this.snapshot;
    const target = palette === null ? null : doc.nodes[palette];
    if (target === undefined || (target !== null && target.kind !== "palette")) { throw new Error(`node ${palette} is not a palette on the board`); }
    this.commit(paletteLinks(doc, arts, target), "step", asker);
  }

  branch(from: NodeId | null, title: string, ids: ReadonlyArray<NodeId>, attached: ReadonlyArray<NodeId>, asker: Asker, page?: PageId, made: PromptKind = "art"): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    if (ids.length === 0) { throw new Error("a prompt makes at least one node"); }
    if (from !== null && !doc.nodes[from]) { throw new Error(`node ${from} is not on the board`); }
    if (made === "sound") { return this.branchSound(from, title, ids, attached, asker, page); }
    const parent = from === null ? null : doc.nodes[from];
    const on = addingTo(doc, promptPage({ doc, page: asker.page }, from, page));
    const room = onPage(doc, on);
    const palette = promptPalette(doc, from, attached, on);
    const start = seed(parent, title);
    const { link } = start;
    const data = palette !== null && startsFromPalette(start.data.source, palette) ? { ...start.data, source: paletteCode(palette.data.colors) } : start.data;
    const links = [
      ...(link ? [link] : []),
      ...promptAttachments(doc, from, attached, on).filter((node) => node.kind !== "palette").map(broughtIn),
      ...(palette ? [broughtIn(palette)] : []),
    ];
    const positions = parent === null ? placeInSight(room, asker.sight, ids.length, "art") : placeChildren(room, parent.id, ids.length, "art");
    const adds = positions.map((position, i): BoardAction => ({
      type: "node/add",
      node: { id: ids[i], kind: "art", page: on, position, data },
      edges: links.map((l) => ({ id: newEdgeId(), from: l.from, to: { node: ids[i], port: l.input } })),
    }));
    this.commit(adds, "step", asker);
    return { value: [...ids], intent: { kind: "made", ids, from, nodeKind: "art" } };
  }

  /**
   * New sound nodes for a prompt: linked to the sound they come from, or to a style. A blank sound
   * `from` is filled in place by `ids[0]`, which is `from`; the others go beside it with no lineage,
   * and take the style it is wired to.
   */
  private branchSound(from: NodeId | null, title: string, ids: ReadonlyArray<NodeId>, attached: ReadonlyArray<NodeId>, asker: Asker, page?: PageId): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    const parent = from === null ? null : doc.nodes[from];
    const filled = parent !== null && isBlankSound(parent) && ids[0] === parent.id ? parent : null;
    const on = addingTo(doc, promptPage({ doc, page: asker.page }, from, page));
    const wired = filled === null ? [] : doc.edges.filter((e) => e.to.node === filled.id && e.to.port === "style").map((e): Link => ({ from: e.from, input: "style" }));
    const links = [
      ...(filled === null ? [soundLink(parent)].flatMap((l) => l ?? []) : wired),
      ...promptAttachments(doc, from, attached, on).filter((node) => node.kind === "style" && !wired.some((l) => l.from.node === node.id)).map(broughtIn),
    ];
    const fresh = filled === null ? ids : ids.slice(1);
    const room = onPage(doc, on);
    const positions = parent === null ? placeInSight(room, asker.sight, fresh.length, "sound") : placeChildren(room, parent.id, fresh.length, "sound");
    const adds = fresh.map((id, i): BoardAction => ({
      type: "node/add",
      node: { id, kind: "sound", page: on, position: positions[i], data: blankSound(title) },
      edges: links.map((l) => ({ id: newEdgeId(), from: l.from, to: { node: id, port: l.input } })),
    }));
    const named = filled !== null && filled.data.title === DEFAULT_SOUND_TITLE ? [{ type: "sound/rename" as const, id: filled.id, title }] : [];
    this.commit([...named, ...adds], "step", asker);
    return { value: [...ids], intent: { kind: "made", ids, from: filled === null ? from : null, nodeKind: "sound" } };
  }

  duplicate(ids: ReadonlyArray<NodeId>, asker: Asker, copies?: ReadonlyArray<NodeId>): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    const originals = [...new Set(ids)];
    const clip = clipOf(doc, originals);
    const placed = new Map([...Map.groupBy(clip.nodes, (n) => n.page)].flatMap(([page, nodes]) => {
      const at = placeCopies(onPage(doc, page), nodes.map((n) => n.id));
      return nodes.map((n, i) => [n.id, at[i]] as const);
    }));
    return this.addCopies(clip, clip.nodes.map((n) => placed.get(n.id) ?? n.position), originals, copies, asker);
  }

  paste(clip: Clip, asker: Asker, copies?: ReadonlyArray<NodeId>): Committed<Array<NodeId>> {
    const { doc } = this.snapshot;
    const page = addingTo(doc, asker.page);
    const here = { ...clip, nodes: clip.nodes.map((node) => ({ ...node, page })) };
    return this.addCopies(here, placeShapeInSight(onPage(doc, page), asker.sight, clip.nodes), clip.nodes.map((n) => n.id), copies, asker);
  }

  addPage(asker: Asker, title?: string, id: PageId = newPageId()): Committed<PageId> {
    this.commit([{ type: "page/add", page: { id, title: title ?? nextPageTitle(this.snapshot.doc.pages) } }], "step", asker);
    return { value: id, intent: { kind: "paged", page: id } };
  }

  removePage(id: PageId, asker: Asker): void {
    const { doc } = this.snapshot;
    if (!findPage(doc, id)) { return; }
    if (doc.pages.length === 1) { throw new Error("the only page cannot be removed"); }
    this.commit([{ type: "page/remove", id }], "step", asker);
  }

  moveToPage(ids: ReadonlyArray<NodeId>, to: PageId | null, asker: Asker, fresh: PageId = newPageId()): { page: PageId; moved: Array<NodeId> } {
    const { doc } = this.snapshot;
    const page = to ?? fresh;
    const made = to === null ? { id: page, title: nextPageTitle(doc.pages) } : null;
    const moving = new Set(ids.filter((id) => doc.nodes[id] !== undefined && doc.nodes[id].page !== page));
    const moved = [...moving];
    const staying: Record<NodeId, BoardNode> = {};
    for (const node of Object.values(doc.nodes)) { if (node.page === page && !moving.has(node.id)) { staying[node.id] = node; } }
    const positions = placeShape({ ...doc, nodes: staying }, moved.map((id) => doc.nodes[id]));
    this.commit([
      ...(made ? [{ type: "page/add" as const, page: made }] : []),
      { type: "node/page", page, nodes: moved.map((id, i) => ({ id, position: positions[i] })) },
    ], "step", asker);
    return { page, moved };
  }

  remove(ids: ReadonlyArray<NodeId>, asker: Asker): void {
    this.commit(ids.map((id): BoardAction => ({ type: "node/remove", id })), "step", asker);
  }

  changeSlots(actions: ReadonlyArray<SlotAction>, asker: Asker): void {
    this.commit(actions, "step", asker);
  }

  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset?: string }>, asker: Asker): void {
    this.changeSlots(fills.map((fill): SlotAction => ({ type: "slot/fill", ...fill })), asker);
  }

  tidy(ids: ReadonlyArray<NodeId>, asker: Asker): Committed<undefined> {
    const moves = [...tidied(onPage(this.snapshot.doc, this.open(asker)), ids)].map(([id, position]): BoardAction => ({ type: "node/move", id, position }));
    this.commit(moves, "step", asker);
    return { value: undefined, intent: { kind: "shown", ids } };
  }

  flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.writing = this.writing.then(async () => {
      if (this.closed || this.saved.kind !== "saved") { return; }
      const { doc, viewports, page } = this.snapshot;
      const next: BoardState = { doc, viewports, page };
      const writes = diffBoards(this.saved.state, next);
      if (!writes) { return; }
      try {
        await this.storage.write(writes);
        this.saved = { kind: "saved", state: next };
        if (this.snapshot.storage !== "ok") { this.set({ storage: "ok" }); }
      } catch (error) {
        // oxlint-disable-next-line no-console -- the UI shows that saving fails; the console keeps the cause
        console.error("[board] saving the board failed", error);
        if (this.snapshot.storage !== "failing") { this.set({ storage: "failing" }); }
      }
    });
    return this.writing;
  }

  close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    return this.writing;
  }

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

  private commit(actions: ReadonlyArray<BoardAction>, entry: Entry, asker: Asker): void {
    const before = this.snapshot;
    if (!before.ready) { throw new Error("the board is still loading"); }
    const doc = actions.reduce((next, action) => reduce(next, action), before.doc);
    if (doc === before.doc) { return; }
    this.history.record(this.moment(asker), entry);
    this.set({ doc, page: pageLeft(before.page, doc, before.doc.pages) });
    this.scheduleSave();
  }

  private restore(moment: Moment | null, asker: Asker): Intent | null {
    if (moment === null) { return null; }
    const live = this.snapshot.doc;
    const doc = settleSlots(withLiveArt(moment.doc, live), live);
    this.set({ doc, page: pageLeft(this.snapshot.page, doc, live.pages) });
    this.scheduleSave();
    return { kind: "restored", then: moment.view, page: pageToShow(live, doc, openPage(asker, live), moment.page) };
  }

  private open(asker: Asker): PageId {
    return openPage(asker, this.snapshot.doc);
  }

  private moment(asker: Asker): Moment {
    return { doc: this.snapshot.doc, view: asker.view, page: this.open(asker) };
  }

  private scheduleSave(): void {
    if (!this.closed && this.saved.kind === "saved" && this.saveTimer === undefined) { this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS); }
  }

  private set(change: Partial<StoreSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) { listener(); }
  }
}
