import { TRANSPARENT } from "./color.ts";
import type { Color } from "./color.ts";

export type Axis = "x" | "y" | "xy";

/** A light source carried by an image (pixel coords); consumed by lighting(). */
export interface Lamp {
  x: number;
  y: number;
  /** Reach in pixels through open space. */
  r: number;
  color: Color;
  power: number;
  /** Height above the picture plane in px (how much it rakes across normal-mapped surfaces). */
  z: number;
}

/** RGBA image as packed colors. Out-of-bounds reads are transparent, writes are ignored. */
export class Img {
  readonly w: number;
  readonly h: number;
  readonly data: Uint32Array;
  /** Light sources placed in this image; they travel with it through transforms and stamps. */
  lamps?: Array<Lamp>;
  /**
   * Per-pixel surface normals (nx, ny, nz) * 127, ny pointing down the image; nz = 0 = none
   * (lit flat). Set by bump() / normals(); travels with the pixels like lamps do.
   */
  norm?: Int8Array;

  constructor(w: number, h: number, data?: Uint32Array) {
    w = Math.floor(w);
    h = Math.floor(h);
    if (!(w >= 1 && h >= 1)) { throw new Error(`image size must be positive, got ${w}x${h}`); }
    if (w * h > 16_777_216) { throw new Error(`image too large: ${w}x${h}`); }
    this.w = w;
    this.h = h;
    this.data = data ?? new Uint32Array(w * h);
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  get(x: number, y: number): Color {
    x = Math.floor(x);
    y = Math.floor(y);
    return this.inside(x, y) ? this.data[y * this.w + x] : TRANSPARENT;
  }

  set(x: number, y: number, c: Color): void {
    x = Math.floor(x);
    y = Math.floor(y);
    if (this.inside(x, y)) { this.data[y * this.w + x] = c; }
  }

  copy(): Img {
    const o = new Img(this.w, this.h, this.data.slice());
    if (this.lamps) { o.lamps = this.lamps.map((l) => ({ ...l })); }
    if (this.norm) { o.norm = this.norm.slice(); }
    return o;
  }

  /** Normal channel, allocated (all "none") on first use. */
  normals(): Int8Array {
    return (this.norm ??= new Int8Array(this.w * this.h * 3));
  }

  /** Copy pixel i's normal from src pixel j, transforming its x/y (flip: sx/sy = -1, swap = rotate). */
  private static moveNorm(src: Int8Array, j: number, dst: Int8Array, i: number, sx = 1, sy = 1, rot = 0): void {
    let nx = src[j * 3], ny = src[j * 3 + 1];
    if (rot === 90) { [nx, ny] = [-ny, nx]; }
    else if (rot === 270) { [nx, ny] = [ny, -nx]; }
    dst[i * 3] = nx * sx;
    dst[i * 3 + 1] = ny * sy;
    dst[i * 3 + 2] = src[j * 3 + 2];
  }

  /** Copy lamps into `o` through a position transform (dropping ones it maps outside). */
  private moveLamps(o: Img, f: (x: number, y: number) => [number, number]): Img {
    if (!this.lamps?.length) { return o; }
    o.lamps = [];
    for (const l of this.lamps) {
      const [x, y] = f(l.x, l.y);
      if (o.inside(x, y)) { o.lamps.push({ ...l, x, y }); }
    }
    return o;
  }

  fill(c: Color): this {
    this.data.fill(c);
    return this;
  }

  /**
   * Draw src at (dx, dy); transparent source pixels are skipped. The last four arguments limit
   * it to a window of src: columns x0 up to x1, rows y0 up to y1, the ends not included.
   */
  blit(src: Img, dx: number, dy: number, x0 = 0, y0 = 0, x1 = src.w, y1 = src.h): void {
    dx = Math.floor(dx);
    dy = Math.floor(dy);
    const s = src.data, d = this.data, sn = src.norm, sw = src.w, w = this.w;
    if (Number.isNaN(dx) || Number.isNaN(dy)) {
      // No pixel lands anywhere. A source with normals still gives this image a normal channel,
      // if one of its opaque pixels is inside along the axis that does have a position.
      if (!sn || this.norm) { return; }
      for (let y = 0; y < src.h; y++) {
        if (dy + y < 0 || dy + y >= this.h) { continue; }
        for (let x = 0; x < sw; x++) {
          if (s[y * sw + x] === TRANSPARENT || dx + x < 0 || dx + x >= w) { continue; }
          this.normals();
          return;
        }
      }
      return;
    }
    x0 = Math.max(x0, -dx);
    y0 = Math.max(y0, -dy);
    x1 = Math.min(x1, w - dx);
    y1 = Math.min(y1, this.h - dy);
    if (!sn && !this.norm) {
      for (let y = y0; y < y1; y++) {
        for (let j = y * sw + x0, i = (dy + y) * w + dx + x0, end = y * sw + x1; j < end; j++, i++) {
          const c = s[j];
          if (c !== TRANSPARENT) { d[i] = c; }
        }
      }
      return;
    }
    let dn = this.norm;
    for (let y = y0; y < y1; y++) {
      for (let j = y * sw + x0, i = (dy + y) * w + dx + x0, end = y * sw + x1; j < end; j++, i++) {
        const c = s[j];
        if (c === TRANSPARENT) { continue; }
        d[i] = c;
        // Normals come along; flat art drawn over a bumped surface clears it.
        if (sn) {
          dn ??= this.normals();
          dn[i * 3] = sn[j * 3];
          dn[i * 3 + 1] = sn[j * 3 + 1];
          dn[i * 3 + 2] = sn[j * 3 + 2];
        } else if (dn) { dn[i * 3 + 2] = 0; }
      }
    }
  }

  flip(axis: Axis): Img {
    const o = new Img(this.w, this.h);
    const fx = axis.includes("x"), fy = axis.includes("y");
    const { w, h, data, norm } = this, od = o.data, on = norm ? o.normals() : undefined;
    const sx = fx ? -1 : 1, sy = fy ? -1 : 1;
    for (let y = 0, i = 0; y < h; y++) {
      const row = (fy ? h - 1 - y : y) * w;
      for (let x = 0; x < w; x++, i++) {
        const j = row + (fx ? w - 1 - x : x);
        od[i] = data[j];
        if (norm && on) {
          on[i * 3] = norm[j * 3] * sx;
          on[i * 3 + 1] = norm[j * 3 + 1] * sy;
          on[i * 3 + 2] = norm[j * 3 + 2];
        }
      }
    }
    return this.moveLamps(o, (x, y) => [fx ? this.w - 1 - x : x, fy ? this.h - 1 - y : y]);
  }

  /** Clockwise rotation by a multiple of 90 degrees. */
  rot(deg: number): Img {
    const d = ((deg % 360) + 360) % 360;
    if (d === 0) { return this.copy(); }
    if (d === 180) { return this.flip("xy"); }
    if (d !== 90 && d !== 270) { throw new Error(`rot must be a multiple of 90, got ${deg}`); }
    const o = new Img(this.h, this.w);
    const { w, h, data, norm } = this, od = o.data, on = norm ? o.normals() : undefined;
    for (let y = 0, j = 0; y < h; y++) {
      for (let x = 0; x < w; x++, j++) {
        const i = d === 90 ? x * h + h - 1 - y : (w - 1 - x) * h + y;
        od[i] = data[j];
        if (norm && on) { Img.moveNorm(norm, j, on, i, 1, 1, d); }
      }
    }
    return this.moveLamps(o, (x, y) => (d === 90 ? [this.h - 1 - y, x] : [y, this.w - 1 - x]));
  }

  /** Copy the left half onto the right ("x") or the top onto the bottom ("y"), in place. */
  mirror(axis: "x" | "y"): void {
    const n = this.norm;
    if (axis === "x") {
      for (let y = 0; y < this.h; y++) {
        for (let x = 0; x < Math.floor(this.w / 2); x++) {
          this.set(this.w - 1 - x, y, this.get(x, y));
          if (n) { Img.moveNorm(n, y * this.w + x, n, y * this.w + this.w - 1 - x, -1, 1); }
        }
      }
    } else {
      for (let y = 0; y < Math.floor(this.h / 2); y++) {
        for (let x = 0; x < this.w; x++) {
          this.set(x, this.h - 1 - y, this.get(x, y));
          if (n) { Img.moveNorm(n, y * this.w + x, n, (this.h - 1 - y) * this.w + x, 1, -1); }
        }
      }
    }
    if (this.lamps) {
      const half = axis === "x" ? Math.floor(this.w / 2) : Math.floor(this.h / 2);
      const mirrored: Array<Lamp> = [];
      for (const l of this.lamps) {
        if (axis === "x" && l.x < half) { mirrored.push({ ...l, x: this.w - 1 - l.x }); }
        if (axis === "y" && l.y < half) { mirrored.push({ ...l, y: this.h - 1 - l.y }); }
      }
      this.lamps.push(...mirrored);
    }
  }

  /** Bounding box of opaque pixels, or undefined when empty. */
  bounds(): { x: number; y: number; w: number; h: number } | undefined {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.data[y * this.w + x] !== TRANSPARENT) {
          if (x < x0) { x0 = x; }
          if (x > x1) { x1 = x; }
          if (y < y0) { y0 = y; }
          y1 = y;
        }
      }
    }
    return x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  sub(x: number, y: number, w: number, h: number): Img {
    const o = new Img(w, h);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        o.data[yy * w + xx] = this.get(x + xx, y + yy);
        if (this.norm && this.inside(x + xx, y + yy)) { Img.moveNorm(this.norm, (y + yy) * this.w + x + xx, o.normals(), yy * w + xx); }
      }
    }
    return this.moveLamps(o, (lx, ly) => [lx - x, ly - y]);
  }

  crop(): Img {
    const b = this.bounds();
    return b ? this.sub(b.x, b.y, b.w, b.h) : this.copy();
  }

  pad(n: number): Img {
    const o = new Img(this.w + 2 * n, this.h + 2 * n);
    o.blit(this, n, n);
    return this.moveLamps(o, (x, y) => [x + n, y + n]);
  }

  /** 1px outline around opaque pixels; grows the canvas by 1 on every side. */
  outline(c: Color, diagonal = false): Img {
    const src = this.pad(1);
    const o = src.copy();
    const op = (x: number, y: number) => src.get(x, y) !== TRANSPARENT;
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        if (op(x, y)) { continue; }
        let hit = op(x - 1, y) || op(x + 1, y) || op(x, y - 1) || op(x, y + 1);
        if (!hit && diagonal) { hit = op(x - 1, y - 1) || op(x + 1, y - 1) || op(x - 1, y + 1) || op(x + 1, y + 1); }
        if (hit) { o.set(x, y, c); }
      }
    }
    return o;
  }

  /** Replace colors through a map. */
  remap(map: Map<Color, Color>): Img {
    const o = this.copy();
    for (let i = 0; i < o.data.length; i++) {
      const to = map.get(o.data[i]);
      if (to !== undefined) { o.data[i] = to; }
    }
    return o;
  }

  /** Nearest-neighbour upscale. */
  scale(s: number): Img {
    if (s === 1) { return this.copy(); }
    const o = new Img(this.w * s, this.h * s);
    for (let y = 0; y < o.h; y++) {
      const row = Math.floor(y / s) * this.w;
      for (let x = 0; x < o.w; x++) { o.data[y * o.w + x] = this.data[row + Math.floor(x / s)]; }
    }
    return o;
  }

  /** FNV-1a over size + pixels, for change detection. */
  hash(): string {
    let h = 0x81_1c_9d_c5 ^ this.w ^ (this.h << 16);
    for (let i = 0; i < this.data.length; i++) {
      h ^= this.data[i];
      h = Math.imul(h, 0x01_00_01_93);
    }
    return (h >>> 0).toString(36);
  }
}
