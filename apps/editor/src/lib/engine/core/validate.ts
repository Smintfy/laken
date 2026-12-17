import { TRANSPARENT, toHex } from "./color.ts";
import type { Color } from "./color.ts";
import type { Img } from "./image.ts";
import { change, colorCounts, union } from "./inspect.ts";
import type { Box, Pictures } from "./inspect.ts";
import type { AssetKind } from "./model.ts";

export const CHECKS = ["size", "palette", "baseline", "loop", "jump"] as const;
export type Check = (typeof CHECKS)[number];

export interface Finding {
  check: Check;
  /** The parts it is about, by their place among the parts checked. */
  parts: Array<number>;
  frames?: Array<number>;
  /** A pixel that shows it, in the first part's pixels. */
  at?: { frame: number; x: number; y: number };
  box?: Box;
  message: string;
}

/** One asset to check: its frames (or its one image), and what it is. */
export interface Part {
  name: string;
  kind: AssetKind;
  pictures: Pictures;
}

/** The colors a part may use, and how a finding names them. */
export interface Allowed {
  colors: ReadonlySet<Color>;
  what: string;
}

const MOST_STRAY_COLORS = 8;
const MOST_FRAMES = 16;
const GROUND_SHOWN = 0.6;
const REACH = 4;
const MIN_FIGURE_ROWS = 8;
const HEAD_SHARE = 0.3;
const MIN_HEAD_ROWS = 3;
const MIN_JUMP_PX = 2;

const DIRECTION = /_(n|ne|e|se|s|sw|w|nw|north|south|east|west|up|down|left|right|front|back|side)$/;

/** What a set of directions shares: walk_ne and walk_sw are both walk. A name without a direction stands alone. */
export const familyOf = (name: string): string => name.replace(DIRECTION, "");

const listed = (frames: ReadonlyArray<number>) => frames.slice(0, MOST_FRAMES);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const frameList = (frames: ReadonlyArray<number>) => `${frames.length === 1 ? "frame" : "frames"} ${frames.slice(0, MOST_FRAMES).join(", ")}${frames.length > MOST_FRAMES ? ` and ${frames.length - MOST_FRAMES} more` : ""}`;

/** Every check asked for, over `parts`, each against the colors `allowed` gives it at its place; families of directions are checked together. */
export function validate(parts: ReadonlyArray<Part>, checks: ReadonlySet<Check>, allowed: ReadonlyArray<Allowed>): Array<Finding> {
  const findings: Array<Finding> = [];
  const families = Map.groupBy(parts.keys(), (i) => familyOf(parts[i].name));
  const figures = parts.map((p) => (p.kind === "anim" ? figure(p.pictures) : null));
  for (const [i, part] of parts.entries()) {
    if (checks.has("palette")) { findings.push(...strayColors(part, i, allowed[i])); }
    const fig = figures[i];
    if (fig && checks.has("baseline")) { findings.push(...baseline(fig, i)); }
    if (checks.has("loop")) { findings.push(...loop(part, i)); }
    if (fig && checks.has("jump")) { findings.push(...jumps(fig, i)); }
  }
  for (const [family, members] of families) {
    if (members.length < 2) { continue; }
    if (checks.has("size")) { findings.push(...sizes(family, members, parts)); }
    if (checks.has("baseline")) { findings.push(...baselines(family, members, parts, figures)); }
  }
  return findings;
}

function sizes(family: string, members: ReadonlyArray<number>, parts: ReadonlyArray<Part>): Array<Finding> {
  const bySize = Map.groupBy(members, (i) => `${parts[i].pictures.images[0].w}x${parts[i].pictures.images[0].h}`);
  if (bySize.size < 2) { return []; }
  const groups = [...bySize].map(([size, of]) => `${size} (${of.map((i) => parts[i].name).join(", ")})`);
  return [{ check: "size", parts: [...members], message: `The ${family} directions are not one size: ${groups.join("; ")}.` }];
}

function strayColors(part: Part, i: number, allowed: Allowed): Array<Finding> {
  const counts = [...colorCounts(part.pictures.images)];
  const stray = counts.filter(([c]) => (c & 255) === 255 && !allowed.colors.has(c)).toSorted((a, b) => b[1] - a[1]);
  const semi = counts.filter(([c]) => (c & 255) !== 255).reduce((sum, [, n]) => sum + n, 0);
  const over = part.pictures.images.length > 1 ? ` over ${part.pictures.images.length} frames` : "";
  const found: Array<Finding> = stray.slice(0, MOST_STRAY_COLORS).map(([c, n]) => ({
    check: "palette", parts: [i], at: firstPixel(part.pictures.images, (p) => p === c), message: `${toHex(c)} (${plural(n, "pixel")}${over}) is not in ${allowed.what}.`,
  }));
  if (stray.length > MOST_STRAY_COLORS) { found.push({ check: "palette", parts: [i], message: `${stray.length - MOST_STRAY_COLORS} more colors are not in ${allowed.what}.` }); }
  if (semi > 0) { found.push({ check: "palette", parts: [i], at: firstPixel(part.pictures.images, (p) => p !== TRANSPARENT && (p & 255) !== 255), message: `${plural(semi, "pixel is", "pixels are")} partly transparent${over}.` }); }
  return found;
}

function firstPixel(images: ReadonlyArray<Img>, match: (c: Color) => boolean): { frame: number; x: number; y: number } | undefined {
  for (const [frame, img] of images.entries()) {
    const at = img.data.findIndex(match);
    if (at >= 0) { return { frame, x: at % img.w, y: Math.floor(at / img.w) }; }
  }
  return undefined;
}

interface Figure {
  frames: Array<Img>;
  boxes: Array<Box>;
}

/**
 * The colors of a ground shadow under an animated figure: each found in every frame and only in
 * the lowest fifth of the figure, on spots that never turn transparent, and showing on those
 * spots most of the time (feet walking over it hide some of it). Shoes that step leave their
 * spots too often to count.
 */
export function groundColors(images: ReadonlyArray<Img>): Set<Color> {
  const all = union(images.map((img) => box(img, () => true)));
  if (!all || images.length < 2) { return new Set(); }
  const low = all[1] + Math.floor(all[3] * 0.8);
  const { w } = images[0];
  const spots = new Map<Color, { any: Set<number>; shown: number; high: boolean; frames: number }>();
  for (const img of images) {
    const seen = new Set<Color>();
    for (const [p, c] of img.data.entries()) {
      if (c === TRANSPARENT) { continue; }
      const spot = spots.get(c) ?? { any: new Set<number>(), shown: 0, high: false, frames: 0 };
      spot.any.add(p);
      spot.shown++;
      spot.high ||= Math.floor(p / w) < low;
      if (!seen.has(c)) { spot.frames++; seen.add(c); }
      spots.set(c, spot);
    }
  }
  const ground = new Set<Color>();
  for (const [c, { any, shown, high, frames }] of spots) {
    if (high || frames < images.length) { continue; }
    const covered = [...any].every((p) => images.every((img) => img.data[p] !== TRANSPARENT));
    if (covered && shown >= GROUND_SHOWN * images.length * any.size) { ground.add(c); }
  }
  return ground;
}

function figure({ images }: Pictures): Figure | null {
  if (images.length < 2) { return null; }
  const ground = groundColors(images);
  const frames = images.map((img) => {
    if (ground.size === 0) { return img; }
    const out = img.copy();
    for (let p = 0; p < out.data.length; p++) { if (ground.has(out.data[p])) { out.data[p] = TRANSPARENT; } }
    return out;
  });
  return { frames, boxes: frames.map((img) => box(img, () => true)) };
}

function box(img: Img, keep: (x: number, y: number) => boolean): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[y * img.w + x] === TRANSPARENT || !keep(x, y)) { continue; }
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

const bottomOf = (b: Box) => (b ? b[1] + b[3] - 1 : null);

function groundRow(boxes: ReadonlyArray<Box>): number | null {
  const rows = boxes.flatMap((b) => { const r = bottomOf(b); return r === null ? [] : [r]; });
  const counts = Map.groupBy(rows, (r) => r);
  return [...counts].toSorted((a, b) => b[1].length - a[1].length || a[0] - b[0])[0]?.[0] ?? null;
}

function baseline({ frames, boxes }: Figure, i: number): Array<Finding> {
  const ground = groundRow(boxes);
  if (ground === null) { return []; }
  const off = Map.groupBy(boxes.keys().filter((f) => { const r = bottomOf(boxes[f]); return r !== null && r !== ground; }), (f) => bottomOf(boxes[f]) ?? 0);
  return [...off].map(([row, fs]): Finding => ({
    check: "baseline", parts: [i], frames: listed(fs),
    at: { frame: fs[0], x: lowestX(frames[fs[0]], row), y: row },
    message: `The figure stands on row ${ground} in ${plural(boxes.length - [...off.values()].flat().length, "frame")}, but its lowest pixel is on row ${row} in ${frameList(fs)}.`,
  }));
}

const lowestX = (img: Img, row: number) => Math.max(0, img.data.subarray(row * img.w, (row + 1) * img.w).findIndex((c) => c !== TRANSPARENT));

function baselines(family: string, members: ReadonlyArray<number>, parts: ReadonlyArray<Part>, figures: ReadonlyArray<Figure | null>): Array<Finding> {
  const rows = members.flatMap((i) => { const fig = figures[i]; const row = fig ? groundRow(fig.boxes) : null; return row === null ? [] : [[i, row] as const]; });
  const byRow = Map.groupBy(rows, ([, row]) => row);
  if (byRow.size < 2) { return []; }
  const groups = [...byRow].map(([row, of]) => `row ${row} (${of.map(([i]) => parts[i].name).join(", ")})`);
  return [{ check: "baseline", parts: rows.map(([i]) => i), message: `The ${family} directions stand on different rows: ${groups.join("; ")}.` }];
}

function loop(part: Part, i: number): Array<Finding> {
  const { images } = part.pictures;
  const n = images.length;
  if (n < 2) { return []; }
  const steps = images.map((img, f) => change(img, images[(f + 1) % n]));
  const found: Array<Finding> = [];
  const back = steps[n - 1];
  const most = Math.max(...steps.slice(0, -1).map((s) => s.count));
  if (n > 2 && back.count > 2 * most && back.count >= 8) {
    found.push({
      check: "loop", parts: [i], frames: [n - 1, 0], box: back.box,
      message: `From the last frame back to frame 0, ${plural(back.count, "pixel")} change, more than twice the most between any other two frames (${most}).`,
    });
  }
  if (part.kind === "anim" && back.count === 0) {
    found.push({ check: "loop", parts: [i], frames: [n - 1, 0], message: `The last frame is the same as frame 0, so the loop shows that pose twice in a row.` });
  }
  return found;
}

function jumps({ frames, boxes }: Figure, i: number): Array<Finding> {
  const found: Array<Finding> = [];
  const n = frames.length;
  for (let f = 0; f < n; f++) {
    const fig = boxes[f], next = (f + 1) % n;
    if (!fig || fig[3] < MIN_FIGURE_ROWS) { continue; }
    const top = Math.max(MIN_HEAD_ROWS, Math.round(fig[3] * HEAD_SHARE));
    const split = fig[1] + top;
    const head = bestOffset(frames[f], frames[next], (_, y) => y < split);
    const rest = bestOffset(frames[f], frames[next], (_, y) => y >= split && y < split + top);
    if (!head || !rest) { continue; }
    const dx = head[0] - rest[0], dy = head[1] - rest[1];
    if (Math.abs(dx) < MIN_JUMP_PX && Math.abs(dy) < MIN_JUMP_PX) { continue; }
    found.push({
      check: "jump", parts: [i], frames: [f, next], box: box(frames[f], (_, y) => y < split),
      message: `From frame ${f} to ${next}, the top ${top} rows of the figure move ${moveText(head)} while the ${top} rows under them move ${moveText(rest)}.`,
    });
  }
  return found;
}

const moveText = ([dx, dy]: [number, number]) => (dx === 0 && dy === 0 ? "not at all" : [dx === 0 ? "" : `${Math.abs(dx)} ${dx < 0 ? "left" : "right"}`, dy === 0 ? "" : `${Math.abs(dy)} ${dy < 0 ? "up" : "down"}`].filter(Boolean).join(" and "));

function bestOffset(from: Img, to: Img, keep: (x: number, y: number) => boolean): [number, number] | null {
  const pixels: Array<[number, number, Color]> = [];
  for (let y = 0; y < from.h; y++) {
    for (let x = 0; x < from.w; x++) {
      const c = from.data[y * from.w + x];
      if (c !== TRANSPARENT && keep(x, y)) { pixels.push([x, y, c]); }
    }
  }
  if (pixels.length === 0) { return null; }
  let best: { move: [number, number]; misses: number } | null = null;
  for (let dy = -REACH; dy <= REACH; dy++) {
    for (let dx = -REACH; dx <= REACH; dx++) {
      let misses = 0;
      for (const [x, y, c] of pixels) {
        const tx = x + dx, ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= to.w || ty >= to.h || to.data[ty * to.w + tx] !== c) { misses++; }
      }
      const better = !best || misses < best.misses || (misses === best.misses && Math.abs(dx) + Math.abs(dy) < Math.abs(best.move[0]) + Math.abs(best.move[1]));
      if (better) { best = { move: [dx, dy], misses }; }
    }
  }
  return best && best.misses <= pixels.length / 2 ? best.move : null;
}
