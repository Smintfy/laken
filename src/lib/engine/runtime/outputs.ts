import { ArtError, didYouMean, wrap } from "../core/errors.ts";
import type { Img } from "../core/image.ts";
import { normalImage } from "../core/normals.ts";
import type { Project } from "../core/project.ts";
import { packSheet, preview, previewScale, sheetJson, sheetLua } from "../core/render.ts";
import type { FrameTag, SheetFrame } from "../core/render.ts";
import { encodeGif } from "./gif.ts";
import { encodePng } from "./png.ts";

export interface OutputOptions {
  only?: Array<string>;
  preview?: boolean;
  scale?: number;
  gif?: boolean;
  folders?: boolean;
  rename?: ReadonlyMap<string, string>;
}

export interface OutputFile {
  path: string;
  bytes: Uint8Array;
}

export interface OutputResult {
  files: Array<OutputFile>;
  lines: Array<string>;
  errors: Array<ArtError>;
}

export function previewImage(p: Project, name: string, scale?: number): { img: Img; scale: number } {
  const b = p.build(name);
  const frames = p.assets.get(name)?.kind === "anim" ? p.frames(name) : [];
  const shown = frames.length ? packSheet(frames.map((f) => ({ name: "", img: f.img })), frames.length, 1).sheet : b.img;
  const s = scale ?? Math.max(1, Math.min(previewScale(b.img), Math.floor(2048 / shown.w)));
  return { img: preview(shown, s), scale: s };
}

const lineName = (name: string, out: string) => (out === name ? name : `${name} as ${out}`);

export function buildOutputs(p: Project, opts: OutputOptions = {}): OutputResult {
  const files: Array<OutputFile> = [], lines: Array<string> = [], errors: Array<ArtError> = [];
  const png = (path: string, img: Img) => files.push({ path, bytes: encodePng(img) });
  const text = (path: string, body: string) => files.push({ path, bytes: new TextEncoder().encode(body) });
  const frameData = (stem: string, image: string, sheet: Img, frames: Array<SheetFrame>, tags: Array<FrameTag>) => {
    text(`${stem}.json`, sheetJson(image, sheet, frames, tags));
    text(`${stem}.lua`, sheetLua(image, sheet, frames, tags));
  };
  const taken = new Set<string>();
  const claimPathsIgnoringCase = (from: number, path: Array<string> = [], loc?: string) => {
    if (opts.folders !== false) { return; }
    const written = files.slice(from);
    const clash = written.find((f) => taken.has(f.path.toLowerCase()));
    if (clash) {
      files.length = from;
      throw new ArtError(`${clash.path} is already written by another asset or sheet (names that differ only in case clash too); rename one of them`, loc, path);
    }
    for (const f of written) { taken.add(f.path.toLowerCase()); }
  };

  const sheetNames = new Set(p.sheets.map((s) => s.name));
  if (opts.only) {
    for (const n of opts.only) {
      if (!p.assets.has(n) && !sheetNames.has(n)) {
        errors.push(new ArtError(`unknown asset or sheet '${n}'${didYouMean(n, [...p.order, ...sheetNames])}`));
      }
    }
  }

  const want = opts.only ? new Set(opts.only) : undefined;
  const names = want ? p.order.filter((n) => want.has(n)) : p.exported();
  const outName = (n: string) => opts.rename?.get(n) ?? n;
  for (const n of names) {
    const def = p.assetDef(n);
    const out = outName(n);
    const from = files.length;
    try {
      const b = p.build(n);
      const dir = opts.folders === false ? "" : `${def.kind === "scene" ? "scenes" : def.kind === "anim" ? "anims" : "sprites"}/`;
      const frames = b.anim ? p.frames(n) : [];
      let info = "";
      if (def.kind === "anim") {
        const { sheet, frames: fr } = packSheet(frames.map((f, i) => ({ name: `${out}_${i}`, img: f.img, ms: f.ms })), frames.length);
        png(`${dir}${out}.png`, sheet);
        frameData(`${dir}${out}`, out + ".png", sheet, fr, [{ name: out, from: 0, to: fr.length - 1 }]);
      } else {
        png(`${dir}${out}.png`, b.img);
        if (b.img.norm) { png(`${dir}${out}_n.png`, normalImage(b.img)); }
      }
      if (b.anim && frames.length) {
        if (opts.gif !== false) { files.push({ path: `${dir}${out}.gif`, bytes: encodeGif(frames) }); }
        info = ` (${frames.length} frames, ${b.anim.loop}ms)`;
      }
      if (def.opts.layers) { for (const l of b.layers) { png(`${dir}${out}/${l.name}.png`, l.img); } }
      let pv = "";
      if (opts.preview !== false) {
        const shown = previewImage(p, n, opts.scale);
        png(`_preview/${out}.png`, shown.img);
        if (frames.length) { files.push({ path: `_preview/${out}.gif`, bytes: encodeGif(frames.map((f) => ({ img: preview(f.img, shown.scale), ms: f.ms }))) }); }
        pv = ` @${shown.scale}x`;
      }
      claimPathsIgnoringCase(from, [`${def.kind} '${n}'`], def.loc);
      lines.push(`${def.kind} ${lineName(n, out)} ${b.img.w}x${b.img.h}${info}${pv}`);
    } catch (error) {
      errors.push(wrap(error));
    }
  }

  for (const s of p.sheets) {
    if (want && !want.has(s.name)) { continue; }
    const out = outName(s.name);
    const from = files.length;
    try {
      const items: Array<{ name: string; img: Img; ms?: number }> = [], tags: Array<FrameTag> = [];
      for (const name of p.sheetNames(s)) {
        const fr = p.frames(name);
        if (!fr.length) { items.push({ name, img: p.image(name) }); continue; }
        tags.push({ name, from: items.length, to: items.length + fr.length - 1 });
        fr.forEach((f, i) => items.push({ name: `${name}_${i}`, img: f.img, ms: f.ms }));
      }
      if (!items.length) { throw new ArtError("sheet is empty (no entries matched)"); }
      const { sheet, frames } = packSheet(items, s.opts.cols, s.opts.pad);
      png(`${out}.png`, sheet);
      frameData(out, out + ".png", sheet, frames, tags);
      let pv = "";
      if (opts.preview !== false) {
        const scale = opts.scale ?? previewScale(sheet);
        png(`_preview/${out}.png`, preview(sheet, scale));
        pv = ` @${scale}x`;
      }
      claimPathsIgnoringCase(from);
      lines.push(`sheet ${lineName(s.name, out)} ${sheet.w}x${sheet.h} (${frames.length} frames)${pv}`);
    } catch (error) {
      errors.push(wrap(error).within(`sheet '${s.name}'`, s.loc));
    }
  }
  return { files, lines, errors };
}
