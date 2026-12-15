// Animated GIF encoder (GIF89a, looping). One global palette for all frames; more than 256
// colors (lit scenes) are reduced by median cut. Fully transparent pixels become the
// transparent index. Identical consecutive frames are merged.
import type { Img } from "../core/image.ts";

export interface GifFrame {
  img: Img;
  /** Duration in ms (GIF stores centiseconds; minimum 20ms). */
  ms: number;
}

/** Bytes written in order into a buffer that grows. */
class Bytes {
  buf = new Uint8Array(1 << 16);
  n = 0;

  /** Make room for `more` bytes, so they can be written to `buf` directly. */
  reserve(more: number): void {
    if (this.n + more <= this.buf.length) { return; }
    const grown = new Uint8Array(Math.max(this.buf.length * 2, this.n + more));
    grown.set(this.buf.subarray(0, this.n));
    this.buf = grown;
  }

  push(...bytes: Array<number>): void {
    this.reserve(bytes.length);
    for (const b of bytes) { this.buf[this.n++] = b; }
  }

  u16(v: number): void {
    this.push(v & 255, (v >> 8) & 255);
  }
}

/** The opaque colors (0xRRGGBB) of some frames, in the order first seen, and how often each occurs. */
class Colors {
  rgb = new Uint32Array(256);
  count = new Float64Array(256);
  size = 0;
  /** Hash slots: 1 + the position of a color in `rgb`, 0 when free. */
  private slots = new Int32Array(1024);

  /** Position of `rgb`, added when new. */
  at(rgb: number): number {
    let mask = this.slots.length - 1, i = (Math.imul(rgb, 0x9e_37_79_b1) >>> 12) & mask;
    for (let s = this.slots[i]; s !== 0; s = this.slots[(i = (i + 1) & mask)]) { if (this.rgb[s - 1] === rgb) { return s - 1; } }
    if (this.size === this.rgb.length) {
      const rgbs = new Uint32Array(this.size * 2), counts = new Float64Array(this.size * 2);
      rgbs.set(this.rgb);
      counts.set(this.count);
      this.rgb = rgbs;
      this.count = counts;
    }
    this.rgb[this.size] = rgb;
    this.slots[i] = ++this.size;
    if (this.size * 2 > this.slots.length) {
      this.slots = new Int32Array(this.slots.length * 2);
      mask = this.slots.length - 1;
      for (let k = 0; k < this.size; k++) {
        let j = (Math.imul(this.rgb[k], 0x9e_37_79_b1) >>> 12) & mask;
        while (this.slots[j] !== 0) { j = (j + 1) & mask; }
        this.slots[j] = k + 1;
      }
    }
    return this.size - 1;
  }
}

export function encodeGif(frames: Array<GifFrame>): Uint8Array {
  if (!frames.length) { throw new Error("gif needs at least one frame"); }
  const w = Math.max(...frames.map((f) => f.img.w)), h = Math.max(...frames.map((f) => f.img.h));
  const merged = mergeRepeats(frames);

  // Palette: every opaque color, reduced if needed; index 0 is transparent when any pixel is.
  const seen = new Colors();
  let transparent = false;
  for (const { img } of merged) {
    if (img.w < w || img.h < h) { transparent = true; }
    const data = img.data;
    for (let i = 0, last = -1, at = 0; i < data.length; i++) {
      const c = data[i];
      if ((c & 255) === 0) { transparent = true; continue; }
      if (c !== last) {
        last = c;
        at = seen.at(c >>> 8);
      }
      seen.count[at]++;
    }
  }
  const room = transparent ? 255 : 256;
  const pal = seen.size <= room ? Array.from(seen.rgb.subarray(0, seen.size)) : medianCut(seen, room);
  const colors = (transparent ? [0] : []).concat(pal);
  const base = transparent ? 1 : 0;
  let bits = 1;
  while (1 << bits < colors.length) { bits++; }
  // The palette index of every color seen: its own entry, or the nearest one.
  const exact = new Map<number, number>();
  pal.forEach((c, i) => exact.set(c, i + base));
  const nearest = seen.size > pal.length ? nearestIn(pal) : undefined;
  const indexOf = new Uint8Array(seen.size);
  for (let k = 0; k < seen.size; k++) { indexOf[k] = exact.get(seen.rgb[k]) ?? (nearest?.(seen.rgb[k]) ?? 0) + base; }

  const out = new Bytes();
  out.push(...ascii("GIF89a"));
  out.u16(w); out.u16(h);
  out.push(0x80 | 0x70 | (bits - 1), 0, 0);
  for (let i = 0; i < 1 << bits; i++) {
    const c = colors[i] ?? 0;
    out.push((c >> 16) & 255, (c >> 8) & 255, c & 255);
  }
  out.push(0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, 0, 0, 0);   // loop forever

  const minSize = Math.max(2, bits);
  const idx = new Uint8Array(w * h);
  for (const { img, ms } of merged) {
    const cs = Math.max(2, Math.round(ms / 10));
    // Restore to background between frames when anything is transparent, so frames don't pile up.
    out.push(0x21, 0xf9, 4, ((transparent ? 2 : 1) << 2) | (transparent ? 1 : 0));
    out.u16(cs);
    out.push(0, 0, 0x2c);
    out.u16(0); out.u16(0); out.u16(w); out.u16(h);
    out.push(0);
    if (img.w < w || img.h < h) { idx.fill(0); }
    const data = img.data;
    for (let y = 0, j = 0, last = 0, index = 0; y < img.h; y++) {
      for (let x = 0, i = y * w; x < img.w; x++, i++, j++) {
        const c = data[j];
        if (c !== last) {
          last = c;
          index = (c & 255) === 0 ? 0 : indexOf[seen.at(c >>> 8)];
        }
        idx[i] = index;
      }
    }
    out.push(minSize);
    lzw(out, idx, minSize);
    out.push(0);
  }
  out.push(0x3b);
  return out.buf.slice(0, out.n);
}

function ascii(s: string): Array<number> {
  return Array.from(s, (ch) => ch.charCodeAt(0));
}

function mergeRepeats(frames: Array<GifFrame>): Array<GifFrame> {
  const out: Array<GifFrame> = [];
  for (const f of frames) {
    const prev = out.at(-1);
    if (prev && same(prev.img, f.img)) { prev.ms += f.ms; }
    else { out.push({ img: f.img, ms: f.ms }); }
  }
  return out;
}

function same(a: Img, b: Img): boolean {
  if (a.w !== b.w || a.h !== b.h) { return false; }
  for (let i = 0; i < a.data.length; i++) { if (a.data[i] !== b.data[i]) { return false; } }
  return true;
}

// The LZW string table: (prefix code << 8 | next index) -> code, in open-addressed slots.
const TABLE = 1 << 14;
const tableKey = new Int32Array(TABLE), tableCode = new Int16Array(TABLE);

/**
 * LZW with variable code size, clearing the table when it fills (4096 codes). Writes the codes
 * as GIF data sub-blocks of up to 255 bytes.
 */
function lzw(out: Bytes, index: Uint8Array, minSize: number): void {
  // Each index gives at most one 12-bit code, and a clear code comes at most every 4096 codes.
  out.reserve(Math.ceil(index.length * 1.6) + 64);
  const buf = out.buf, clear = 1 << minSize, eoi = clear + 1;
  let n = out.n, size = minSize + 1, next = eoi + 1;
  let cur = 0, shift = 0, block = -1, held = 0;
  /** Append code `c`, moving whole bytes out into sub-blocks. */
  const emit = (c: number) => {
    cur |= c << shift;
    shift += size;
    while (shift >= 8) {
      if (held === 0) { block = n++; }
      buf[n++] = cur & 255;
      if (++held === 255) {
        buf[block] = 255;
        held = 0;
      }
      cur >>>= 8;
      shift -= 8;
    }
  };
  tableKey.fill(-1);
  emit(clear);
  let code = index[0];
  for (let i = 1; i < index.length; i++) {
    const k = index[i], key = (code << 8) | k;
    let slot = Math.imul(key, 0x9e_37_79_b1) >>> 18;
    while (tableKey[slot] !== key && tableKey[slot] !== -1) { slot = (slot + 1) & (TABLE - 1); }
    if (tableKey[slot] === key) {
      code = tableCode[slot];
      continue;
    }
    emit(code);
    if (next === 4096) {
      emit(clear);
      tableKey.fill(-1);
      size = minSize + 1;
      next = eoi + 1;
    } else {
      if (next >= 1 << size) { size++; }
      tableKey[slot] = key;
      tableCode[slot] = next++;
    }
    code = k;
  }
  emit(code);
  emit(eoi);
  if (shift > 0) {
    if (held === 0) { block = n++; }
    buf[n++] = cur & 255;
    held++;
  }
  if (held > 0) { buf[block] = held; }
  out.n = n;
}

/** A set of the colors seen, by position, and what splitting it would be worth. */
interface Box {
  at: Int32Array;
  /** Widest channel range times the root of the pixel count; 0 when it cannot be split. */
  score: number;
  axis: number;
}

/** Median cut over 0xRRGGBB colors weighted by count. */
function medianCut(seen: Colors, n: number): Array<number> {
  const { rgb, count } = seen;
  const box = (at: Int32Array): Box => {
    if (at.length < 2) { return { at, score: 0, axis: 0 }; }
    let best = 0, axis = 0, pixels = 0;
    for (let k = 0; k < 3; k++) {
      const down = 16 - 8 * k;
      let lo = 255, hi = 0;
      for (let i = 0; i < at.length; i++) {
        const v = (rgb[at[i]] >> down) & 255;
        if (v < lo) { lo = v; }
        if (v > hi) { hi = v; }
      }
      if (hi - lo > best) { best = hi - lo; axis = k; }
    }
    for (let i = 0; i < at.length; i++) { pixels += count[at[i]]; }
    return { at, score: best * Math.sqrt(pixels), axis };
  };

  const boxes = [box(Int32Array.from({ length: seen.size }, (_, i) => i))];
  const starts = new Int32Array(257);
  while (boxes.length < n) {
    let pick = -1, score = 0;
    for (let i = 0; i < boxes.length; i++) { if (boxes[i].score > score) { score = boxes[i].score; pick = i; } }
    if (pick < 0) { break; }
    // Order the box along its widest channel, colors of one value staying in the order they had.
    const { at, axis } = boxes[pick], down = 16 - 8 * axis, sorted = new Int32Array(at.length);
    starts.fill(0);
    for (let i = 0; i < at.length; i++) { starts[((rgb[at[i]] >> down) & 255) + 1]++; }
    for (let v = 0; v < 256; v++) { starts[v + 1] += starts[v]; }
    for (let i = 0; i < at.length; i++) { sorted[starts[(rgb[at[i]] >> down) & 255]++] = at[i]; }
    let total = 0;
    for (let i = 0; i < sorted.length; i++) { total += count[sorted[i]]; }
    let acc = 0, cut = 1;
    for (let i = 0; i < sorted.length - 1; i++) {
      acc += count[sorted[i]];
      if (acc >= total / 2) { cut = i + 1; break; }
    }
    boxes.splice(pick, 1, box(sorted.slice(0, cut)), box(sorted.slice(cut)));
  }
  return boxes.map(({ at }) => {
    let r = 0, g = 0, b = 0, pixels = 0;
    for (let i = 0; i < at.length; i++) {
      const c = rgb[at[i]], wt = count[at[i]];
      r += ((c >> 16) & 255) * wt; g += ((c >> 8) & 255) * wt; b += (c & 255) * wt; pixels += wt;
    }
    return (Math.round(r / pixels) << 16) | (Math.round(g / pixels) << 8) | Math.round(b / pixels);
  });
}

/**
 * A search for the palette entry nearest to a color, by 2 dr^2 + 4 dg^2 + 3 db^2; of several
 * equally near, the first in the palette. Entries are tried outward from the color's green, and
 * the search ends once green alone is further off than the best so far.
 */
function nearestIn(pal: Array<number>): (rgb: number) => number {
  const n = pal.length, order = pal.map((_, i) => i).sort((a, b) => ((pal[a] >> 8) & 255) - ((pal[b] >> 8) & 255) || a - b);
  const reds = Int32Array.from(order, (i) => (pal[i] >> 16) & 255), greens = Int32Array.from(order, (i) => (pal[i] >> 8) & 255);
  const blues = Int32Array.from(order, (i) => pal[i] & 255), entry = Int32Array.from(order);
  // For each green, the first entry in `order` that is at least as green.
  const from = new Int32Array(257);
  for (let g = 0, k = 0; g <= 256; g++) {
    while (k < n && greens[k] < g) { k++; }
    from[g] = k;
  }
  return (rgb) => {
    const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
    let hi = from[g], lo = hi - 1, best = 0, bd = Infinity;
    while (lo >= 0 || hi < n) {
      const below = lo >= 0 ? g - greens[lo] : Infinity, above = hi < n ? greens[hi] - g : Infinity;
      const k = below <= above ? lo-- : hi++, dg = below <= above ? below : above;
      if (4 * dg * dg > bd) { break; }
      const dr = reds[k] - r, db = blues[k] - b, d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (d < bd || (d === bd && entry[k] < best)) { bd = d; best = entry[k]; }
    }
    return best;
  };
}
