// Derived views of built images: previews for eyes, ASCII for exact checks, sheet packing.
import { TRANSPARENT, darken, pack } from "./color.ts";
import type { Color } from "./color.ts";
import { glyph, lineWidth } from "./font.ts";
import { Img } from "./image.ts";
import type { Palette } from "./palette.ts";

const LIGHT = pack(0xe4, 0xe4, 0xe4), DARK = pack(0xc8, 0xc8, 0xc8);

/** An art pixel's x and y. */
export type Point = [x: number, y: number];

/** Auto preview scale: longest side ~768px, clamped to 1..most. */
export function previewScale(img: Img, max = 768, most = 16): number {
  return Math.max(1, Math.min(most, Math.floor(max / Math.max(img.w, img.h))));
}

/**
 * Upscaled preview: checkerboard behind transparency (one check per source pixel) and,
 * at scale >= 6, a pixel grid with every 8th line darker for reading coordinates. In a strip of
 * frames `pitch` pixels apart, the darker columns count from each frame's left edge. `origin` is where
 * `img` was cut from a larger image, so the checks and the darker lines fall where they do there.
 */
export function preview(img: Img, scale = previewScale(img), pitch = Infinity, [ox, oy]: Point = [0, 0]): Img {
  const s = scale;
  const o = new Img(img.w * s, img.h * s);
  if (!Number.isInteger(s) || s < 1) { return previewAnyScale(img, s, o, [ox, oy]); }
  // An art pixel covers s x s screen pixels. With a grid, its top row and its left column are
  // darker; every other row of the block repeats the one below the top.
  const grid = s >= 6, { w, data } = img, out = o.data, ow = o.w;
  for (let sy = 0; sy < img.h; sy++) {
    const top = sy * s * ow, body = top + ow;
    for (let sx = 0; sx < w; sx++) {
      let c: Color = data[sy * w + sx];
      if (c === TRANSPARENT || (c & 255) === 0) { c = (sx + ox + sy + oy) % 2 === 0 ? LIGHT : DARK; }
      const x = sx * s;
      if (!grid) {
        out.fill(c, top + x, top + x + s);
        continue;
      }
      const eighthRow = (sy + oy) % 8 === 0, eighthCol = ((sx % pitch) + ox) % 8 === 0;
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

const RULER_PAPER = pack(0xff, 0xff, 0xff), RULER_INK = pack(0x30, 0x30, 0x30);
/** Ruler numbers draw the 3x5 font with this many screen pixels to a dot. */
const RULER_TEXT_SCALE = 2;
const RULER_PAD = 2;

/** `text` in the built-in font, its top left at (x, y). */
function label(img: Img, x: number, y: number, text: string): void {
  const k = RULER_TEXT_SCALE;
  let left = x;
  for (const ch of text) {
    const rows = glyph(ch);
    rows.forEach((row, gy) => {
      for (let gx = 0; gx < row.length; gx++) {
        if (row[gx] !== "#") { continue; }
        for (let dy = 0; dy < k; dy++) { img.data.fill(RULER_INK, (y + gy * k + dy) * img.w + left + gx * k, (y + gy * k + dy) * img.w + left + (gx + 1) * k); }
      }
    });
    left += (rows[0].length + 1) * k;
  }
}

export interface RulerOptions {
  /** Frames in an anim strip, each `frameW` wide with 1 pixel between them; x starts again at each. */
  frames?: number;
  /** Where the shown pixels were cut from the asset, so the numbers are the asset's own x and y. */
  origin?: Point;
  /** The finest step between numbers: 8 meets the grid's darker lines, a zoom can go down to 1. */
  minStep?: number;
}

/**
 * `shown`, a preview at `scale`, with rulers along its top and left that number its art pixels.
 * A line and a number mark every `step` pixels, `minStep` doubled until the numbers fit.
 */
export function withRulers(shown: Img, scale: number, frameW: number, { frames = 1, origin: [ox, oy] = [0, 0], minStep = 8 }: RulerOptions = {}): Img {
  const artH = shown.h / scale;
  const width = (n: number) => lineWidth(String(n), { scale: RULER_TEXT_SCALE });
  const textH = 5 * RULER_TEXT_SCALE;
  const room = Math.max(width(Math.max(ox + frameW, oy + artH) - 1), textH) + 2 * RULER_PAD + 1;
  let step = minStep;
  while (step * scale < room) { step *= 2; }
  const first = (o: number) => Math.ceil(o / step) * step;
  const top = textH + 2 * RULER_PAD, left = width(oy + artH - 1) + 2 * RULER_PAD;
  const out = new Img(left + shown.w, top + shown.h).fill(RULER_PAPER);
  for (let y = 0; y < shown.h; y++) { out.data.set(shown.data.subarray(y * shown.w, (y + 1) * shown.w), (top + y) * out.w + left); }
  const xs: Array<{ at: number; text: string }> = [];
  for (let f = 0; f < frames; f++) {
    for (let x = first(ox); x < ox + frameW; x += step) { xs.push({ at: left + (f * (frameW + 1) + x - ox) * scale, text: String(x) }); }
  }
  xs.forEach(({ at, text }, i) => {
    for (let y = 0; y < top; y++) { out.data[y * out.w + at] = RULER_INK; }
    // A number that would run into the next line is left out; the line still marks the place.
    const end = at + RULER_PAD + width(Number(text));
    if (end < (xs[i + 1]?.at ?? out.w + 1) - 1) { label(out, at + RULER_PAD, RULER_PAD, text); }
  });
  for (let y = first(oy); y < oy + artH; y += step) {
    const at = top + (y - oy) * scale;
    out.data.fill(RULER_INK, at * out.w, at * out.w + left);
    if (at + RULER_PAD + textH <= out.h) { label(out, RULER_PAD, at + RULER_PAD, String(y)); }
  }
  return out;
}

/** preview() for a scale that is not a whole number, pixel by pixel. */
function previewAnyScale(img: Img, s: number, o: Img, [ox, oy]: Point): Img {
  for (let y = 0; y < o.h; y++) {
    const sy = Math.floor(y / s);
    for (let x = 0; x < o.w; x++) {
      const sx = Math.floor(x / s);
      let c: Color = img.data[sy * img.w + sx];
      if (c === TRANSPARENT || (c & 255) === 0) { c = (sx + ox + sy + oy) % 2 === 0 ? LIGHT : DARK; }
      if (s >= 6 && (x % s === 0 || y % s === 0)) {
        const major = (x % s === 0 && (sx + ox) % 8 === 0) || (y % s === 0 && (sy + oy) % 8 === 0);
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

/** `text` as the inside of a Lua string literal. JSON's \uXXXX is not valid in LuaJIT, so control characters go as \ddd. */
function luaText(text: string): string {
  let out = "";
  for (const c of text) {
    const code = c.charCodeAt(0);
    if (c === "\\" || c === "\"") { out += `\\${c}`; }
    else if (c === "\n") { out += String.raw`\n`; }
    else if (c === "\r") { out += String.raw`\r`; }
    else if (code < 0x20 || code === 0x7f) { out += `\\${String(code).padStart(3, "0")}`; }
    else { out += c; }
  }
  return out;
}

/**
 * The frames of a packed sheet as a Lua table, for a LÖVE game to load with love.filesystem.load
 * or require. Lua counts from 1, so a tag's from and to are 1-based indexes into frames.
 */
export function sheetLua(image: string, sheet: Img, frames: Array<SheetFrame>, tags: Array<FrameTag> = []): string {
  const frameLines = frames.map((f) => `\t\t{ name = "${luaText(f.name)}", x = ${f.x}, y = ${f.y}, w = ${f.img.w}, h = ${f.img.h}${f.ms !== undefined ? `, duration = ${f.ms}` : ""} },`);
  const tagLines = tags.map((t) => `\t\t["${luaText(t.name)}"] = { from = ${t.from + 1}, to = ${t.to + 1} },`);
  return [
    `-- Frames of ${luaText(image)}. Tag numbers count from 1, into frames.`,
    "return {",
    `\timage = "${luaText(image)}",`,
    `\twidth = ${sheet.w},`,
    `\theight = ${sheet.h},`,
    "\tframes = {",
    ...frameLines,
    "\t},",
    tagLines.length > 0 ? ["\ttags = {", ...tagLines, "\t},"].join("\n") : "\ttags = {},",
    "}",
    "",
  ].join("\n");
}
