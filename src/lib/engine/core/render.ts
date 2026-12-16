// Derived views of built images: previews for eyes, ASCII for exact checks, sheet packing.
import { TRANSPARENT, darken, pack } from "./color.ts";
import type { Color } from "./color.ts";
import { glyph, lineWidth } from "./font.ts";
import { Img } from "./image.ts";
import { pixel } from "./inspect.ts";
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
  const { top, left } = rulerMargins(artH, oy);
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

const GHOST = pack(0xe0, 0x30, 0x30);

/** `a` moved toward `b` by `k` (0..1), opaque. */
function mix(a: Color, b: Color, k: number): Color {
  const [ar, ag, ab] = [(a >>> 24) & 255, (a >>> 16) & 255, (a >>> 8) & 255];
  const [br, bg, bb] = [(b >>> 24) & 255, (b >>> 16) & 255, (b >>> 8) & 255];
  return pack(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

/**
 * `img` with an onion skin of `under`, the frame before it: where `img` is transparent and `under`
 * is not, a faint red ghost of `under` on the checkerboard. `origin` keeps the checks where a
 * preview of the same pixels puts them.
 */
export function onion(img: Img, under: Img, [ox, oy]: Point): Img {
  const out = img.copy();
  for (let i = 0; i < out.data.length; i++) {
    const below = under.data[i];
    if (out.data[i] !== TRANSPARENT || below === TRANSPARENT || (below & 255) === 0) { continue; }
    const x = i % img.w, y = (i - x) / img.w;
    out.data[i] = mix((x + ox + y + oy) % 2 === 0 ? LIGHT : DARK, mix(below, GHOST, 0.5), 0.5);
  }
  return out;
}

const CHANGED = pack(0xff, 0x00, 0xff), FADED = pack(0xff, 0xff, 0xff);

/** `b` faded toward white, with each pixel that differs from `a` in solid magenta; on a canvas both fit, laid from the top left. */
export function changes(a: Img, b: Img): Img {
  const out = new Img(Math.max(a.w, b.w), Math.max(a.h, b.h));
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const before = pixel(a, x, y), after = pixel(b, x, y);
      if (before !== after) { out.data[y * out.w + x] = CHANGED; } else if (after !== TRANSPARENT) { out.data[y * out.w + x] = mix(after, FADED, 0.7); }
    }
  }
  return out;
}

/** How far rulers push a preview's pixels right and down: the left ruler's width and the top ruler's height. */
function rulerMargins(artH: number, oy: number): { left: number; top: number } {
  return { left: lineWidth(String(oy + artH - 1), { scale: RULER_TEXT_SCALE }) + 2 * RULER_PAD, top: 5 * RULER_TEXT_SCALE + 2 * RULER_PAD };
}

/** One image among several in a preview: art pixels, the label over them, and where they were cut from their asset. */
export interface Tile {
  img: Img;
  label: string;
  origin: Point;
  /** With the "rows" layout, tiles of one row go on one line, rows in the order they first appear. */
  row?: number;
}

export interface TileOptions {
  layout: "strip" | "grid" | "rows";
  rulers: boolean;
  /** The finest step between ruler numbers. */
  minStep: number;
  /** The largest scale to draw at. */
  most: number;
  /** No side of the result may be longer. */
  maxSide: number;
}

const LABEL_H = 5 * RULER_TEXT_SCALE + 2 * RULER_PAD;
const TILE_GAP = 6;

/** The lines of tiles `layout` makes: a strip is one, rows follow `row`, a grid has `cols` to a line. */
function lines(tiles: ReadonlyArray<Tile>, layout: TileOptions["layout"], cols: number): Array<Array<Tile>> {
  if (layout === "rows") { return [...Map.groupBy(tiles, (t) => t.row ?? 0).values()]; }
  const per = layout === "strip" ? tiles.length : cols;
  return Array.from({ length: Math.ceil(tiles.length / per) }, (_, i) => tiles.slice(i * per, (i + 1) * per));
}

/** Each tile's cell at `scale`: its label's room above, its rulers, its pixels. */
function cellSize(t: Tile, scale: number, rulers: boolean): [w: number, h: number] {
  const m = rulers ? rulerMargins(t.img.h, t.origin[1]) : { left: 0, top: 0 };
  const labelW = t.label === "" ? 0 : lineWidth(t.label, { scale: RULER_TEXT_SCALE }) + RULER_PAD;
  return [Math.max(m.left + t.img.w * scale, labelW), (t.label === "" ? 0 : LABEL_H) + m.top + t.img.h * scale];
}

/** The size of `rows` laid out at `scale`. */
function sheetSize(rows: ReadonlyArray<ReadonlyArray<Tile>>, scale: number, rulers: boolean): [w: number, h: number] {
  let w = 0, h = 0;
  for (const row of rows) {
    const cells = row.map((t) => cellSize(t, scale, rulers));
    w = Math.max(w, cells.reduce((sum, [cw]) => sum + cw, 0) + TILE_GAP * (row.length - 1));
    h += Math.max(...cells.map(([, ch]) => ch));
  }
  return [w, h + TILE_GAP * (rows.length - 1)];
}

/**
 * `tiles` in one image, each upscaled with its grid under its label, at the largest scale up to
 * `most` that keeps every side within `maxSide`. A grid takes the number of columns that lets it
 * grow largest. Null when even 1x is too large.
 */
export function renderTiles(tiles: ReadonlyArray<Tile>, { layout, rulers, minStep, most, maxSide }: TileOptions): { img: Img; scale: number } | null {
  const columns = layout === "grid" ? Array.from({ length: tiles.length }, (_, i) => i + 1) : [tiles.length];
  // The largest scale wins, and at one scale the squarest image.
  let best: { rows: Array<Array<Tile>>; scale: number; side: number } | null = null;
  for (const cols of columns) {
    const rows = lines(tiles, layout, cols);
    for (let scale = most; scale >= 1 && (!best || scale >= best.scale); scale--) {
      const side = Math.max(...sheetSize(rows, scale, rulers));
      if (side > maxSide) { continue; }
      if (!best || scale > best.scale || side < best.side) { best = { rows, scale, side }; }
      break;
    }
  }
  if (!best) { return null; }
  const { rows, scale } = best;
  const [w, h] = sheetSize(rows, scale, rulers);
  const out = new Img(w, h).fill(RULER_PAPER);
  let y = 0;
  for (const row of rows) {
    let x = 0, rowH = 0;
    for (const t of row) {
      const [cw, ch] = cellSize(t, scale, rulers);
      if (t.label !== "") { label(out, x + RULER_PAD, y + RULER_PAD, t.label); }
      const grid = preview(t.img, scale, Infinity, t.origin);
      const shown = rulers ? withRulers(grid, scale, t.img.w, { origin: t.origin, minStep }) : grid;
      out.blit(shown, x, y + (t.label === "" ? 0 : LABEL_H));
      x += cw + TILE_GAP;
      rowH = Math.max(rowH, ch);
    }
    y += rowH + TILE_GAP;
  }
  return { img: out, scale };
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
