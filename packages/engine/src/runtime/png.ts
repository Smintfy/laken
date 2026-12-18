import { Histogram } from "../core/color.ts";
import { zlibSync } from "fflate";
import type { Img } from "../core/image.ts";

// Keep the worker standalone. In the Node child the built-in codec can work directly on the pixels.
const zlib = typeof process === "undefined" ? undefined : process.getBuiltinModule?.("node:zlib");

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) { c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1; }
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  if (zlib) { return zlib.crc32(bytes); }
  let c = 0xff_ff_ff_ff;
  for (let i = 0; i < bytes.length; i++) { c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) { out[4 + i] = type.charCodeAt(i); }
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Array<Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** PNG's Up filter expresses a repeat of the previous row as all zeroes. */
function repeated(data: Uint32Array, i: number, w: number): boolean {
  if (!i) { return false; }
  for (let x = 0; x < w; x++) { if (data[i + x] !== data[i + x - w]) { return false; } }
  return true;
}

/** Write palette indices in first-use order. Restart in RGBA only on color 257. */
function scanlines(img: Img, index?: Histogram): Uint8Array {
  const { w, h, data } = img, stride = (index ? w : w * 4) + 1;
  const raw = new Uint8Array(stride * h), view = new DataView(raw.buffer);
  let last = -1, k = 0;
  for (let y = 0; y < h; y++) {
    let i = y * w, o = y * stride;
    if (repeated(data, i, w)) { raw[o] = 2; continue; }
    o++;
    const end = i + w;
    if (!index) {
      for (; i < end; i++, o += 4) { view.setUint32(o, data[i]); }
      continue;
    }
    for (; i < end; i++) {
      const c = data[i];
      if (c !== last) {
        last = c;
        k = index.at(c);
        if (k === 256) { return scanlines(img); }
      }
      raw[o++] = k;
    }
  }
  return raw;
}

export function encodePng(img: Img): Uint8Array {
  const { w, h } = img, index = new Histogram();
  const raw = scanlines(img, index), indexed = index.size <= 256;
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, w);
  view.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = indexed ? 3 : 6;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", ihdr)];
  if (indexed) {
    const colors = index.colors.subarray(0, index.size);
    const plte = new Uint8Array(colors.length * 3), trns = new Uint8Array(colors.length);
    let lastAlpha = -1;
    colors.forEach((c, i) => {
      plte[i * 3] = c >>> 24; plte[i * 3 + 1] = (c >>> 16) & 255; plte[i * 3 + 2] = (c >>> 8) & 255;
      trns[i] = c & 255;
      if (trns[i] !== 255) { lastAlpha = i; }
    });
    parts.push(chunk("PLTE", plte));
    if (lastAlpha >= 0) { parts.push(chunk("tRNS", trns.subarray(0, lastAlpha + 1))); }
  }
  parts.push(chunk("IDAT", (zlib?.deflateSync ?? zlibSync)(raw, { level: 6 })), chunk("IEND", new Uint8Array(0)));
  return concat(parts);
}
