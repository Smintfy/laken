import { TRANSPARENT, colorSet } from "./color.ts";
import type { Color } from "./color.ts";
import { Img, clearNormal, copyNormal, shaped } from "./image.ts";
import type { Palette, Resolved } from "./palette.ts";
import { ArtError, messageOf } from "./errors.ts";
import { glyph, lineWidth } from "./font.ts";
import type { BumpOpts, LampOpts, PlaceOpts, ScatterOpts, TextOpts, Timeline, TilemapOpts, WireOpts } from "./model.ts";
import { bump, dirOf, setNormal } from "./normals.ts";
import { bayer, codePoints, colorList, gridRows, hash, inPoly, polyBounds, polygonRows, regionPred, rng } from "./util.ts";
import type { Region } from "./util.ts";

export interface Resolver {
  /**
   * Built image of an asset; seed != 0 rerolls its random choices; t is the time in ms (animated
   * assets). `track` false: don't make the caller animated by this lookup (frozen frames).
   */
  image(name: string, seed: number, t?: number, track?: boolean): Img;
  /** How the asset changes over time, or undefined if it's still. */
  timeline(name: string, seed: number): Timeline | undefined;
  /** Names a reference can stand for: group members, glob matches, or itself. */
  candidates(name: string): Array<string>;
}

type Pred = (x: number, y: number) => boolean;
const opaque = (c: Color) => c !== TRANSPARENT;
const MAX_TESTS = 64;
/**
 * Drawing surface over an image. Coordinates are relative to (ox, oy); colors are palette
 * keys, "#hex", "." (skip) or "_" (erase). Clipped writes go through plot() so predicates see each pixel in order.
 */
export class Canvas {
  private im: Img;
  pal: Palette;
  res: Resolver;
  ox: number;
  oy: number;
  /** Reseed offset applied to every random choice made on this canvas. */
  seed: number;
  /** Time in ms of this build: placed anims show the frame at this time. */
  t = 0;
  /** Inside an anim: the frame being drawn and the frame count (for procedural animation). */
  frame = 0;
  frames = 1;
  /** Building an anim (frame() items allowed). */
  inAnim = false;
  private under?: Img;
  _x0 = Infinity;
  _y0 = Infinity;
  _x1 = -1;
  _y1 = -1;
  _directImageAccess = { seen: false };
  /** Called after each top-level (non-nested) op call; used for tracing. */
  onOp?: (name: string, args: Array<unknown>) => void;
  /** Art-file location of the op item currently running (set by the builder). */
  loc?: string;
  private clipPred?: Pred;
  private tests = new Map<string, (c: Color) => boolean>();
  private testsPal?: Palette;
  _depth = 0;
  private rev?: Map<Color, string>;

  constructor(img: Img, pal: Palette, res: Resolver, ox = 0, oy = 0, seed = 0) {
    this.im = img;
    this.pal = pal;
    this.res = res;
    this.ox = ox;
    this.oy = oy;
    this.seed = seed;
  }

  /** Inside an anim: frame / frames, 0 (first frame) up to just below 1. */
  get phase(): number { return this.frame / this.frames; }

  get img(): Img {
    this._directImageAccess.seen = true;
    return this.im;
  }
  set img(img: Img) {
    this._directImageAccess.seen = true;
    this.im = img;
  }

  /** Composite below the current layer (absolute coords), for `below` masks. */
  get below(): Img | undefined {
    this._directImageAccess.seen = true;
    return this.under;
  }
  set below(img: Img | undefined) { this.under = img; }

  _clean(): void {
    this._x0 = this._y0 = Infinity;
    this._x1 = this._y1 = -1;
  }

  get w(): number { return this.im.w; }
  get h(): number { return this.im.h; }

  color(c: unknown): Resolved {
    return this.pal.resolve(c);
  }

  /** Write an already-resolved color (null = skip); true if it landed. */
  plot(x: number, y: number, c: Resolved): boolean {
    if (c === null) { return false; }
    x = Math.floor(x);
    y = Math.floor(y);
    if (this.clipPred && !this.clipPred(x, y)) { return false; }
    const im = this.im, fx = this.ox + x, fy = this.oy + y;
    if (!im.inside(fx, fy)) { return false; }
    const ix = Math.floor(fx), iy = Math.floor(fy);
    im.data[iy * im.w + ix] = c;
    if (ix < this._x0) { this._x0 = ix; }
    if (ix > this._x1) { this._x1 = ix; }
    if (iy < this._y0) { this._y0 = iy; }
    if (iy > this._y1) { this._y1 = iy; }
    return true;
  }

  get(x: number, y: number): Color {
    return this.im.get(this.ox + Math.floor(x), this.oy + Math.floor(y));
  }

  /** Palette key at (x, y): "." when transparent, "?" when not in the palette. */
  key(x: number, y: number): string {
    const c = this.get(x, y);
    if (c === TRANSPARENT) { return "."; }
    this.rev ??= this.pal.reverse();
    return this.rev.get(c) ?? "?";
  }

  /** Pixel is one of `keys` ("*" = any opaque, "." = transparent). */
  is(x: number, y: number, keys: string): boolean {
    if (keys === ".") { return this.get(x, y) === TRANSPARENT; }
    return this.colorTest(keys)(this.get(x, y));
  }

  /** Seeded random generator that follows this canvas's reseed offset. */
  rng(seed = 1): () => number {
    return rng(hash(seed, 0, this.seed));
  }

  private colorOverridden(): boolean {
    return this.color !== Canvas.prototype.color;
  }

  private colorTest(on: string): (c: Color) => boolean {
    if (on === "*") { return opaque; }
    const cacheable = typeof on === "string" && !this.colorOverridden();
    if (cacheable && this.testsPal !== this.pal) {
      this.testsPal = this.pal;
      this.tests.clear();
    }
    let test = cacheable ? this.tests.get(on) : undefined;
    if (!test) {
      const set = colorSet(colorList(on), (k) => this.color(k));
      test = (c) => set.has(c);
      if (cacheable) {
        if (this.tests.size >= MAX_TESTS) { this.tests.clear(); }
        this.tests.set(on, test);
      }
    }
    return test;
  }

  /** Mask predicate over canvas coords; `below` reads the composite under this layer. */
  maskAt(on: string | undefined, below = false): Pred {
    if (on === undefined) { return () => true; }
    const test = this.colorTest(on);
    if (below) {
      const b = this.under;
      if (!b) { return (x, y) => test(this.get(x, y)); }
      return (x, y) => {
        const own = this.get(x, y);
        return test(own !== TRANSPARENT ? own : b.get(this.ox + x, this.oy + y));
      };
    }
    return (x, y) => test(this.get(x, y));
  }

  /** Run `fn` with drawing restricted to `region` (nests by intersection). */
  clip(region: Region, fn: () => void): void {
    const prev = this.clipPred, p = regionPred(region);
    this.clipPred = prev ? (x, y) => prev(x, y) && p(x, y) : p;
    try { fn(); } finally { this.clipPred = prev; }
  }

  px(x: number, y: number, c: string): void {
    this.plot(x, y, this.color(c));
  }

  rect(x: number, y: number, w: number, h: number, c: string): void {
    Canvas.fill(this, x, y, w, h, this.color(c));
  }

  /**
   * Whether writing whole rows does what the engine's own plot() would for each of their pixels: no clip to ask,
   * no plot() or bounds test of the art file's own, an image of the usual kind, and an offset that plot() adds
   * to a coordinate without rounding.
   */
  private static plain(c: Canvas): boolean {
    return !c.clipPred && c.plot === enginePlot && addsExactly(c.ox) && addsExactly(c.oy) && c.im.inside === engineInside && shaped(c.im);
  }

  /**
   * rect() with its color resolved. Filled by rows where that does what a plot() for every pixel would. A size
   * or a color that is not a number is turned into one again for every pixel, so those take the pixels' way.
   */
  private static fill(c: Canvas, x: number, y: number, w: number, h: number, col: Resolved): void {
    const numbers = typeof x === "number" && typeof y === "number" && typeof w === "number" && typeof h === "number";
    if (col === null && numbers && c.plot === enginePlot) { return; }
    if (typeof col !== "number" || !numbers || !Number.isInteger(x) || !Number.isInteger(y) || !Canvas.plain(c)) {
      for (let yy = y; yy < y + h; yy++) { for (let xx = x; xx < x + w; xx++) { c.plot(xx, yy, col); } }
      return;
    }
    Canvas.rows(c, x, y, Math.ceil(x + w), Math.ceil(y + h), col);
  }

  /**
   * Columns `left` up to `right` of rows `top` up to `bottom`, whole numbers all, on a plain canvas. Its offset
   * is small, so a sum that lands on the image is exact, and one that does not is cut off at the image's edge.
   */
  private static rows(c: Canvas, left: number, top: number, right: number, bottom: number, col: Color): void {
    const { data, w, h } = c.im;
    const x0 = Math.max(0, c.ox + left), x1 = Math.min(w, c.ox + right);
    const y0 = Math.max(0, c.oy + top), y1 = Math.min(h, c.oy + bottom);
    if (!(x1 > x0 && y1 > y0)) { return; }
    if (x1 - x0 === w) { data.fill(col, y0 * w, y1 * w); }
    else { for (let row = y0 * w; row < y1 * w; row += w) { data.fill(col, row + x0, row + x1); } }
    Canvas.mark(c, x0, y0, x1 - 1, y1 - 1);
  }

  /** Widen the area the canvas has drawn in. By comparisons, as plot() does for a pixel: they leave a mark that is no number alone. */
  private static mark(c: Canvas, x0: number, y0: number, x1: number, y1: number): void {
    if (x0 < c._x0) { c._x0 = x0; }
    if (x1 > c._x1) { c._x1 = x1; }
    if (y0 < c._y0) { c._y0 = y0; }
    if (y1 > c._y1) { c._y1 = y1; }
  }

  box(x: number, y: number, w: number, h: number, c: string): void {
    const col = this.color(c);
    for (let xx = x; xx < x + w; xx++) { this.plot(xx, y, col); this.plot(xx, y + h - 1, col); }
    for (let yy = y + 1; yy < y + h - 1; yy++) { this.plot(x, yy, col); this.plot(x + w - 1, yy, col); }
  }

  /** Bresenham line; width > 1 uses a round brush. */
  line(x0: number, y0: number, x1: number, y1: number, c: string, width = 1): void {
    const col = this.color(c);
    const brush: Array<number> = [];
    if (width > 1) {
      const f = width % 2 === 0 ? 0.5 : 0, r2 = (width / 2) ** 2;
      const lo = -Math.floor((width - 1) / 2), hi = Math.ceil((width - 1) / 2);
      for (let oy = lo; oy <= hi; oy++) {
        for (let ox = lo; ox <= hi; ox++) { if ((ox - f) ** 2 + (oy - f) ** 2 <= r2) { brush.push(ox, oy); } }
      }
    } else { brush.push(0, 0); }
    x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.floor(x1); y1 = Math.floor(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      for (let i = 0; i < brush.length; i += 2) { this.plot(x0 + brush[i], y0 + brush[i + 1], col); }
      if (x0 === x1 && y0 === y1) { break; }
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  hline(x: number, y: number, len: number, c: string): void { this.rect(x, y, len, 1, c); }
  vline(x: number, y: number, len: number, c: string): void { this.rect(x, y, 1, len, c); }

  /** Ellipse centered at (cx, cy); `ring` draws only the 1px border. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: string, ring = false): void {
    const col = this.color(c);
    const ax = rx + 0.5, ay = ry + 0.5;
    const inside = (x: number, y: number) => (x / ax) ** 2 + (y / ay) ** 2 <= 1;
    for (let y = -ry; y <= ry; y++) {
      for (let x = -rx; x <= rx; x++) {
        if (inside(x, y) && (!ring || !(inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1)))) {
          this.plot(cx + x, cy + y, col);
        }
      }
    }
  }

  circ(cx: number, cy: number, r: number, c: string): void { this.ellipse(cx, cy, r, r, c); }
  ring(cx: number, cy: number, r: number, c: string): void { this.ellipse(cx, cy, r, r, c, true); }

  /** Filled polygon [x0,y0, x1,y1, ...] with vertices on pixel corners. */
  poly(pts: Array<number>, c: string): void {
    if (!Array.isArray(pts) || pts.length < 6 || pts.length % 2) { throw new ArtError("poly needs [x0,y0, x1,y1, x2,y2, ...]"); }
    const col = this.color(c), numbers = plainNumbers(pts);
    if (col === null && numbers && this.plot === enginePlot) { return; }
    // Row by row only for a list of plain numbers: anything else is asked about every pixel, as it always was,
    // because a getter may answer differently each time and text or NaN compare in ways of their own.
    if (typeof col !== "number" || !numbers || !Canvas.plain(this)) {
      const inside = inPoly(pts), b = polyBounds(pts);
      for (let y = Math.floor(b.y0); y < Math.ceil(b.y1); y++) {
        for (let x = Math.floor(b.x0); x < Math.ceil(b.x1); x++) { if (inside(x, y)) { this.plot(x, y, col); } }
      }
      return;
    }
    const top = -this.oy;
    polygonRows(pts, top, top + this.im.h, (y, left, right) => Canvas.rows(this, left, y, right, y + 1, col));
  }

  /** 4-connected flood fill of the region containing (x, y). */
  fill(x: number, y: number, c: string): void {
    const col = this.color(c);
    if (col === null) { return; }
    const img = this.im;
    const sx = this.ox + Math.floor(x), sy = this.oy + Math.floor(y);
    if (!img.inside(sx, sy)) { return; }
    const target = img.get(sx, sy);
    if (target === col) { return; }
    const seen = new Uint8Array(img.w * img.h);
    const stack = [sx, sy];
    while (stack.length) {
      const py = stack.pop(), px = stack.pop();
      if (px === undefined || py === undefined || !img.inside(px, py)) { continue; }
      const i = py * img.w + px;
      if (seen[i] || img.data[i] !== target) { continue; }
      seen[i] = 1;
      this.plot(px - this.ox, py - this.oy, col);
      stack.push(px + 1, py, px - 1, py, px, py + 1, px, py - 1);
    }
  }

  /** Ordered dither: c2 covers `density` of the area, c1 the rest. */
  dither(x: number, y: number, w: number, h: number, c1: string, c2: string, density = 0.5): void {
    const a = this.color(c1), b = this.color(c2);
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) { this.plot(xx, yy, bayer(xx, yy) < density ? b : a); }
    }
  }

  /** Banded gradient through colors with dithered seams. dir "v" (default) or "h"; soft 0..1. */
  grad(x: number, y: number, w: number, h: number, colors: string | Array<string>, dir: "v" | "h" = "v", soft = 0.5): void {
    const cols = colorList(colors).map((c) => this.color(c));
    const n = cols.length;
    if (!n) { throw new ArtError("grad needs at least one color"); }
    const len = dir === "h" ? w : h;
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const pos = dir === "h" ? xx : yy;
        const f = len > 1 ? (pos / (len - 1)) * (n - 1) : 0;
        const i = Math.floor(f);
        let col: Resolved;
        if (i >= n - 1) { col = cols[n - 1]; }
        else {
          let t = f - i;
          t = soft > 0 ? (t - 0.5) / soft + 0.5 : t >= 0.5 ? 1 : 0;
          col = bayer(x + xx, y + yy) < t ? cols[i + 1] : cols[i];
        }
        this.plot(x + xx, y + yy, col);
      }
    }
  }

  /** Deterministic scatter of colors over `density` of the area; `on` limits it to those keys. */
  noise(x: number, y: number, w: number, h: number, colors: string | Array<string>, density = 0.1, seed = 1, on?: string): void {
    const cols = colorList(colors).map((c) => this.color(c));
    const ok = this.maskAt(on);
    const r = this.rng(seed);
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (r() < density) {
          const pick = cols[Math.floor(r() * cols.length)];
          if (ok(xx, yy)) { this.plot(xx, yy, pick); }
        }
      }
    }
  }

  /** Apply a color map inside a region `steps` times; density < 1 dithers it. */
  remap(map: Map<Color, Color>, where?: Region, steps = 1, density = 1): void {
    const ok = regionPred(where);
    for (let y = -this.oy; y < this.im.h - this.oy; y++) {
      for (let x = -this.ox; x < this.im.w - this.ox; x++) {
        if (!ok(x, y) || (density < 1 && bayer(x, y) >= density)) { continue; }
        let c = this.get(x, y);
        for (let i = 0; i < steps; i++) { c = map.get(c) ?? c; }
        this.plot(x, y, c);
      }
    }
  }

  /** Recolor { m: "M" } inside a region. */
  recolor(map: Record<string, string>, where?: Region, density = 1): void {
    this.remap(this.swapMap(map), where, 1, density);
  }

  /** Step colors darker along the palette ramps inside a region. */
  shade(where?: Region, steps = 1, density = 1): void {
    this.remap(this.pal.stepMap(-1), where, steps, density);
  }

  /** Step colors lighter along the palette ramps inside a region. */
  light(where?: Region, steps = 1, density = 1): void {
    this.remap(this.pal.stepMap(1), where, steps, density);
  }

  /** Move the pixels of rectangle [x, y, w, h] by (dx, dy): the rectangle is left clear, and its opaque pixels cover what is where they land. */
  move(where: Region, dx: number, dy: number): void {
    const { x, y, w, h, px } = this.cut(where);
    for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) { this.plot(x + i, y + j, TRANSPARENT); } }
    this.paste(px, w, h, x + dx, y + dy);
  }

  /** Copy the pixels of rectangle [x, y, w, h] with its top left at (tx, ty): its opaque pixels cover what is there. */
  copy(where: Region, tx: number, ty: number): void {
    const { w, h, px } = this.cut(where);
    this.paste(px, w, h, tx, ty);
  }

  /** Mirror the pixels of rectangle [x, y, w, h] in place: "x" swaps left and right, "y" top and bottom. */
  flip(where: Region, axis: string): void {
    if (axis !== "x" && axis !== "y") { throw new ArtError(`the axis must be "x" or "y", got ${JSON.stringify(axis)}`); }
    const { x, y, w, h, px } = this.cut(where);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) { this.plot(x + i, y + j, px[axis === "x" ? j * w + (w - 1 - i) : (h - 1 - j) * w + i]); }
    }
  }

  private cut(where: Region): { x: number; y: number; w: number; h: number; px: Uint32Array } {
    if (!Array.isArray(where) || where.length !== 4 || !where.every(Number.isInteger) || where[2] < 1 || where[3] < 1) {
      throw new ArtError("the region must be [x, y, w, h] in whole pixels, with w and h at least 1");
    }
    const [x, y, w, h] = where;
    const px = new Uint32Array(w * h);
    for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) { px[j * w + i] = this.get(x + i, y + j); } }
    return { x, y, w, h, px };
  }

  private paste(px: Uint32Array, w: number, h: number, x: number, y: number): void {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) { if (px[j * w + i] !== TRANSPARENT) { this.plot(x + i, y + j, px[j * w + i]); } }
    }
  }

  swapMap(swap: Record<string, string>): Map<Color, Color> {
    const m = new Map<Color, Color>();
    for (const from of Object.keys(swap)) {
      const a = this.color(from), b = this.color(swap[from]);
      if (a !== null && b !== null) { m.set(a, b); }
    }
    return m;
  }

  /** Pick one candidate of `name` and transform it; random choices seeded by (a, b). */
  asset(name: string, opts: PlaceOpts = {}, a = 0, b = 0): Img {
    const list = this.res.candidates(name);
    const r = rng(hash(a, b, (opts.seed ?? 0) + this.seed));
    let inner = this.seed;
    if (opts.reseed === true) { inner += (hash(a, b, opts.seed ?? 0) % 99_991) + 1; }
    else if (typeof opts.reseed === "number") { inner += opts.reseed; }
    const pick = list[Math.floor(r() * list.length)];
    let t = this.t, track = true;
    if (opts.frame !== undefined || opts.delay || opts.rdelay) {
      const tl = this.res.timeline(pick, inner);
      if (tl) {
        if (opts.frame !== undefined) {
          t = frameStart(tl, opts.frame);
          track = false;
        } else {
          let d = opts.delay ?? 0;
          if (opts.rdelay) { d += rng(hash(a, b, (opts.seed ?? 0) + this.seed + 7919))() * tl.loop; }
          t += Math.round(d / tl.step) * tl.step;
        }
      }
    }
    let src = this.res.image(pick, inner, t, track);
    const swap = opts.rswap ? opts.rswap[Math.floor(r() * opts.rswap.length)] : opts.swap;
    if (swap && Object.keys(swap).length) { src = src.remap(this.swapMap(swap)); }
    if (opts.flip) { src = src.flip(opts.flip); }
    if (opts.rflip) {
      let fx = false, fy = false;
      for (const ax of opts.rflip) {
        if ((ax === "x" || ax === "y") && r() < 0.5) { fx ||= ax === "x"; fy ||= ax === "y"; }
      }
      if (fx) { src = src.flip(fy ? "xy" : "x"); }
      else if (fy) { src = src.flip("y"); }
    }
    if (opts.rot) { src = src.rot(opts.rot); }
    return src;
  }

  /** Draw an image at canvas coords; with a predicate, only onto pixels it accepts. Lamps come along. */
  put(src: Img, x: number, y: number, ok?: Pred): void {
    if (src.lamps?.length) {
      const dx = this.ox + Math.floor(x), dy = this.oy + Math.floor(y);
      (this.im.lamps ??= []).push(...src.lamps.map((l) => ({ ...l, x: l.x + dx, y: l.y + dy })));
    }
    if (!ok && !this.clipPred) {
      const dx = Math.floor(this.ox + x), dy = Math.floor(this.oy + y);
      this.im.blit(src, dx, dy);
      const x0 = Math.max(0, dx), y0 = Math.max(0, dy), x1 = Math.min(this.im.w, dx + src.w) - 1, y1 = Math.min(this.im.h, dy + src.h) - 1;
      if (x1 >= x0 && y1 >= y0) { Canvas.mark(this, x0, y0, x1, y1); }
      return;
    }
    for (let yy = 0; yy < src.h; yy++) {
      for (let xx = 0; xx < src.w; xx++) {
        const c = src.data[yy * src.w + xx];
        if (c === TRANSPARENT || (ok && !ok(x + xx, y + yy)) || !this.plot(x + xx, y + yy, c)) { continue; }
        const i = (this.oy + Math.floor(y) + yy) * this.im.w + this.ox + Math.floor(x) + xx, j = yy * src.w + xx;
        if (src.norm) { copyNormal(this.im.normals(), i, src.norm, j); } else if (this.im.norm) { clearNormal(this.im.norm, i); }
      }
    }
  }

  stamp(name: string, x = 0, y = 0, opts?: PlaceOpts): void {
    this.put(this.asset(name, opts, x, y), x, y);
  }

  tile(name: string, x: number, y: number, cols = 1, rows = 1, opts?: PlaceOpts): void {
    const step = this.res.image(this.res.candidates(name)[0], 0);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tx = x + c * step.w, ty = y + r * step.h;
        this.put(this.asset(name, opts, tx, ty), tx, ty);
      }
    }
  }

  /** Tile `name` over an area; edge tiles are cut to fit. */
  pattern(name: string, x: number, y: number, w: number, h: number, opts?: PlaceOpts): void {
    const step = this.res.image(this.res.candidates(name)[0], 0);
    for (let ty = y; ty < y + h; ty += step.h) {
      for (let tx = x; tx < x + w; tx += step.w) {
        let src = this.asset(name, opts, tx, ty);
        const cw = Math.min(src.w, x + w - tx), ch = Math.min(src.h, y + h - ty);
        if (cw < src.w || ch < src.h) { src = src.sub(0, 0, cw, ch); }
        this.put(src, tx, ty);
      }
    }
  }

  /** Character map of tiles: tilemap(`gg\ndd`, { map: { g: "grass" }, size: 16 }). */
  tilemap(str: string, opts: TilemapOpts): void {
    if (typeof str !== "string") { throw new ArtError("tilemap(str, { map, size }) needs the map string first"); }
    if (!opts?.map) { throw new ArtError("tilemap needs { map: { char: assetName } }"); }
    const rows = gridRows(str);
    const x0 = opts.x ?? 0, y0 = opts.y ?? 0;
    rows.forEach((row, r) => {
      codePoints(row).forEach((ch, i) => {
        if (ch === "." || ch === " ") { return; }
        const name = opts.map[ch];
        if (!name) { throw new ArtError(`tilemap: no tile for '${ch}' (row ${r}, col ${i}); map has: ${Object.keys(opts.map).join(" ")}`); }
        const step = opts.w && opts.h ? { w: opts.w, h: opts.h } : this.res.image(this.res.candidates(name)[0], 0);
        const tx = x0 + i * (opts.w ?? opts.size ?? step.w), ty = y0 + r * (opts.h ?? opts.size ?? step.h);
        this.put(this.asset(name, opts, tx, ty), tx, ty);
      });
    });
  }

  /** Brush: `count` random picks of `name` centered at random points in the area. */
  scatter(name: string, x: number, y: number, w: number, h: number, count: number, opts: ScatterOpts = {}): void {
    const r = rng(hash(x * 31 + w, y * 17 + h, (opts.seed ?? 0) + this.seed));
    const ok = this.maskAt(opts.on, opts.below);
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 30) {
      tries++;
      const cx = x + Math.floor(r() * w), cy = y + Math.floor(r() * h);
      if (!ok(cx, cy)) { continue; }
      const src = this.asset(name, opts, cx, cy);
      this.put(src, cx - Math.floor(src.w / 2), cy - Math.floor(src.h / 2), opts.clip ? ok : undefined);
      placed++;
    }
  }

  /** Grid string at (x, y): one char per pixel; "." keeps, "_" erases. */
  grid(x: number, y: number, s: string): void {
    gridRows(String(s)).forEach((row, r) => {
      codePoints(row).forEach((ch, i) => {
        if (ch === "." || ch === " ") { return; }
        let c: Resolved;
        try { c = this.color(ch); } catch (error) {
          throw new ArtError(`${messageOf(error)} at grid row ${r}, col ${i}`);
        }
        this.plot(x + i, y + r, c);
      });
    });
  }

  /** Hanging cable sagging `sag` px; `hang` stamps an asset/group under it every `every` px. */
  wire(x0: number, y0: number, x1: number, y1: number, sag: number, c: string, opts: WireOpts = {}): void {
    const at = (t: number): [number, number] => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + sag * 4 * t * (1 - t)];
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) + Math.abs(sag) * 2 + 1;
    let px = x0, py = y0;
    for (let i = 1; i <= n; i++) {
      const [fx, fy] = at(i / n);
      const qx = Math.round(fx), qy = Math.round(fy);
      this.line(px, py, qx, qy, c);
      px = qx; py = qy;
    }
    if (!opts.hang || x1 === x0) { return; }
    const every = opts.every ?? 6, span = Math.abs(x1 - x0), dir = Math.sign(x1 - x0);
    for (let d = opts.start ?? Math.floor(every / 2); d < span; d += every) {
      const [, fy] = at(d / span);
      const hx = x0 + dir * d, hy = Math.round(fy);
      const src = this.asset(opts.hang, opts, hx, hy);
      this.put(src, hx - Math.floor(src.w / 2), hy + 1);
    }
  }

  /** Light source at (x, y): lights the scene when a lighting() item runs; travels with stamps. */
  lamp(x: number, y: number, opts: LampOpts = {}): void {
    const c = this.color(opts.color ?? "#fff");
    if (c === null || c === TRANSPARENT) { throw new ArtError(`lamp color must be a visible color, got '${opts.color}'`); }
    const r = opts.r ?? 32;
    if (!(r > 0)) { throw new ArtError(`lamp r must be > 0, got ${r}`); }
    (this.im.lamps ??= []).push({ x: this.ox + Math.floor(x), y: this.oy + Math.floor(y), r, color: c, power: opts.power ?? 1, z: opts.z ?? 8 });
  }

  /** Generate surface normals for this canvas's opaque pixels (see normals.ts). */
  bump(shape: BumpOpts["shape"] = "dome", opts: BumpOpts = {}): void {
    const { w, h } = this.im, mask = new Uint8Array(w * h);
    const keys = this.maskAt(opts.on ?? "*"), inside = opts.where === undefined ? undefined : regionPred(opts.where);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cx = x - this.ox, cy = y - this.oy;
        if (keys(cx, cy) && (!inside || inside(cx, cy)) && (!this.clipPred || this.clipPred(cx, cy))) { mask[y * w + x] = 1; }
      }
    }
    bump(this.im, mask, { ...opts, shape });
  }

  /** Paint normals with a numpad grid: 8 faces up, 3 down-right, 5 the viewer; qweasdzxc are softer. */
  normals(x: number, y: number, s: string): void {
    gridRows(String(s)).forEach((row, r) => {
      codePoints(row).forEach((ch, i) => {
        let d;
        try { d = dirOf(ch); } catch (error) { throw new ArtError(`${messageOf(error)} at row ${r}, col ${i}`); }
        const px = Math.floor(x) + i, py = Math.floor(y) + r;
        if (d === null || (this.clipPred && !this.clipPred(px, py)) || !this.im.inside(this.ox + px, this.oy + py)) { return; }
        const k = (this.oy + py) * this.im.w + this.ox + px;
        if (d === "none") { if (this.im.norm) { clearNormal(this.im.norm, k); } }
        else { setNormal(this.im.normals(), k, d[0], d[1], d[2]); }
      });
    });
  }

  /** Text in the built-in 3x5 font. */
  text(x: number, y: number, s: string, c: string, opts: TextOpts = {}): void {
    s = String(s);
    if (opts.shadow) { this.text(x + 1, y + 1, s, opts.shadow, { ...opts, shadow: undefined }); }
    const col = this.color(c);
    const sc = opts.scale ?? 1, gap = opts.gap ?? 1, lead = opts.lead ?? 1;
    let ly = y;
    for (const line of s.split("\n")) {
      const lw = lineWidth(line, opts);
      let cx = opts.align === "c" ? x - Math.floor(lw / 2) : opts.align === "r" ? x - lw + 1 : x;
      for (const ch of line) {
        const rows = glyph(ch);
        rows.forEach((row, r) => {
          for (let b = 0; b < row.length; b++) {
            if (row[b] === "#") {
              for (let yy = 0; yy < sc; yy++) { for (let xx = 0; xx < sc; xx++) { this.plot(cx + b * sc + xx, ly + r * sc + yy, col); } }
            }
          }
        });
        cx += (rows[0].length + gap) * sc;
      }
      ly += (5 + lead) * sc;
    }
  }
}

/** The engine's own plot() and bounds test, kept from before any art file runs: art code can put others in their place. */
// oxlint-disable-next-line typescript/unbound-method -- kept only to tell them from a replacement, never called here
const enginePlot = Canvas.prototype.plot, engineInside = Img.prototype.inside;

/**
 * Whether an offset is a whole number that adds to a pixel coordinate exactly. Text joins on instead, a fraction
 * rounds, past the 32-bit range a step of one pixel can be lost, and negative zero would reach the canvas's marks.
 */
function addsExactly(offset: unknown): boolean {
  return typeof offset === "number" && Object.is(offset, offset | 0);
}

/** Whether `pts` is an array whose own elements are all plain numbers, found out without reading one of them. */
function plainNumbers(pts: Array<number>): boolean {
  for (let i = 0; i < pts.length; i++) {
    const value: unknown = Object.getOwnPropertyDescriptor(pts, i)?.value;
    if (typeof value !== "number" || Number.isNaN(value)) { return false; }
  }
  return true;
}

/** Start time (ms) of frame `n` of a timeline. */
export function frameStart(tl: Timeline, n: number): number {
  if (!tl.durations) { return Math.max(0, Math.floor(n)) * tl.step; }
  const d = tl.durations, k = ((Math.floor(n) % d.length) + d.length) % d.length;
  let t = 0;
  for (let i = 0; i < k; i++) { t += d[i]; }
  return t;
}

/** Ops callable from art files; each top-level call can be traced as one painting step. */
export const OPS = [
  "px", "rect", "box", "line", "hline", "vline", "ellipse", "circ", "ring", "poly", "fill",
  "dither", "grad", "noise", "recolor", "shade", "light", "move", "copy", "flip",
  "stamp", "tile", "pattern", "tilemap", "scatter", "grid", "wire", "text", "lamp", "bump", "normals",
] as const;
export type OpName = (typeof OPS)[number];

export type OpArgs<N extends OpName> = Parameters<Canvas[N]>;

const ops: { [N in OpName]: (this: Canvas, ...args: OpArgs<N>) => void } = Canvas.prototype;
function traceOp<N extends OpName>(name: N): void {
  const op = ops[name];
  const traced = function (this: Canvas, ...args: OpArgs<N>) {
    this._depth++;
    let ok = false;
    try {
      op.call(this, ...args);
      ok = true;
    } finally {
      this._depth--;
      if (ok && this._depth === 0 && this.onOp) { this.onOp(name, args); }
    }
  };
  Object.defineProperty(Canvas.prototype, name, { value: traced });
}
for (const name of OPS) { traceOp(name); }

const OP_NAMES = new Set<string>(OPS);

export function isOpName(name: string): name is OpName {
  return OP_NAMES.has(name);
}

export function runOp<N extends OpName>(c: Canvas, name: N, args: OpArgs<N>): void {
  ops[name].call(c, ...args);
}
