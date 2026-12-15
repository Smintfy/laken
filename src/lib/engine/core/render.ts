// Derived views of built images: previews for eyes, ASCII for exact checks, sheet packing.
import { TRANSPARENT, darken, pack } from "./color.ts";
import type { Color } from "./color.ts";
import { Img } from "./image.ts";
import type { Palette } from "./palette.ts";

const LIGHT = pack(0xe4, 0xe4, 0xe4), DARK = pack(0xc8, 0xc8, 0xc8);

/** Auto preview scale: longest side ~768px, clamped to 1..16. */
export function previewScale(img: Img, max = 768): number {
  return Math.max(1, Math.min(16, Math.floor(max / Math.max(img.w, img.h))));
}

/**
 * Upscaled preview: checkerboard behind transparency (one check per source pixel) and,
 * at scale >= 6, a pixel grid with every 8th line darker for reading coordinates.
 */
export function preview(img: Img, scale = previewScale(img)): Img {
  const s = scale;
  const o = new Img(img.w * s, img.h * s);
  if (!Number.isInteger(s) || s < 1) { return previewAnyScale(img, s, o); }
  // An art pixel covers s x s screen pixels. With a grid, its top row and its left column are
  // darker; every other row of the block repeats the one below the top.
  const grid = s >= 6, { w, data } = img, out = o.data, ow = o.w;
  for (let sy = 0; sy < img.h; sy++) {
    const top = sy * s * ow, body = top + ow;
    for (let sx = 0; sx < w; sx++) {
      let c: Color = data[sy * w + sx];
      if (c === TRANSPARENT || (c & 255) === 0) { c = (sx + sy) % 2 === 0 ? LIGHT : DARK; }
      const x = sx * s;
      if (!grid) {
        out.fill(c, top + x, top + x + s);
        continue;
      }
      const eighthRow = sy % 8 === 0, eighthCol = sx % 8 === 0;
      out.fill(darken(c, eighthRow ? 0.45 : 0.18), top + x, top + x + s);
      out[top + x] = darken(c, eighthRow || eighthCol ? 0.45 : 0.18);
      out.fill(c, body + x, body + x + s);
      out[body + x] = darken(c, eighthCol ? 0.45 : 0.18);
    }
    const first = grid ? body : top;
    for (let row = first + ow, end = top + s * ow; row < end; row += ow) { out.copyWithin(row, first, first + ow); }
  }
  return o;
}

/** preview() for a scale that is not a whole number, pixel by pixel. */
function previewAnyScale(img: Img, s: number, o: Img): Img {
  for (let y = 0; y < o.h; y++) {
    const sy = Math.floor(y / s);
    for (let x = 0; x < o.w; x++) {
      const sx = Math.floor(x / s);
      let c: Color = img.data[sy * img.w + sx];
      if (c === TRANSPARENT || (c & 255) === 0) { c = (sx + sy) % 2 === 0 ? LIGHT : DARK; }
      if (s >= 6 && (x % s === 0 || y % s === 0)) {
        const major = (x % s === 0 && sx % 8 === 0) || (y % s === 0 && sy % 8 === 0);
        c = darken(c, major ? 0.45 : 0.18);
      }
      o.data[y * o.w + x] = c;
    }
  }
  return o;
}

/** Text dump with x/y rulers; colors shown as palette keys ("." transparent, "?" unknown). */
export function ascii(img: Img, pal: Palette): string {
  const rev = pal.reverse();
  const tens = "    " + Array.from({ length: img.w }, (_, x) => (x % 10 === 0 ? String(Math.floor(x / 10) % 10) : " ")).join("");
  const ones = "    " + Array.from({ length: img.w }, (_, x) => String(x % 10)).join("");
  const lines = img.w > 10 ? [tens, ones] : [ones];
  for (let y = 0; y < img.h; y++) {
    let row = String(y).padStart(3) + " ";
    for (let x = 0; x < img.w; x++) {
      const c = img.data[y * img.w + x];
      row += c === TRANSPARENT ? "." : rev.get(c) ?? "?";
    }
    lines.push(row);
  }
  return lines.join("\n");
}

export interface SheetFrame {
  name: string;
  img: Img;
  x: number;
  y: number;
  /** Animation frames: duration in ms. */
  ms?: number;
}

/** A named run of animation frames in a sheet (Aseprite "frameTags"). */
export interface FrameTag {
  name: string;
  from: number;
  to: number;
}

/** Shelf packing: `cols` frames per row, `pad` px between them. */
export function packSheet(items: Array<{ name: string; img: Img; ms?: number }>, cols?: number, pad = 0): { sheet: Img; frames: Array<SheetFrame> } {
  if (!items.length) { throw new Error("sheet is empty"); }
  const perRow = cols ?? Math.ceil(Math.sqrt(items.length));
  const frames: Array<SheetFrame> = [];
  let x = 0, y = 0, rowH = 0, W = 0;
  items.forEach((it, i) => {
    if (i > 0 && i % perRow === 0) { x = 0; y += rowH + pad; rowH = 0; }
    frames.push({ ...it, x, y });
    W = Math.max(W, x + it.img.w);
    x += it.img.w + pad;
    rowH = Math.max(rowH, it.img.h);
  });
  const sheet = new Img(W, y + rowH);
  for (const f of frames) { sheet.blit(f.img, f.x, f.y); }
  return { sheet, frames };
}

/** One frame of a TexturePacker hash. */
interface PackedFrame {
  frame: { x: number; y: number; w: number; h: number };
  rotated: false;
  trimmed: false;
  spriteSourceSize: { x: number; y: number; w: number; h: number };
  sourceSize: { w: number; h: number };
  duration?: number;
}

/**
 * TexturePacker "hash" JSON (read by Phaser, Godot importers, etc.). Animation frames add a
 * `duration` (ms) and `meta.frameTags`, as Aseprite exports them.
 */
export function sheetJson(image: string, sheet: Img, frames: Array<SheetFrame>, tags: Array<FrameTag> = []): string {
  const out: Record<string, PackedFrame> = {};
  for (const f of frames) {
    const { w, h } = f.img;
    out[f.name] = {
      frame: { x: f.x, y: f.y, w, h }, rotated: false, trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h }, sourceSize: { w, h },
      ...(f.ms !== undefined ? { duration: f.ms } : null),
    };
  }
  const meta = {
    app: "laken", image, format: "RGBA8888", size: { w: sheet.w, h: sheet.h }, scale: "1",
    ...(tags.length > 0 ? { frameTags: tags.map((t) => ({ ...t, direction: "forward" })) } : null),
  };
  return JSON.stringify({ frames: out, meta }, null, 1) + "\n";
}
