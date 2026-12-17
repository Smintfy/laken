// A tab's live view of a project the host holds. The tab shows the host's board with its own field
// writes on top until the host has them, sends its ops one batch at a time, and follows what its
// commands made once its board has caught up with them. It never changes the board itself: the
// host's deltas are the only way its copy changes.
import { z } from "zod";
import { decodeClip, decodeKept, encodeKept } from "../board/clip.ts";
import { applyDelta } from "../board/delta.ts";
import type { ViewDoc } from "../board/delta.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, newNodeId, newPageId, toNodeId } from "../board/doc.ts";
import type { NodeId, PageId, Position, SlotName, Viewport } from "../board/doc.ts";
import type { ProjectId } from "../board/projects.ts";
import type { BoardAction, SlotAction } from "../board/reduce.ts";
import type { Prompt, RunState } from "../board/runs.ts";
import type { StoreSnapshot } from "../board/store.ts";
import { BOARD_VIEW, FIRST_SIGHT, lookAfter, sameView, surviving } from "../board/view.ts";
import type { BoardView, Intent, Look } from "../board/view.ts";
import { RETRY_MS, events, wait } from "./sse.ts";
import { TurnWatch } from "./turn.ts";
import { WIRE, fieldKey, fromWire } from "./wire.ts";
import type { Ask, AskAnswers, Command, FieldWrite, LiveEvent, Op, OpsAnswer, OpsBody, Presence, RunStates } from "./wire.ts";

/** How the tab reaches the host: `path` is "/stream", "/ops" or "/ask", with its query. */
export type Link = (path: string, init?: RequestInit) => Promise<Response>;

const refusalSchema = z.object({ error: z.string() });

/** The host's answer to `asked`. Throws with the host's reason when it refuses, or when it cannot be reached. */
export async function ask<K extends Ask["kind"]>(link: Link, asked: Extract<Ask, { kind: K }>): Promise<AskAnswers[K]> {
  const response = await link("/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(asked) });
  if (!response.ok) {
    const refused = refusalSchema.safeParse(await response.json().catch(() => null));
    throw new Error(refused.success ? refused.data.error : `Laken answered ${response.status}`);
  }
  return fromWire<AskAnswers[K]>(await response.text());
}

export interface LiveSnapshot {
  /** The host has sent the board. */
  ready: boolean;
  doc: ViewDoc;
  /** The page this tab has open: the board shows only its nodes, and only they are selected. Another tab may show another. */
  page: PageId;
  /** Where this tab left the view of each page, by page. A page without one fits its nodes when it opens. */
  viewports: Readonly<Record<PageId, Viewport>>;
  storage: StoreSnapshot["storage"];
  view: BoardView;
  sight: Position;
  /** The project was removed. */
  gone: boolean;
  /** The host speaks a newer wire than this page, which sends nothing more and must be loaded again. */
  outdated: boolean;
  runs: RunStates;
}

/** Where a tab looked at a project last, as its browser keeps it: the page it had open, and its view of each page. */
export interface KeptLook {
  page: PageId | null;
  viewports: Readonly<Record<PageId, Viewport>>;
}

/** What the stream tells of the projects and the agent, for the list a tab keeps. */
export type ListEvent = Extract<LiveEvent, { type: "projects" | "open" | "agent" }>;

const NOTHING: ViewDoc = { ...EMPTY_BOARD, nodes: {} };

/** `doc` with `write` on it. A write to a node that is gone, or of another kind, changes nothing. */
function written(doc: ViewDoc, write: FieldWrite): ViewDoc {
  switch (write.field) {
    case "board.title": return { ...doc, title: write.value };
    case "board.exportFolder": return { ...doc, exportFolder: write.value };
    case "page.title":
      return { ...doc, pages: doc.pages.map((page) => (page.id === write.page ? { ...page, title: write.value } : page)) };
    default: {
      const node = doc.nodes[write.node];
      if (node === undefined) { return doc; }
      const patched = write.field === "node.position" ? { ...node, position: write.value }
        : write.field === "art.source" && node.kind === "art" ? { ...node, data: { ...node.data, source: write.value } }
        : write.field === "art.component" && node.kind === "art" ? { ...node, data: { ...node.data, component: write.value } }
        : write.field === "style.title" && node.kind === "style" ? { ...node, data: { ...node.data, title: write.value } }
        : write.field === "style.text" && node.kind === "style" ? { ...node, data: { ...node.data, text: write.value } }
        : node;
      return patched === node ? doc : { ...doc, nodes: { ...doc.nodes, [node.id]: patched } };
    }
  }
}

export class LiveStore {
  private readonly link: Link;
  private readonly session: string;
  readonly project: ProjectId;

  /** The board as the host last sent it, at revision `rev`; null until it has. */
  private host: ViewDoc | null = null;
  private rev = 0;
  private epoch: string | null = null;
  /** The next stream asks for the board whole: this tab missed a delta. */
  private resync = false;
  private runStates: RunStates = {};
  private storage: StoreSnapshot["storage"] = "ok";
  private gone = false;
  private outdated = false;
  private readonly heard: (event: ListEvent) => void;

  private seq = 0;
  /** Field writes the tab shows before the host has them, by field. */
  private pending = new Map<string, { seq: number; write: FieldWrite }>();
  /** The board with the pending writes on it, made again only when either changed. */
  private overlay: { host: ViewDoc | null; pending: Map<string, { seq: number; write: FieldWrite }>; doc: ViewDoc } | null = null;
  /** Ops not sent yet, and the batch the host has not answered. */
  private queue: Array<Op> = [];
  private inflight: Array<Op> | null = null;
  /** The host carried out every op up to `seq`, and its board has them from revision `rev` on. */
  private acks: Array<{ seq: number; rev: number }> = [];
  /** What this tab's commands made, to follow once the board has caught up with them, by the seq of the command. */
  private follows: Array<{ rev: number; intent: Intent; seq: number }> = [];
  /** The last seq asked when this tab last opened a page, by its user's hand or as another asker showed it. What it asked up to then moves it to no other page. */
  private opened = 0;
  private failures: Array<string> = [];
  /** Where the tab looks changed since the host last heard: it hears with the next batch, empty if need be. */
  private looked = false;

  private look: Look = { page: FIRST_PAGE_ID, view: BOARD_VIEW };
  /** This tab has a page of its own: one its browser kept, or one it opened. Until then it opens the page the host kept. */
  private paged: boolean;
  private sight: Position = FIRST_SIGHT;
  private viewports: Readonly<Record<PageId, Viewport>>;
  private snapshot: LiveSnapshot;
  private listeners = new Set<() => void>();
  private settledWaiters: Array<() => void> = [];
  private closed = false;
  /** The stream open now, and the turn it was opened for. */
  private stream: { abort: AbortController; turn: TurnWatch | null } | null = null;
  /** A hidden tab holds no stream, so the browser's few connections to Laken stay free for the tabs that show. */
  private visible: boolean;
  /** Wakes the stream that waits for the tab to show. */
  private resume: (() => void) | null = null;
  /** The turn of the node whose history the tab shows, which comes on the tab's stream. */
  private turn: TurnWatch | null = null;
  /** The tab wants another stream than the one open: the next one opens at once. */
  private reopen = false;

  /** `heard` hears each change to the list of projects, and each project an outside agent opens. `kept` is where this browser looked at the project last. */
  constructor(link: Link, session: string, project: ProjectId, { heard = () => undefined, visible = true, kept = { page: null, viewports: {} } }: { heard?: (event: ListEvent) => void; visible?: boolean; kept?: KeptLook } = {}) {
    this.link = link;
    this.session = session;
    this.project = project;
    this.heard = heard;
    this.visible = visible;
    this.paged = kept.page !== null;
    this.look = { page: kept.page ?? FIRST_PAGE_ID, view: BOARD_VIEW };
    this.viewports = kept.viewports;
    this.snapshot = { ready: false, doc: NOTHING, ...this.look, viewports: this.viewports, storage: "ok", sight: FIRST_SIGHT, gone: false, outdated: false, runs: {} };
    void this.listen();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): LiveSnapshot => this.snapshot;

  /** Commands the host refused since the last call, with why. A listener is told when there are some. */
  refusals(): Array<string> {
    return this.failures.splice(0);
  }

  dispatch(action: BoardAction): void {
    switch (action.type) {
      case "board/rename": this.write({ field: "board.title", value: action.title }); break;
      case "export/folder": this.write({ field: "board.exportFolder", value: action.folder }); break;
      case "node/move": this.write({ field: "node.position", node: action.id, value: action.position }); break;
      case "style/patch":
        if (action.patch.title !== undefined) { this.write({ field: "style.title", node: action.id, value: action.patch.title }); }
        if (action.patch.text !== undefined) { this.write({ field: "style.text", node: action.id, value: action.patch.text }); }
        break;
      case "page/rename": this.write({ field: "page.title", page: action.id, value: action.title }); break;
      case "art/component": this.write({ field: "art.component", node: action.id, value: action.component }); break;
      case "slot/add": case "slot/fill": case "slot/clear": case "slot/remove": case "slot/rename":
        this.send({ kind: "slots", actions: [action] });
        break;
      default: throw new Error(`${action.type} is not sent from a tab`);
    }
  }

  /** Sets an art node's source as the code view does. The host's studio builds it. */
  editSource(node: NodeId, source: string): void {
    this.write({ field: "art.source", node, value: source });
  }

  undo(): void {
    this.send({ kind: "undo" });
  }

  redo(): void {
    this.send({ kind: "redo" });
  }

  seal(): void {
    this.send({ kind: "seal" });
  }

  /** Selects `ids` on the board: those on the open page, each once. */
  select(ids: ReadonlyArray<NodeId>): void {
    const { nodes } = this.snapshot.doc;
    this.setView({ mode: "board", selected: [...new Set(ids)].filter((id) => nodes[id]?.page === this.look.page) });
  }

  /** Opens the page of the first of `ids` on the board, selects those of them on it, and brings them all into sight. */
  show(ids: ReadonlyArray<NodeId>): void {
    this.follow({ kind: "shown", ids });
    this.publish();
  }

  /** Opens art node `id` in its studio, on its page. */
  focus(id: NodeId): void {
    const { view } = this.look;
    if (view.mode === "focus" && view.node === id) { return; }
    this.follow({ kind: "opened", node: id });
    this.publish();
  }

  unfocus(): void {
    const { view } = this.look;
    if (view.mode === "focus") { this.setView({ mode: "board", selected: [view.node] }); }
  }

  /** Opens page `id` in this tab, with nothing selected. Other tabs stay on their page. */
  switchPage(id: PageId): void {
    if (!this.snapshot.doc.pages.some((page) => page.id === id)) { throw new Error(`page ${id} is not on the board`); }
    if (id === this.look.page) { return; }
    this.look = { page: id, view: BOARD_VIEW };
    this.opened = this.seq;
    this.paged = true;
    this.publish();
  }

  /** A new page after the others, titled `title` or else "Page N". This tab opens it once the host has made it. */
  addPage(title?: string): PageId {
    const id = newPageId();
    this.send({ kind: "addPage", id, ...(title !== undefined && { title }) });
    return id;
  }

  /** Removes page `id` and the nodes on it. A tab that has it open opens the page right of it, or the one left of it when it is the last. */
  removePage(id: PageId): void {
    this.send({ kind: "removePage", page: id });
  }

  /**
   * Moves the nodes to page `to`, or to a new page when it is null, cutting each link to a node left
   * behind. This tab stays on its page. Gives the page they go to.
   */
  moveToPage(ids: ReadonlyArray<NodeId>, to: PageId | null): PageId {
    const page = to ?? newPageId();
    this.send({ kind: "moveToPage", ids: [...ids], to: page, fresh: to === null });
    return page;
  }

  /** Marks art node `id` as a component, or takes the mark away. */
  setComponent(id: NodeId, component: boolean): void {
    this.dispatch({ type: "art/component", id, component });
  }

  /** Where this tab left the view of `page`. The board of a page that just closed may report it late, so it names its page. */
  setViewport(page: PageId, viewport: Viewport): void {
    this.viewports = { ...this.viewports, [page]: viewport };
    this.publish();
  }

  /** Whether the tab shows. Hidden, it lets go of its stream; shown again, it catches up from where it was. */
  setVisible(visible: boolean): void {
    if (visible === this.visible) { return; }
    this.visible = visible;
    this.restream();
  }

  /** Node `node`'s turn, on this tab's stream until the watch is closed. A tab shows one node's history: a new watch ends the last one. */
  watchTurn(node: NodeId): TurnWatch {
    const watch = new TurnWatch(node, (done) => {
      if (this.turn !== done) { return; }
      this.turn = null;
      this.restream();
    });
    this.turn = watch;
    this.restream();
    return watch;
  }

  setSight(at: Position): void {
    if (at.x === this.sight.x && at.y === this.sight.y) { return; }
    this.sight = at;
    this.publish();
  }

  addArt(seed: { title: string; source: string }): NodeId {
    const id = newNodeId();
    this.send({ kind: "addArt", id, seed });
    return id;
  }

  addStyle(): NodeId {
    const id = newNodeId();
    this.send({ kind: "addStyle", id });
    return id;
  }

  duplicate(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    const originals = [...new Set(ids)];
    const copies = originals.map(() => newNodeId());
    this.send({ kind: "duplicate", ids: originals, copies });
    return copies;
  }

  /** Has the host keep `ids` as they are now, and gives the clipboard text that names them. */
  copy(ids: ReadonlyArray<NodeId>): string {
    const kept = { clip: crypto.randomUUID(), ids: [...new Set(ids)] };
    this.send({ kind: "copy", ...kept });
    return encodeKept(kept);
  }

  /** Pastes the nodes clipboard text `text` holds or names, and gives the ids of their copies. Null for text with no nodes. */
  paste(text: string): Array<NodeId> | null {
    const count = decodeKept(text)?.ids.length ?? decodeClip(text)?.nodes.length;
    if (count === undefined) { return null; }
    const copies = Array.from({ length: count }, () => newNodeId());
    this.send({ kind: "paste", clip: text, copies });
    return copies;
  }

  remove(ids: ReadonlyArray<NodeId>): void {
    this.send({ kind: "remove", ids: [...ids] });
  }

  changeSlots(actions: ReadonlyArray<SlotAction>): void {
    this.send({ kind: "slots", actions: [...actions] });
  }

  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset: string }>): void {
    this.changeSlots(fills.map((fill): SlotAction => ({ type: "slot/fill", ...fill })));
  }

  tidy(ids: ReadonlyArray<NodeId>): void {
    this.send({ kind: "tidy", ids: [...ids] });
  }

  /** Sends what is waiting, and resolves once the host has answered it, or the project is gone. */
  async flush(): Promise<void> {
    this.pump();
    while (!this.closed && !this.ended() && (this.queue.length > 0 || this.inflight !== null)) { await new Promise<void>((resolve) => { this.settledWaiters.push(resolve); }); }
  }

  /** Resolves once the host has answered every op, and this tab's board shows what they did. */
  async settled(): Promise<void> {
    await this.flush();
    while (!this.closed && !this.ended() && (this.pending.size > 0 || this.follows.length > 0 || this.host === null)) { await new Promise<void>((resolve) => { this.settledWaiters.push(resolve); }); }
  }

  close(): Promise<void> {
    this.closed = true;
    this.stream?.abort.abort();
    this.resume?.();
    this.wake();
    return Promise.resolve();
  }

  /** @internal Sends a command, in order after everything sent before it. */
  send(command: Command): void {
    this.queue.push({ seq: ++this.seq, at: this.presence(), ...command });
    this.pump();
  }

  private write(write: FieldWrite): void {
    const key = fieldKey(write);
    // A write not sent yet takes the later value in its place, so a drag costs one op per answer.
    // Not past a command: the command must see the value written before it.
    const waiting = this.queue.slice(this.queue.findLastIndex((op) => op.kind !== "set") + 1).find((op) => op.kind === "set" && fieldKey(op.write) === key);
    const seq = waiting ? waiting.seq : ++this.seq;
    if (waiting && waiting.kind === "set") { waiting.write = write; }
    else { this.queue.push({ seq, kind: "set", write }); }
    this.pending = new Map(this.pending).set(key, { seq, write });
    this.publish();
    this.pump();
  }

  private async listen(): Promise<void> {
    let failures = 0;
    while (!this.closed && !this.ended()) {
      if (!this.visible) {
        await new Promise<void>((resolve) => { this.resume = resolve; });
        this.resume = null;
        continue;
      }
      const abort = new AbortController();
      const { turn } = this;
      this.stream = { abort, turn };
      const params = new URLSearchParams({ session: this.session, project: this.project });
      if (this.epoch !== null && this.host !== null && !this.resync) {
        params.set("epoch", this.epoch);
        params.set("since", String(this.rev));
      }
      if (turn !== null) { params.set("turn", turn.node); }
      this.resync = false;
      try {
        const response = await this.link(`/stream?${params}`, { signal: abort.signal });
        if (!response.ok || response.body === null) { throw new Error(`the stream answered ${response.status}`); }
        for await (const text of events(response.body)) {
          failures = 0;
          const event = fromWire<LiveEvent>(text);
          // The turn of the node this stream was opened for, even when the tab shows another by now.
          if (event.type === "turn") { turn?.take(event); continue; }
          this.receive(event);
          if (this.resync || this.ended()) { break; }
        }
      } catch {
        // Lost, or let go: asked again below.
      }
      abort.abort();
      this.stream = null;
      if (this.reopen) {
        this.reopen = false;
        continue;
      }
      if (this.closed || this.ended()) { return; }
      await wait(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
    }
  }

  /** Lets go of the open stream when the tab wants another: none while hidden, else one for the turn it shows. */
  private restream(): void {
    // After the caller's other changes: closing one history and watching the next costs one stream.
    queueMicrotask(() => {
      if (this.visible) { this.resume?.(); }
      const open = this.stream;
      if (open === null || (this.visible && open.turn === this.turn)) { return; }
      this.reopen = true;
      open.abort.abort();
    });
  }

  private receive(event: Exclude<LiveEvent, { type: "turn" }>): void {
    switch (event.type) {
      case "hello": {
        if (event.wire !== WIRE) {
          this.outdated = true;
          this.publish();
          return;
        }
        const restarted = this.epoch !== null && event.epoch !== this.epoch;
        this.epoch = event.epoch;
        if (restarted) {
          this.restarted();
          this.publish();
        }
        this.pump();
        return;
      }
      case "projects":
      case "open":
      case "agent":
        this.heard(event);
        return;
      case "snapshot":
        this.host = event.doc;
        this.rev = event.rev;
        this.runStates = event.runs;
        this.storage = event.storage;
        if (!this.paged) {
          // A browser that has not seen the project starts where it was last looked at.
          this.paged = true;
          this.look = { ...this.look, page: event.kept.page };
          this.viewports = { ...event.kept.viewports, ...this.viewports };
        }
        this.settle();
        this.publish();
        // Ops wait for the board: until it is here the tab cannot say which page it looks at.
        this.pump();
        return;
      case "delta":
        if (this.host === null || event.rev !== this.rev + 1) {
          this.resync = true;
          return;
        }
        if (event.delta) { this.host = applyDelta(this.host, event.delta); }
        if (event.runs) { this.runStates = event.runs; }
        if (event.storage) { this.storage = event.storage; }
        this.rev = event.rev;
        break;
      case "follow":
        this.follow(event.intent);
        break;
      case "gone":
        this.gone = true;
        break;
    }
    this.settle();
    this.publish();
  }

  /**
   * The host started again: what it had not saved is gone, and so is its record of this tab's ops.
   * Field writes are sent again, since writing a field twice is harmless. Commands are not: no one
   * knows whether they were carried out.
   */
  private restarted(): void {
    const commands = [...(this.inflight ?? []), ...this.queue].filter((op) => op.kind !== "set");
    if (commands.length > 0) { this.failures.push("Laken restarted; check the board."); }
    this.inflight = null;
    this.acks = [];
    this.follows = [];
    this.pending = new Map([...this.pending].map(([key, { write }]) => [key, { seq: ++this.seq, write }]));
    this.queue = [...this.pending.values()].map(({ seq, write }) => ({ seq, kind: "set" as const, write }));
  }

  /** Drops the writes the board now shows, and follows what this tab's commands made. */
  private settle(): void {
    if (this.host === null) { return; }
    const reached = this.acks.filter((ack) => ack.rev <= this.rev);
    this.acks = this.acks.filter((ack) => ack.rev > this.rev);
    const done = Math.max(0, ...reached.map((ack) => ack.seq));
    if ([...this.pending.values()].some(({ seq }) => seq <= done)) { this.pending = new Map([...this.pending].filter(([, { seq }]) => seq > done)); }
    const due = this.follows.filter((follow) => follow.rev <= this.rev);
    this.follows = this.follows.filter((follow) => follow.rev > this.rev);
    const doc = this.overlaid();
    for (const { intent, seq } of due) {
      const next = lookAfter(this.look, intent, doc);
      // A tab that opened another page since it asked stays on it.
      if (next.page !== this.look.page && seq <= this.opened) { continue; }
      this.look = next;
    }
  }

  /** Moves this tab's page and view as `intent` asks, on the board it shows now. */
  private follow(intent: Intent): void {
    const next = lookAfter(this.look, intent, this.overlaid());
    if (next.page !== this.look.page) { this.opened = this.seq; }
    this.look = next;
  }

  private pump(): void {
    if (this.closed || this.ended() || this.inflight !== null || (this.queue.length === 0 && !this.looked) || this.epoch === null || this.host === null) { return; }
    this.looked = false;
    this.inflight = this.queue.splice(0);
    void this.post(this.inflight);
  }

  private async post(ops: Array<Op>): Promise<void> {
    for (let failures = 0; !this.closed && !this.ended() && this.inflight === ops; failures++) {
      const epoch = this.epoch ?? "";
      const body: OpsBody = { session: this.session, project: this.project, epoch, presence: this.presence(), ops };
      try {
        const response = await this.link("/ops", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (response.status === 404) {
          this.gone = true;
          break;
        }
        if (response.ok || response.status === 409) {
          const answer = fromWire<OpsAnswer>(await response.text());
          if (this.inflight !== ops) { return; }
          // The host restarted. The batch waits for the stream's hello, which sends again what is to be sent:
          // a hidden tab's once it shows, an outdated page's never.
          if ("epoch" in answer) { return; }
          this.acks.push({ seq: answer.applied, rev: answer.rev });
          for (const result of answer.results) {
            if (!result.ok) { this.failures.push(result.error); }
            else if (result.intent) { this.follows.push({ rev: result.rev, intent: result.intent, seq: result.seq }); }
          }
          break;
        }
        if (response.status < 500) {
          // Sent again it would be refused again: the ops are dropped, and the tab says so.
          this.failures.push(`Laken refused this tab's changes (${response.status}).`);
          this.pending = new Map([...this.pending].filter(([, { seq }]) => !ops.some((op) => op.seq === seq)));
          break;
        }
      } catch {
        // Lost on the way: sent again, and the host carries out only what it has not.
      }
      await wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
    }
    if (this.inflight === ops) { this.inflight = null; }
    this.settle();
    this.publish();
    this.pump();
  }

  private presence(): Presence {
    return { ...this.look, sight: this.sight, viewport: this.viewports[this.look.page] ?? null };
  }

  /** Nothing more is sent: the project is gone, or the page is older than the host. */
  private ended(): boolean {
    return this.gone || this.outdated;
  }

  private overlaid(): ViewDoc {
    if (this.overlay?.host === this.host && this.overlay.pending === this.pending) { return this.overlay.doc; }
    let doc = this.host ?? NOTHING;
    for (const { write } of [...this.pending.values()].toSorted((a, b) => a.seq - b.seq)) { doc = written(doc, write); }
    this.overlay = { host: this.host, pending: this.pending, doc };
    return doc;
  }

  private setView(view: BoardView): void {
    if (sameView(view, this.look.view)) { return; }
    this.look = { ...this.look, view };
    this.publish();
  }

  private wake(): void {
    for (const resolve of this.settledWaiters.splice(0)) { resolve(); }
  }

  private publish(): void {
    const doc = this.overlaid();
    const was = this.snapshot;
    // Before the board is here there is nothing to check the page a browser kept against.
    if (this.host !== null) { this.look = surviving(this.look, doc, was.doc.pages); }
    const next: LiveSnapshot = { ready: this.host !== null, doc, ...this.look, viewports: this.viewports, storage: this.storage, sight: this.sight, gone: this.gone, outdated: this.outdated, runs: this.runStates };
    this.wake();
    const same = was.doc === next.doc && was.ready === next.ready && was.page === next.page && was.viewports === next.viewports && was.storage === next.storage && was.view === next.view && was.sight === next.sight && was.gone === next.gone && was.outdated === next.outdated && was.runs === next.runs;
    if (same && this.failures.length === 0) { return; }
    // Unchanged, the snapshot stays the same object, and a page renders nothing new; a listener reads the refusals.
    if (!same) { this.snapshot = next; }
    if (was.page !== next.page || was.view !== next.view || was.sight !== next.sight || was.viewports[next.page] !== next.viewports[next.page]) {
      this.looked = true;
      this.pump();
    }
    for (const listener of this.listeners) { listener(); }
  }
}

/** The board's runs as the tab sees them: their states, and the commands that start and end them. */
export class LiveRuns {
  private readonly store: LiveStore;
  private snapshot: ReadonlyMap<NodeId, { state: RunState }> = new Map();
  private states: RunStates = {};

  constructor(store: LiveStore) {
    this.store = store;
  }

  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener);

  getSnapshot = (): ReadonlyMap<NodeId, { state: RunState }> => {
    const states = this.store.getSnapshot().runs;
    if (states !== this.states) {
      this.states = states;
      this.snapshot = new Map(Object.entries(states).map(([id, state]) => [toNodeId(id), { state }]));
    }
    return this.snapshot;
  };

  /** Sends a prompt from `from`, and gives the nodes it makes at once. A new piece goes on the page the tab has open now. */
  prompt(from: NodeId | null, prompt: Prompt): Array<NodeId> {
    const ids = Array.from({ length: prompt.variations ?? 1 }, () => newNodeId());
    this.store.send({ kind: "prompt", from, prompt: { ...prompt, references: prompt.references && [...prompt.references], attached: prompt.attached && [...prompt.attached] }, ids });
    return ids;
  }

  stop(id: NodeId): void {
    this.store.send({ kind: "stop", node: id });
  }

  dismiss(id: NodeId): void {
    this.store.send({ kind: "dismiss", node: id });
  }
}
