// Terraria-style lighting: light spreads over a grid of cells from lamps (and the sky). Open cells
// cost a fixed amount (so `r` is the reach); solid cells keep only a fraction of what enters,
// so brighter light reaches deeper into blocks while their interiors still go dark. The result
// multiplies the image's RGB. Pixels with normals (bump / normals) are shaded by the direction each
// light comes from: facing it brightens, facing away darkens, flat stays as without normals.
import { ColorSet, TRANSPARENT, pack } from "./color.ts";
import type { Color } from "./color.ts";
import { ArtError } from "./errors.ts";
import { Img } from "./image.ts";
import type { Lamp } from "./image.ts";
import type { LightingOpts } from "./model.ts";
import type { Palette } from "./palette.ts";
import { colorList } from "./util.ts";

export interface LightResult {
  /** The lit image. */
  img: Img;
  /** Light per pixel as an image (for the viewer / debugging), when asked for. */
  map?: Img;
}

/** Per-pixel masks (1 = set): solid blocks light, wall stops sky light, unlit ignores lighting. */
export interface LightMasks {
  solid?: Uint8Array;
  wall?: Uint8Array;
  unlit?: Uint8Array;
}

/** Where the light of one lamp, or of the sky, ends up: its strength in every cell it reaches. */
interface Field {
  cells: Int32Array;
  /** Per entry of `cells`, eased: rooms stay bright, edges fall off fast. */
  light: Float64Array;
  /** The same per cell of the whole grid (0 where it does not reach), once a pass needed it. */
  grid?: Float32Array;
  /** Kept by a LightFields, so what is added to it counts against its room. */
  kept?: boolean;
  /** Cells it reaches, inclusive. */
  cx0: number;
  cy0: number;
  cx1: number;
  cy1: number;
}

/**
 * Light fields kept from one lighting pass to the next. The frames of a scene mostly light the
 * same lamps over the same walls, and with this each of them spreads once.
 */
export class LightFields {
  private grids: Array<Uint8Array> = [];
  private fields = new Map<string, Field>();
  /** Bytes it may still hold on to. */
  private room = 64 << 20;

  /** Whether `bytes` more may be kept; counts them when they may. */
  take(bytes: number): boolean {
    if (bytes > this.room) { return false; }
    this.room -= bytes;
    return true;
  }

  /** A number for this exact grid of cells, or -1 when too many different grids have come by. */
  grid(cells: Uint8Array): number {
    const id = this.grids.findIndex((g) => g.length === cells.length && g.every((v, i) => v === cells[i]));
    if (id >= 0 || this.grids.length >= MAX_GRIDS || !this.take(cells.byteLength)) { return id; }
    return this.grids.push(cells) - 1;
  }

  /** The field under `key`, made by `spread` the first time. */
  field(key: string, spread: () => Field): Field {
    let f = this.fields.get(key);
    if (!f) {
      f = spread();
      if (this.fields.size < MAX_FIELDS && this.take(f.cells.byteLength + f.light.byteLength)) {
        f.kept = true;
        this.fields.set(key, f);
      }
    }
    return f;
  }
}
const MAX_FIELDS = 4096, MAX_GRIDS = 256;

/** One light kept apart from the others, because a normal-mapped pixel needs its direction. */
interface Source {
  /** Light per cell; 0 outside the cells below. */
  f: Float32Array;
  /** Cells it reaches, inclusive. */
  cx0: number;
  cy0: number;
  cx1: number;
  cy1: number;
  r: number;
  g: number;
  b: number;
  /** A lamp at (x, y, z) in pixels; otherwise (x, y, z) is the direction the light comes from. */
  lamp: boolean;
  x: number;
  y: number;
  z: number;
}

/**
 * Light `img`; lamps are in image pixel coordinates. `withMap` false skips the light map.
 * `kept` carries light fields over from earlier calls.
 */
export function applyLighting(img: Img, masks: LightMasks, lamps: Array<Lamp>, o: LightingOpts, pal: Palette, withMap = true, kept?: LightFields): LightResult {
  const { unlit } = masks;
  const { w, h } = img;
  const cell = Math.max(1, Math.floor(o.cell ?? 4));
  if (!Number.isFinite(cell)) { throw new ArtError(`lighting: cell must be a number of pixels, got ${String(o.cell)}`); }
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), n = gw * gh;
  // `block` is the loss per 8px (one Terraria tile), so depth doesn't change with the cell size.
  const keep = (1 - Math.min(0.999, clamp01(o.block ?? 0.4))) ** (cell / 8);
  const diag = (o.shape ?? "round") === "round";

  const solidCell = majority(masks.solid, w, h, cell, gw, gh), wallCell = majority(masks.wall, w, h, cell, gw, gh);

  // Light per cell, RGB in 0..(power), combined by max like Terraria.
  const L = new Float32Array(n * 3);
  // Normal-mapped images keep every source separately: each pixel needs the light's direction.
  const relief = img.norm ? Math.max(0, o.relief ?? 1) : 0;
  const sources: Array<Source> = [];
  // Fields depend on the grid they spread over and on how it passes light.
  const solidId = kept ? kept.grid(solidCell) : -1, where = `${solidId}|${gw}|${keep}|${diag}|`;
  if (solidId < 0) { kept = undefined; }
  /** Fold a field into L. */
  const mix = (field: Field, r: number, g: number, b: number, lamp: boolean, x: number, y: number, z: number) => {
    const { cells, light } = field;
    for (let q = 0; q < cells.length; q++) {
      const i = cells[q], v = light[q];
      L[i * 3] = Math.max(L[i * 3], v * r);
      L[i * 3 + 1] = Math.max(L[i * 3 + 1], v * g);
      L[i * 3 + 2] = Math.max(L[i * 3 + 2], v * b);
    }
    if (!relief) { return; }
    let f = field.grid;
    if (!f) {
      f = new Float32Array(n);
      for (let q = 0; q < cells.length; q++) { f[cells[q]] = light[q]; }
      if (field.kept && kept?.take(f.byteLength)) { field.grid = f; }
    }
    sources.push({ f, cx0: field.cx0, cy0: field.cy0, cx1: field.cx1, cy1: field.cy1, r, g, b, lamp, x, y, z });
  };
  const color = (spec: string | undefined, what: string): Color => {
    const c = pal.resolve(spec ?? "#fff");
    if (c === null || c === TRANSPARENT) { throw new ArtError(`lighting: ${what} must be a visible color, got '${spec}'`); }
    return c;
  };

  for (const l of lamps) {
    const cx = Math.floor(l.x / cell), cy = Math.floor(l.y / cell);
    if (!(cx >= 0 && cy >= 0 && cx < gw && cy < gh)) { continue; }
    const at = cy * gw + cx, air = cell / l.r;
    const spreadIt = () => spread(gw, gh, solidCell, [at], l.power, air, keep, diag);
    const c = l.color;
    mix(kept ? kept.field(`${where}${at}|${l.power}|${air}`, spreadIt) : spreadIt(), (c >>> 24) / 255, ((c >>> 16) & 255) / 255, ((c >>> 8) & 255) / 255, true, l.x, l.y, l.z ?? 8);
  }

  const sky = o.sky ?? 0;
  if (sky > 0) {
    // Cells open to the sky: from the top of each column down to the first solid or wall cell.
    const open: Array<number> = [];
    for (let cx = 0; cx < gw; cx++) {
      for (let cy = 0; cy < gh; cy++) {
        const i = cy * gw + cx;
        if (solidCell[i] || wallCell[i]) { break; }
        open.push(i);
      }
    }
    if (open.length) {
      const [sx, sy] = o.skyDir ?? [0, -1], len = Math.hypot(-sx, -sy, 1) || 1;
      const c = color(o.skyColor, "skyColor");
      const air = cell / (o.skyReach ?? 24);
      const spreadIt = () => spread(gw, gh, solidCell, open, sky, air, keep, diag);
      const wallId = kept ? kept.grid(wallCell) : -1;
      const field = kept && wallId >= 0 ? kept.field(`${where}sky|${wallId}|${sky}|${air}`, spreadIt) : spreadIt();
      mix(field, (c >>> 24) / 255, ((c >>> 16) & 255) / 255, ((c >>> 8) & 255) / 255, false, -sx / len, -sy / len, 1 / len);
    }
  }

  const amb = o.ambient ?? 0;
  let ar = 0, ag = 0, ab = 0;
  if (amb > 0) {
    const c = color(o.ambientColor, "ambientColor");
    ar = ((c >>> 24) / 255) * amb;
    ag = (((c >>> 16) & 255) / 255) * amb;
    ab = (((c >>> 8) & 255) / 255) * amb;
    for (let i = 0; i < n; i++) {
      L[i * 3] = Math.max(L[i * 3], ar);
      L[i * 3 + 1] = Math.max(L[i * 3 + 1], ag);
      L[i * 3 + 2] = Math.max(L[i * 3 + 2], ab);
    }
  }

  const emit = new ColorSet();
  for (const k of colorList(o.emit ?? "")) {
    const c = pal.resolve(k);
    if (c !== null) { emit.add(c); }
  }

  // Where each pixel column and row reads the cell grid: its cell, or (smooth) the two cells it
  // sits between and how far along.
  const smooth = !!o.smooth;
  const colA = new Int32Array(w), colB = new Int32Array(w), colT = new Float64Array(w), colU = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    if (!smooth) { colA[x] = Math.floor(x / cell); }
    else {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / cell - 0.5)), x0 = Math.floor(fx);
      colA[x] = x0;
      colB[x] = Math.min(gw - 1, x0 + 1);
      colT[x] = fx - x0;
      colU[x] = 1 - (fx - x0);
    }
  }

  const out = new Img(w, h), map = withMap ? new Img(w, h) : undefined;
  const data = img.data, od = out.data, md = map?.data;
  const nm = relief ? img.norm : undefined;
  const near: Array<Source> = [];
  for (let y = 0; y < h; y++) {
    let rowA: number, rowB: number, ty = 0, uy = 0;
    if (!smooth) { rowA = rowB = Math.floor(y / cell); }
    else {
      const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / cell - 0.5));
      rowA = Math.floor(fy);
      rowB = Math.min(gh - 1, rowA + 1);
      ty = fy - rowA;
      uy = 1 - (fy - rowA);
    }
    near.length = 0;
    if (nm) { for (const s of sources) { if (rowB >= s.cy0 && rowA <= s.cy1) { near.push(s); } } }
    const ra = rowA * gw, rb = rowB * gw;

    for (let x = 0, i = y * w; x < w; x++, i++) {
      const c = data[i];
      const asIs = c === TRANSPARENT || emit.has(c) || (unlit !== undefined && !!unlit[i]);
      if (asIs) {
        od[i] = c;
        if (!md) { continue; }
      }

      const xa = colA[x];
      let lr: number, lg: number, lb: number;
      if (nm && nm[i * 3 + 2] > 0) {
        // Each source scaled by how much the surface faces it, relative to a flat surface (so
        // flat normals match unmapped art); ambient is directionless.
        const nx = nm[i * 3] / 127, ny = nm[i * 3 + 1] / 127, nz = nm[i * 3 + 2] / 127;
        lr = ar;
        lg = ag;
        lb = ab;
        for (let q = 0; q < near.length; q++) {
          const s = near[q], f = s.f;
          let v: number;
          if (!smooth) {
            if (xa < s.cx0 || xa > s.cx1) { continue; }
            v = f[ra + xa];
          } else {
            const xb = colB[x];
            if (xb < s.cx0 || xa > s.cx1) { continue; }
            const tx = colT[x], ux = colU[x];
            v = (f[ra + xa] * ux + f[ra + xb] * tx) * uy + (f[rb + xa] * ux + f[rb + xb] * tx) * ty;
          }
          if (v <= 0) { continue; }
          let dx = s.x, dy = s.y, dz = s.z;
          if (s.lamp) {
            dx -= x + 0.5;
            dy -= y + 0.5;
            const len = Math.hypot(dx, dy, dz) || 1;
            dx /= len;
            dy /= len;
            dz /= len;
          }
          const k = v * Math.max(0, 1 + relief * (Math.max(0, nx * dx + ny * dy + nz * dz) - dz));
          lr = Math.max(lr, k * s.r);
          lg = Math.max(lg, k * s.g);
          lb = Math.max(lb, k * s.b);
        }
      } else if (!smooth) {
        const j = (ra + xa) * 3;
        lr = L[j];
        lg = L[j + 1];
        lb = L[j + 2];
      } else {
        const tx = colT[x], ux = colU[x];
        const a = (ra + xa) * 3, b = (ra + colB[x]) * 3, p = (rb + xa) * 3, q = (rb + colB[x]) * 3;
        lr = (L[a] * ux + L[b] * tx) * uy + (L[p] * ux + L[q] * tx) * ty;
        lg = (L[a + 1] * ux + L[b + 1] * tx) * uy + (L[p + 1] * ux + L[q + 1] * tx) * ty;
        lb = (L[a + 2] * ux + L[b + 2] * tx) * uy + (L[p + 2] * ux + L[q + 2] * tx) * ty;
      }

      if (md) { md[i] = pack(byte(lr * 255), byte(lg * 255), byte(lb * 255)); }
      if (!asIs) { od[i] = pack(byte((c >>> 24) * lr), byte(((c >>> 16) & 255) * lg), byte(((c >>> 8) & 255) * lb), c & 255); }
    }
  }
  return { img: out, map };
}

/** Per cell: 1 when at least half of its pixels are set in `mask`. */
function majority(mask: Uint8Array | undefined, w: number, h: number, cell: number, gw: number, gh: number): Uint8Array {
  const out = new Uint8Array(gw * gh);
  if (!mask) { return out; }
  for (let cy = 0; cy < gh; cy++) {
    const y0 = cy * cell, y1 = Math.min(h, y0 + cell);
    for (let cx = 0; cx < gw; cx++) {
      const x0 = cx * cell, x1 = Math.min(w, x0 + cell);
      let set = 0;
      for (let y = y0; y < y1; y++) { for (let i = y * w + x0, end = y * w + x1; i < end; i++) { set += mask[i]; } }
      if (set * 2 >= (y1 - y0) * (x1 - x0)) { out[cy * gw + cx] = 1; }
    }
  }
  return out;
}

// Scratch of spread(), kept between calls. `best` is all zeros whenever spread() is not running,
// unless a spread was cut short by an error: `spreading` stays set then, and the next one clears it.
let best = new Float64Array(0), cells = new Int32Array(0), spreading = false;
/** A grid of more cells than this does not keep its scratch for the next spread. */
const SCRATCH_KEEP = 1 << 18;
let heapCell = new Int32Array(256), heapLight = new Float64Array(256), heapSize = 0;

function heapPush(cell: number, v: number): void {
  if (heapSize === heapCell.length) {
    const c = new Int32Array(heapSize * 2), l = new Float64Array(heapSize * 2);
    c.set(heapCell);
    l.set(heapLight);
    heapCell = c;
    heapLight = l;
  }
  let i = heapSize++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heapLight[p] >= v) { break; }
    heapCell[i] = heapCell[p];
    heapLight[i] = heapLight[p];
    i = p;
  }
  heapCell[i] = cell;
  heapLight[i] = v;
}

/** Remove the brightest entry; the caller has read it from slot 0. */
function heapDrop(): void {
  const cell = heapCell[--heapSize], v = heapLight[heapSize];
  let i = 0;
  for (;;) {
    const l = 2 * i + 1, r = l + 1;
    let m = i, mv = v;
    if (l < heapSize && heapLight[l] > mv) { m = l; mv = heapLight[l]; }
    if (r < heapSize && heapLight[r] > mv) { m = r; }
    if (m === i) { break; }
    heapCell[i] = heapCell[m];
    heapLight[i] = heapLight[m];
    i = m;
  }
  heapCell[i] = cell;
  heapLight[i] = v;
}

const STEP_X = [1, -1, 0, 0, 1, 1, -1, -1], STEP_Y = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * Max-intensity spread from `sources` (each at `start`): stepping into an open cell costs `air`,
 * a solid cell keeps only `keep` of the light (so bright light reaches deeper); light below 0.02 stops; diagonals count √2× and can't squeeze between two
 * solid cells. Every step is monotone, so Dijkstra (max-first, binary heap) is exact.
 */
function spread(gw: number, gh: number, solid: Uint8Array, sources: Array<number>, start: number, air: number, keep: number, diag: boolean): Field {
  const n = gw * gh;
  if (best.length < n) {
    best = new Float64Array(n);
    cells = new Int32Array(2 * n);
  } else if (spreading) { best.fill(0); }
  spreading = true;
  let reached = 0;
  heapSize = 0;
  for (const s of sources) {
    best[s] = start;
    cells[reached++] = s;
    heapPush(s, start);
  }
  const steps = diag ? 8 : 4, airDiag = air * Math.SQRT2, keepDiag = keep ** Math.SQRT2;
  while (heapSize) {
    const i = heapCell[0], v = heapLight[0];
    heapDrop();
    if (v < best[i]) { continue; }
    const x = i % gw, y = (i - x) / gw;
    for (let d = 0; d < steps; d++) {
      const nx = x + STEP_X[d], ny = y + STEP_Y[d];
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) { continue; }
      const j = ny * gw + nx;
      let nv: number;
      // Solid cells lose a share of the light, but never less than open space would.
      if (d < 4) { nv = solid[j] ? Math.min(v * keep, v - air) : v - air; }
      else {
        if (solid[y * gw + nx] && solid[ny * gw + x]) { continue; }
        nv = solid[j] ? Math.min(v * keepDiag, v - airDiag) : v - airDiag;
      }
      if (nv > best[j] && nv > 0.02) {
        if (best[j] === 0) { cells[reached++] = j; }
        best[j] = nv;
        heapPush(j, nv);
      }
    }
  }

  const field: Field = { cells: new Int32Array(reached), light: new Float64Array(reached), cx0: gw, cy0: gh, cx1: -1, cy1: -1 };
  let lit = 0;
  for (let q = 0; q < reached; q++) {
    const i = cells[q], v = best[i];
    best[i] = 0;
    if (v <= 0) { continue; }
    field.cells[lit] = i;
    field.light[lit++] = v >= 1 ? v : 1 - (1 - v) ** 2;
    const cx = i % gw, cy = (i - cx) / gw;
    if (cx < field.cx0) { field.cx0 = cx; }
    if (cx > field.cx1) { field.cx1 = cx; }
    if (cy < field.cy0) { field.cy0 = cy; }
    if (cy > field.cy1) { field.cy1 = cy; }
  }
  field.cells = field.cells.slice(0, lit);
  field.light = field.light.slice(0, lit);
  spreading = false;
  if (best.length > SCRATCH_KEEP) {
    best = new Float64Array(0);
    cells = new Int32Array(0);
  }
  return field;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function byte(v: number): number {
  return Math.min(255, Math.max(0, Math.round(v)));
}
