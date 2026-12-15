// Glow: pixels of the given keys spill a halo onto the opaque pixels around them (flames, potions,
// moons, neon). Colour mode screens the source colour on top, which leaves the palette like
// lighting() does; ramp mode steps neighbours lighter along the ramps instead and stays in it.
import { ColorSet, TRANSPARENT, pack } from "./color.ts";
import type { Color } from "./color.ts";
import { ArtError } from "./errors.ts";
import type { Img } from "./image.ts";
import type { GlowOpts } from "./model.ts";
import type { Palette } from "./palette.ts";
import { bayer, colorList, regionPred } from "./util.ts";

/**
 * Return `img` with a halo around every pixel whose color is one of `keys`. `keyed` gives each
 * pixel's palette color when `img` has left the palette (lit by lighting()); defaults to img.
 */
export function applyGlow(img: Img, keys: string | Array<string>, o: GlowOpts, pal: Palette, keyed: Uint32Array = img.data): Img {
  const out = img.copy();
  glowPixels(out.data, img.w, img.h, keys, o, pal, keyed === img.data ? out.data : keyed);
  return out;
}

// Scratch of glowPixels(), kept between calls and grown to the largest halo area seen. It is
// only touched once the `where` function of the art file has been called for the last time.
let weight = new Float32Array(0), rgb = new Float32Array(0);
/** A halo area larger than this many pixels does not keep its scratch for the next call. */
const SCRATCH_KEEP = 1 << 20;

/** applyGlow() on the pixels themselves: `data` (w x h) is changed in place. */
export function glowPixels(data: Uint32Array, w: number, h: number, keys: string | Array<string>, o: GlowOpts, pal: Palette, keyed: Uint32Array = data): void {
  const src = new ColorSet();
  for (const k of colorList(keys)) {
    const c = pal.resolve(k);
    if (c !== null && c !== TRANSPARENT) { src.add(c); }
  }
  const r = o.r ?? 6;
  if (!(r > 0)) { throw new ArtError(`glow r must be > 0, got ${r}`); }
  const inside = o.where === undefined ? undefined : regionPred(o.where)
  const strength = o.strength ?? 0.5, bands = Math.max(0, Math.floor(o.bands ?? 0));
  let tint: Color | undefined;
  if (o.color !== undefined) {
    const c = pal.resolve(o.color);
    if (c === null || c === TRANSPARENT) { throw new ArtError(`glow color must be a visible color, got '${o.color}'`); }
    tint = c;
  }
  const steps = o.ramp;
  const up = steps ? pal.stepMap(1) : undefined;

  // The glowing pixels, and the box their halos can reach.
  const R = Math.ceil(r), rx = Math.min(R, w - 1), ry = Math.min(R, h - 1);
  let found = new Int32Array(256), count = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!src.has(keyed[i]) || (inside && !inside(x, y))) { continue; }
      if (count === found.length) {
        const grown = new Int32Array(count * 2);
        grown.set(found);
        found = grown;
      }
      found[count++] = i;
      if (x < x0) { x0 = x; }
      if (x > x1) { x1 = x; }
      if (y < y0) { y0 = y; }
      y1 = y;
    }
  }
  if (!count) { return; }
  x0 = Math.max(0, x0 - rx);
  y0 = Math.max(0, y0 - ry);
  x1 = Math.min(w - 1, x1 + rx);
  y1 = Math.min(h - 1, y1 + ry);
  const bw = x1 - x0 + 1, area = bw * (y1 - y0 + 1);
  if (weight.length < area) {
    weight = new Float32Array(area);
    rgb = new Float32Array(area * 3);
  } else {
    weight.fill(0, 0, area);
    rgb.fill(0, 0, area * 3);
  }

  // Falloff by offset from a glowing pixel, (1 - d/r)^2: row |dy|, column dx + rx. 0 = out of reach.
  const kw = 2 * rx + 1, falloff = new Float64Array(kw * (ry + 1)), reach = new Int32Array(ry + 1).fill(-1);
  for (let dy = 0; dy <= ry; dy++) {
    for (let dx = -rx; dx <= rx; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > r) { continue; }
      let f = (1 - d / (r + 1)) ** 2;
      if (bands) { f = Math.ceil(f * bands) / bands; }
      falloff[dy * kw + dx + rx] = f;
      if (Math.abs(dx) > reach[dy]) { reach[dy] = Math.abs(dx); }
    }
  }

  // Strongest contribution per pixel (max, like lamps).
  for (let q = 0; q < count; q++) {
    const s = found[q], sx = s % w, sy = (s - sx) / w, c = tint ?? keyed[s];
    const cr = c >>> 24, cg = (c >>> 16) & 255, cb = (c >>> 8) & 255;
    for (let y = Math.max(0, sy - ry), yEnd = Math.min(h - 1, sy + ry); y <= yEnd; y++) {
      const dy = Math.abs(y - sy), e = reach[dy];
      if (e < 0) { continue; }
      const xa = Math.max(0, sx - e), xb = Math.min(w - 1, sx + e);
      let k = dy * kw + xa - sx + rx, i = (y - y0) * bw + xa - x0;
      for (let x = xa; x <= xb; x++, k++, i++) {
        const f = falloff[k];
        if (!(f > 0)) { continue; }
        if (f > weight[i]) { weight[i] = f; }
        const j = i * 3, vr = f * cr, vg = f * cg, vb = f * cb;
        if (vr > rgb[j]) { rgb[j] = vr; }
        if (vg > rgb[j + 1]) { rgb[j + 1] = vg; }
        if (vb > rgb[j + 2]) { rgb[j + 2] = vb; }
      }
    }
  }

  for (let y = y0; y <= y1; y++) {
    for (let x = x0, i = y * w + x0, j = (y - y0) * bw; x <= x1; x++, i++, j++) {
      const c = data[i], wt = weight[j];
      if (c === TRANSPARENT || wt === 0 || src.has(keyed[i])) { continue; }
      if (steps && up) {
        // Whole steps near the source, ordered dither on the fractional step: crisp, in palette.
        const s = wt * steps;
        let n = Math.floor(s) + (bayer(x, y) < s - Math.floor(s) ? 1 : 0), v = c;
        while (n-- > 0) { v = up.get(v) ?? v; }
        data[i] = v;
        continue;
      }
      // Screen blend: brightens toward the glow color without ever overshooting white.
      const sr = 255 - ((255 - (c >>> 24)) * (255 - Math.min(255, rgb[j * 3] * strength))) / 255;
      const sg = 255 - ((255 - ((c >>> 16) & 255)) * (255 - Math.min(255, rgb[j * 3 + 1] * strength))) / 255;
      const sb = 255 - ((255 - ((c >>> 8) & 255)) * (255 - Math.min(255, rgb[j * 3 + 2] * strength))) / 255;
      data[i] = pack(byte(sr), byte(sg), byte(sb), c & 255);
    }
  }
  if (weight.length > SCRATCH_KEEP) { weight = rgb = new Float32Array(0); }
}

function byte(v: number): number {
  return Math.min(255, Math.max(0, Math.round(v)));
}
