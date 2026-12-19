import type { Board } from "../lib/board/board.ts";
import { clipOf, decodeClip, decodeKept } from "../lib/board/clip.ts";
import type { Clip } from "../lib/board/clip.ts";
import { diffDocs, lightDoc, lighten } from "../lib/board/delta.ts";
import { talks } from "../lib/board/doc.ts";
import type { NodeId } from "../lib/board/doc.ts";
import type { Run, RunState } from "../lib/board/runs.ts";
import type { Asker, StoreSnapshot } from "../lib/board/store.ts";
import type { Intent } from "../lib/board/view.ts";
import { turnPatch } from "../lib/live/turn.ts";
import type { TurnShape } from "../lib/live/turn.ts";
import { toWire } from "../lib/live/wire.ts";
import type { BoardEvent, Command, FieldWrite, LiveEvent, Op, Presence, RunStates, TurnEvent } from "../lib/live/wire.ts";

const RING_EVENTS = 256;
const RING_BYTES = 8 * 1024 * 1024;

const TURN_MS = 60;

export type Send = (text: string) => void;

function runStates(runs: ReadonlyMap<NodeId, { state: RunState }>): RunStates {
  return Object.fromEntries([...runs].map(([id, run]) => [id, run.state]));
}

function sameRuns(a: RunStates, b: RunStates): boolean {
  const was = new Map(Object.entries(a).map(([id, state]) => [id, JSON.stringify(state)]));
  const now = Object.entries(b);
  return now.length === was.size && now.every(([id, state]) => was.get(id) === JSON.stringify(state));
}

export function loaded(board: Board): Promise<void> {
  const { store } = board;
  if (store.getSnapshot().ready) { return Promise.resolve(); }
  return new Promise((resolve) => {
    const stop = store.subscribe(() => {
      if (!store.getSnapshot().ready) { return; }
      stop();
      resolve();
    });
  });
}

const KEPT_CLIPS = 16;

export class KeptClips {
  private readonly kept = new Map<string, Clip>();

  keep(id: string, clip: Clip): void {
    this.kept.set(id, clip);
    if (this.kept.size > KEPT_CLIPS) { this.kept.delete(this.kept.keys().next().value ?? id); }
  }

  get(id: string): Clip | undefined {
    return this.kept.get(id);
  }
}

export class Room {
  readonly board: Board;
  private rev = 0;
  private sent: { doc: StoreSnapshot["doc"]; runs: RunStates; storage: StoreSnapshot["storage"] };
  private ring: Array<{ rev: number; text: string }> = [];
  private ringBytes = 0;
  private readonly streams = new Set<Send>();
  private scheduled = false;
  private readonly stops: Array<() => void>;
  private looked: Presence | null = null;

  private readonly clips: KeptClips;

  constructor(board: Board, clips = new KeptClips()) {
    this.board = board;
    this.clips = clips;
    const { doc, storage } = board.store.getSnapshot();
    this.sent = { doc, runs: runStates(board.runs.getSnapshot()), storage };
    this.stops = [board.store.subscribe(() => this.schedule()), board.runs.subscribe(() => this.schedule())];
  }

  revision(): number {
    return this.rev;
  }

  join(since: number | null, send: Send): () => void {
    this.publish();
    const first = this.ring[0]?.rev ?? this.rev + 1;
    if (since !== null && since <= this.rev && since >= first - 1) {
      for (const event of this.ring) { if (event.rev > since) { send(event.text); } }
    } else {
      send(toWire(this.snapshot()));
    }
    this.streams.add(send);
    return () => this.streams.delete(send);
  }

  see(presence: Presence): void {
    this.looked = presence;
    this.board.store.keepPage(presence.page);
    if (presence.viewport !== null) { this.board.store.setViewport(presence.page, presence.viewport); }
  }

  presence(): Presence | null {
    return this.looked;
  }

  follow(intent: Intent): void {
    this.publish();
    this.tell({ type: "follow", intent });
  }

  tell(event: LiveEvent): void {
    const text = toWire(event);
    for (const send of this.streams) { send(text); }
  }

  apply(ops: ReadonlyArray<Op>, asker: Asker): Array<{ seq: number; ok: true; intent: Intent | null } | { seq: number; ok: false; error: string }> {
    const results = ops.map((op) => {
      try {
        const before = this.board.store.getSnapshot().doc;
        const intent = op.kind === "set" ? this.set(op.write, asker) : this.run(op, { ...asker, ...op.at });
        return { seq: op.seq, ok: true as const, intent: this.board.store.getSnapshot().doc === before ? null : intent };
      } catch (error) {
        return { seq: op.seq, ok: false as const, error: error instanceof Error ? error.message : String(error) };
      }
    });
    this.publish();
    return results;
  }

  watch(node: NodeId, send: Send): () => void {
    const { store, runs } = this.board;
    let shape: TurnShape = [];
    let reading: boolean | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const now = () => {
      const run = runs.getSnapshot().get(node);
      if (run) { return { messages: run.chat.messages.slice(run.turnStart), reading: run.chat.status === "submitted" }; }
      const said = store.getSnapshot().doc.nodes[node];
      return { messages: said !== undefined && talks(said) ? said.data.turn : [], reading: false };
    };
    const flush = () => {
      timer = undefined;
      const turn = now();
      const sent = turnPatch(shape, turn.messages);
      if (sent === null && turn.reading === reading) { return; }
      if (sent) { shape = sent.shape; }
      reading = turn.reading;
      send(toWire({ type: "turn", reading, ...(sent?.patch ?? { keep: shape.length, part: 0, tail: [] }) } satisfies TurnEvent));
    };
    const changed = () => { timer ??= setTimeout(flush, TURN_MS); };
    let seen: { turn: unknown; chat: Run["chat"] | null; stops: Array<() => void> } = { turn: null, chat: null, stops: [] };
    const look = () => {
      const said = store.getSnapshot().doc.nodes[node];
      const turn = said !== undefined && talks(said) ? said.data.turn : null;
      const chat = runs.getSnapshot().get(node)?.chat ?? null;
      if (turn === seen.turn && chat === seen.chat) { return; }
      if (chat !== seen.chat) { for (const stop of seen.stops) { stop(); } }
      seen = { turn, chat, stops: chat === seen.chat ? seen.stops : chat ? [chat["~registerMessagesCallback"](changed, TURN_MS), chat["~registerStatusCallback"](changed)] : [] };
      changed();
    };
    const stops = [store.subscribe(look), runs.subscribe(look)];
    look();
    flush();
    return () => {
      clearTimeout(timer);
      for (const stop of [...stops, ...seen.stops]) { stop(); }
    };
  }

  close(): void {
    for (const stop of this.stops) { stop(); }
    this.streams.clear();
  }

  private set(write: FieldWrite, asker: Asker): null {
    const { store, studios } = this.board;
    switch (write.field) {
      case "board.title": store.dispatch({ type: "board/rename", title: write.value }, asker); break;
      case "board.exportFolder": store.dispatch({ type: "export/folder", folder: write.value }, asker); break;
      case "node.position": store.dispatch({ type: "node/move", id: write.node, position: write.value }, asker); break;
      case "style.title": store.dispatch({ type: "style/patch", id: write.node, patch: { title: write.value } }, asker); break;
      case "style.text": store.dispatch({ type: "style/patch", id: write.node, patch: { text: write.value } }, asker); break;
      case "palette.title": store.dispatch({ type: "palette/patch", id: write.node, patch: { title: write.value } }, asker); break;
      case "palette.colors": store.dispatch({ type: "palette/patch", id: write.node, patch: { colors: write.value } }, asker); break;
      case "sound.title": store.dispatch({ type: "sound/rename", id: write.node, title: write.value }, asker); break;
      case "art.component": store.dispatch({ type: "art/component", id: write.node, component: write.value }, asker); break;
      case "page.title": store.dispatch({ type: "page/rename", id: write.page, title: write.value }, asker); break;
      case "art.source": {
        const lease = studios.acquire(write.node);
        lease.studio.edit(write.value);
        lease.release();
        break;
      }
      default: write satisfies never;
    }
    return null;
  }

  private run(command: Command, asker: Asker): Intent | null {
    const { store, runs } = this.board;
    switch (command.kind) {
      case "addArt": return store.addArt(command.seed, asker, command.id).intent;
      case "addStyle": return store.addStyle(asker, command.id).intent;
      case "addPalette": return store.addPalette(asker, command).intent;
      case "addSound": return store.addSound(asker, { id: command.id }).intent;
      case "linkPalette": store.linkPalette(command.arts, command.palette, asker); return null;
      case "duplicate": return store.duplicate(command.ids, asker, command.copies).intent;
      case "copy":
        this.clips.keep(command.clip, clipOf(store.getSnapshot().doc, command.ids));
        return null;
      case "paste": return store.paste(this.clipIn(command.clip), asker, command.copies).intent;
      case "remove": store.remove(command.ids, asker); return null;
      case "tidy": return store.tidy(command.ids, asker).intent;
      case "addPage": return store.addPage(asker, command.title, command.id).intent;
      case "removePage": store.removePage(command.page, asker); return null;
      case "moveToPage": store.moveToPage(command.ids, command.fresh ? null : command.to, asker, command.to); return null;
      case "slots": store.changeSlots(command.actions, asker); return null;
      case "undo": return store.undo(asker);
      case "redo": return store.redo(asker);
      case "seal": store.seal(); return null;
      case "prompt": return runs.prompt(command.from, command.prompt, asker, command.ids).intent;
      case "retry": runs.retry(command.node, command); return null;
      case "stop": runs.stop(command.node); return null;
      case "dismiss": runs.dismiss(command.node); return null;
    }
  }

  private clipIn(text: string): Clip {
    const kept = decodeKept(text);
    if (kept === null) {
      const clip = decodeClip(text);
      if (clip === null) { throw new Error("the clipboard holds no nodes"); }
      return clip;
    }
    const { doc } = this.board.store.getSnapshot();
    const clip = this.clips.get(kept.clip) ?? (kept.ids.every((id) => doc.nodes[id]) ? clipOf(doc, kept.ids) : undefined);
    if (clip === undefined) { throw new Error("The copied nodes are gone. Copy them again."); }
    return clip;
  }

  private snapshot(): BoardEvent {
    const { doc, runs, storage } = this.sent;
    const { page, viewports } = this.board.store.getSnapshot();
    return { type: "snapshot", rev: this.rev, doc: lightDoc(doc), runs, storage, kept: { page, viewports } };
  }

  private schedule(): void {
    if (this.scheduled) { return; }
    this.scheduled = true;
    queueMicrotask(() => this.publish());
  }

  private publish(): void {
    this.scheduled = false;
    const { doc, storage } = this.board.store.getSnapshot();
    const runs = runStates(this.board.runs.getSnapshot());
    const delta = diffDocs(this.sent.doc, doc);
    const light = delta && lighten(delta);
    const runsChanged = !sameRuns(this.sent.runs, runs);
    const storageChanged = storage !== this.sent.storage;
    this.sent = { doc, runs, storage };
    if (light === null && !runsChanged && !storageChanged) { return; }
    this.rev++;
    const event: BoardEvent = { type: "delta", rev: this.rev, delta: light, ...(runsChanged && { runs }), ...(storageChanged && { storage }) };
    const text = toWire(event);
    this.ring.push({ rev: this.rev, text });
    this.ringBytes += text.length;
    while (this.ring.length > RING_EVENTS || (this.ringBytes > RING_BYTES && this.ring.length > 1)) { this.ringBytes -= this.ring.shift()?.text.length ?? 0; }
    for (const send of this.streams) { send(text); }
  }
}
