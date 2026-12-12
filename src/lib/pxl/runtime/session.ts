// One art file being worked on: build it, remember what changed since the last build, and answer
// questions about the result. Ported from the state half of claude-pxl's live server
// (src/node/server.ts) and its CLI's ascii command.
import { zipSync } from "fflate";
import type { BuildOut } from "../core/build.ts";
import { PxError, wrap } from "../core/errors.ts";
import type { Img } from "../core/image.ts";
import type { AssetDef } from "../core/model.ts";
import type { Project } from "../core/project.ts";
import { ascii, packSheet, preview, previewScale } from "../core/render.ts";
import { encodeGif } from "./gif.ts";
import { type ArtConsole, loadSource } from "./load.ts";
import { buildOutputs } from "./outputs.ts";
import { encodePng } from "./png.ts";
import type { AssetInfo, AssetPayload, AssetResult, BuildState, ErrInfo, ExportFile, PreviewImage, PxlApi, Rect, SheetInfo } from "./protocol.ts";

const MAX_LOG_LINES = 200;
const MAX_LOG_CHARS = 500;
/** Animation frames sent to the viewer for one asset. */
const MAX_ANIM_FRAMES = 240;
/** A preview is for a vision model: past these sizes the API downscales or rejects the image. */
const PREVIEW_TARGET_SIDE = 1568;
const PREVIEW_MAX_SIDE = 2000;
const PREVIEW_MAX_FRAMES = 8;

/**
 * Cut an ascii dump down to a region, keeping the real x/y of every pixel. A dump is one or two
 * ruler lines behind a 4-space margin, then a row per y behind its number.
 */
function cropAscii(text: string, img: Img, [x, y, w, h]: Rect): string {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.w, x0 + Math.max(0, Math.floor(w))), y1 = Math.min(img.h, y0 + Math.max(0, Math.floor(h)));
  if (x1 <= x0 || y1 <= y0) throw new PxError(`region [${x}, ${y}, ${w}, ${h}] is outside the ${img.w}x${img.h} image`);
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

/** Text fingerprint of an asset's own definition (items, options, palette), ignoring locations. */
function fingerprint(def: AssetDef): string {
  return JSON.stringify([def.opts, def.items, def.pal.table(), def.pal.ramps], (k, v) =>
    k === "loc" ? undefined : typeof v === "function" ? String(v) : v);
}

function logLine(args: unknown[]): string {
  const text = args.map((a) => {
    if (typeof a === "string") return a;
    try { return JSON.stringify(a) ?? String(a); } catch { return String(a); }
  }).join(" ");
  return text.length > MAX_LOG_CHARS ? text.slice(0, MAX_LOG_CHARS) + "…" : text;
}

export class Session implements PxlApi {
  readonly file: string;
  private project?: Project;
  private hashes = new Map<string, string>();
  private prints = new Map<string, string>();

  constructor(file = "art.px.js") {
    this.file = file;
  }

  build(source: string): BuildState {
    const t0 = performance.now();
    const logs: string[] = [];
    const log = (...args: unknown[]) => { if (logs.length < MAX_LOG_LINES) logs.push(logLine(args)); };
    const artConsole: ArtConsole = { log, info: log, warn: log, error: log, debug: log };
    const done = () => Math.round(performance.now() - t0);

    let project: Project;
    try {
      project = loadSource(source, this.file, { trace: true, console: artConsole });
    } catch (e) {
      this.project = undefined;
      return { status: "failed", ms: done(), logs, error: errInfo(e) };
    }
    this.project = project;

    const firstBuild = this.prints.size === 0;
    const assets: AssetInfo[] = project.order.map((name) => {
      const def = project.assets.get(name)!;
      const print = fingerprint(def);
      const edited = !firstBuild && this.prints.get(name) !== print;
      this.prints.set(name, print);
      const result = this.assetResult(project, name);
      const changed = !result.ok || this.hashes.get(name) !== result.hash;
      if (result.ok) this.hashes.set(name, result.hash);
      else this.hashes.delete(name);
      return { name, kind: def.kind, part: name.startsWith("_"), loc: def.loc, changed, edited, result };
    });
    for (const name of [...this.prints.keys()]) if (!project.assets.has(name)) { this.prints.delete(name); this.hashes.delete(name); }

    const sheets: SheetInfo[] = project.sheets.map((s) => {
      try {
        const items = project.sheetNames(s).flatMap((name) => {
          const frames = project.frames(name);
          return frames.length ? frames.map((f) => ({ name, img: f.img })) : [{ name, img: project.image(name) }];
        });
        if (!items.length) throw new PxError("sheet is empty (no entries matched)");
        const { sheet } = packSheet(items, s.opts.cols, s.opts.pad);
        return { name: s.name, loc: s.loc, result: { ok: true, w: sheet.w, h: sheet.h, frames: items.length } };
      } catch (e) {
        return { name: s.name, loc: s.loc, result: { ok: false, error: errInfo(wrap(e).within(`sheet '${s.name}'`, s.loc)) } };
      }
    });

    const groups = [...project.groups.values()].map((g) => ({ name: g.name, members: g.members }));
    return { status: "loaded", ms: done(), logs, assets, groups, sheets };
  }

  private assetResult(project: Project, name: string): AssetResult {
    try {
      const b = project.build(name);
      // Animated assets: every frame counts, so an edit to frame 3 still shows as a change.
      const frames = b.anim ? project.frames(name) : [];
      const hash = frames.length ? frames.map((f) => f.img.hash() + f.ms).join("|") : b.img.hash();
      return { ok: true, w: b.img.w, h: b.img.h, hash, steps: b.trace?.frames.length ?? 0, frames: frames.length, loopMs: b.anim?.loop ?? 0 };
    } catch (e) {
      return { ok: false, error: errInfo(e) };
    }
  }

  /** The last build's project, or a PxError explaining why there is none. */
  private loaded(): Project {
    if (!this.project) throw new PxError(`${this.file} has not built successfully yet`);
    return this.project;
  }

  asset(name: string, full: boolean): AssetPayload | null {
    const project = this.project;
    const def = project?.assets.get(name);
    if (!project || !def) return null;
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
    const frames = def?.kind === "anim" ? project.frames(name) : [];
    if (!frames.length) {
      if (frame && def) throw new PxError(`'${name}' is not an anim, so it has no frame ${frame}`);
      return dump(project.image(name));
    }
    if (frame === undefined) return frames.map((f, i) => `frame ${i} (${f.ms}ms)\n${dump(f.img)}`).join("\n\n");
    const f = frames[frame];
    if (!f) throw new PxError(`'${name}' has frames 0 to ${frames.length - 1}, not ${frame}`);
    return `frame ${frame} (${f.ms}ms)\n${dump(f.img)}`;
  }

  preview(name: string): PreviewImage {
    const project = this.loaded();
    const b = project.build(name);
    const { w, h } = b.img;
    if (Math.max(w, h) > PREVIEW_MAX_SIDE)
      throw new PxError(`'${name}' is ${w}x${h}, too large to show as one image (the limit is ${PREVIEW_MAX_SIDE} pixels a side)`);
    const loop = b.anim ? project.frames(name) : [];
    // An anim shows as a strip of frames, evenly sampled so the strip still fits at 1x.
    const room = Math.floor((PREVIEW_TARGET_SIDE + 1) / (w + 1));
    const count = project.assets.get(name)?.kind === "anim" ? Math.max(1, Math.min(loop.length, PREVIEW_MAX_FRAMES, room)) : 1;
    const picked = Array.from({ length: count }, (_, i) => loop[Math.floor((i * loop.length) / count)]?.img ?? b.img);
    const shown = count > 1 ? packSheet(picked.map((img) => ({ name: "", img })), count, 1).sheet : picked[0];
    const scale = Math.max(1, Math.min(previewScale(b.img), Math.floor(PREVIEW_TARGET_SIDE / Math.max(shown.w, shown.h))));
    return { name, w, h, scale, frames: count, totalFrames: Math.max(1, loop.length), png: encodePng(preview(shown, scale)) };
  }

  exportAsset(name: string, format: "png" | "gif", scale: number): ExportFile {
    const project = this.loaded();
    const s = Math.max(1, Math.floor(scale));
    const suffix = s === 1 ? "" : `@${s}x`;
    if (format === "png") return { filename: `${name}${suffix}.png`, mime: "image/png", bytes: encodePng(project.image(name).scale(s)) };
    const frames = project.frames(name);
    if (!frames.length) throw new PxError(`'${name}' is not animated, so it has no GIF`);
    return { filename: `${name}${suffix}.gif`, mime: "image/gif", bytes: encodeGif(frames.map((f) => ({ img: f.img.scale(s), ms: f.ms }))) };
  }

  exportAll(): { file: ExportFile; lines: string[]; errors: ErrInfo[] } {
    const out = buildOutputs(this.loaded(), { preview: false });
    // PNG and GIF are already compressed, so the archive only stores them.
    const zip = zipSync(Object.fromEntries(out.files.map((f) => [f.path, f.bytes])), { level: 0 });
    const stem = this.file.replace(/\.px\.[jt]s$/, "");
    return { file: { filename: `${stem}.zip`, mime: "application/zip", bytes: zip }, lines: out.lines, errors: out.errors.map(errInfo) };
  }
}
