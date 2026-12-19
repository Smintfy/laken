import type { Board } from "./board.ts";
import type { Clip } from "./clip.ts";
import type { ColorCounts } from "./color-counts.ts";
import { FIRST_PAGE_ID, newNodeId } from "./doc.ts";
import type { NodeId, PageId, Position, SlotName, SoundTake, Viewport } from "./doc.ts";
import { findPage } from "./pages.ts";
import type { PaletteColors } from "./palette.ts";
import type { PromptKind } from "./prompt-kind.ts";
import type { BoardAction, SlotAction } from "./reduce.ts";
import type { Prompt, Retry, Run, Runs } from "./runs.ts";
import type { Actor, Asker, BoardStore, Committed, StoreSnapshot } from "./store.ts";
import type { Studios } from "./studios.ts";
import { BOARD_VIEW, FIRST_SIGHT, lookAfter, sameView, surviving } from "./view.ts";
import type { BoardView, Intent, Look } from "./view.ts";

export interface BoardSnapshot extends StoreSnapshot {
  page: PageId;
  view: BoardView;
  sight: Position;
}

const AGENT: Actor = { kind: "agent" };

export class AgentStore {
  private look: Look = { page: FIRST_PAGE_ID, view: BOARD_VIEW };
  private started = false;
  private sight: Position = FIRST_SIGHT;
  private snapshot: BoardSnapshot;
  private listeners = new Set<() => void>();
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

  asker(): Asker {
    return { by: this.actor, ...this.look, sight: this.sight };
  }

  adopt(look: Look & { sight: Position }): void {
    this.started = true;
    this.look = { page: look.page, view: look.view };
    this.sight = look.sight;
    this.publish();
  }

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

  undo(): void {
    this.follow(() => this.store.undo(this.asker()));
  }

  redo(): void {
    this.follow(() => this.store.redo(this.asker()));
  }

  seal(): void {
    this.store.seal();
  }

  select(ids: ReadonlyArray<NodeId>): void {
    const { nodes } = this.store.getSnapshot().doc;
    this.setView({ mode: "board", selected: [...new Set(ids)].filter((id) => nodes[id]?.page === this.look.page) });
  }

  show(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    const intent: Intent = { kind: "shown", ids };
    this.lookAt(lookAfter(this.look, intent, this.store.getSnapshot().doc));
    this.tell?.(intent);
    this.publish();
    return this.look.view.mode === "board" ? [...this.look.view.selected] : [];
  }

  focus(id: NodeId): void {
    const intent: Intent = { kind: "opened", node: id };
    const next = lookAfter(this.look, intent, this.store.getSnapshot().doc);
    if (next !== this.look) {
      this.lookAt(next);
      this.publish();
    }
    this.tell?.(intent);
  }

  unfocus(): void {
    const { view } = this.look;
    if (view.mode === "focus") { this.setView({ mode: "board", selected: [view.node] }); }
  }

  switchPage(id: PageId): void {
    if (!findPage(this.store.getSnapshot().doc, id)) { throw new Error(`page ${id} is not on the board`); }
    if (id === this.look.page) { return; }
    this.lookAt({ page: id, view: BOARD_VIEW });
    this.publish();
  }

  addPage(title?: string): PageId {
    return this.made(this.follow(() => this.store.addPage(this.asker(), title)));
  }

  removePage(id: PageId): void {
    this.follow(() => this.store.removePage(id, this.asker()));
  }

  moveToPage(ids: ReadonlyArray<NodeId>, to: PageId | null): { page: PageId; moved: Array<NodeId> } {
    let moved: { page: PageId; moved: Array<NodeId> } | undefined;
    this.follow(() => { moved = this.store.moveToPage(ids, to, this.asker()); });
    return this.made(moved);
  }

  setComponent(id: NodeId, component: boolean): void {
    this.dispatch({ type: "art/component", id, component });
  }

  setViewport(page: PageId, viewport: Viewport): void {
    this.store.setViewport(page, viewport);
  }

  setSight(at: Position): void {
    if (at.x === this.sight.x && at.y === this.sight.y) { return; }
    this.sight = at;
    this.publish();
  }

  addArt(seed: { title: string; source: string }): NodeId {
    return this.made(this.follow(() => this.store.addArt(seed, this.asker())));
  }

  addStyle(page?: PageId): NodeId {
    return this.made(this.follow(() => this.store.addStyle(this.asker(), undefined, page)));
  }

  addSound(seed: { page?: PageId; title?: string } = {}): NodeId {
    return this.made(this.follow(() => this.store.addSound(this.asker(), seed)));
  }

  writeSound(write: { id?: NodeId; page?: PageId; title?: string; take: SoundTake }): NodeId {
    return this.made(this.follow(() => this.store.writeSound(this.asker(), write)));
  }

  addPalette(seed: { page?: PageId; title?: string; colors?: PaletteColors; link?: ReadonlyArray<NodeId> } = {}): NodeId {
    return this.made(this.follow(() => this.store.addPalette(this.asker(), seed)));
  }

  linkPalette(arts: ReadonlyArray<NodeId>, palette: NodeId | null): void {
    this.follow(() => this.store.linkPalette(arts, palette, this.asker()));
  }

  branch(from: NodeId | null, title: string, count: number, attached: ReadonlyArray<NodeId> = [], page?: PageId, made: PromptKind = "art"): Array<NodeId> {
    return this.made(this.follow(() => this.store.branch(from, title, Array.from({ length: count }, newNodeId), attached, this.asker(), page, made)));
  }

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

  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset?: string }>): void {
    this.follow(() => this.store.fillSlots(fills, this.asker()));
  }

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

  retry(id: NodeId, retry: Retry = {}): void {
    this.runs.retry(id, retry);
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
  colorCounts: Pick<ColorCounts, "settled" | "of">;
  client: Board["client"];
  sounds: Board["sounds"];
}

export function agentBoard(board: Board): AgentBoard {
  const store = new AgentStore(board.store);
  return { store, runs: new AgentRuns(board.runs, store), studios: board.studios, colorCounts: board.colorCounts, client: board.client, sounds: board.sounds };
}
