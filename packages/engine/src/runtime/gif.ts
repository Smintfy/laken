import { Histogram } from "../core/color.ts";
import type { Img } from "../core/image.ts";

export interface GifFrame {
  img: Img;
  /** Duration in ms (GIF stores centiseconds; minimum 20ms). */
  ms: number;
}

class Bytes {
  buf = new Uint8Array(1 << 16);
  n = 0;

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

export function encodeGif(frames: Array<GifFrame>): Uint8Array {
  if (!frames.length) { throw new Error("gif needs at least one frame"); }
  const w = Math.max(...frames.map((f) => f.img.w)), h = Math.max(...frames.map((f) => f.img.h));
  const merged = mergeRepeats(frames);

  const seen = new Histogram();
  let transparent = false;
  for (const { img } of merged) {
    if (img.w < w || img.h < h) { transparent = true; }
    if (seen.add(img.data, true)) { transparent = true; }
  }
  const room = transparent ? 255 : 256;
  const pal = seen.size <= room ? Array.from(seen.colors.subarray(0, seen.size)) : medianCut(seen, room);
  const colors = (transparent ? [0] : []).concat(pal);
  const base = transparent ? 1 : 0;
  let bits = 1;
  while (1 << bits < colors.length) { bits++; }
  const exact = new Map<number, number>();
  pal.forEach((c, i) => exact.set(c, i + base));
  const nearest = seen.size > pal.length ? nearestIn(pal) : undefined;
  const indexOf = new Uint8Array(seen.size);
  for (let k = 0; k < seen.size; k++) { indexOf[k] = exact.get(seen.colors[k]) ?? (nearest?.(seen.colors[k]) ?? 0) + base; }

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

const TABLE = 1 << 14;
const lzwWorstCaseBytes = (pixels: number) => Math.ceil(pixels * 1.6) + 64;
const RED_WEIGHT = 2, GREEN_WEIGHT = 4, BLUE_WEIGHT = 3;
const tableKey = new Int32Array(TABLE), tableCode = new Int16Array(TABLE);

/**
 * LZW with variable code size, clearing the table when it fills (4096 codes). Writes the codes
 * as GIF data sub-blocks of up to 255 bytes.
 */
function lzw(out: Bytes, index: Uint8Array, minSize: number): void {
  out.reserve(lzwWorstCaseBytes(index.length));
  const buf = out.buf, clear = 1 << minSize, eoi = clear + 1;
  let n = out.n, size = minSize + 1, next = eoi + 1;
  let cur = 0, shift = 0, block = -1, held = 0;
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

interface Box {
  at: Int32Array;
  score: number;
  pixels: number;
  axis: number;
}

function medianCut(seen: Histogram, n: number): Array<number> {
  const { colors: rgb, count } = seen;
  const box = (at: Int32Array): Box => {
    if (at.length < 2) { return { at, score: 0, axis: 0, pixels: count[at[0]] }; }
    let r0 = 255, g0 = 255, b0 = 255, r1 = 0, g1 = 0, b1 = 0, pixels = 0;
    for (let i = 0; i < at.length; i++) {
      const c = rgb[at[i]], r = c >>> 16, g = (c >>> 8) & 255, b = c & 255;
      r0 = Math.min(r0, r); r1 = Math.max(r1, r);
      g0 = Math.min(g0, g); g1 = Math.max(g1, g);
      b0 = Math.min(b0, b); b1 = Math.max(b1, b);
      pixels += count[at[i]];
    }
    const best = Math.max(r1 - r0, g1 - g0, b1 - b0);
    return { at, score: best * Math.sqrt(pixels), axis: best === r1 - r0 ? 0 : best === g1 - g0 ? 1 : 2, pixels };
  };

  const indices = new Int32Array(seen.size), sorted = new Int32Array(seen.size);
  for (let i = 0; i < indices.length; i++) { indices[i] = i; }
  const boxes = [box(indices)];
  const starts = new Int32Array(257);
  while (boxes.length < n) {
    let pick = -1, score = 0;
    for (let i = 0; i < boxes.length; i++) { if (boxes[i].score > score) { score = boxes[i].score; pick = i; } }
    if (pick < 0) { break; }
    const { at, axis, pixels } = boxes[pick], down = 16 - 8 * axis;
    starts.fill(0);
    for (let i = 0; i < at.length; i++) { starts[((rgb[at[i]] >> down) & 255) + 1]++; }
    for (let v = 0; v < 256; v++) { starts[v + 1] += starts[v]; }
    for (let i = 0; i < at.length; i++) { sorted[starts[(rgb[at[i]] >> down) & 255]++] = at[i]; }
    at.set(sorted.subarray(0, at.length));
    let acc = 0, cut = 1;
    for (let i = 0; i < at.length - 1; i++) {
      acc += count[sorted[i]];
      if (acc >= pixels / 2) { cut = i + 1; break; }
    }
    boxes.splice(pick, 1, box(at.subarray(0, cut)), box(at.subarray(cut)));
  }
  return boxes.map(({ at, pixels }) => {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < at.length; i++) {
      const c = rgb[at[i]], wt = count[at[i]];
      r += ((c >> 16) & 255) * wt; g += ((c >> 8) & 255) * wt; b += (c & 255) * wt;
    }
    return (Math.round(r / pixels) << 16) | (Math.round(g / pixels) << 8) | Math.round(b / pixels);
  });
}

function nearestIn(pal: Array<number>): (rgb: number) => number {
  const n = pal.length, order = pal.map((_, i) => i).sort((a, b) => ((pal[a] >> 8) & 255) - ((pal[b] >> 8) & 255) || a - b);
  const reds = Int32Array.from(order, (i) => (pal[i] >> 16) & 255), greens = Int32Array.from(order, (i) => (pal[i] >> 8) & 255);
  const blues = Int32Array.from(order, (i) => pal[i] & 255), entry = Int32Array.from(order);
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
      const greenAlone = GREEN_WEIGHT * dg * dg;
      if (greenAlone > bd) { break; }
      const dr = reds[k] - r, db = blues[k] - b, d = RED_WEIGHT * dr * dr + greenAlone + BLUE_WEIGHT * db * db;
      if (d < bd || (d === bd && entry[k] < best)) { bd = d; best = entry[k]; }
    }
    return best;
  };
}
