import { buildAsset, frameAt, gcd } from "./build.ts";
import type { BuildCtx, BuildOut } from "./build.ts";
import { OPS } from "./canvas.ts";
import { ArtError, didYouMean, wrap } from "./errors.ts";
import type { Img } from "./image.ts";
import { LightFields } from "./light.ts";
import { isFrameOpts, isItem, isLayer, isOp } from "./model.ts";
import type { AssetDef, AssetKind, AssetOpts, GroupDef, Item, Layer, LayerOpts, Op, RetouchDef, SheetDef, SheetOpts, Timeline } from "./model.ts";
import { Palette } from "./palette.ts";
import { Trace } from "./trace.ts";
import { checkArgs } from "./signatures.ts";
import { globRe, rng } from "./util.ts";

const OP_OPTS: Record<string, Array<string>> = {
  lamp: ["r", "color", "power", "z"],
  bump: ["w", "depth", "on", "where"],
  lighting: ["cell", "ambient", "ambientColor", "sky", "skyColor", "skyReach", "block", "smooth", "emit", "shape", "relief", "skyDir"],
  glow: ["where", "r", "strength", "color", "bands", "ramp"],
};

const ASSET_OPTS: Record<AssetKind, Array<keyof AssetOpts>> = {
  sprite: ["w", "h", "base", "mx", "my", "swap", "flip", "rot", "outline", "outline8", "crop", "layers"],
  scene: ["w", "h", "bg", "mx", "my", "swap", "flip", "rot", "outline", "outline8", "crop", "layers"],
  anim: ["w", "h", "base", "mx", "my", "swap", "flip", "rot", "outline", "outline8", "crop", "layers", "fps", "frames", "loop"],
};
const FRAME_OPTS = ["ms", "hold"];
const MAX_LOOP_MS = 60_000;
const LAYER_OPTS: Array<keyof LayerOpts> = ["x", "y", "hidden", "shade", "light", "density", "solid", "wall", "unlit"];
const SHEET_OPTS = ["cols", "pad"];
const RETOUCH_OPTS = ["frames"];
const MAX_FRAMES = 600;

function frameCount(tl: Timeline): number {
  return tl.durations ? tl.durations.length : Math.max(1, Math.min(MAX_FRAMES, Math.round(tl.loop / tl.step)));
}

function checkKeys(what: string, obj: object, allowed: ReadonlyArray<string>, loc?: string): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) { throw new ArtError(`${what}: unknown option '${k}'${didYouMean(k, allowed)} (allowed: ${allowed.join(", ")})`, loc); }
  }
}

function checkOpts<T extends object>(what: string, obj: object, allowed: ReadonlyArray<keyof T & string>, loc?: string): asserts obj is T {
  checkKeys(what, obj, allowed, loc);
}

/** A function art files can call. Each one checks the arguments it is given. */
export type DslBinding = (...args: Array<never>) => void;

function isPlainObject(v: unknown): v is object {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !isOp(v) && !isLayer(v);
}

function optsFirst(rest: Array<unknown>): object {
  const first = rest[0];
  if (!isPlainObject(first)) { return {}; }
  rest.shift();
  return first;
}

function checkItems(where: string, items: Array<unknown>, loc?: string): Array<Item> {
  return items.map((v, i) => {
    if (isItem(v)) { return v; }
    const what = Array.isArray(v) ? "an array (use ...spread)" : v === undefined ? "undefined (missing comma or op name?)" : `a ${typeof v}`;
    throw new ArtError(`${where}: item ${i + 1} is ${what}; items are grid strings, ops, functions or layers`, loc);
  });
}

export interface ProjectOptions {
  /** Record painting traces for seed-0 builds (live viewer). */
  trace?: boolean;
  /** A studio session only exports layers from the default build. */
  firstFrameLayersOnly?: boolean;
}

/** A stack frame as V8 hands it to Error.prepareStackTrace. */
interface CallSite {
  getScriptNameOrSourceURL(): string | null | undefined;
  getLineNumber(): number | null;
  getColumnNumber(): number | null;
  toString(): string;
}
const callSites = (_: Error, sites: unknown) => sites;
/** What `callSites` makes of `new Error().stack` under V8. */
const isCallSites = (stack: unknown): stack is Array<CallSite> => Array.isArray(stack);
const NEAR_FRAMES = 8;
const FAR_FRAMES = 60;

export class Project implements BuildCtx {
  readonly assets = new Map<string, AssetDef>();
  readonly order: Array<string> = [];
  readonly groups = new Map<string, GroupDef>();
  readonly sheets: Array<SheetDef> = [];
  /** retouch() calls by the asset they change, in the order the file made them. */
  readonly retouches = new Map<string, Array<RetouchDef>>();
  /** Art files loaded so far (absolute paths or virtual names), for locations and watching. */
  readonly files: Array<string> = [];
  pal: Palette = Palette.builtin("pico8");
  /** Set by a loader to support include(). */
  includeHook?: (path: string) => void;
  /** Set by a loader that wraps the source: how far right line 1 starts inside the wrapper. */
  shift = 0;

  lightFields: LightFields | undefined = new LightFields();
  private cache = new Map<string, BuildOut>();
  private collect: Array<Pick<Timeline, "loop" | "step">> = [];
  private building = new Set<string>();
  private cands = new Map<string, Array<string>>();
  private failed = new Map<string, ArtError>();
  private readonly options: ProjectOptions;

  constructor(opts: ProjectOptions = {}) {
    this.options = { trace: opts.trace, firstFrameLayersOnly: opts.firstFrameLayersOnly };
  }

  addFile(file: string): void {
    if (!this.files.includes(file)) { this.files.push(file); }
  }

  private at(file: string, line: string, col: string): string {
    return `${shortName(file)}:${line}:${line === "1" ? Math.max(1, Number(col) - this.shift) : col}`;
  }

  private locInLine(line: string): string | undefined {
    for (const f of this.files) {
      const i = line.indexOf(f + ":");
      if (i < 0) { continue; }
      const m = /^:(\d+):(\d+)/.exec(line.slice(i + f.length));
      if (m) { return this.at(f, m[1], m[2]); }
    }
    return undefined;
  }

  locFromStack(stack: string): string | undefined {
    for (const line of stack.split("\n")) {
      const loc = this.locInLine(line);
      if (loc) { return loc; }
    }
    return undefined;
  }

  /**
   * Where the art file made the call that the asking DSL function is answering. `own` says how many of
   * the engine's functions stand between this one and that call: the first look goes no further up.
   */
  callerLoc(own: number): string | undefined {
    const engine = own + 2;
    return this.locInFrames(engine + 1, engine) ?? this.locInFrames(NEAR_FRAMES, engine) ?? this.locInFrames(FAR_FRAMES, engine);
  }

  /** The nearest of `depth` frames that is in an art file or names one. The first `engine` are this engine's own. */
  private locInFrames(depth: number, engine: number): string | undefined {
    // oxlint-disable-next-line typescript/unbound-method -- kept only to be put back as it was, never called here
    const limit = Error.stackTraceLimit, prepare = Error.prepareStackTrace;
    Error.stackTraceLimit = depth;
    // V8 hands over the frames themselves, which saves writing them all out as text and
    // searching it. Other engines ignore this and give the text.
    Error.prepareStackTrace = callSites;
    let stack: unknown;
    try { stack = new Error().stack; } finally {
      Error.prepareStackTrace = prepare;
      Error.stackTraceLimit = limit;
    }
    if (!isCallSites(stack)) { return this.locFromStack(typeof stack === "string" ? stack : ""); }
    for (const [depthOfSite, site] of stack.entries()) {
      const file = site.getScriptNameOrSourceURL(), ours = !!file && this.files.includes(file);
      const line = ours ? site.getLineNumber() : null, col = ours ? site.getColumnNumber() : null;
      // A frame that is not in an art file can still name one, as code made by eval does. The engine's own
      // frames never do, and writing a frame out to search it costs more than all the rest of this.
      const loc = file && line !== null && col !== null ? this.at(file, String(line), String(col))
        : ours || depthOfSite >= engine ? this.locInLine(site.toString()) : undefined;
      if (loc) { return loc; }
    }
    return undefined;
  }

  /** Functions visible to art files. */
  env(): Record<string, DslBinding> {
    const env: Record<string, DslBinding> = {};
    const define = (kind: AssetKind, name: unknown, rest: Array<unknown>) => {
      const loc = this.callerLoc(2);
      if (typeof name !== "string" || !name) { throw new ArtError(`${kind} needs a name string first`, loc); }
      const prev = this.assets.get(name) ?? this.groups.get(name);
      if (prev) { throw new ArtError(`'${name}' is already defined at ${prev.loc}`, loc); }
      const opts = optsFirst(rest);
      checkOpts<AssetOpts>(`${kind} '${name}'`, opts, ASSET_OPTS[kind], loc);
      const items = checkItems(`${kind} '${name}'`, rest, loc);
      this.assets.set(name, { kind, name, opts, items, pal: this.pal, loc });
      this.order.push(name);
    };

    env.use = (p: unknown) => {
      if (Array.isArray(p)) {
        if (!p.every((c): c is string | number => typeof c === "string" || typeof c === "number")) { throw new ArtError('use(["#hex", ...]): palette colors are "#rrggbb" strings or numbers', this.callerLoc(1)); }
        this.pal = Palette.fromColors(p);
      }
      else if (typeof p === "string") { this.pal = Palette.builtin(p); }
      else { throw new ArtError('use("pico8") or use(["#000", "#fff", ...])', this.callerLoc(1)); }
    };
    env.pal = (aliases: Record<string, string | number>) => {
      try { this.pal = this.pal.extend(aliases); } catch (error) { throw wrap(error).within("pal", this.callerLoc(1)); }
    };
    env.ramps = (...ramps: Array<string>) => {
      try { this.pal = this.pal.withRamps(ramps); } catch (error) { throw wrap(error).within("ramps", this.callerLoc(1)); }
    };
    env.sprite = (name: unknown, ...rest: Array<unknown>) => define("sprite", name, rest);
    env.anim = (name: unknown, ...rest: Array<unknown>) => define("anim", name, rest);
    env.frame = (...args: Array<unknown>): Op => {
      const loc = this.callerLoc(1);
      const first = args[0];
      if (isPlainObject(first)) {
        checkKeys("frame", first, FRAME_OPTS, loc);
        if (!isFrameOpts(first)) { throw new ArtError("frame: ms and hold must be numbers", loc); }
      }
      checkItems("frame", isPlainObject(first) ? args.slice(1) : args, loc);
      return { __op: true, name: "frame", args, loc };
    };
    env.scene = (name: unknown, ...rest: Array<unknown>) => define("scene", name, rest);
    env.layer = (name: unknown, ...rest: Array<unknown>): Layer => {
      const loc = this.callerLoc(1);
      if (typeof name !== "string") { throw new ArtError("layer needs a name string first", loc); }
      const opts = optsFirst(rest);
      checkOpts<LayerOpts>(`layer '${name}'`, opts, LAYER_OPTS, loc);
      return { __layer: true, name, opts, items: checkItems(`layer '${name}'`, rest, loc), loc };
    };
    env.group = (name: unknown, members: unknown) => {
      const loc = this.callerLoc(1);
      if (typeof name !== "string" || !Array.isArray(members) || !members.every((m) => typeof m === "string")) {
        throw new ArtError('group("name", ["a", "b*", ...])', loc);
      }
      const prev = this.assets.get(name) ?? this.groups.get(name);
      if (prev) { throw new ArtError(`'${name}' is already defined at ${prev.loc}`, loc); }
      this.groups.set(name, { name, members, loc });
    };
    env.sheet = (name: unknown, entries: unknown, opts: SheetOpts = {}) => {
      const loc = this.callerLoc(1);
      if (typeof name !== "string" || !Array.isArray(entries) || !entries.every((e): e is string => typeof e === "string")) {
        throw new ArtError('sheet("name", ["a", "b*"], { cols, pad })', loc);
      }
      checkKeys(`sheet '${name}'`, opts, SHEET_OPTS, loc);
      this.sheets.push({ name, entries, opts, loc });
    };
    env.retouch = (name: unknown, ...rest: Array<unknown>) => {
      const loc = this.callerLoc(1);
      if (typeof name !== "string" || !name) { throw new ArtError("retouch needs an asset name first", loc); }
      const opts = optsFirst(rest);
      checkKeys(`retouch '${name}'`, opts, RETOUCH_OPTS, loc);
      const frames: unknown = "frames" in opts ? opts.frames : undefined;
      if (frames !== undefined && (!Array.isArray(frames) || !frames.every((f): f is number => Number.isInteger(f) && f >= 0))) {
        throw new ArtError(`retouch '${name}': frames must be frame numbers, as in { frames: [0, 2] }`, loc);
      }
      const items = checkItems(`retouch '${name}'`, rest, loc);
      if (items.some((v) => isLayer(v) || (isOp(v) && v.name === "frame"))) {
        throw new ArtError(`retouch '${name}': layers and frame() go in the asset itself; retouch takes ops, run on its finished image`, loc);
      }
      const list = this.retouches.get(name) ?? [];
      list.push({ items, frames, loc });
      this.retouches.set(name, list);
    };
    env.include = (path: unknown) => {
      if (typeof path !== "string") { throw new ArtError('include("other.js")', this.callerLoc(1)); }
      if (!this.includeHook) { throw new ArtError("include() is not available here", this.callerLoc(1)); }
      this.includeHook(path);
    };
    env.rng = (seed?: number) => rng(seed);

    for (const name of [...OPS, "clip", "lighting", "glow"]) {
      env[name] = (...args: Array<unknown>): Op => {
        const loc = this.callerLoc(1);
        try {
          checkArgs(name, args);
          const o = args.at(-1);
          if (OP_OPTS[name] && isPlainObject(o)) { checkKeys(name, o, OP_OPTS[name]); }
        } catch (error) { throw wrap(error).within(name, loc); }
        if (name === "clip") { checkItems("clip", args.slice(1), loc); }
        return { __op: true, name, args, loc };
      };
    }
    return env;
  }

  candidates(name: string, depth = 0): Array<string> {
    const hit = this.cands.get(name);
    if (hit) { return hit; }
    if (typeof name !== "string") { throw new ArtError(`asset name must be a string, got ${typeof name}`); }
    if (depth > 8) { throw new ArtError(`group nesting too deep at '${name}'`); }
    let list: Array<string> = [];
    const g = this.groups.get(name);
    if (g) { for (const m of g.members) { list.push(...this.candidates(m, depth + 1)); } }
    else if (name.includes("*")) {
      const re = globRe(name);
      list = this.order.filter((n) => re.test(n));
    } else { list = [name]; }
    if (!list.length) { throw new ArtError(`'${name}' matches no assets`); }
    this.cands.set(name, list);
    return list;
  }

  image(name: string, seed = 0, t = 0, track = true): Img {
    return this.build(name, seed, t, track).img;
  }

  timeline(name: string, seed = 0): Timeline | undefined {
    return this.build(name, seed, 0, false).anim;
  }

  /**
   * Build an asset at time t (ms). Still assets ignore t. Unless `track` is false, an animated
   * result makes the asset being built around this call animated too.
   */
  build(name: string, seed = 0, t = 0, track = true): BuildOut {
    const first = this.buildAt(name, seed, 0);
    const tl = first.anim;
    const acc = this.collect.at(-1);
    if (tl && track && acc) {
      acc.loop = acc.loop ? Math.min(MAX_LOOP_MS, lcm(acc.loop, tl.loop)) : tl.loop;
      acc.step = acc.step ? gcd(acc.step, tl.step) : tl.step;
    }
    if (!tl || t === 0) { return first; }
    const tt = tl.once ? Math.min(Math.max(0, t), tl.loop) : ((t % tl.loop) + tl.loop) % tl.loop;
    return tt === 0 ? first : this.buildAt(name, seed, tt);
  }

  /** One full loop of an animated asset as [{ img, ms }]; [] for still assets. */
  frames(name: string, seed = 0, max = 600): Array<{ img: Img; ms: number }> {
    const tl = this.build(name, seed).anim;
    if (!tl) { return []; }
    if (tl.durations) {
      let t = 0;
      return tl.durations.map((ms) => {
        const f = { img: this.build(name, seed, t).img, ms };
        t += ms;
        return f;
      });
    }
    const n = Math.max(1, Math.min(max, Math.round(tl.loop / tl.step)));
    return Array.from({ length: n }, (_, i) => ({ img: this.build(name, seed, i * tl.step).img, ms: tl.step }));
  }

  private buildAt(name: string, seed: number, t: number): BuildOut {
    const key = (seed === 0 ? name : `${name}@${seed}`) + (t ? `#${t}` : "");
    const hit = this.cache.get(key);
    if (hit) { return hit; }
    const def = this.assetDef(name);
    const failed = this.failed.get(key);
    if (failed) { throw new ArtError(`depends on '${name}', which failed`); }
    if (this.building.has(name)) { throw new ArtError(`reference cycle through '${name}'`); }
    this.building.add(name);
    const acc = { loop: 0, step: 0 };
    this.collect.push(acc);
    const edits = this.retouches.get(name);
    try {
      const retouching = edits && { edits, frame: this.frameIndex(name, seed, t) };
      const out = buildAsset(this, def, seed, this.options.trace && seed === 0 && t === 0 ? new Trace() : undefined, t, retouching);
      if (!out.anim && acc.loop) { out.anim = { loop: acc.loop, step: acc.step }; }
      if (edits && t === 0) { checkFrames(name, edits, out.anim); }
      if (this.options.firstFrameLayersOnly && (seed !== 0 || t !== 0)) { out.layers = []; }
      this.cache.set(key, out);
      return out;
    } catch (error) {
      const err = wrap(error, (s) => this.locFromStack(s)).within(`${def.kind} '${name}'`, def.loc);
      this.failed.set(key, err);
      throw err;
    } finally {
      this.collect.pop();
      this.building.delete(name);
    }
  }

  private frameIndex(name: string, seed: number, t: number): number {
    const tl = t === 0 ? undefined : this.cache.get(seed === 0 ? name : `${name}@${seed}`)?.anim;
    if (!tl) { return 0; }
    return tl.durations ? frameAt({ ...tl, durations: tl.durations }, t) : Math.floor(t / tl.step);
  }

  /** Throws at the first retouch() of an asset the file does not define. */
  checkRetouches(): void {
    for (const [name, list] of this.retouches) {
      if (!this.assets.has(name)) { throw new ArtError(`retouch: no asset is named '${name}'${didYouMean(name, this.order)}`, list[0].loc); }
    }
  }

  /** The definition of asset `name`. Throws when no asset has that name. */
  assetDef(name: string): AssetDef {
    const def = this.assets.get(name);
    if (def) { return def; }
    if (this.groups.has(name) || name.includes("*")) {
      throw new ArtError(`'${name}' is a group/glob: use it in stamp, tile, pattern, tilemap, scatter or wire hang`);
    }
    throw new ArtError(`unknown asset '${name}'${didYouMean(name, this.order)}`);
  }

  /** Exported asset names (no "_" prefix), in definition order. */
  exported(): Array<string> {
    return this.order.filter((n) => !n.startsWith("_"));
  }

  /** Expand a sheet's entries: globs match exported names, groups expand to members. */
  sheetNames(s: SheetDef): Array<string> {
    const out = new Set<string>();
    for (const e of s.entries) {
      if (e.includes("*")) {
        const re = globRe(e);
        for (const name of this.order) { if (!name.startsWith("_") && re.test(name)) { out.add(name); } }
      } else if (this.groups.has(e)) { for (const name of this.candidates(e)) { out.add(name); } }
      else { out.add(e); }
    }
    return [...out];
  }
}

function checkFrames(name: string, edits: ReadonlyArray<RetouchDef>, tl: Timeline | undefined): void {
  for (const { frames, loc } of edits) {
    if (!frames) { continue; }
    if (!tl) { throw new ArtError(`retouch '${name}': frames is for animated assets, and '${name}' has one picture`, loc); }
    const last = frameCount(tl) - 1, past = frames.find((f) => f > last);
    if (past !== undefined) { throw new ArtError(`retouch '${name}': frame ${past} is past its last frame, ${last}`, loc); }
  }
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b;
}

function shortName(f: string): string {
  return f.replace(/^.*[\\/]/, "");
}
