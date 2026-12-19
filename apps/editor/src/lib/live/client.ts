import { z } from "zod";
import { decodeClip, decodeKept, encodeKept } from "../board/clip.ts";
import { applyDelta, isBlankSoundCard } from "../board/delta.ts";
import type { CardForm, ViewDoc } from "../board/delta.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID, newNodeId, newPageId, toNodeId } from "../board/doc.ts";
import type { BoardNode, NodeId, PageId, Position, SlotName, Viewport } from "../board/doc.ts";
import type { Counted, PaletteColors } from "../board/palette.ts";
import type { ProjectId } from "../board/projects.ts";
import { planPrompt, promptIds } from "../board/prompt-kind.ts";
import type { BoardAction, SlotAction } from "../board/reduce.ts";
import type { Prompt, Retry, RunState } from "../board/runs.ts";
import type { StoreSnapshot } from "../board/store.ts";
import { BOARD_VIEW, FIRST_SIGHT, lookAfter, sameView, surviving } from "../board/view.ts";
import type { BoardView, Intent, Look } from "../board/view.ts";
import { RETRY_MS, events, wait } from "./sse.ts";
import { TurnWatch } from "./turn.ts";
import { WIRE, askAnswerSchema, fieldKey, fromWire, liveEventSchema, opsAnswerSchema } from "./wire.ts";
import type { Ask, AskAnswers, Command, FieldWrite, LiveEvent, Op, OpsBody, Presence, RunStates } from "./wire.ts";

export type Link = (path: string, init?: RequestInit) => Promise<Response>;

const refusalSchema = z.object({ error: z.string() });

export async function ask<K extends Ask["kind"]>(link: Link, asked: Extract<Ask, { kind: K }>): Promise<AskAnswers[K]> {
  const response = await link("/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(asked) });
  if (!response.ok) {
    const refused = refusalSchema.safeParse(await response.json().catch(() => null));
    throw new Error(refused.success ? refused.data.error : `Laken answered ${response.status}`);
  }
  return fromWire(await response.text(), askAnswerSchema<K>());
}

export interface LiveSnapshot {
  ready: boolean;
  doc: ViewDoc;
  page: PageId;
  viewports: Readonly<Record<PageId, Viewport>>;
  storage: StoreSnapshot["storage"];
  view: BoardView;
  sight: Position;
  gone: boolean;
  outdated: boolean;
  runs: RunStates;
}

export interface KeptLook {
  page: PageId | null;
  viewports: Readonly<Record<PageId, Viewport>>;
}

export type ListEvent = Extract<LiveEvent, { type: "projects" | "open" | "agent" }>;

const NOTHING: ViewDoc = { ...EMPTY_BOARD, nodes: {} };

function written(doc: ViewDoc, write: FieldWrite): ViewDoc {
  switch (write.field) {
    case "board.title": return { ...doc, title: write.value };
    case "board.exportFolder": return { ...doc, exportFolder: write.value };
    case "page.title":
      return { ...doc, pages: doc.pages.map((page) => (page.id === write.page ? { ...page, title: write.value } : page)) };
    case "node.position": return withNode(doc, write.node, (node) => ({ ...node, position: write.value }));
    case "art.source": return withNode(doc, write.node, (node) => (node.kind === "art" ? { ...node, data: { ...node.data, source: write.value } } : node));
    case "art.component": return withNode(doc, write.node, (node) => (node.kind === "art" ? { ...node, data: { ...node.data, component: write.value } } : node));
    case "style.title": return withNode(doc, write.node, (node) => (node.kind === "style" ? { ...node, data: { ...node.data, title: write.value } } : node));
    case "style.text": return withNode(doc, write.node, (node) => (node.kind === "style" ? { ...node, data: { ...node.data, text: write.value } } : node));
    case "palette.title": return withNode(doc, write.node, (node) => (node.kind === "palette" ? { ...node, data: { ...node.data, title: write.value } } : node));
    case "palette.colors": return withNode(doc, write.node, (node) => (node.kind === "palette" ? { ...node, data: { ...node.data, colors: write.value } } : node));
    case "sound.title": return withNode(doc, write.node, (node) => (node.kind === "sound" ? { ...node, data: { ...node.data, title: write.value } } : node));
  }
}

function withNode(doc: ViewDoc, id: NodeId, change: (node: BoardNode<CardForm>) => BoardNode<CardForm>): ViewDoc {
  const node = doc.nodes[id];
  if (node === undefined) { return doc; }
  const patched = change(node);
  return patched === node ? doc : { ...doc, nodes: { ...doc.nodes, [id]: patched } };
}

type SetOp = Extract<Op, { kind: "set" }>;

function pendingWriteAfterLastCommand(queue: ReadonlyArray<Op>, key: string): SetOp | undefined {
  return queue.slice(queue.findLastIndex((op) => op.kind !== "set") + 1).find((op): op is SetOp => op.kind === "set" && fieldKey(op.write) === key);
}

export class LiveStore {
  private readonly link: Link;
  private readonly session: string;
  readonly project: ProjectId;

  private host: ViewDoc | null = null;
  private rev = 0;
  private epoch: string | null = null;
  private hostAndRevAreThisEpochs = false;
  private resync = false;
  private runStates: RunStates = {};
  private storage: StoreSnapshot["storage"] = "ok";
  private gone = false;
  private outdated = false;
  private readonly heard: (event: ListEvent) => void;

  private seq = 0;
  private pending = new Map<string, { seq: number; write: FieldWrite }>();
  private overlay: { host: ViewDoc | null; pending: Map<string, { seq: number; write: FieldWrite }>; doc: ViewDoc } | null = null;
  private queue: Array<Op> = [];
  private inflight: Array<Op> | null = null;
  private acks: Array<{ seq: number; rev: number }> = [];
  private follows: Array<{ rev: number; intent: Intent; seq: number }> = [];
  private opened = 0;
  private failures: Array<string> = [];
  private looked = false;

  private look: Look = { page: FIRST_PAGE_ID, view: BOARD_VIEW };
  private paged: boolean;
  private sight: Position = FIRST_SIGHT;
  private viewports: Readonly<Record<PageId, Viewport>>;
  private snapshot: LiveSnapshot;
  private listeners = new Set<() => void>();
  private settledWaiters: Array<() => void> = [];
  private closed = false;
  private stream: { abort: AbortController; turn: TurnWatch | null } | null = null;
  /** A hidden tab holds no stream, so the browser's few connections to Laken stay free for the tabs that show. */
  private visible: boolean;
  private resume: (() => void) | null = null;
  private turn: TurnWatch | null = null;
  private reopen = false;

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
      case "palette/patch":
        if (action.patch.title !== undefined) { this.write({ field: "palette.title", node: action.id, value: action.patch.title }); }
        if (action.patch.colors !== undefined) { this.write({ field: "palette.colors", node: action.id, value: action.patch.colors }); }
        break;
      case "sound/rename": this.write({ field: "sound.title", node: action.id, value: action.title }); break;
      case "page/rename": this.write({ field: "page.title", page: action.id, value: action.title }); break;
      case "art/component": this.write({ field: "art.component", node: action.id, value: action.component }); break;
      case "slot/add": case "slot/fill": case "slot/clear": case "slot/remove": case "slot/rename":
        this.send({ kind: "slots", actions: [action] });
        break;
      default: throw new Error(`${action.type} is not sent from a tab`);
    }
  }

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

  select(ids: ReadonlyArray<NodeId>): void {
    const { nodes } = this.snapshot.doc;
    this.setView({ mode: "board", selected: [...new Set(ids)].filter((id) => nodes[id]?.page === this.look.page) });
  }

  show(ids: ReadonlyArray<NodeId>): void {
    this.follow({ kind: "shown", ids });
    this.publish();
  }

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

  switchPage(id: PageId): void {
    if (!this.snapshot.doc.pages.some((page) => page.id === id)) { throw new Error(`page ${id} is not on the board`); }
    if (id === this.look.page) { return; }
    this.look = { page: id, view: BOARD_VIEW };
    this.opened = this.seq;
    this.paged = true;
    this.publish();
  }

  addPage(title?: string): PageId {
    const id = newPageId();
    this.send({ kind: "addPage", id, ...(title !== undefined && { title }) });
    return id;
  }

  removePage(id: PageId): void {
    this.send({ kind: "removePage", page: id });
  }

  moveToPage(ids: ReadonlyArray<NodeId>, to: PageId | null): PageId {
    const page = to ?? newPageId();
    this.send({ kind: "moveToPage", ids: [...ids], to: page, fresh: to === null });
    return page;
  }

  setComponent(id: NodeId, component: boolean): void {
    this.dispatch({ type: "art/component", id, component });
  }

  setViewport(page: PageId, viewport: Viewport): void {
    this.viewports = { ...this.viewports, [page]: viewport };
    this.publish();
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) { return; }
    this.visible = visible;
    this.restream();
  }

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

  addSound(): NodeId {
    const id = newNodeId();
    this.send({ kind: "addSound", id });
    return id;
  }

  addPalette(seed: { title?: string; colors?: PaletteColors; link?: ReadonlyArray<NodeId> } = {}): NodeId {
    const id = newNodeId();
    const { title, colors, link } = seed;
    this.send({ kind: "addPalette", id, ...(title !== undefined && { title }), ...(colors !== undefined && { colors }), ...(link !== undefined && { link: [...link] }) });
    return id;
  }

  linkPalette(arts: ReadonlyArray<NodeId>, palette: NodeId | null): void {
    if (arts.length > 0) { this.send({ kind: "linkPalette", arts: [...arts], palette }); }
  }

  async colorsOf(nodes: ReadonlyArray<NodeId>): Promise<Array<Counted | null>> {
    if (nodes.length === 0) { return []; }
    return (await ask(this.link, { kind: "colors", project: this.project, nodes: [...nodes] })).counts;
  }

  soundOf(take: string): Promise<AskAnswers["sound"]> {
    return ask(this.link, { kind: "sound", project: this.project, take });
  }

  duplicate(ids: ReadonlyArray<NodeId>): Array<NodeId> {
    const originals = [...new Set(ids)];
    const copies = originals.map(() => newNodeId());
    this.send({ kind: "duplicate", ids: originals, copies });
    return copies;
  }

  copy(ids: ReadonlyArray<NodeId>): string {
    const kept = { clip: crypto.randomUUID(), ids: [...new Set(ids)] };
    this.send({ kind: "copy", ...kept });
    return encodeKept(kept);
  }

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

  fillSlots(fills: ReadonlyArray<{ name: SlotName; node: NodeId; asset?: string }>): void {
    this.changeSlots(fills.map((fill): SlotAction => ({ type: "slot/fill", ...fill })));
  }

  tidy(ids: ReadonlyArray<NodeId>): void {
    this.send({ kind: "tidy", ids: [...ids] });
  }

  async flush(): Promise<void> {
    this.pump();
    while (!this.closed && !this.ended() && (this.queue.length > 0 || this.inflight !== null)) { await new Promise<void>((resolve) => { this.settledWaiters.push(resolve); }); }
  }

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

  send(command: Command): void {
    this.queue.push({ seq: ++this.seq, at: this.presence(), ...command });
    this.pump();
  }

  private write(write: FieldWrite): void {
    const key = fieldKey(write);
    const waiting = pendingWriteAfterLastCommand(this.queue, key);
    const seq = waiting ? waiting.seq : ++this.seq;
    if (waiting) { waiting.write = write; }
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
      if (this.epoch !== null && this.hostAndRevAreThisEpochs && !this.resync) {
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
          const event = fromWire(text, liveEventSchema);
          if (event.type === "turn") { turn?.take(event); continue; }
          this.receive(event);
          if (this.resync || this.ended()) { break; }
        }
        abort.abort();
      } catch (error) {
        abort.abort(error);
      }
      this.stream = null;
      if (this.reopen) {
        this.reopen = false;
        continue;
      }
      if (this.closed || this.ended()) { return; }
      await wait(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
    }
  }

  private restream(): void {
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
        this.hostAndRevAreThisEpochs = true;
        this.runStates = event.runs;
        this.storage = event.storage;
        if (!this.paged) {
          this.paged = true;
          this.look = { ...this.look, page: event.kept.page };
          this.viewports = { ...event.kept.viewports, ...this.viewports };
        }
        this.settle();
        this.publish();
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

  private restarted(): void {
    const droppedCommands = [...(this.inflight ?? []), ...this.queue].filter((op) => op.kind !== "set");
    if (droppedCommands.length > 0) { this.failures.push("Laken restarted; check the board."); }
    this.hostAndRevAreThisEpochs = false;
    this.inflight = null;
    this.acks = [];
    this.follows = [];
    this.pending = new Map([...this.pending].map(([key, { write }]) => [key, { seq: ++this.seq, write }]));
    const resentWrites = [...this.pending.values()].map(({ seq, write }): SetOp => ({ seq, kind: "set", write }));
    this.queue = resentWrites;
  }

  private settle(): void {
    if (!this.hostAndRevAreThisEpochs) { return; }
    const reached = this.acks.filter((ack) => ack.rev <= this.rev);
    this.acks = this.acks.filter((ack) => ack.rev > this.rev);
    const done = Math.max(0, ...reached.map((ack) => ack.seq));
    if ([...this.pending.values()].some(({ seq }) => seq <= done)) { this.pending = new Map([...this.pending].filter(([, { seq }]) => seq > done)); }
    const due = this.follows.filter((follow) => follow.rev <= this.rev);
    this.follows = this.follows.filter((follow) => follow.rev > this.rev);
    const doc = this.overlaid();
    for (const { intent, seq } of due) {
      const next = lookAfter(this.look, intent, doc);
      if (next.page !== this.look.page && seq <= this.opened) { continue; }
      this.look = next;
    }
  }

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
          const answer = fromWire(await response.text(), opsAnswerSchema);
          if (this.inflight !== ops) { return; }
          if ("epoch" in answer) { return; }
          this.acks.push({ seq: answer.applied, rev: answer.rev });
          for (const result of answer.results) {
            if (!result.ok) { this.failures.push(result.error); }
            else if (result.intent) { this.follows.push({ rev: result.rev, intent: result.intent, seq: result.seq }); }
          }
          break;
        }
        if (response.status >= 500) { throw new Error(`Laken answered ${response.status}`); }
        this.failures.push(`Laken refused this tab's changes (${response.status}).`);
        this.pending = new Map([...this.pending].filter(([, { seq }]) => !ops.some((op) => op.seq === seq)));
        break;
      } catch {
        await wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      }
    }
    if (this.inflight === ops) { this.inflight = null; }
    this.settle();
    this.publish();
    this.pump();
  }

  private presence(): Presence {
    return { ...this.look, sight: this.sight, viewport: this.viewports[this.look.page] ?? null };
  }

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
    if (this.host !== null) { this.look = surviving(this.look, doc, was.doc.pages); }
    const next: LiveSnapshot = { ready: this.host !== null, doc, ...this.look, viewports: this.viewports, storage: this.storage, sight: this.sight, gone: this.gone, outdated: this.outdated, runs: this.runStates };
    this.wake();
    const same = was.doc === next.doc && was.ready === next.ready && was.page === next.page && was.viewports === next.viewports && was.storage === next.storage && was.view === next.view && was.sight === next.sight && was.gone === next.gone && was.outdated === next.outdated && was.runs === next.runs;
    if (same && this.failures.length === 0) { return; }
    if (!same) { this.snapshot = next; }
    if (was.page !== next.page || was.view !== next.view || was.sight !== next.sight || was.viewports[next.page] !== next.viewports[next.page]) {
      this.looked = true;
      this.pump();
    }
    for (const listener of this.listeners) { listener(); }
  }
}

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

  prompt(from: NodeId | null, prompt: Prompt): Array<NodeId> {
    const plan = planPrompt(this.store.getSnapshot().doc, from, { kind: prompt.kind, attached: prompt.attached, references: prompt.references?.length }, isBlankSoundCard);
    const ids = "problem" in plan ? Array.from({ length: prompt.variations ?? 1 }, () => newNodeId()) : promptIds(plan, prompt.variations ?? 1);
    this.store.send({ kind: "prompt", from, prompt: { ...prompt, references: prompt.references && [...prompt.references], attached: prompt.attached && [...prompt.attached] }, ids });
    return ids;
  }

  retry(id: NodeId, retry: Retry = {}): void {
    this.store.send({ kind: "retry", node: id, ...retry });
  }

  stop(id: NodeId): void {
    this.store.send({ kind: "stop", node: id });
  }

  dismiss(id: NodeId): void {
    this.store.send({ kind: "dismiss", node: id });
  }
}
