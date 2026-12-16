// One art node, live: its latest build, the asset on the canvas, and the repaint cue. The node's
// source lives in the board document; this is the one writer of its source, `unseen`, preview
// and build counts. The React layer subscribes to it; Claude's tools act on it through `host`.
import type { StudioHost } from "../agent/execute.ts";
import { ART_FILE } from "../agent/config.ts";
import { buildReport } from "../agent/report.ts";
import type { ArtData, ArtPreview, Author } from "../board/doc.ts";
import { written } from "../board/versions.ts";
import type { Written } from "../board/versions.ts";
import type { EngineClientApi } from "../engine/runtime/client.ts";
import type { AssetPayload, BuildState, ErrInfo, ExportFile, GameFiles } from "../engine/runtime/protocol.ts";
import { EMPTY_BASELINE, trackChanges } from "./changes.ts";
import type { Baseline } from "./changes.ts";
import { mainAsset, pickSelection } from "./selection.ts";

/** The node's slice of the board document. */
export interface ArtFile {
  /** Null once the node is gone. */
  read(): Written | null;
  write(patch: Partial<Pick<ArtData, "source" | "versions" | "wrote" | "unseen" | "preview" | "built">>): void;
}

export interface ArtStudioSnapshot {
  /** The latest finished build, or null before the first one. */
  build: BuildState | null;
  /** A build is scheduled or running. */
  building: boolean;
  /** Counts finished builds. Changes exactly when `build` does. */
  version: number;
  selected: string | null;
  /** Bumped each time Claude repaints the selected asset, so the stage shows it afresh from its first frame. */
  repaint: number;
}

const TYPING_PAUSE_MS = 250;

export class ArtStudio {
  private snapshot: ArtStudioSnapshot;
  private listeners = new Set<() => void>();
  private payloads = new Map<string, Promise<AssetPayload | null>>();
  private typing?: ReturnType<typeof setTimeout>;
  private latestBuild = 0;
  private baseline: Baseline = EMPTY_BASELINE;
  /** The source of the build on screen, when it loaded. Engine calls name it, so an answer always matches what is shown. */
  private loadedSource: string | null = null;
  private disposed = false;
  private readonly client: EngineClientApi;
  private readonly file: ArtFile;

  constructor(client: EngineClientApi, file: ArtFile) {
    this.client = client;
    this.file = file;
    const doc = file.read();
    this.snapshot = { build: null, building: doc !== null, version: 0, selected: null, repaint: 0 };
    if (doc) { void this.run(doc.source, false); }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ArtStudioSnapshot => this.snapshot;

  /** The user typed: the text is the node's source at once; it builds when they pause. */
  edit(source: string): void {
    const current = this.file.read();
    if (this.disposed || !current || current.source === source) { return; }
    this.write({ ...written(current, source, "user", Date.now()), unseen: true });
    this.patch({ building: true });
    clearTimeout(this.typing);
    this.typing = setTimeout(() => void this.run(source, false), TYPING_PAUSE_MS);
  }

  select(name: string): void {
    if (name !== this.snapshot.selected) { this.patch({ selected: name }); }
  }

  /**
   * One asset from the build on screen, cached until the next build. `full` adds animation frames
   * and painting steps; leave it off for thumbnails. Null when the build did not load.
   */
  asset(name: string, full: boolean): Promise<AssetPayload | null> {
    const source = this.loadedSource;
    if (source === null) { return Promise.resolve(null); }
    const key = `${full ? "full" : "image"}:${name}`;
    let hit = this.payloads.get(key);
    if (!hit) {
      hit = this.client.asset(source, name, full).catch(() => null);
      this.payloads.set(key, hit);
    }
    return hit;
  }

  exportAsset(name: string, format: "png" | "gif", scale: number): Promise<ExportFile> {
    return this.onLoaded((source) => this.client.exportAsset(source, name, format, scale));
  }

  exportAll(): Promise<{ file: ExportFile; lines: Array<string>; errors: Array<ErrInfo> }> {
    return this.onLoaded((source) => this.client.exportAll(source));
  }

  /** The files a game loads, of the build on screen. */
  exportFiles(only?: Array<string>): Promise<GameFiles> {
    return this.onLoaded((source) => this.client.exportFiles(source, only));
  }

  /** The source of the build on screen, when it loaded: what engine calls about this node name. */
  builtSource(): string | null {
    return this.loadedSource;
  }

  /** Makes `source`, written by Laken's model or an outside agent, the node's art, keeping the art it replaces, and waits for its build. */
  apply(source: string, by: Exclude<Author, "user">): Promise<BuildState> {
    clearTimeout(this.typing);
    const current = this.file.read();
    this.write({ ...(current ? written(current, source, by, Date.now()) : { source }), unseen: true });
    this.patch({ building: true });
    return this.run(source, true);
  }

  /** Shows `source`, which someone else made the node's art, without writing it: a tab's view of art the host keeps. */
  show(source: string, repaint: boolean): Promise<BuildState> {
    clearTimeout(this.typing);
    this.patch({ building: true });
    return this.run(source, repaint);
  }

  /** What Claude's tools act on. */
  readonly host: StudioHost = {
    file: ART_FILE,
    getSource: () => this.file.read()?.source ?? "",
    applySource: (source) => this.apply(source, "model"),
    markSeen: (source) => {
      if (this.file.read()?.source === source) { this.write({ unseen: false }); }
    },
    engine: {
      preview: (name, options) => this.onLoaded((source) => this.client.preview(source, name, options)),
      ascii: (name, frame, region) => this.onLoaded((source) => this.client.ascii(source, name, frame, region)),
    },
  };

  /** No writes to the node after this. */
  dispose(): void {
    this.disposed = true;
    clearTimeout(this.typing);
    this.listeners.clear();
  }

  /**
   * Runs an engine call about the build on screen. A file that did not load, or hung, is not sent
   * to the engine again: every call would rebuild it, and one that hangs would hang each time.
   */
  private onLoaded<T>(call: (source: string) => Promise<T>): Promise<T> {
    const source = this.loadedSource;
    return source === null ? Promise.reject(new Error(`${ART_FILE} has not built successfully yet`)) : call(source);
  }

  private async run(source: string, byClaude: boolean): Promise<BuildState> {
    const id = ++this.latestBuild;
    const built = await this.client.build(source);
    // A newer build was requested meanwhile: its result is the one to show.
    if (this.disposed || id !== this.latestBuild) { return trackChanges(this.baseline, built).state; }
    const { state, baseline } = trackChanges(this.baseline, built);
    this.baseline = baseline;
    const { selected, repainted } = pickSelection(this.snapshot.selected, state, this.snapshot.build === null);
    this.payloads.clear();
    this.loadedSource = state.status === "loaded" ? source : null;
    this.patch({
      build: state, building: false, version: this.snapshot.version + 1, selected,
      repaint: this.snapshot.repaint + (byClaude && repainted ? 1 : 0),
    });
    const { assets, errors } = buildReport(state, ART_FILE);
    this.write({ built: { assets, errors } });
    if (state.status === "loaded") { void this.writePreview(id, source, state); }
    return state;
  }

  /** The main asset at 1x, so the board can draw the node without the engine. */
  private async writePreview(id: number, source: string, state: BuildState & { status: "loaded" }): Promise<void> {
    const main = mainAsset(state.assets);
    if (!main) { return this.write({ preview: null }); }
    // A main asset with an error keeps the last picture of it.
    if (!main.result.ok) { return; }
    const { w, h } = main.result;
    const preview: ArtPreview | null = await this.client.exportAsset(source, main.name, "png", 1).then(
      (file) => ({ asset: main.name, w, h, png: file.bytes }),
      () => null,
    );
    if (preview && id === this.latestBuild) { this.write({ preview }); }
  }

  private write(patch: Parameters<ArtFile["write"]>[0]): void {
    if (!this.disposed) { this.file.write(patch); }
  }

  private patch(change: Partial<ArtStudioSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) { listener(); }
  }
}
