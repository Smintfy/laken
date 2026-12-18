import { TRANSPARENT, colorSet, pack } from "./color.ts";
import type { Color } from "./color.ts";
import { ArtError } from "./errors.ts";
import type { GlowOpts } from "./model.ts";
import type { Palette } from "./palette.ts";
import { bayer, colorList, regionPred } from "./util.ts";

let scratchWeight = new Float32Array(0), scratchRgb = new Float32Array(0);
const SCRATCH_KEEP = 1 << 20;

/**
 * Give every pixel whose color is one of `keys` a halo: `data` (w x h) is changed in place. After
 * lighting(), `keyed` holds the palette colors from before it and `lit` its result, and a pixel
 * glows by its palette color for as long as it still shows what the lighting made of it.
 */
export function glowPixels(data: Uint32Array, w: number, h: number, keys: string | Array<string>, o: GlowOpts, pal: Palette, keyed: Uint32Array = data, lit?: Uint32Array): void {
  // An option or a region can be art code that draws when it is read, so what the lighting left is judged from a copy made first.
  const after = lit ?? keyed, shown = lit ? data.slice() : keyed;
  const src = colorSet(colorList(keys), (k) => {
    const c = pal.resolve(k);
    return c === TRANSPARENT ? null : c;
  });
  const r = o.r ?? 6;
  if (!(r > 0)) { throw new ArtError(`glow r must be > 0, got ${r}`); }
  const everywhere = o.where === undefined, where = everywhere ? undefined : o.where;
  const inside = everywhere ? undefined : regionPred(where);
  const strength = o.strength ?? 0.5, bands = Math.max(0, Math.floor(o.bands ?? 0));
  let tint: Color | undefined;
  if (o.color !== undefined) {
    const c = pal.resolve(o.color);
    if (c === null || c === TRANSPARENT) { throw new ArtError(`glow color must be a visible color, got '${o.color}'`); }
    tint = c;
  }
  const steps = o.ramp;
  const up = steps ? pal.stepMap(1) : undefined;

  const R = Math.ceil(r), rx = Math.min(R, w - 1), ry = Math.min(R, h - 1);
  // Sources side by side in a row that glow in one color go as one run: at any pixel the nearest of them is the
  // strongest. A region can run art code that recolors a source after it is found, so with one each stays apart.
  const merge = !inside, oneColor = tint !== undefined || up !== undefined;
  const runs: Array<number> = [];
  let x0 = w, y0 = h, x1 = -1, y1 = -1, prev = -2, prevColor = 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const d = shown[i], c = d !== after[i] ? d : keyed[i];
      if (!src.has(c) || (inside && !inside(x, y))) { continue; }
      if (merge && x > 0 && prev === i - 1 && (oneColor || c === prevColor)) { runs[runs.length - 1]++; }
      else { runs.push(i, 1); }
      prev = i;
      prevColor = c;
      if (x < x0) { x0 = x; }
      if (x > x1) { x1 = x; }
      if (y < y0) { y0 = y; }
      y1 = y;
    }
  }
  if (!runs.length) { return; }
  x0 = Math.max(0, x0 - rx);
  y0 = Math.max(0, y0 - ry);
  x1 = Math.min(w - 1, x1 + rx);
  y1 = Math.min(h - 1, y1 + ry);
  const bw = x1 - x0 + 1, area = bw * (y1 - y0 + 1);
  if (scratchWeight.length < area) {
    scratchWeight = new Float32Array(area);
    scratchRgb = new Float32Array(area * 3);
  } else {
    scratchWeight.fill(0, 0, area);
    scratchRgb.fill(0, 0, area * 3);
  }

  const kw = rx + 1, falloff = new Float64Array(kw * (ry + 1)), reach = new Int32Array(ry + 1).fill(-1);
  for (let dy = 0; dy <= ry; dy++) {
    for (let dx = 0; dx <= rx; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > r) { continue; }
      let f = (1 - d / (r + 1)) ** 2;
      if (bands) { f = Math.ceil(f * bands) / bands; }
      falloff[dy * kw + dx] = f;
      reach[dy] = dx;
    }
  }

  for (let q = 0; q < runs.length; q += 2) {
    const s = runs[q], sx = s % w, sy = (s - sx) / w, end = sx + runs[q + 1] - 1;
    const c = tint ?? (shown[s] !== after[s] ? shown[s] : keyed[s]);
    const cr = c >>> 24, cg = (c >>> 16) & 255, cb = (c >>> 8) & 255;
    for (let y = Math.max(0, sy - ry), yEnd = Math.min(h - 1, sy + ry); y <= yEnd; y++) {
      const dy = Math.abs(y - sy), e = reach[dy];
      if (e < 0) { continue; }
      const xa = Math.max(0, sx - e), xb = Math.min(w - 1, end + e);
      for (let x = xa, i = (y - y0) * bw + xa - x0; x <= xb; x++, i++) {
        const f = falloff[dy * kw + Math.max(sx - x, x - end, 0)];
        if (!(f > 0)) { continue; }
        scratchWeight[i] = Math.max(scratchWeight[i], f);
        if (up) { continue; }
        const j = i * 3;
        scratchRgb[j] = Math.max(scratchRgb[j], f * cr);
        scratchRgb[j + 1] = Math.max(scratchRgb[j + 1], f * cg);
        scratchRgb[j + 2] = Math.max(scratchRgb[j + 2], f * cb);
      }
    }
  }

  for (let y = y0; y <= y1; y++) {
    for (let x = x0, i = y * w + x0, j = (y - y0) * bw; x <= x1; x++, i++, j++) {
      const c = data[i], wt = scratchWeight[j];
      if (c === TRANSPARENT || wt === 0 || src.has(shown[i] !== after[i] ? shown[i] : keyed[i])) { continue; }
      if (steps && up) {
        const s = wt * steps;
        let n = Math.floor(s) + (bayer(x, y) < s - Math.floor(s) ? 1 : 0), v = c;
        while (n-- > 0) { v = up.get(v) ?? v; }
        data[i] = v;
        continue;
      }
      const sr = screen(c >>> 24, scratchRgb[j * 3] * strength);
      const sg = screen((c >>> 16) & 255, scratchRgb[j * 3 + 1] * strength);
      const sb = screen((c >>> 8) & 255, scratchRgb[j * 3 + 2] * strength);
      data[i] = pack(byte(sr), byte(sg), byte(sb), c & 255);
    }
  }
  if (scratchWeight.length > SCRATCH_KEEP) { scratchWeight = scratchRgb = new Float32Array(0); }
}

function screen(base: number, glow: number): number {
  return 255 - ((255 - base) * (255 - Math.min(255, glow))) / 255;
}

function byte(v: number): number {
  return Math.min(255, Math.max(0, Math.round(v)));
}
