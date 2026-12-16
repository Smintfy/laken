// The engine as the worker runs it: a function of source text with a small cache of built files.
// Every call builds its source if the cache does not hold it, so an answer is the same whether the
// cache is warm, evicted, or the worker was just restarted.
import { renderTiles } from "../core/render.ts";
import type { Tile } from "../core/render.ts";
import { loadSource } from "./load.ts";
import { encodePng } from "./png.ts";
import type { AssetStats, Definition, EngineApi, EngineBuild, EngineCall, EngineMethod, PreviewOptions, Rect, ViewImage, ViewOptions, ViewPart, ViewResult } from "./protocol.ts";
import { PREVIEW_TARGET_SIDE, Session, errInfo } from "./session.ts";

/** A built file holds its whole traced project, which is large. */
const CACHED_FILES = 4;
/** Frames view shows of an anim when none are asked for: a strip or a sheet row holds fewer than a grid. */
const VIEW_FRAMES = { auto: 8, strip: 8, grid: 16, sheet: 8 } as const;

export class Engine implements EngineApi {
  /** Least recently used first. */
  private sessions = new Map<string, Session>();
  private readonly capacity: number;
  private readonly file: string;

  constructor(capacity = CACHED_FILES, file = "art.js") {
    this.capacity = capacity;
    this.file = file;
  }

  private session(source: string): Session {
    let session = this.sessions.get(source);
    if (session) { this.sessions.delete(source); }
    else { session = new Session(source, this.file); }
    this.sessions.set(source, session);
    for (const old of this.sessions.keys()) {
      if (this.sessions.size <= this.capacity) { break; }
      this.sessions.delete(old);
    }
    return session;
  }

  build(source: string): EngineBuild {
    return this.session(source).build;
  }

  definitions(source: string): Array<Definition> {
    // Loading runs the file's definitions only; nothing draws until an asset is built.
    const project = loadSource(source, this.file, { console: { log() {}, info() {}, warn() {}, error() {}, debug() {} } });
    const assets = project.order.map((name): Definition => {
      const def = project.assetDef(name);
      return { name, kind: def.kind, part: name.startsWith("_"), loc: def.loc };
    });
    return [...assets, ...project.sheets.map((s): Definition => ({ name: s.name, kind: "sheet", part: false, loc: s.loc }))];
  }

  asset(source: string, name: string, full: boolean) {
    return this.session(source).asset(name, full);
  }

  ascii(source: string, name: string, frame?: number, region?: Rect) {
    return this.session(source).ascii(name, frame, region);
  }

  preview(source: string, name: string, options?: PreviewOptions) {
    return this.session(source).preview(name, options);
  }

  stats(source: string, name: string, frames?: Array<number>): AssetStats {
    return this.session(source).stats(name, frames);
  }

  view(parts: Array<ViewPart>, options: ViewOptions): ViewResult {
    const notes: Array<string> = [];
    const draw = (group: ReadonlyArray<ViewPart>, frames: number): ViewImage | null => {
      const shown: Array<{ tiles: Array<Tile>; caption: string; scale: number }> = [];
      for (const [row, part] of group.entries()) {
        try {
          shown.push(this.session(part.source).tiles(part.name, part.label, options, frames, row));
        } catch (error) {
          notes.push(`Could not show '${part.name}': ${errInfo(error).message}`);
        }
      }
      if (shown.length === 0) { return null; }
      const layouts = options.layout === "sheet" ? ["rows" as const] : options.layout === "auto" ? ["strip" as const, "grid" as const] : [options.layout];
      const most = Math.max(...shown.map((s) => s.scale));
      const tiles = shown.flatMap((s) => s.tiles);
      // Of the layouts allowed, the one that draws the frames largest; the first when they tie.
      const drawn = layouts.map((layout) => renderTiles(tiles, { layout, rulers: options.rulers, minStep: options.region ? 1 : 8, most, maxSide: PREVIEW_TARGET_SIDE }))
        .reduce((best, next) => (next && (!best || next.scale > best.scale) ? next : best), null);
      if (!drawn) {
        // Frames picked here can be fewer; frames the agent named are what it asked for.
        if (options.frames === undefined && frames > 1) { return draw(group, Math.floor(frames / 2)); }
        notes.push(`${group.map((p) => `'${p.name}'`).join(", ")} ${group.length === 1 ? "is" : "are"} too large to show at once, even at 1x. Ask for fewer frames, or a region.`);
        return null;
      }
      const at = `shown at ${drawn.scale}x${options.rulers ? ", rulers in art pixels" : ""}`;
      const caption = shown.length === 1 ? `${shown[0].caption}; ${at}` : `A sheet of ${shown.length} assets, a row each, ${at}:\n${shown.map((s) => s.caption).join("\n")}`;
      return { png: encodePng(drawn.img), scale: drawn.scale, caption };
    };
    const groups = options.layout === "sheet" ? [parts] : parts.map((p) => [p]);
    const images = groups.flatMap((group) => draw(group, VIEW_FRAMES[options.layout]) ?? []);
    // A part that cannot be shown is tried again when fewer frames are tried.
    return { images, notes: [...new Set(notes)] };
  }

  exportAsset(source: string, name: string, format: "png" | "gif", scale: number) {
    return this.session(source).exportAsset(name, format, scale);
  }

  exportAll(source: string) {
    return this.session(source).exportAll();
  }

  exportFiles(source: string, only?: Array<string>, rename?: ReadonlyMap<string, string>) {
    return this.session(source).exportFiles(only, rename);
  }
}

/** Runs a call on the engine: what the worker does with each message, and what in-process clients do directly. */
export function dispatch<M extends EngineMethod>(engine: EngineApi, call: EngineCall<M>): ReturnType<EngineApi[M]> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot relate engine[M] to Parameters<EngineApi[M]>; EngineCall<M> keeps the method and its arguments together
  const method = engine[call.method] as (...args: Parameters<EngineApi[M]>) => ReturnType<EngineApi[M]>;
  return method.call(engine, ...call.args);
}
