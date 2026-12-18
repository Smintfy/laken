/** Grid string -> rows: each row trimmed, blank leading/trailing rows dropped. */
export function gridRows(s: string): Array<string> {
  const rows = s.replaceAll("\r", "").split("\n").map((r) => r.trim());
  while (rows.length && rows[0] === "") { rows.shift(); }
  while (rows.length && rows.at(-1) === "") { rows.pop(); }
  return rows;
}

export function isStringArray(v: unknown): v is Array<string> {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

/** A string's characters. The language counts one code point as one character: a pixel in a grid row, a palette key. */
export function codePoints(s: string): Array<string> {
  return Array.from(s);
}

export function gridSize(rows: Array<string>): { w: number; h: number } {
  let w = 0;
  for (const r of rows) { w = Math.max(w, codePoints(r).length); }
  return { w, h: rows.length };
}

/** sfc32 seeded through splitmix: fast, well distributed, deterministic. Returns f() -> [0, 1). */
export function rng(seed = 1): () => number {
  let s = seed >>> 0;
  const mix = () => {
    s = (s + 0x9e_37_79_b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85_eb_ca_6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2_b2_ae_35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  let a = mix(), b = mix(), c = mix(), d = mix();
  const next = () => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t / 4_294_967_296;
  };
  for (let i = 0; i < 8; i++) { next(); }
  return next;
}

/** Position-based seed: the same placement always makes the same choices. */
export function hash(a: number, b: number, seed: number): number {
  let h = Math.imul(Math.floor(a) | 0, 0x9e_37_79_b1) ^ Math.imul(Math.floor(b) | 0, 0x85_eb_ca_77) ^ Math.imul(Math.floor(seed) | 0, 0xc2_b2_ae_3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c_1b_3c_6d);
  h = Math.imul(h ^ (h >>> 12), 0x29_7a_2d_39);
  return (h ^ (h >>> 15)) >>> 0;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** Ordered-dither threshold in (0, 1) for pixel (x, y). */
export function bayer(x: number, y: number): number {
  return (BAYER[(((y % 4) + 4) % 4) * 4 + (((x % 4) + 4) % 4)] + 0.5) / 16;
}

/**
 * Region -> predicate(x, y). undefined = everywhere; [cx, cy, r] circle; [x, y, w, h] rect;
 * [x0, y0, x1, y1, x2, y2, ...] polygon (vertices on pixel corners); or a function.
 */
export type Region = undefined | null | Array<number> | ((x: number, y: number) => boolean);

/** Whether an art file's value can be a region: nothing, [x, y, w, h] (or more numbers), or a predicate. */
export function isRegion(v: unknown): v is Region {
  return v === undefined || v === null || typeof v === "function" || (Array.isArray(v) && v.every((n) => typeof n === "number"));
}

export function regionPred(r: Region): (x: number, y: number) => boolean {
  if (r === null || r === undefined) { return () => true; }
  if (typeof r === "function") { return r; }
  if (Array.isArray(r)) {
    if (r.length === 3) {
      const [cx, cy, rad] = r, rr = (rad + 0.5) ** 2;
      return (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= rr;
    }
    if (r.length === 4) {
      const [x0, y0, w, h] = r;
      return (x, y) => x >= x0 && y >= y0 && x < x0 + w && y < y0 + h;
    }
    if (r.length >= 6 && r.length % 2 === 0) { return inPoly(r); }
  }
  throw new Error("region must be [cx,cy,r], [x,y,w,h], a polygon [x0,y0,x1,y1,x2,y2,...] or a function(x,y)");
}

/** Even-odd test of pixel centers; vertices sit on pixel corners. */
export function inPoly(pts: Array<number>): (x: number, y: number) => boolean {
  const n = pts.length / 2;
  return (px, py) => {
    const x = px + 0.5, y = py + 0.5;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[2 * i], yi = pts[2 * i + 1], xj = pts[2 * j], yj = pts[2 * j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) { inside = !inside; }
    }
    return inside;
  };
}

export function polyBounds(pts: Array<number>): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  return { x0, y0, x1, y1 };
}

/** Intersect each scanline once. The even-odd rule includes left edges and excludes right edges. */
export function polygonRows(pts: Array<number>, top: number, bottom: number, draw: (y: number, left: number, right: number) => void): void {
  let min = Infinity, max = -Infinity;
  for (let i = 1; i < pts.length; i += 2) { min = Math.min(min, pts[i]); max = Math.max(max, pts[i]); }
  const cuts: Array<number> = [];
  for (let y = Math.max(top, Math.ceil(min - 0.5)); y < Math.min(bottom, max - 0.5); y++) {
    cuts.length = 0;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const yi = pts[i + 1], yj = pts[j + 1];
      if (yi > y + 0.5 !== yj > y + 0.5) {
        const x = ((pts[j] - pts[i]) * (y + 0.5 - yi)) / (yj - yi) + pts[i];
        cuts.push(Math.ceil(x - 0.5));
      }
    }
    cuts.sort((a, b) => a - b);
    for (let i = 0; i < cuts.length; i += 2) { draw(y, cuts[i], cuts[i + 1]); }
  }
}

/** "abc" or ["a", "b", "c"] -> list of color specs. */
export function colorList(cols: string | Array<string>): Array<string> {
  return Array.isArray(cols) ? [...cols] : codePoints(cols);
}

/** Glob with "*" -> RegExp. */
export function globRe(pattern: string): RegExp {
  return new RegExp("^" + pattern.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`).replaceAll("*", ".*") + "$");
}

export function fmtArgs(args: Array<unknown>): string {
  const f = (v: unknown, depth: number): string => {
    if (typeof v === "string") { return v.includes("\n") ? "`" + v.trim().split("\n")[0].trim() + "…`" : JSON.stringify(v); }
    if (typeof v === "function") { return "fn"; }
    if (Array.isArray(v)) { return depth > 1 ? "[…]" : "[" + v.slice(0, 8).map((x) => f(x, depth + 1)).join(",") + (v.length > 8 ? ",…" : "") + "]"; }
    if (v && typeof v === "object") {
      if (depth > 1) { return "{…}"; }
      return "{" + Object.entries(v).filter(([k]) => !k.startsWith("__")).map(([k, x]) => k + ":" + f(x, depth + 1)).join(",") + "}";
    }
    return String(v);
  };
  return args.map((a) => f(a, 0)).join(", ");
}
