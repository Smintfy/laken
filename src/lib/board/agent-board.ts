// The host's board as an outside agent uses it: its store and runs, with what the agent looks at
// kept on top. Each change the agent asks for says what it made, and the agent's view follows it by
// the rules of view.ts, as a tab's view follows the user's changes.
import type { Board } from "./board.ts";
import type { Clip } from "./clip.ts";
import { newNodeId } from "./doc.ts";
import type { NodeId, Position, SlotName, Viewport } from "./doc.ts";
import type { BoardAction, SlotAction } from "./reduce.ts";
import type { Prompt, Run, Runs } from "./runs.ts";
import { FIRST_SIGHT } from "./store.ts";
import type { Actor, Asker, BoardStore, Committed, StoreSnapshot } from "./store.ts";
import type { Studios } from "./studios.ts";
import { BOARD_VIEW, sameView, surviving, viewAfter } from "./view.ts";
import type { BoardView, Intent } from "./view.ts";

export interface BoardSnapshot extends StoreSnapshot {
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
  private view: BoardView = BOARD_VIEW;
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
    this.snapshot = { ...store.getSnapshot(), view: this.view, sight: this.sight };
    store.subscribe(() => { if (!this.changing) { this.publish(); } });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): BoardSnapshot => this.snapshot;

  /** This asker, as the store needs it to ask for a change. */
  asker(): Asker {
    return { by: this.actor, view: this.view, sight: this.sight };
  }

  /** Looks where `look` does: the user's tab, which an agent's view starts from. */
  adopt(look: { view: BoardView; sight: Position }): void {
    this.view = look.view;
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
      this.view = viewAfter(this.view, intent, doc);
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

  /** Selects `ids` on the board: those on it, each once. */
  select(ids: ReadonlyArray<NodeId>): void {
    const { nodes } = this.store.getSnapshot().doc;
    this.setView({ mode: "board", selected: [...new Set(ids)].filter((id) => nodes[id] !== undefined) });
  }

  /**
   * Selects `ids`, those on the board, and brings them all into sight, even when they are selected
   * already: the board shows the user what someone points them at.
   */
  show(ids: ReadonlyArray<NodeId>): void {
    const intent: Intent = { kind: "shown", ids };
    this.view = viewAfter(this.view, intent, this.store.getSnapshot().doc);
    this.tell?.(intent);
    this.publish();
  }

  focus(id: NodeId): void {
    const intent: Intent = { kind: "opened", node: id };
    this.setView(viewAfter(this.view, intent, this.store.getSnapshot().doc));
    this.tell?.(intent);
  }

  /** Back to the board, with the node that was open selected. */
  unfocus(): void {
    if (this.view.mode === "focus") { this.setView({ mode: "board", selected: [this.view.node] }); }
  }

  setViewport(viewport: Viewport): void {
    this.store.setViewport(viewport);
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

  /** A new style made by hand, with no instructions yet. It becomes the selected node. */
  addStyle(): NodeId {
    return this.made(this.follow(() => this.store.addStyle(this.asker())));
  }

  /** `count` nodes made from `from` as a prompt makes them, with no run: what an outside agent draws by hand. */
  branch(from: NodeId | null, title: string, count: number, attached: ReadonlyArray<NodeId> = []): Array<NodeId> {
    return this.made(this.follow(() => this.store.branch(from, title, Array.from({ length: count }, newNodeId), attached, this.asker())));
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
    if (sameView(view, this.view)) { return; }
    this.view = view;
    this.publish();
  }

  private publish(): void {
    const stored = this.store.getSnapshot();
    this.view = surviving(this.view, stored.doc);
    const { view, sight } = this.snapshot;
    if (stored.doc === this.snapshot.doc && stored.ready === this.snapshot.ready && stored.storage === this.snapshot.storage && stored.viewport === this.snapshot.viewport && view === this.view && sight === this.sight) { return; }
    this.snapshot = { ...stored, view: this.view, sight: this.sight };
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
