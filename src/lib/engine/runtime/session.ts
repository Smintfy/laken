// One art file, built once: the build result and answers about it.
import { zipSync } from "fflate";
import type { BuildOut } from "../core/build.ts";
import { ArtError, wrap } from "../core/errors.ts";
import type { Img } from "../core/image.ts";
import type { AssetDef } from "../core/model.ts";
import type { Project } from "../core/project.ts";
import { ascii, packSheet, preview, previewScale, withRulers } from "../core/render.ts";
import { encodeGif } from "./gif.ts";
import { loadSource } from "./load.ts";
import type { ArtConsole } from "./load.ts";
import { buildOutputs } from "./outputs.ts";
import { encodePng } from "./png.ts";
import type { AssetPayload, AssetResult, EngineAsset, EngineBuild, ErrInfo, ExportFile, GameFiles, PreviewImage, PreviewOptions, Rect, SheetInfo } from "./protocol.ts";

const MAX_LOG_LINES = 200;
const MAX_LOG_CHARS = 500;
/** Animation frames sent to the viewer for one asset. */
const MAX_ANIM_FRAMES = 240;
/** A preview is for a vision model: past these sizes the API downscales or rejects the image. */
const PREVIEW_TARGET_SIDE = 1568;
const PREVIEW_MAX_SIDE = 2000;
const PREVIEW_MAX_FRAMES = 8;
/** A preview of a region is a zoom, so it may go past previewScale's usual most to show single pixels large. */
const ZOOM_MAX_SCALE = 32;

/** The whole pixels of a w x h image that `region` covers. Throws when it covers none. */
function clip([x, y, w, h]: Rect, iw: number, ih: number): Rect {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(iw, x0 + Math.max(0, Math.floor(w))), y1 = Math.min(ih, y0 + Math.max(0, Math.floor(h)));
  if (x1 <= x0 || y1 <= y0) { throw new ArtError(`region [${x}, ${y}, ${w}, ${h}] is outside the ${iw}x${ih} image`); }
  return [x0, y0, x1 - x0, y1 - y0];
}

/**
 * Cut an ascii dump down to a region, keeping the real x/y of every pixel. A dump is one or two
 * ruler lines behind a 4-space margin, then a row per y behind its number.
 */
function cropAscii(text: string, img: Img, region: Rect): string {
  const [x0, y0, w, h] = clip(region, img.w, img.h), x1 = x0 + w, y1 = y0 + h;
  const lines = text.split("\n");
  const rulers = lines.length - img.h;
  const cut = (line: string, margin: number) => line.slice(0, margin) + line.slice(margin + x0, margin + x1);
  // A row's margin is its number padded to 3 and a space, so rows from 1000 on have a wider one.
  const rows = lines.slice(rulers + y0, rulers + y1).map((line, i) => cut(line, String(y0 + i).padStart(3).length + 1));
  return [`region x ${x0}..${x1 - 1}, y ${y0}..${y1 - 1}`, ...lines.slice(0, rulers).map((line) => cut(line, 4)), ...rows].join("\n");
}

export function errInfo(e: unknown): ErrInfo {
  const err = wrap(e);
  return { message: err.message, loc: err.loc };
}

/** Hash of an asset's own definition (items, options, palette), ignoring locations. */
function fingerprint(def: AssetDef): string {
  const text = JSON.stringify([def.opts, def.items, def.pal.table(), def.pal.ramps], (k: string, v: unknown) =>
    k === "loc" ? undefined : typeof v === "function" ? String(v) : v);
  // Two FNV-1a lanes: a collision would hide an edit, and the text itself is too big to post for every asset.
  let a = 0x81_1c_9d_c5, b = 0x01_00_01_93 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01_00_01_93);
    b = Math.imul(b ^ c, 0x01_00_01_9d);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function logLine(args: Array<unknown>): string {
  const text = args.map((a) => {
    if (typeof a === "string") { return a; }
    try { return JSON.stringify(a) ?? String(a); } catch { return String(a); }
  }).join(" ");
  return text.length > MAX_LOG_CHARS ? text.slice(0, MAX_LOG_CHARS) + "…" : text;
}

export class Session {
  readonly file: string;
  readonly build: EngineBuild;
  private readonly project?: Project;

  constructor(source: string, file = "art.js") {
    this.file = file;
    const t0 = performance.now();
    const logs: Array<string> = [];
    const log = (...args: Array<unknown>) => { if (logs.length < MAX_LOG_LINES) { logs.push(logLine(args)); } };
    const artConsole: ArtConsole = { log, info: log, warn: log, error: log, debug: log };
    const done = () => Math.round(performance.now() - t0);

    let project: Project;
    try {
      project = loadSource(source, this.file, { trace: true, console: artConsole });
    } catch (error) {
      this.build = { status: "failed", ms: done(), logs, error: errInfo(error) };
      return;
    }
    this.project = project;

    const assets: Array<EngineAsset> = project.order.map((name) => {
      const def = project.assetDef(name);
      return { name, kind: def.kind, part: name.startsWith("_"), loc: def.loc, print: fingerprint(def), result: this.assetResult(project, name) };
    });

    const sheets: Array<SheetInfo> = project.sheets.map((s) => {
      try {
        const items = project.sheetNames(s).flatMap((name) => {
          const frames = project.frames(name);
          return frames.length ? frames.map((f) => ({ name, img: f.img })) : [{ name, img: project.image(name) }];
        });
        if (!items.length) { throw new ArtError("sheet is empty (no entries matched)"); }
        const { sheet } = packSheet(items, s.opts.cols, s.opts.pad);
        return { name: s.name, loc: s.loc, result: { ok: true, w: sheet.w, h: sheet.h, frames: items.length } };
      } catch (error) {
        return { name: s.name, loc: s.loc, result: { ok: false, error: errInfo(wrap(error).within(`sheet '${s.name}'`, s.loc)) } };
      }
    });

    const groups = [...project.groups.values()].map((g) => ({ name: g.name, members: g.members }));
    this.build = { status: "loaded", ms: done(), logs, assets, groups, sheets };
  }

  private assetResult(project: Project, name: string): AssetResult {
    try {
      const b = project.build(name);
      // Animated assets: every frame counts, so an edit to frame 3 still shows as a change.
      const frames = b.anim ? project.frames(name) : [];
      const hash = frames.length ? frames.map((f) => f.img.hash() + f.ms).join("|") : b.img.hash();
      return { ok: true, w: b.img.w, h: b.img.h, hash, steps: b.trace?.frames.length ?? 0, frames: frames.length, loopMs: b.anim?.loop ?? 0 };
    } catch (error) {
      return { ok: false, error: errInfo(error) };
    }
  }

  /** The built project, or a ArtError explaining why there is none. */
  private loaded(): Project {
    if (!this.project) { throw new ArtError(`${this.file} has not built successfully yet`); }
    return this.project;
  }

  asset(name: string, full: boolean): AssetPayload | null {
    const project = this.project;
    const def = project?.assets.get(name);
    if (!project || !def) { return null; }
    let b: BuildOut;
    try { b = project.build(name); } catch { return null; }
    return {
      name, kind: def.kind, w: b.img.w, h: b.img.h, loc: def.loc,
      palette: def.pal.table(),
      layers: b.layers.map((l) => l.name),
      image: b.img.data,
      anim: full && b.anim ? project.frames(name, 0, MAX_ANIM_FRAMES).map((f) => ({ ms: f.ms, image: f.img.data })) : [],
      steps: full ? b.trace?.frames ?? [] : [],
    };
  }

  ascii(name: string, frame?: number, region?: Rect): string {
    const project = this.loaded();
    const def = project.assets.get(name);
    const pal = def?.pal ?? project.pal;
    const dump = (img: Img) => (region ? cropAscii(ascii(img, pal), img, region) : ascii(img, pal));
    // A scene or sprite that places an anim animates too, so every asset is asked for its frames.
    const frames = def ? project.frames(name) : [];
    if (!frames.length) {
      if (frame && def) { throw new ArtError(`'${name}' is not animated, so it has no frame ${frame}`); }
      return dump(project.image(name));
    }
    if (frame === undefined) { return frames.map((f, i) => `frame ${i} (${f.ms}ms)\n${dump(f.img)}`).join("\n\n"); }
    const f = frames[frame];
    if (!f) { throw new ArtError(`'${name}' has frames 0 to ${frames.length - 1}, not ${frame}`); }
    return `frame ${frame} (${f.ms}ms)\n${dump(f.img)}`;
  }

  preview(name: string, { rulers = false, region, frame }: PreviewOptions = {}): PreviewImage {
    const project = this.loaded();
    const b = project.build(name);
    const { w, h } = b.img;
    const cut = region ? clip(region, w, h) : undefined;
    const [cx, cy, cw, ch] = cut ?? [0, 0, w, h];
    if (Math.max(cw, ch) > PREVIEW_MAX_SIDE) {
      throw new ArtError(`${cut ? `the region of '${name}'` : `'${name}'`} is ${cw}x${ch}, too large to show as one image (the limit is ${PREVIEW_MAX_SIDE} pixels a side)`);
    }
    const loop = b.anim ? project.frames(name) : [];
    if (frame !== undefined && frame >= Math.max(1, loop.length)) {
      throw new ArtError(loop.length > 0 ? `'${name}' has frames 0 to ${loop.length - 1}, not ${frame}` : `'${name}' is not animated, so it has no frame ${frame}`);
    }
    // An anim shows as a strip of frames, evenly sampled so the strip still fits at 1x.
    const room = Math.floor((PREVIEW_TARGET_SIDE + 1) / (cw + 1));
    const count = frame === undefined && loop.length > 0 ? Math.max(1, Math.min(loop.length, PREVIEW_MAX_FRAMES, room)) : 1;
    const picked = frame === undefined
      ? Array.from({ length: count }, (_, i) => loop[Math.floor((i * loop.length) / count)]?.img ?? b.img)
      : [loop[frame]?.img ?? b.img];
    const frames = cut ? picked.map((img) => img.sub(cx, cy, cw, ch)) : picked;
    const shown = count > 1 ? packSheet(frames.map((img) => ({ name: "", img })), count, 1).sheet : frames[0];
    const most = cut ? previewScale(frames[0], 768, ZOOM_MAX_SCALE) : previewScale(b.img);
    const scale = Math.max(1, Math.min(most, Math.floor(PREVIEW_TARGET_SIDE / Math.max(shown.w, shown.h))));
    // Rulers count x from each frame's left edge, so the grid's darker columns do too.
    const grid = preview(shown, scale, rulers ? cw + 1 : Infinity, [cx, cy]);
    // A zoom numbers every pixel the numbers have room for; a whole asset only every 8th, where the grid's darker lines fall.
    const img = rulers ? withRulers(grid, scale, cw, { frames: count, origin: [cx, cy], minStep: cut ? 1 : 8 }) : grid;
    return {
      name, w, h, scale, frames: count, totalFrames: Math.max(1, loop.length), png: encodePng(img),
      ...(cut ? { region: cut } : null), ...(frame === undefined ? null : { frame }),
    };
  }

  exportAsset(name: string, format: "png" | "gif", scale: number): ExportFile {
    const project = this.loaded();
    const s = Math.max(1, Math.floor(scale));
    const suffix = s === 1 ? "" : `@${s}x`;
    if (format === "png") { return { filename: `${name}${suffix}.png`, mime: "image/png", bytes: encodePng(project.image(name).scale(s)) }; }
    const frames = project.frames(name);
    if (!frames.length) { throw new ArtError(`'${name}' is not animated, so it has no GIF`); }
    return { filename: `${name}${suffix}.gif`, mime: "image/gif", bytes: encodeGif(frames.map((f) => ({ img: f.img.scale(s), ms: f.ms }))) };
  }

  exportAll(): { file: ExportFile; lines: Array<string>; errors: Array<ErrInfo> } {
    const out = buildOutputs(this.loaded(), { preview: false });
    // PNG and GIF are already compressed, so the archive only stores them.
    const zip = zipSync(Object.fromEntries(out.files.map((f) => [f.path, f.bytes])), { level: 0 });
    const stem = this.file.replace(/\.js$/, "");
    return { file: { filename: `${stem}.zip`, mime: "application/zip", bytes: zip }, lines: out.lines, errors: out.errors.map(errInfo) };
  }

  exportFiles(only?: Array<string>, rename?: ReadonlyMap<string, string>): GameFiles {
    const out = buildOutputs(this.loaded(), { only, rename, preview: false, gif: false, folders: false });
    return { files: out.files, lines: out.lines, errors: out.errors.map(errInfo) };
  }
}
