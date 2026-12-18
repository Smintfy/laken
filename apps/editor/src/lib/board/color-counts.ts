import type { EngineClientApi } from "@laken/engine/runtime/client";
import type { ArtData, BoardDoc, Edge, NodeId } from "./doc.ts";
import { countedFrom, sourceRev } from "./palette.ts";
import type { Counted } from "./palette.ts";
import type { Rev } from "./revision.ts";
import type { BoardStore } from "./store.ts";

export const COUNT_DELAY_MS = 250;
export const RETRY_MS = 5000;

type Client = Pick<EngineClientApi, "colors">;
type Store = Pick<BoardStore, "getSnapshot" | "subscribe" | "dispatch">;

const NOTHING_DRAWN: Counted = { written: [], more: 0, made: 0 };

function linkedArt(edges: ReadonlyArray<Edge>): Set<NodeId> {
  return new Set(edges.flatMap((e) => (e.to.port === "palette" ? [e.to.node] : [])));
}

export class ColorCounts {
  private readonly store: Store;
  private readonly client: Client;
  private readonly delayMs: number;
  private readonly retryMs: number;
  private readonly seen = new Map<NodeId, ArtData>();
  private readonly armed = new Map<NodeId, { rev: Rev; timer: ReturnType<typeof setTimeout> }>();
  private readonly waiters = new Map<NodeId, Array<() => void>>();
  private linked: { edges: ReadonlyArray<Edge>; ids: Set<NodeId> } | null = null;
  private retry?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private readonly stop: () => void;

  constructor(store: Store, client: Client, delayMs = COUNT_DELAY_MS, retryMs = RETRY_MS) {
    this.store = store;
    this.client = client;
    this.delayMs = delayMs;
    this.retryMs = retryMs;
    this.stop = store.subscribe(() => this.scan());
    this.scan();
  }

  settled(ids: ReadonlyArray<NodeId>): Promise<void> {
    const waiting = [...new Set(ids)].filter((id) => !this.isSettled(id));
    return Promise.all(waiting.map((id) => new Promise<void>((resolve) => { this.waiters.set(id, [...(this.waiters.get(id) ?? []), resolve]); }))).then(() => {});
  }

  of(ids: ReadonlyArray<NodeId>): Promise<Array<Counted | null>> {
    return Promise.all(ids.map(async (id) => {
      const node = this.store.getSnapshot().doc.nodes[id];
      if (node?.kind !== "art") { return null; }
      const rev = sourceRev(node.data);
      if (node.data.colors?.of === rev) { return node.data.colors.counted; }
      const counted = await this.count(node.data.source);
      this.write(id, rev, counted);
      return counted;
    }));
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    for (const { timer } of this.armed.values()) { clearTimeout(timer); }
    this.armed.clear();
    clearTimeout(this.retry);
    for (const id of this.waiters.keys()) { this.release(id); }
  }

  private isSettled(id: NodeId): boolean {
    const { doc } = this.store.getSnapshot();
    const node = doc.nodes[id];
    return this.disposed || node?.kind !== "art" || !this.linkedIn(doc).has(id) || node.data.colors?.of === sourceRev(node.data);
  }

  private linkedIn(doc: BoardDoc): Set<NodeId> {
    if (this.linked?.edges !== doc.edges) { this.linked = { edges: doc.edges, ids: linkedArt(doc.edges) }; }
    return this.linked.ids;
  }

  private scan(): void {
    const { doc, ready } = this.store.getSnapshot();
    if (!ready || this.disposed) { return; }
    const linked = this.linkedIn(doc);
    for (const id of linked) {
      const node = doc.nodes[id];
      if (node?.kind !== "art" || this.seen.get(id) === node.data) { continue; }
      this.seen.set(id, node.data);
      this.look(id, node.data);
    }
    for (const id of this.seen.keys()) {
      if (linked.has(id) && doc.nodes[id]?.kind === "art") { continue; }
      this.seen.delete(id);
      this.disarm(id);
    }
    for (const id of this.waiters.keys()) { if (this.isSettled(id)) { this.release(id); } }
  }

  private look(id: NodeId, data: ArtData): void {
    const rev = sourceRev(data);
    if (data.colors?.of === rev) {
      this.disarm(id);
      return;
    }
    if (this.armed.get(id)?.rev === rev) { return; }
    this.disarm(id);
    this.armed.set(id, { rev, timer: setTimeout(() => void this.refresh(id, rev), this.delayMs) });
  }

  private disarm(id: NodeId): void {
    clearTimeout(this.armed.get(id)?.timer);
    this.armed.delete(id);
  }

  private release(id: NodeId): void {
    for (const resolve of this.waiters.get(id) ?? []) { resolve(); }
    this.waiters.delete(id);
  }

  private async refresh(id: NodeId, rev: Rev): Promise<void> {
    if (this.armed.get(id)?.rev === rev) { this.armed.delete(id); }
    const node = this.store.getSnapshot().doc.nodes[id];
    if (node?.kind !== "art" || sourceRev(node.data) !== rev) { return; }
    let counted: Counted | null;
    try {
      counted = await this.count(node.data.source);
    } catch {
      // The engine child died, not the file: nothing is stored, so the node is counted again.
      this.seen.delete(id);
      if (!this.disposed && this.retry === undefined) { this.retry = setTimeout(() => { this.retry = undefined; this.scan(); }, this.retryMs); }
      return;
    }
    this.write(id, rev, counted);
  }

  private async count(source: string): Promise<Counted | null> {
    return source === "" ? NOTHING_DRAWN : countedFrom(await this.client.colors(source));
  }

  private write(id: NodeId, rev: Rev, counted: Counted | null): void {
    const node = this.store.getSnapshot().doc.nodes[id];
    if (this.disposed || node?.kind !== "art" || sourceRev(node.data) !== rev) { return; }
    this.store.dispatch({ type: "art/patch", id, patch: { colors: { of: rev, counted } } });
  }
}
