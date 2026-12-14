import { test } from "node:test";
import assert from "node:assert/strict";
import { trace, traceCode, traceReport } from "../../src/lib/agent/trace.ts";
import type { Pixels, Traced } from "../../src/lib/agent/trace.ts";
import { channels } from "../../src/lib/engine/core/color.ts";
import { loadSource } from "../../src/lib/engine/runtime/load.ts";

const INK: Record<string, string> = { k: "#1b1630", g: "#8ccf63", G: "#4c8a44", w: "#fff6e0", r: "#e2585e" };
const GRAY = "#646464";

const SLIME = [
  "..kkkk..",
  ".kggggk.",
  "kgwggwgk",
  "kgkggkgk",
  "kggggggk",
  "kgGGGGgk",
  ".kkkkkk.",
];

const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/**
 * A screenshot of `art`: each art pixel `scale` image pixels wide, with `pad` art pixels of
 * `backdrop` around it, the top-left `cut` image pixels cut off, and edges blurred over
 * `blur` pixels either way. "." in the art is the backdrop; a null backdrop is transparency.
 */
function screenshot(art: Array<string>, { scale, pad = 0, backdrop = GRAY, cut = 0, blur = 0 }: { scale: number; pad?: number; backdrop?: string | null; cut?: number; blur?: number }): Pixels {
  const cols = art[0].length + pad * 2, rows = art.length + pad * 2;
  const w = Math.round(cols * scale) - cut, h = Math.round(rows * scale) - cut;
  const sharp = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const key = art[Math.floor((y + cut + 0.5) / scale) - pad]?.[Math.floor((x + cut + 0.5) / scale) - pad] ?? ".";
      const color = key === "." ? backdrop : INK[key];
      sharp.set(color === null ? [0, 0, 0, 0] : [...rgb(color), 255], (y * w + x) * 4);
    }
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0, n = 0;
        for (let dy = -blur; dy <= blur; dy++) {
          for (let dx = -blur; dx <= blur; dx++) {
            const px = x + dx, py = y + dy;
            if (px >= 0 && px < w && py >= 0 && py < h) { sum += sharp[(py * w + px) * 4 + c]; n++; }
          }
        }
        data[(y * w + x) * 4 + c] = Math.round(sum / n);
      }
    }
  }
  return { w, h, data };
}

/** A trace as rows of the keys of `INK`, "." where it is transparent and "?" for any other color. */
function keys(traced: Traced, names: Record<string, string> = INK): Array<string> {
  const key = new Map(Object.entries(names).map(([k, color]) => [color, k]));
  return Array.from({ length: traced.h }, (_, y) =>
    Array.from(traced.cells.subarray(y * traced.w, (y + 1) * traced.w), (c) => (c < 0 ? "." : key.get(traced.colors[c]) ?? "?")).join(""));
}

test("art enlarged by a whole factor on a flat backdrop comes back pixel for pixel, with the backdrop gone", () => {
  const traced = trace(screenshot(SLIME, { scale: 12, pad: 3 }));
  assert.deepEqual(keys(traced), SLIME);
  assert.deepEqual([traced.w, traced.h, traced.cell, traced.backdrop, traced.enclosed], [8, 7, 12, GRAY, []]);
  assert.deepEqual(traced.colors, ["#1b1630", "#8ccf63", "#4c8a44", "#fff6e0"]);
});

test("a screenshot at a fractional zoom, cut off mid-pixel and blurred, gives the same art", () => {
  const traced = trace(screenshot(SLIME, { scale: 15.44, pad: 3, cut: 5, blur: 1 }));
  assert.deepEqual(keys(traced), SLIME);
  assert.deepEqual([traced.cell, traced.backdrop, traced.colors.length], [15.4, GRAY, 4]);
});

test("a small drawing on a wide backdrop is read at its own cell size, not at one as large as itself", () => {
  const traced = trace(screenshot(SLIME, { scale: 8, pad: 40, blur: 1 }));
  assert.deepEqual(keys(traced), SLIME);
  assert.equal(traced.cell, 8);
});

test("art drawn in blocks is read by the block, and one finer detail in it holds the grid at the detail's size", () => {
  const blocks = ["kkgg", "kkgg", "wwkk", "wwkk"];
  assert.deepEqual(keys(trace(screenshot(blocks, { scale: 6, pad: 2 }))), ["kg", "wk"]);
  const detailed = ["kkgg", "krgg", "wwkk", "wwkk"];
  assert.deepEqual(keys(trace(screenshot(detailed, { scale: 6, pad: 2 }))), detailed);
});

test("an image with no enlargement is read as it is", () => {
  const traced = trace(screenshot(SLIME, { scale: 1, pad: 2 }));
  assert.deepEqual(keys(traced), SLIME);
  assert.equal(traced.cell, 1);
});

test("an area of the backdrop color that the art encloses is kept and reported, and the backdrop keeps its key", () => {
  const ring = ["kkkkk", "k...k", "k.r.k", "k...k", "kkkkk"];
  const traced = trace(screenshot(ring, { scale: 10, pad: 2 }));
  assert.deepEqual(keys(traced, { ...INK, o: GRAY }), ["kkkkk", "koook", "korok", "koook", "kkkkk"]);
  assert.deepEqual(traced.enclosed, [{ x: 1, y: 1, pixels: 8 }]);
  assert.equal(
    traceReport(traced, "ring", "ring.png"),
    [
      "Traced ring.png into sprite 'ring': 5x5 art pixels in 3 colors, read from pixel art enlarged 10x.",
      "The flat #646464 around the art was made transparent and cropped away.",
      `One area of that color inside the art was kept, as key 'b': (1, 1) 8px. Where one is a gap you should see through, clear it with fill(x, y, "_") after the grid.`,
      `It was added at the end of the file as pal({ a: "#1b1630", b: "#646464", c: "#e2585e" }) and one grid of those keys.`,
    ].join("\n"),
  );
});

test("keepBackdrop leaves the image whole; real transparency is kept as it is, canvas included", () => {
  const whole = trace(screenshot(["kk", "kg"], { scale: 8, pad: 1 }), { keepBackdrop: true });
  assert.deepEqual([keys(whole, { ...INK, o: GRAY }), whole.backdrop], [["oooo", "okko", "okgo", "oooo"], undefined]);
  const clear = trace(screenshot(["kk", "kg"], { scale: 8, pad: 1, backdrop: null }));
  assert.deepEqual([keys(clear), clear.backdrop], [["....", ".kk.", ".kg.", "...."], undefined]);
});

test("an image that is not pixel art, or holds too much of it, is refused with the reason", () => {
  const photo: Pixels = { w: 96, h: 96, data: new Uint8ClampedArray(96 * 96 * 4) };
  for (let i = 0; i < 96 * 96; i++) { photo.data.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255], i * 4); }
  assert.throws(() => trace(photo), { message: "The image has more than 62 colors (it shows no pixel grid, so each of its pixels was read as one art pixel), so it is not pixel art that can be traced. Draw from it by eye instead." });
  assert.throws(() => trace(screenshot(SLIME, { scale: 4, pad: 1 }), { maxPixels: 40 }), { message: "The image holds 8x7 art pixels (read as pixel art enlarged 4x), too many to trace: the limit is 40 in all. Draw from it by eye instead." });
});

test("the code of a trace builds into the art that was traced, under the name it was given", () => {
  const traced = trace(screenshot(SLIME, { scale: 15.44, pad: 3, cut: 5, blur: 1 }));
  const code = traceCode(traced, "slime", "shot of\na slime.png");
  assert.equal(code, [
    "// Traced from shot of a slime.png.",
    `pal({ a: "#1b1630", b: "#8ccf63", c: "#4c8a44", d: "#fff6e0" })`,
    "sprite(\"slime\", `",
    "  ..aaaa..",
    "  .abbbba.",
    "  abdbbdba",
    "  ababbaba",
    "  abbbbbba",
    "  abccccba",
    "  .aaaaaa.",
    "`)",
  ].join("\n"));
  const built = loadSource(code, "art.js").image("slime");
  const key = new Map(Object.entries(INK).map(([k, color]) => [color, k]));
  const rows = Array.from({ length: built.h }, (_, y) =>
    Array.from({ length: built.w }, (_, x) => {
      const [r, g, b, a] = channels(built.data[y * built.w + x]);
      return a === 0 ? "." : key.get(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`) ?? "?";
    }).join(""));
  assert.deepEqual(rows, SLIME);
});
