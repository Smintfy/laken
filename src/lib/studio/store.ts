// The studio's state: one art file, its latest build, and the asset on the canvas. The React
// layer subscribes to it; Claude's tools act on it through `host`.
import type { StudioHost } from "../agent/execute.ts";
import { ART_FILE } from "../agent/config.ts";
import type { PxlClientApi } from "../pxl/runtime/client.ts";
import type { AssetPayload, BuildState } from "../pxl/runtime/protocol.ts";
import { pickSelection } from "./selection.ts";

export interface StudioSnapshot {
  title: string;
  source: string;
  /** The latest finished build, or null before the first one. */
  build: BuildState | null;
  /** A build is scheduled or running. */
  building: boolean;
  /** Counts finished builds. Changes exactly when `build` does. */
  version: number;
  selected: string | null;
  /** Bumped each time Claude repaints the selected asset, as the cue to replay its steps. */
  replay: number;
}

export interface StoredStudio {
  title: string;
  source: string;
}

/** Where the art file is kept between visits. localStorage in the browser. */
export interface StudioStorage {
  load(): StoredStudio | null;
  save(doc: StoredStudio): void;
}

export const DEFAULT_TITLE = "Untitled";
const TYPING_PAUSE_MS = 250;

export class StudioStore {
  private snapshot: StudioSnapshot;
  private listeners = new Set<() => void>();
  private payloads = new Map<string, Promise<AssetPayload | null>>();
  private typing?: ReturnType<typeof setTimeout>;
  private latestBuild = 0;
  /** The source as Claude last read or wrote it. */
  private seenSource = "";
  private readonly client: PxlClientApi;
  private readonly storage: StudioStorage;

  constructor(client: PxlClientApi, storage: StudioStorage, starter: StoredStudio) {
    this.client = client;
    this.storage = storage;
    const doc = storage.load() ?? starter;
    this.snapshot = { ...doc, build: null, building: true, version: 0, selected: null, replay: 0 };
    void this.run(doc.source, false);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): StudioSnapshot => this.snapshot;

  setTitle(title: string): void {
    this.patch({ title });
    this.persist();
  }

  /** The user typed: show the text at once, build when they pause. */
  edit(source: string): void {
    if (source === this.snapshot.source) return;
    this.patch({ source, building: true });
    this.persist();
    clearTimeout(this.typing);
    this.typing = setTimeout(() => void this.run(source, false), TYPING_PAUSE_MS);
  }

  /** Replace the whole document, e.g. with an example. */
  open(doc: StoredStudio): Promise<BuildState> {
    this.patch({ title: doc.title, selected: null });
    return this.replace(doc.source, false);
  }

  select(name: string): void {
    if (name !== this.snapshot.selected) this.patch({ selected: name });
  }

  /** The art file has content Claude has not seen, so it must read before it edits. */
  get artChanged(): boolean {
    return this.snapshot.source !== this.seenSource;
  }

  /** A new conversation starts: its Claude has seen nothing of the file. */
  forgetSeen(): void {
    this.seenSource = "";
  }

  /**
   * One asset from the latest build, cached until the next build. `full` adds animation frames
   * and painting steps; leave it off for thumbnails.
   */
  asset(name: string, full: boolean): Promise<AssetPayload | null> {
    const key = `${full ? "full" : "image"}:${name}`;
    let hit = this.payloads.get(key);
    if (!hit) {
      hit = this.client.asset(name, full).catch(() => null);
      this.payloads.set(key, hit);
    }
    return hit;
  }

  exportAsset: PxlClientApi["exportAsset"] = (...args) => this.client.exportAsset(...args);
  exportAll: PxlClientApi["exportAll"] = () => this.client.exportAll();

  /** What Claude's tools act on. */
  readonly host: StudioHost = {
    file: ART_FILE,
    getSource: () => this.snapshot.source,
    applySource: (source) => this.replace(source, true),
    markSeen: (source) => { this.seenSource = source; },
    engine: {
      preview: (...args) => this.client.preview(...args),
      ascii: (...args) => this.client.ascii(...args),
    },
  };

  dispose(): void {
    clearTimeout(this.typing);
    this.listeners.clear();
  }

  private replace(source: string, byClaude: boolean): Promise<BuildState> {
    clearTimeout(this.typing);
    this.patch({ source, building: true });
    this.persist();
    return this.run(source, byClaude);
  }

  private async run(source: string, byClaude: boolean): Promise<BuildState> {
    const id = ++this.latestBuild;
    const state = await this.client.build(source);
    // A newer build was requested meanwhile: its result is the one to show.
    if (id !== this.latestBuild) return state;
    const { selected, repainted } = pickSelection(this.snapshot.selected, state, this.snapshot.build === null);
    this.payloads.clear();
    this.patch({
      build: state, building: false, version: this.snapshot.version + 1, selected,
      replay: this.snapshot.replay + (byClaude && repainted ? 1 : 0),
    });
    return state;
  }

  private persist(): void {
    this.storage.save({ title: this.snapshot.title, source: this.snapshot.source });
  }

  private patch(change: Partial<StudioSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }
}
