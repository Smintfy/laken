// The engine as the worker runs it: a function of source text with a small cache of built files.
// Every call builds its source if the cache does not hold it, so an answer is the same whether the
// cache is warm, evicted, or the worker was just restarted.
import { parseHex } from "../core/color.ts";
import { difference, frameOf } from "../core/inspect.ts";
import { validate } from "../core/validate.ts";
import type { Allowed, Check, Part } from "../core/validate.ts";
import type { Box, Difference, Pictures } from "../core/inspect.ts";
import { Img } from "../core/image.ts";
import { changes, previewScale, renderTiles } from "../core/render.ts";
import type { Point, Tile } from "../core/render.ts";
import { parse } from "acorn";
import { loadSource } from "./load.ts";
import { encodePng } from "./png.ts";
import { retouchSource } from "./retouch.ts";
import type { AssetStats, ComparePair, CompareResult, CompareSide, Definition, EngineApi, EngineBuild, EngineCall, EngineMethod, PairDiff, PreviewOptions, Rect, RetouchOp, ValidateAgainst, ValidatePart, ValidateResult, ViewImage, ViewOptions, ViewPart, ViewResult } from "./protocol.ts";
import { PREVIEW_TARGET_SIDE, Session, ZOOM_MAX_SCALE, clip, errInfo } from "./session.ts";

/** A built file holds its whole traced project, which is large. */
const CACHED_FILES = 4;
/** Frames view shows of an anim when none are asked for: a strip or a sheet row holds fewer than a grid. */
const VIEW_FRAMES = { auto: 8, strip: 8, grid: 16, sheet: 8 } as const;
/** Rows of the compare image, and frames and colors listed for one pair. */
const COMPARE_ROWS = 8, COMPARE_FRAMES = 24, COMPARE_COLORS = 32;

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
    const span = statementLines(source);
    const assets = project.order.map((name): Definition => {
      const def = project.assetDef(name);
      const retouched = (project.retouches.get(name) ?? []).flatMap((r) => { const { lines } = span(r.loc); return lines ? [lines] : []; });
      return { name, kind: def.kind, part: name.startsWith("_"), loc: def.loc, ...span(def.loc), ...(retouched.length > 0 && { retouched }) };
    });
    return [...assets, ...project.sheets.map((s): Definition => ({ name: s.name, kind: "sheet", part: false, loc: s.loc, ...span(s.loc) }))];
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

  compare(pairs: Array<ComparePair>, region?: Rect): CompareResult {
    const rows: Array<{ tiles: Array<Tile>; scale: number }> = [];
    const diffs = pairs.map(({ a, b }): PairDiff | { error: string } => {
      try {
        const whole = [this.session(a.source).pictures(a.name, a.frame), this.session(b.source).pictures(b.name, b.frame)] as const;
        const { pa, pb, origin } = within(...whole, region);
        const d = difference(pa, pb);
        const byFrame = pa.frames !== undefined || pb.frames !== undefined;
        const diff = pairDiff(...whole, d, byFrame, origin);
        if (d.count > 0 && rows.length < COMPARE_ROWS) {
          rows.push(compareRow(a, b, pa, pb, d.most, origin, region !== undefined, rows.length));
          diff.shown = byFrame ? { frame: d.most } : {};
        }
        return diff;
      } catch (error) {
        return { error: errInfo(error).message };
      }
    });
    if (rows.length === 0) { return { pairs: diffs, image: null, notes: [] }; }
    const most = Math.max(...rows.map((r) => r.scale));
    const drawn = renderTiles(rows.flatMap((r) => r.tiles), { layout: "rows", rulers: true, minStep: region ? 1 : 8, most, maxSide: PREVIEW_TARGET_SIDE });
    if (!drawn) { return { pairs: diffs, image: null, notes: ["What differs is too large to show at once, even at 1x. Compare fewer assets, or a region."] }; }
    const caption = `A, then B, then B again faded with every pixel that differs from A in magenta; ${rows.length > 1 ? "a row per pair, " : ""}shown at ${drawn.scale}x, rulers in art pixels`;
    return { pairs: diffs, image: { png: encodePng(drawn.img), scale: drawn.scale, caption }, notes: [] };
  }

  retouch(source: string, ops: Array<RetouchOp>): { source: string } | { problem: string } {
    let project;
    try {
      project = loadSource(source, this.file, { console: { log() {}, info() {}, warn() {}, error() {}, debug() {} } });
    } catch (error) {
      return { problem: `${this.file} does not load, so its assets cannot be edited: ${errInfo(error).message}` };
    }
    return retouchSource(project, source, ops);
  }

  validate(parts: Array<ValidatePart>, checks: Array<Check>, against?: ValidateAgainst): ValidateResult {
    const errors: ValidateResult["errors"] = [], built: Array<{ at: number; part: Part; allowed: Allowed }> = [];
    const fixed: Allowed | undefined = against && {
      colors: "colors" in against ? new Set(against.colors.flatMap((hex) => parseHex(hex) ?? [])) : this.session(against.source).paletteColors(),
      what: against.what,
    };
    for (const [at, { source, name }] of parts.entries()) {
      try {
        const session = this.session(source);
        built.push({ at, part: session.part(name), allowed: fixed ?? { colors: session.paletteColors(), what: "the file's palettes" } });
      } catch (error) {
        errors.push({ part: at, error: errInfo(error).message });
      }
    }
    const findings = validate(built.map((b) => b.part), new Set(checks), built.map((b) => b.allowed));
    return { findings: findings.map((f) => ({ ...f, parts: f.parts.map((i) => built[i].at) })), errors };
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

/** For a location in `source` ("art.js:12:3"), the lines of the top-level statement around it. */
function statementLines(source: string): (loc: string | undefined) => { lines?: [number, number] } {
  // The file has just loaded, so it parses; a statement's lines are 1-based, as locations are.
  const body = parse(source, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, locations: true }).body;
  return (loc) => {
    const line = Number(/:(\d+):\d+$/.exec(loc ?? "")?.[1]);
    const statement = body.find((s) => s.loc && s.loc.start.line <= line && line <= s.loc.end.line);
    return statement?.loc ? { lines: [statement.loc.start.line, statement.loc.end.line] } : {};
  };
}

/** A side's size, and its frame count when its frames are compared one by one. */
const sideOf = (p: Pictures) => ({ size: [p.images[0].w, p.images[0].h] as [number, number], ...(p.frames !== undefined && { frames: p.frames }) });

/** Both sides cut to `region` of the canvas they share, and the corner of the cut. Without a region, the sides as they are. */
function within(pa: Pictures, pb: Pictures, region: Rect | undefined): { pa: Pictures; pb: Pictures; origin: Point } {
  if (!region) { return { pa, pb, origin: [0, 0] }; }
  const w = Math.max(pa.images[0].w, pb.images[0].w), h = Math.max(pa.images[0].h, pb.images[0].h);
  const [x, y, cw, ch] = clip(region, w, h);
  const cut = (p: Pictures): Pictures => ({ ...p, images: p.images.map((img) => {
    const canvas = new Img(w, h);
    canvas.blit(img, 0, 0);
    return canvas.sub(x, y, cw, ch);
  }) });
  return { pa: cut(pa), pb: cut(pb), origin: [x, y] };
}

/** `d`, counted in a cut that starts at `origin`, as the agent reads it: boxes in the asset's pixels, frames and colors past their limits counted, not listed. */
function pairDiff(pa: Pictures, pb: Pictures, d: Difference, byFrame: boolean, [ox, oy]: Point): PairDiff {
  const moved = (box: Box): Box => (box && [box[0] + ox, box[1] + oy, box[2], box[3]]);
  const differ = d.each.filter((e) => e.count > 0);
  const kept = new Set(differ.toSorted((x, y) => y.count - x.count).slice(0, COMPARE_FRAMES));
  return {
    a: sideOf(pa), b: sideOf(pb), changed: d.count, bbox: moved(d.box),
    ...(byFrame && { each: differ.filter((e) => kept.has(e)).map((e) => ({ frame: e.frame, changed: e.count, bbox: moved(e.box) })) }),
    ...(byFrame && differ.length > COMPARE_FRAMES && { moreFrames: differ.length - COMPARE_FRAMES }),
    added: d.added.slice(0, COMPARE_COLORS), removed: d.removed.slice(0, COMPARE_COLORS),
    ...(d.added.length > COMPARE_COLORS && { moreAdded: d.added.length - COMPARE_COLORS }),
    ...(d.removed.length > COMPARE_COLORS && { moreRemoved: d.removed.length - COMPARE_COLORS }),
  };
}

/** A row of the compare image: a's frame, b's, and b's with the pixels that differ from a highlighted. A cut starts at `origin`. */
function compareRow(a: CompareSide, b: CompareSide, pa: Pictures, pb: Pictures, frame: number, origin: Point, cut: boolean, row: number): { tiles: Array<Tile>; scale: number } {
  const ia = frameOf(pa, frame), ib = frameOf(pb, frame);
  const tag = (side: CompareSide, p: Pictures) => {
    const at = p.frames !== undefined ? frame : side.frame;
    return at === undefined ? side.label : `${side.label} #${at}`;
  };
  const tiles: Array<Tile> = [
    { img: ia, label: tag(a, pa), origin, row },
    { img: ib, label: tag(b, pb), origin, row },
    { img: changes(ia, ib), label: "changes", origin, row },
  ];
  return { tiles, scale: previewScale(tiles[2].img, 768, cut ? ZOOM_MAX_SCALE : 16) };
}

/** Runs a call on the engine: what the worker does with each message, and what in-process clients do directly. */
export function dispatch<M extends EngineMethod>(engine: EngineApi, call: EngineCall<M>): ReturnType<EngineApi[M]> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot relate engine[M] to Parameters<EngineApi[M]>; EngineCall<M> keeps the method and its arguments together
  const method = engine[call.method] as (...args: Parameters<EngineApi[M]>) => ReturnType<EngineApi[M]>;
  return method.call(engine, ...call.args);
}
