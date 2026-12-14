// PNG encoder. It uses fflate and Uint8Array rather than node:zlib and Buffer, so it also runs
// in the browser.
import { zlibSync } from "fflate";
import { TRANSPARENT } from "../core/color.ts";
import type { Img } from "../core/image.ts";

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) { c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1; }
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xff_ff_ff_ff;
  for (const b of bytes) { c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); }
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

/** PNG bytes: indexed (with tRNS) when the image has <= 256 colors, RGBA otherwise. */
export function encodePng(img: Img): Uint8Array {
  const { w, h, data } = img;
  // Each pixel's palette index, while there are at most 256 colors.
  const index = new Map<number, number>(), indices = new Uint8Array(data.length);
  let indexed = true;
  for (let i = 0; i < data.length; i++) {
    let k = index.get(data[i]);
    if (k === undefined) {
      if (index.size === 256) { indexed = false; break; }
      k = index.size;
      index.set(data[i], k);
    }
    indices[i] = k;
  }

  const rowLen = indexed ? w + 1 : w * 4 + 1;
  const raw = new Uint8Array(rowLen * h);
  for (let y = 0; y < h; y++) {
    let o = y * rowLen + 1; // filter byte 0
    for (let x = 0; x < w; x++) {
      const c = data[y * w + x];
      if (indexed) { raw[o++] = indices[y * w + x]; }
      else { raw[o++] = c >>> 24; raw[o++] = (c >>> 16) & 255; raw[o++] = (c >>> 8) & 255; raw[o++] = c & 255; }
    }
  }

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, w);
  view.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = indexed ? 3 : 6;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", ihdr)];
  if (indexed) {
    const colors = [...index.keys()];
    const plte = new Uint8Array(colors.length * 3), trns = new Uint8Array(colors.length);
    let lastAlpha = -1;
    colors.forEach((c, i) => {
      plte[i * 3] = c >>> 24; plte[i * 3 + 1] = (c >>> 16) & 255; plte[i * 3 + 2] = (c >>> 8) & 255;
      trns[i] = c === TRANSPARENT ? 0 : c & 255;
      if (trns[i] !== 255) { lastAlpha = i; }
    });
    parts.push(chunk("PLTE", plte));
    if (lastAlpha >= 0) { parts.push(chunk("tRNS", trns.subarray(0, lastAlpha + 1))); }
  }
  parts.push(chunk("IDAT", zlibSync(raw, { level: 9 })), chunk("IEND", new Uint8Array(0)));
  return concat(parts);
}
