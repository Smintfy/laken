import { test } from "node:test";
import assert from "node:assert/strict";
import { channels, pack } from "../../src/lib/engine/core/color.ts";
import { Img } from "../../src/lib/engine/core/image.ts";
import { preview, withRulers } from "../../src/lib/engine/core/render.ts";

const GREEN = pack(0x8c, 0xcf, 0x63);
const dark = (img: Img, x: number, y: number) => channels(img.get(x, y))[0] < 0x80;

/** The 3x5 character drawn at (x, y), two screen pixels to a dot, as "#" and ".". */
function readLabel(img: Img, x: number, y: number): string {
  return Array.from({ length: 5 }, (_, gy) => Array.from({ length: 3 }, (_, gx) => (dark(img, x + gx * 2, y + gy * 2) ? "#" : ".")).join("")).join("/");
}
const EIGHT = "###/#.#/###/#.#/###", ZERO = "###/#.#/#.#/#.#/###";

test("rulers number the art pixels along the top and left, every 8 where the grid's darker lines fall", () => {
  const shown = preview(new Img(16, 16).fill(GREEN), 8);
  const out = withRulers(shown, 8, 16);
  // The left margin fits "15" (14 screen pixels) and 2 on each side; the top one fits a number's 10.
  assert.deepEqual([out.w, out.h], [18 + 128, 14 + 128]);
  assert.deepEqual([readLabel(out, 18 + 2, 2), readLabel(out, 18 + 64 + 2, 2)], [ZERO, EIGHT]);
  assert.deepEqual([readLabel(out, 2, 14 + 2), readLabel(out, 2, 14 + 64 + 2)], [ZERO, EIGHT]);
  assert.deepEqual([dark(out, 18 + 64, 0), dark(out, 18 + 32, 0), dark(out, 0, 14 + 64)], [true, false, true]);
  assert.equal(out.get(18 + 5, 14 + 5), shown.get(5, 5));
});

test("rulers space out on a wide image so numbers never overlap, and restart x at each frame of a strip", () => {
  const wide = withRulers(preview(new Img(200, 10).fill(GREEN), 1), 1, 200);
  const left = wide.w - 200;
  // "199" is 22 screen pixels wide, so the lines fall every 32 art pixels.
  assert.deepEqual([8, 16, 32, 64].map((x) => dark(wide, left + x, 0)), [false, false, true, true]);

  const strip = withRulers(preview(new Img(9, 4).fill(GREEN), 16), 16, 4, { frames: 2 });
  const stripLeft = strip.w - 9 * 16;
  assert.deepEqual([readLabel(strip, stripLeft + 2, 2), readLabel(strip, stripLeft + 5 * 16 + 2, 2)], [ZERO, ZERO]);
});

test("a region keeps the asset's own coordinates: rulers number every pixel they fit, and the grid's darker lines stay where they were", () => {
  const NINE = "###/#.#/###/..#/###", TWO = "###/..#/###/#../###";
  const region = preview(new Img(8, 8).fill(GREEN), 32, Infinity, [9, 1]);
  const out = withRulers(region, 32, 8, { origin: [9, 1], minStep: 1 });
  // The left margin fits the last row's "8", not a 0-based "7".
  const left = 10, top = 14;
  assert.deepEqual([out.w, out.h], [left + 256, top + 256]);
  assert.deepEqual([readLabel(out, left + 2, 2), readLabel(out, 2, top + 32 + 2)], [NINE, TWO]);
  // x 16 and y 8 are the asset's 8th lines: the 8th column and the 8th row here, darker than the ones before them.
  const red = (x: number, y: number) => channels(region.get(x, y))[0];
  assert.ok(red(7 * 32, 4) < red(6 * 32, 4));
  assert.ok(red(4, 7 * 32) < red(4, 6 * 32));
});
