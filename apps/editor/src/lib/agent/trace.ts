/** An image as RGBA bytes, row by row. */
export type Pixels = { readonly w: number; readonly h: number; readonly data: Uint8ClampedArray };

/** Where the art's pixels lie in an image: each is `size` image pixels wide, and boundaries between them run through `x` and `y`. */
export type Grid = { size: number; x: number; y: number };

export type Traced = {
  w: number;
  h: number;
  /** Colors as #rrggbb, most used first. */
  colors: Array<string>;
  /** One index into `colors` per art pixel, row by row; -1 is transparent. */
  cells: Int16Array;
  /** Image pixels per art pixel. 1 when the image was already at the art's own size. */
  cell: number;
  /** The flat color around the art that was made transparent, when there was one. */
  backdrop?: string;
  /** Areas of the backdrop color that the art encloses, each by one of its pixels. They were kept: one may be a gap, or part of the art. */
  enclosed: Array<{ x: number; y: number; pixels: number }>;
};

const KEYS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export const MAX_TRACE_COLORS = KEYS.length;

const MAX_COLORS_BEFORE_BACKDROP = MAX_TRACE_COLORS + 1;

const MIN_SHARE_OF_CHANGE_ON_GRID = 0.5;
const SAME_COLOR_TOLERANCE = 6;
const SMALLEST_CELL_READ_INSIDE_MARGIN = 4;
const UNEXPLAINED_NEAR_BEST = 1.25;

type Changes = { profile: Float64Array; total: number };

function changes({ w, h, data }: Pixels, across: "x" | "y"): Changes {
  const [length, lines, step, lineStep] = across === "x" ? [w, h, 4, w * 4] : [h, w, w * 4, 4];
  const profile = new Float64Array(length);
  let total = 0;
  for (let line = 0; line < lines; line++) {
    for (let at = 1; at < length; at++) {
      const i = line * lineStep + at * step;
      let d = 0;
      for (let c = 0; c < 4; c++) { d += Math.abs(data[i + c] - data[i - step + c]); }
      profile[at] += d;
      total += d;
    }
  }
  return { profile, total };
}

function fit({ profile }: Changes, size: number): { strength: number; origin: number } {
  let re = 0, im = 0;
  const turn = (2 * Math.PI) / size;
  for (let at = 1; at < profile.length; at++) {
    if (profile[at] === 0) { continue; }
    re += profile[at] * Math.cos(at * turn);
    im += profile[at] * Math.sin(at * turn);
  }
  const origin = (Math.atan2(im, re) / turn) % size;
  return { strength: Math.hypot(re, im), origin: origin < 0 ? origin + size : origin };
}

type Span = { from: number; to: number; readFrom: number; readTo: number; whole: boolean };

const pixelAt = (at: number) => Math.ceil(at - 0.5);

function spans(origin: number, size: number, length: number): Array<Span> {
  const out: Array<Span> = [];
  const margin = size < SMALLEST_CELL_READ_INSIDE_MARGIN ? 0 : size / 4;
  for (let start = origin - Math.ceil(origin / size) * size; start < length; start += size) {
    const from = Math.max(0, pixelAt(start)), to = Math.min(length, pixelAt(start + size)) - 1;
    if (from > to) { continue; }
    const readFrom = Math.max(0, pixelAt(start + margin)), readTo = Math.min(length, pixelAt(start + size - margin)) - 1;
    const middle = start + size / 2;
    out.push({ from, to, ...(readFrom <= readTo ? { readFrom, readTo } : { readFrom: from, readTo: to }), whole: middle >= 0 && middle < length });
  }
  return out;
}

function median(values: Array<number>): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

type Cells = {
  w: number;
  h: number;
  colors: Int32Array;
  unexplained: number;
};

function readCells({ w, h, data }: Pixels, grid: Grid): Cells {
  const xs = spans(grid.x, grid.size, w), ys = spans(grid.y, grid.size, h);
  const wholeX = xs.filter((s) => s.whole), wholeY = ys.filter((s) => s.whole);
  const colors = new Int32Array(wholeX.length * wholeY.length);
  let unexplained = 0, at = 0;
  for (const row of ys) {
    for (const col of xs) {
      const channels: Array<Array<number>> = [[], [], [], []];
      for (let py = row.readFrom; py <= row.readTo; py++) {
        for (let px = col.readFrom; px <= col.readTo; px++) {
          for (let c = 0; c < 4; c++) { channels[c].push(data[(py * w + px) * 4 + c]); }
        }
      }
      const [r, g, b, a] = channels.map(median);
      for (let py = row.from; py <= row.to; py++) {
        for (let px = col.from; px <= col.to; px++) {
          const i = (py * w + px) * 4;
          if (Math.abs(data[i] - r) > SAME_COLOR_TOLERANCE || Math.abs(data[i + 1] - g) > SAME_COLOR_TOLERANCE || Math.abs(data[i + 2] - b) > SAME_COLOR_TOLERANCE || Math.abs(data[i + 3] - a) > SAME_COLOR_TOLERANCE) { unexplained++; }
        }
      }
      if (row.whole && col.whole) { colors[at++] = a < 128 ? -1 : (r << 16) | (g << 8) | b; }
    }
  }
  return { w: wholeX.length, h: wholeY.length, colors, unexplained };
}

function ink({ data }: Pixels): number {
  const counts = new Map<number, number>();
  let most = 0;
  for (let i = 0; i < data.length; i += 4) {
    const color = ((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0;
    const n = (counts.get(color) ?? 0) + 1;
    counts.set(color, n);
    most = Math.max(most, n);
  }
  return data.length / 4 - most;
}

type Strength = (size: number) => number;
type Found = { grid: Grid; cells: Cells };

function candidateSizes(image: Pixels, long: number, strength: Strength, total: number): Array<number> {
  const sizes: Array<number> = [], strengths: Array<number> = [];
  for (let size = Math.min(image.w, image.h); size >= 2; size -= (size * size) / (8 * long)) {
    sizes.push(size);
    strengths.push(strength(size));
  }
  return sizes.filter((_, i) => strengths[i] >= MIN_SHARE_OF_CHANGE_ON_GRID * total && strengths[i] >= (strengths[i - 1] ?? 0) && strengths[i] >= (strengths[i + 1] ?? 0));
}

function settle(size: number, long: number, strength: Strength): number {
  let at = size, top = strength(size);
  for (let step = (size * size) / (8 * long), round = 0; round < 8; round++, step /= 2) {
    for (const near of [at - step, at + step]) {
      const s = strength(near);
      if (s > top) { top = s; at = near; }
    }
  }
  return at;
}

function bestFit(image: Pixels, tries: ReadonlyArray<Found>): Found | undefined {
  const least = Math.min(...tries.map((t) => t.cells.unexplained));
  return least > ink(image) / 2 ? undefined : tries.find((t) => t.cells.unexplained <= least * UNEXPLAINED_NEAR_BEST);
}

export function findGrid(image: Pixels): Found | undefined {
  const x = changes(image, "x"), y = changes(image, "y");
  const total = x.total + y.total, long = Math.max(image.w, image.h);
  if (total === 0) { return undefined; }
  const strength: Strength = (size) => fit(x, size).strength + fit(y, size).strength;
  const tries: Array<Found> = [];
  for (const candidate of candidateSizes(image, long, strength, total)) {
    const size = settle(candidate, long, strength);
    const grid = { size, x: fit(x, size).origin, y: fit(y, size).origin };
    const found = { grid, cells: readCells(image, grid) };
    if (found.cells.unexplained === 0) { return found; }
    tries.push(found);
  }
  return bestFit(image, tries);
}

const near = (a: number, b: number) =>
  Math.abs((a >> 16) - (b >> 16)) <= SAME_COLOR_TOLERANCE && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) <= SAME_COLOR_TOLERANCE && Math.abs((a & 255) - (b & 255)) <= SAME_COLOR_TOLERANCE;

function indexColors(colors: Int32Array, max: number): { palette: Array<number>; cells: Int16Array } | undefined {
  const counts = new Map<number, number>();
  for (const c of colors) {
    if (c >= 0) { counts.set(c, (counts.get(c) ?? 0) + 1); }
  }
  const palette: Array<number> = [], index = new Map<number, number>();
  for (const [color] of [...counts].toSorted((a, b) => b[1] - a[1] || a[0] - b[0])) {
    let k = palette.findIndex((p) => near(p, color));
    if (k === -1) {
      if (palette.length === max) { return undefined; }
      k = palette.push(color) - 1;
    }
    index.set(color, k);
  }
  return { palette, cells: Int16Array.from(colors, (c) => index.get(c) ?? -1) };
}

function flood(cells: Int16Array, w: number, starts: Array<number>, color: number, to: number): number {
  const stack = starts.filter((i) => cells[i] === color);
  let filled = 0;
  for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
    if (cells[i] !== color) { continue; }
    cells[i] = to;
    filled++;
    const col = i % w;
    if (col > 0) { stack.push(i - 1); }
    if (col < w - 1) { stack.push(i + 1); }
    if (i >= w) { stack.push(i - w); }
    if (i + w < cells.length) { stack.push(i + w); }
  }
  return filled;
}

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/**
 * The pixel art in `image`. A flat backdrop, one whose color is in all four corners, is made
 * transparent from the edges inward and the art cropped to what is left; `keepBackdrop` leaves the
 * image whole. Throws a sentence Claude can act on when the image is not pixel art, or holds more
 * than `maxPixels` of it.
 */
export function trace(image: Pixels, { keepBackdrop = false, maxPixels = Infinity }: { keepBackdrop?: boolean; maxPixels?: number } = {}): Traced {
  const found = findGrid(image);
  const read = found?.cells ?? readCells(image, { size: 1, x: 0, y: 0 });
  const cell = found ? Math.round(found.grid.size * 10) / 10 : 1;
  const readAs = found ? `read as pixel art enlarged ${cell}x` : "it shows no pixel grid, so each of its pixels was read as one art pixel";
  const tooManyColors = () => new Error(`The image has more than ${MAX_TRACE_COLORS} colors (${readAs}), so it is not pixel art that can be traced. Draw from it by eye instead.`);
  const indexed = indexColors(read.colors, MAX_COLORS_BEFORE_BACKDROP);
  if (!indexed) { throw tooManyColors(); }
  const { palette } = indexed;
  let { w, h } = read, { cells } = indexed, backdrop: string | undefined;
  const enclosed: Traced["enclosed"] = [];

  const back = cells[0];
  if (!keepBackdrop && back >= 0 && [w - 1, (h - 1) * w, h * w - 1].every((corner) => cells[corner] === back) && cells.some((c) => c !== back)) {
    const edge = Array.from(cells.keys()).filter((i) => i % w === 0 || i % w === w - 1 || i < w || i >= (h - 1) * w);
    flood(cells, w, edge, back, -1);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    cells.forEach((c, i) => {
      if (c < 0) { return; }
      x0 = Math.min(x0, i % w); x1 = Math.max(x1, i % w);
      y0 = Math.min(y0, Math.floor(i / w)); y1 = Math.max(y1, Math.floor(i / w));
    });
    const cropped = new Int16Array((x1 - x0 + 1) * (y1 - y0 + 1));
    for (let row = y0; row <= y1; row++) { cropped.set(cells.subarray(row * w + x0, row * w + x1 + 1), (row - y0) * (x1 - x0 + 1)); }
    backdrop = hex(palette[back]);
    w = x1 - x0 + 1; h = y1 - y0 + 1; cells = cropped;
    const pockets = cells.slice();
    pockets.forEach((c, i) => {
      if (c === back) { enclosed.push({ x: i % w, y: Math.floor(i / w), pixels: flood(pockets, w, [i], back, -1) }); }
    });
  }
  if (w * h > maxPixels) { throw new Error(`The image holds ${w}x${h} art pixels (${readAs}), too many to trace: the limit is ${maxPixels} in all. Draw from it by eye instead.`); }

  const uses = new Map<number, number>();
  for (const c of cells) {
    if (c >= 0) { uses.set(c, (uses.get(c) ?? 0) + 1); }
  }
  const order = [...uses].toSorted((a, b) => b[1] - a[1] || palette[a[0]] - palette[b[0]]).map(([k]) => k);
  if (order.length > MAX_TRACE_COLORS) { throw tooManyColors(); }
  if (order.length === 0) { throw new Error("The image is fully transparent, so there is nothing to trace."); }
  const place = new Map(order.map((k, i) => [k, i]));
  return { w, h, colors: order.map((k) => hex(palette[k])), cells: cells.map((c) => place.get(c) ?? -1), cell, backdrop, enclosed };
}

const palLine = (traced: Traced) => `pal({ ${traced.colors.map((color, i) => `${KEYS[i]}: "${color}"`).join(", ")} })`;

/** The art file code for a trace: its palette, then the sprite as a grid. Appended to a file, it changes no asset defined before it. */
export function traceCode(traced: Traced, name: string, source: string): string {
  const rows = Array.from({ length: traced.h }, (_, y) =>
    `  ${Array.from(traced.cells.subarray(y * traced.w, (y + 1) * traced.w), (c) => (c < 0 ? "." : KEYS[c])).join("")}`);
  return [`// Traced from ${source.replaceAll(/\s+/g, " ")}.`, palLine(traced), `sprite(${JSON.stringify(name)}, \``, ...rows, "`)"].join("\n");
}

export function traceReport(traced: Traced, name: string, source: string): string {
  const { w, h, colors, cell, backdrop, enclosed } = traced;
  const lines = [`Traced ${source} into sprite '${name}': ${w}x${h} art pixels in ${colors.length} colors, read from ${cell > 1 ? `pixel art enlarged ${cell}x` : "the image at its own size"}.`];
  if (backdrop) {
    lines.push(`The flat ${backdrop} around the art was made transparent and cropped away.`);
    if (enclosed.length > 0) {
      const places = enclosed.slice(0, 8).map((area) => `(${area.x}, ${area.y}) ${area.pixels}px`).join(", ");
      const more = enclosed.length > 8 ? ` and ${enclosed.length - 8} more` : "";
      lines.push(`${enclosed.length === 1 ? "One area" : `${enclosed.length} areas`} of that color inside the art ${enclosed.length === 1 ? "was" : "were"} kept, as key '${KEYS[colors.indexOf(backdrop)]}': ${places}${more}. Where one is a gap you should see through, clear it with fill(x, y, "_") after the grid.`);
    }
  }
  lines.push(`It was added at the end of the file as ${palLine(traced)} and one grid of those keys.`);
  return lines.join("\n");
}
