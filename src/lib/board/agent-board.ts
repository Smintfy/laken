// The host's board as an outside agent uses it: its store and runs, with what the agent looks at
// kept on top. Each change the agent asks for says what it made, and the agent's view follows it by
// the rules of view.ts, as a tab's view follows the user's changes.
import type { Board } from "./board.ts";
import type { Clip } from "./clip.ts";
import { FIRST_PAGE_ID, newNodeId } from "./doc.ts";
import type { NodeId, PageId, Position, SlotName, Viewport } from "./doc.ts";
import { findPage } from "./pages.ts";
import type { BoardAction, SlotAction } from "./reduce.ts";
import type { Prompt, Run, Runs } from "./runs.ts";
import type { Actor, Asker, BoardStore, Committed, StoreSnapshot } from "./store.ts";
import type { Studios } from "./studios.ts";
import { BOARD_VIEW, FIRST_SIGHT, lookAfter, sameView, surviving } from "./view.ts";
import type { BoardView, Intent, Look } from "./view.ts";

export interface BoardSnapshot extends StoreSnapshot {
  /** The page this asker has open: the board shows only its nodes, and only they are selected. */
  page: PageId;
  view: BoardView;
  /** The board point in the middle of what the user can see of the board, clear of what covers it. New roots go there. Not saved. */
  sight: Position;
}

const AGENT: Actor = { kind: "agent" };

/**
 * The store as one asker sees it, an outside agent unless `actor` says otherwise. `tell` hears each
 * move of this view that others should follow: what its changes made, and what it shows.
 */
export class AgentStore {
  /** The page starts as the one the store kept, once it has read the board. */
  private look: Look = { page: FIRST_PAGE_ID, view: BOARD_VIEW };
  private started = false;
  private sight: Position = FIRST_SIGHT;
  private snapshot: BoardSnapshot;
  private listeners = new Set<() => void>();
  /** A change of this asker's is under way: the store's notice of it waits until the view has followed. */
  private changing = false;
  private readonly store: BoardStore;
  private readonly actor: Actor;
  private readonly tell?: (intent: Intent) => void;

  constructor(store: BoardStore, actor: Actor = AGENT, tell?: (intent: Intent) => void) {
    this.store = store;
    this.actor = actor;
    this.tell = tell;
    this.snapshot = { ...store.getSnapshot(), ...this.look, sight: this.sight };
    this.publish();
    store.subscribe(() => { if (!this.changing) { this.publish(); } });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): BoardSnapshot => this.snapshot;

  /** This asker, as the store needs it to ask for a change. */
  asker(): Asker {
    return { by: this.actor, ...this.look, sight: this.sight };
  }

  /** Looks where `look` does: the user's tab, which an agent's view starts from. */
  adopt(look: Look & { sight: Position }): void {
    this.started = true;
    this.look = { page: look.page, view: look.view };
    this.sight = look.sight;
    this.publish();
  }

  /** Runs `change`, then moves the view as it asks when it changed the board, and tells listeners once. */
  follow<T>(change: () => Committed<T> | Intent | null | void): T | undefined {
    const before = this.store.getSnapshot().doc;
    this.changing = true;
    let made: Committed<T> | Intent | null | void;
    try {
      made = change();
    } finally {
      this.changing = false;
    }
    const intent = made && "kind" in made ? made : made?.intent;
    const { doc } = this.store.getSnapshot();
    if (intent && doc !== before) {
      this.lookAt(lookAfter(this.look, intent, doc));
      this.tell?.(intent);
    }
    this.publish();
    return made && "value" in made ? made.value : undefined;
  }

  dispatch(action: BoardAction): void {
    this.follow(() => this.store.dispatch(action, this.asker()));
  }

  /** Takes back the last change to the board. Art stays as it is now. */
  undo(): void {
    this.follow(() => this.store.undo(this.asker()));
  }

  /** Makes again the change undo took back last. Art stays as it is now. */
  redo(): void {
    this.follow(() => this.store.redo(this.asker()));
  }

  /** Ends a gesture, such as a drag or typing in a field: the next one is a step of its own. */
  seal(): void {
    this.store.seal();
  }

  /** Selects `ids` on the board: those on the open page, each once. */
  select(ids: ReadonlyArray<NodeId>): void {
    const { nodes } = this.store.getSnapshot().doc;
    this.setView({ mode: "board", selected: [...new Set(ids)].filter((id) => nodes[id]?.page === this.look.page) });
  }

  /**
   * Opens the page of the first of `ids` on the board, selects those of them on it, and brings them
   * all into sight, even when they are selected already: the board shows the user what someone
   * points them at. Gives the nodes shown.
   */
  show(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    const intent: Intent = { kind: "shown", ids };
    this.lookAt(lookAfter(this.look, intent, this.store.getSnapshot().doc));
    this.tell?.(intent);
    this.publish();
    return this.look.view.mode === "board" ? [...this.look.view.selected] : [];
  }

  /** Opens art node `id` in its studio, on its page. */
  focus(id: NodeId): void {
    const intent: Intent = { kind: "opened", node: id };
    const next = lookAfter(this.look, intent, this.store.getSnapshot().doc);
    if (next !== this.look) {
      this.lookAt(next);
      this.publish();
    }
    this.tell?.(intent);
  }

  /** Back to the board, with the node that was open selected. */
  unfocus(): void {
    const { view } = this.look;
    if (view.mode === "focus") { this.setView({ mode: "board", selected: [view.node] }); }
  }

  /** Opens page `id`, with nothing selected. No step of the history, but kept for the next viewer. */
  switchPage(id: PageId): void {
    if (!findPage(this.store.getSnapshot().doc, id)) { throw new Error(`page ${id} is not on the board`); }
    if (id === this.look.page) { return; }
    this.lookAt({ page: id, view: BOARD_VIEW });
    this.publish();
  }

  /** A new page after the others, titled `title` or else "Page N". It opens, with nothing selected. */
  addPage(title?: string): PageId {
    return this.made(this.follow(() => this.store.addPage(this.asker(), title)));
  }

  /** Removes page `id` and the nodes on it. When it is open, the page right of it opens, or the one left of it when it is the last. */
  removePage(id: PageId): void {
    this.follow(() => this.store.removePage(id, this.asker()));
  }

  /** Moves the nodes to page `to`, or to a new page when it is null. The open page stays open, and what is selected or open there stays unless it moved. */
  moveToPage(ids: ReadonlyArray<NodeId>, to: PageId | null): { page: PageId; moved: Array<NodeId> } {
    let moved: { page: PageId; moved: Array<NodeId> } | undefined;
    this.follow(() => { moved = this.store.moveToPage(ids, to, this.asker()); });
    return this.made(moved);
  }

  /** Marks art node `id` as a component, or takes the mark away, as one step. */
  setComponent(id: NodeId, component: boolean): void {
    this.dispatch({ type: "art/component", id, component });
  }

  /** Where `page` was last looked at. */
  setViewport(page: PageId, viewport: Viewport): void {
    this.store.setViewport(page, viewport);
  }

  setSight(at: Position): void {
    if (at.x === this.sight.x && at.y === this.sight.y) { return; }
    this.sight = at;
    this.publish();
  }

  /** A new root made by hand. It becomes the active node. */
  addArt(seed: { title: string; source: string }): NodeId {
    return this.made(this.follow(() => this.store.addArt(seed, this.asker())));
  }

  /** A new style made by hand, with no instructions yet, on `page`: the open page unless another is named, which opens. It becomes the selected node. */
  addStyle(page?: PageId): NodeId {
    return this.made(this.follow(() => this.store.addStyle(this.asker(), undefined, page)));
  }

  /** `count` nodes made from `from` as a prompt makes them, with no run: what an outside agent draws by hand. Their page opens. */
  branch(from: NodeId | null, title: string, count: number, attached: ReadonlyArray<NodeId> = [], page?: PageId): Array<NodeId> {
    return this.made(this.follow(() => this.store.branch(from, title, Array.from({ length: count }, newNodeId), attached, this.asker(), page)));
  }

  /** Copies of the nodes, shown selected, several brought into sight. */
  duplicate(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    return this.made(this.follow(() => this.store.duplicate(ids, this.asker())));
  }

  paste(clip: Clip): Array<NodeId> {
    return this.made(this.follow(() => this.store.paste(clip, this.asker())));
  }

  remove(ids: ReadonlyArray<NodeId>): void {
    this.follow(() => this.store.remove(ids, this.asker()));
  }

  changeSlots(actions: ReadonlyArray<SlotAction>): void {
    this.follow(() => this.store.changeSlots(actions, this.asker()));
  }

  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset: string }>): void {
    this.follow(() => this.store.fillSlots(fills, this.asker()));
  }

  /** Tidies the nodes up, keeps them selected, and brings them all into sight. */
  tidy(ids: ReadonlyArray<NodeId>): void {
    this.follow(() => this.store.tidy(ids, this.asker()));
  }

  flush(): Promise<void> {
    return this.store.flush();
  }

  close(): Promise<void> {
    return this.store.close();
  }

  private made<T>(value: T | undefined): T {
    if (value === undefined) { throw new Error("the change gave nothing back"); }
    return value;
  }

  private setView(view: BoardView): void {
    if (sameView(view, this.look.view)) { return; }
    this.look = { ...this.look, view };
    this.publish();
  }

  /** Looks at `look`. A page it opens is kept for the next viewer, as a tab's is, also when no tab is open. */
  private lookAt(look: Look): void {
    const opened = look.page !== this.look.page;
    this.look = look;
    if (opened) { this.store.keepPage(look.page); }
  }

  private publish(): void {
    const stored = this.store.getSnapshot();
    if (!this.started && stored.ready) {
      this.started = true;
      this.look = { ...this.look, page: stored.page };
    }
    const was = this.snapshot;
    this.look = surviving(this.look, stored.doc, was.doc.pages);
    const { page, view } = this.look;
    if (stored.doc === was.doc && stored.ready === was.ready && stored.storage === was.storage && stored.viewports === was.viewports && page === was.page && view === was.view && this.sight === was.sight) { return; }
    this.snapshot = { ...stored, page, view, sight: this.sight };
    for (const listener of this.listeners) { listener(); }
  }
}

/** The board's runs, with a prompt's new nodes followed by this asker's view. */
export class AgentRuns {
  private readonly runs: Runs;
  private readonly store: AgentStore;

  constructor(runs: Runs, store: AgentStore) {
    this.runs = runs;
    this.store = store;
  }

  subscribe = (listener: () => void): (() => void) => this.runs.subscribe(listener);

  getSnapshot = (): ReadonlyMap<NodeId, Run> => this.runs.getSnapshot();

  prompt(from: NodeId | null, prompt: Prompt): Array<NodeId> {
    return this.store.follow(() => this.runs.prompt(from, prompt, this.store.asker())) ?? [];
  }

  stop(id: NodeId): void {
    this.runs.stop(id);
  }

  dismiss(id: NodeId): void {
    this.runs.dismiss(id);
  }
}

export interface AgentBoard {
  store: AgentStore;
  runs: AgentRuns;
  studios: Studios;
  client: Board["client"];
}

export function agentBoard(board: Board): AgentBoard {
  const store = new AgentStore(board.store);
  return { store, runs: new AgentRuns(board.runs, store), studios: board.studios, client: board.client };
}
