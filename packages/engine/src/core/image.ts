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

export function hasNormal(norm: Int8Array, i: number): boolean {
  return norm[i * 3 + 2] > 0;
}

export function clearNormal(norm: Int8Array, i: number): void {
  norm[i * 3 + 2] = 0;
}

const LONG_RUN = 32;

/** Whether `a` is a typed array of the kind `kind` is the prototype of, and not a stand-in or a class of the art file's own. */
function typed(a: unknown, kind: object): boolean {
  return ArrayBuffer.isView(a) && Reflect.getPrototypeOf(a) === kind;
}

/**
 * Whether the image is put together as the engine puts one together: a whole width and height, and typed
 * arrays of the size those call for. Art code can put anything in their place, and a shortcut is only for these.
 */
export function shaped(img: Img): boolean {
  const { data, norm, w, h } = img;
  return Number.isInteger(w) && Number.isInteger(h) && typed(data, Uint32Array.prototype) && data.length === w * h
    && (norm === undefined || (typed(norm, Int8Array.prototype) && norm.length === data.length * 3));
}

/** Whether no array of one image shares memory with an array of the other. Both images are `shaped`. */
function apart(a: Img, b: Img): boolean {
  const mine = new Set([a.data.buffer, a.norm?.buffer]);
  return !mine.has(b.data.buffer) && !(b.norm && mine.has(b.norm.buffer));
}

/**
 * Copy one pixel's normal, as `dst.set(src.subarray(j * 3, j * 3 + 3), i * 3)` does. Arrays that share
 * memory, and an index that is not whole or not inside, make set() do something three writes do not:
 * those go to set() itself.
 */
export function copyNormal(dst: Int8Array, i: number, src: Int8Array, j: number): void {
  if (dst.buffer !== src.buffer && Number.isInteger(i) && Number.isInteger(j) && i >= 0 && j >= 0 && i * 3 + 3 <= dst.length && j * 3 + 3 <= src.length) {
    dst[i * 3] = src[j * 3];
    dst[i * 3 + 1] = src[j * 3 + 1];
    dst[i * 3 + 2] = src[j * 3 + 2];
  } else { dst.set(src.subarray(j * 3, j * 3 + 3), i * 3); }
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
    // With a NaN offset writes miss the buffer, but an opaque pixel anywhere in the source can still create normals.
    if (Number.isNaN(dx + dy)) { x0 = y0 = 0; x1 = sw; y1 = src.h; }
    if (!Number.isNaN(dx)) { x0 = Math.max(x0, -dx); x1 = Math.min(x1, w - dx); }
    if (!Number.isNaN(dy)) { y0 = Math.max(y0, -dy); y1 = Math.min(y1, this.h - dy); }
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
    // Two images of the engine's own kind that share no memory: nothing written here changes what is read, so a
    // run of opaque pixels can be found first and copied after, a long one in one go. Any other pair takes the
    // loop below it, which reads each pixel when its turn comes.
    if (Number.isInteger(dx + x0) && Number.isInteger(dy + y0) && x0 >= 0 && y0 >= 0 && x1 <= sw && y1 <= src.h && shaped(src) && shaped(this) && apart(src, this)) {
      for (let y = y0; y < y1; y++) {
        const shift = (dy + y) * w + dx - y * sw;
        for (let j = y * sw + x0, end = y * sw + x1; j < end; j++) {
          if (s[j] === TRANSPARENT) { continue; }
          const from = j;
          do { j++; } while (j < end && s[j] !== TRANSPARENT);
          dn ??= this.normals();
          if (j - from >= LONG_RUN) {
            d.set(s.subarray(from, j), from + shift);
            if (sn) { dn.set(sn.subarray(from * 3, j * 3), (from + shift) * 3); }
            else { for (let i = from + shift; i < j + shift; i++) { clearNormal(dn, i); } }
            continue;
          }
          for (let p = from, i = from + shift; p < j; p++, i++) {
            d[i] = s[p];
            if (sn) {
              dn[i * 3] = sn[p * 3];
              dn[i * 3 + 1] = sn[p * 3 + 1];
              dn[i * 3 + 2] = sn[p * 3 + 2];
            } else { clearNormal(dn, i); }
          }
        }
      }
      return;
    }
    for (let y = y0; y < y1; y++) {
      for (let j = y * sw + x0, i = (dy + y) * w + dx + x0, end = y * sw + x1; j < end; j++, i++) {
        const c = s[j];
        if (c === TRANSPARENT) { continue; }
        d[i] = c;
        if (sn) {
          dn ??= this.normals();
          dn[i * 3] = sn[j * 3];
          dn[i * 3 + 1] = sn[j * 3 + 1];
          dn[i * 3 + 2] = sn[j * 3 + 2];
        } else if (dn) { clearNormal(dn, i); }
      }
    }
  }

  /**
   * `img` turned: transposed first when asked (a quarter turn), then reflected on the output axes.
   * `half` copies only the near half onto the far one, into `img` itself.
   */
  private static turned(img: Img, fx: boolean, fy: boolean, transpose: boolean, half = false): Img {
    const o = half ? img : transpose ? new Img(img.h, img.w) : new Img(img.w, img.h);
    const w = half && fx ? Math.floor(img.w / 2) : img.w;
    const h = half && fy ? Math.floor(img.h / 2) : img.h;
    const sx = fx ? -1 : 1, sy = fy ? -1 : 1, x0 = fx ? o.w - 1 : 0, y0 = fy ? o.h - 1 : 0;
    const step = transpose ? sy * o.w : sx, row = transpose ? sx : sy * o.w;
    const { data, norm } = img, out = o.data, dst = norm && o.normals();
    for (let y = 0; y < h; y++) {
      let i = y0 * o.w + x0 + y * row;
      for (let j = y * img.w, end = j + w; j < end; j++, i += step) {
        out[i] = data[j];
        if (norm && dst) {
          dst[i * 3] = norm[j * 3 + (transpose ? 1 : 0)] * sx;
          dst[i * 3 + 1] = norm[j * 3 + (transpose ? 0 : 1)] * sy;
          dst[i * 3 + 2] = norm[j * 3 + 2];
        }
      }
    }
    if (half) { return o; }
    const reflect = (x: number, y: number): [number, number] => [fx ? x0 - x : x, fy ? y0 - y : y];
    return img.moveLamps(o, (x, y) => (transpose ? reflect(y, x) : reflect(x, y)));
  }

  flip(axis: Axis): Img {
    return Img.turned(this, axis.includes("x"), axis.includes("y"), false);
  }

  /** Clockwise rotation by a multiple of 90 degrees. */
  rot(deg: number): Img {
    const d = ((deg % 360) + 360) % 360;
    if (d === 0) { return this.copy(); }
    if (d === 180) { return this.flip("xy"); }
    if (d !== 90 && d !== 270) { throw new Error(`rot must be a multiple of 90, got ${deg}`); }
    return Img.turned(this, d === 90, d === 270, true);
  }

  /** Copy the left half onto the right ("x") or the top onto the bottom (any other axis), in place. */
  mirror(axis: "x" | "y"): void {
    Img.turned(this, axis === "x", axis !== "x", false, true);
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
    const { w, h, data } = this;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, row = 0; y < h; y++, row += w) {
      let x = 0;
      while (x < w && data[row + x] === TRANSPARENT) { x++; }
      if (x === w) { continue; }
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      y1 = y;
      x = w - 1;
      while (x > x1 && data[row + x] === TRANSPARENT) { x--; }
      x1 = x;
    }
    return x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  sub(x: number, y: number, w: number, h: number): Img {
    const o = new Img(w, h);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        o.data[yy * w + xx] = this.get(x + xx, y + yy);
        if (this.norm && this.inside(x + xx, y + yy)) {
          const to = o.normals(), i = (yy * w + xx) * 3, j = ((y + yy) * this.w + x + xx) * 3;
          to[i] = this.norm[j];
          to[i + 1] = this.norm[j + 1];
          to[i + 2] = this.norm[j + 2];
        }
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
      const row = Math.floor(y / s) * this.w, start = y * o.w;
      if (y && row === Math.floor((y - 1) / s) * this.w) { o.data.copyWithin(start, start - o.w, start); }
      else { for (let x = 0; x < o.w; x++) { o.data[start + x] = this.data[row + Math.floor(x / s)]; } }
    }
    return o;
  }

  hash(): string {
    let h = 0x81_1c_9d_c5 ^ this.w ^ (this.h << 16);
    for (let i = 0; i < this.data.length; i++) {
      h ^= this.data[i];
      h = Math.imul(h, 0x01_00_01_93);
    }
    return (h >>> 0).toString(36);
  }
}
