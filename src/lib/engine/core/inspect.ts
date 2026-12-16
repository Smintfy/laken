// Facts about built images, for checking art without looking at it: where the opaque pixels
// are, which colors appear and how often, what changed between two images, and which frames of a
// long animation differ most.
import { TRANSPARENT, toHex } from "./color.ts";
import type { Color } from "./color.ts";
import type { Img } from "./image.ts";
import type { Palette } from "./palette.ts";

/** A rectangle in art pixels: [x, y, w, h]. Null where there is nothing to bound. */
export type Box = [x: number, y: number, w: number, h: number] | null;

/** The smallest box holding every one of `boxes`. */
export function union(boxes: ReadonlyArray<Box>): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const box of boxes) {
    if (!box) { continue; }
    x0 = Math.min(x0, box[0]);
    y0 = Math.min(y0, box[1]);
    x1 = Math.max(x1, box[0] + box[2]);
    y1 = Math.max(y1, box[1] + box[3]);
  }
  return x1 === -Infinity ? null : [x0, y0, x1 - x0, y1 - y0];
}

export function opaqueBox(img: Img): Box {
  const b = img.bounds();
  return b ? [b.x, b.y, b.w, b.h] : null;
}

/** How many pixels of each color `images` hold together, transparent ones left out. */
export function colorCounts(images: ReadonlyArray<Img>): Map<Color, number> {
  const counts = new Map<Color, number>();
  for (const img of images) {
    for (const c of img.data) {
      if (c !== TRANSPARENT) { counts.set(c, (counts.get(c) ?? 0) + 1); }
    }
  }
  return counts;
}

/** A color as an agent reads it: its hex, and the palette key that draws it when there is one. */
export interface ColorUse {
  color: string;
  key?: string;
  count: number;
}

/** `counts` most used first, each named by `pal` where it can be. */
export function colorUses(counts: ReadonlyMap<Color, number>, pal: Palette): Array<ColorUse> {
  const keys = pal.reverse();
  return [...counts].toSorted((a, b) => b[1] - a[1] || a[0] - b[0]).map(([c, count]) => {
    const key = keys.get(c);
    return { color: toHex(c), ...(key === undefined ? null : { key }), count };
  });
}

/** Where two images of one size differ: how many pixels, and the box around them. */
export interface Change {
  count: number;
  box: Box;
}

/** The pixels that differ between `a` and `b`, which must be the same size. */
export function change(a: Img, b: Img): Change {
  let count = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  const { w } = a, ad = a.data, bd = b.data;
  for (let i = 0; i < ad.length; i++) {
    if (ad[i] === bd[i]) { continue; }
    count++;
    const x = i % w, y = (i - x) / w;
    if (x < x0) { x0 = x; }
    if (x > x1) { x1 = x; }
    if (y < y0) { y0 = y; }
    y1 = y;
  }
  return { count, box: count === 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1] };
}

function differing(a: Img, b: Img): number {
  let n = 0;
  const ad = a.data, bd = b.data;
  for (let i = 0; i < ad.length; i++) { if (ad[i] !== bd[i]) { n++; } }
  return n;
}

/**
 * Up to `count` frames that differ most from one another, in order: the first frame, then each
 * time the frame farthest from every frame already taken, and among frames as far, the one
 * longest in the loop from any taken. Fewer when the rest repeat frames taken.
 */
export function keyFrames(frames: ReadonlyArray<Img>, count: number): Array<number> {
  const n = frames.length;
  if (n <= count) { return frames.map((_, i) => i); }
  const taken = [0];
  const distance = frames.map((f) => differing(f, frames[0]));
  const gap = (i: number) => Math.min(...taken.map((t) => Math.min(Math.abs(i - t), n - Math.abs(i - t))));
  while (taken.length < count) {
    let far = 0;
    for (let i = 1; i < n; i++) {
      if (distance[i] > distance[far] || (distance[i] === distance[far] && distance[i] > 0 && gap(i) > gap(far))) { far = i; }
    }
    if (distance[far] === 0) { break; }
    taken.push(far);
    for (let i = 0; i < frames.length; i++) { distance[i] = Math.min(distance[i], differing(frames[i], frames[far])); }
  }
  return taken.toSorted((a, b) => a - b);
}
