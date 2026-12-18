import assert from "node:assert/strict";
import test from "node:test";
import { caveAt } from "../src/lib/cave.ts";
import { dither, ditherCells } from "../src/lib/feather.ts";

const count = (level: number) => ditherCells(level).flat().filter(Boolean).length;

test("the dark comes on in whole steps, is solid for the last quarter of a window of scrolling, and the end loops", () => {
  assert.deepEqual(caveAt(4000, 5000, 800), { level: 0, loop: false });
  assert.deepEqual(caveAt(4280, 5000, 800), { level: 0, loop: false });
  assert.deepEqual(caveAt(4313, 5000, 800), { level: 1, loop: false });
  assert.deepEqual(caveAt(4540, 5000, 800), { level: 8, loop: false });
  assert.deepEqual(caveAt(4799, 5000, 800), { level: 15, loop: false });
  assert.deepEqual(caveAt(4800, 5000, 800), { level: 16, loop: false });
  assert.deepEqual(caveAt(4998, 5000, 800), { level: 16, loop: false });
  assert.deepEqual(caveAt(4999, 5000, 800), { level: 16, loop: true });
  assert.deepEqual(caveAt(5000, 5000, 800), { level: 16, loop: true });
  assert.deepEqual(caveAt(5040, 5000, 800), { level: 16, loop: true });
});

test("a page too short to scroll never darkens or loops", () => {
  assert.deepEqual(caveAt(0, 0, 800), { level: 0, loop: false });
});

test("each level of the dither tile keeps every cell of the level before and fills one more", () => {
  assert.equal(count(0), 0);
  assert.equal(count(8), 8);
  assert.equal(count(16), 16);
  assert.deepEqual(ditherCells(2), [
    [true, false, false, false],
    [false, false, false, false],
    [false, false, true, false],
    [false, false, false, false],
  ]);
  for (let level = 1; level <= 16; level += 1) {
    const before = ditherCells(level - 1).flat();
    const now = ditherCells(level).flat();
    assert.ok(before.every((opaque, at) => !opaque || now[at]), `level ${level} drops a cell of level ${level - 1}`);
    assert.equal(count(level), level);
  }
  const svg = decodeURIComponent(dither(1));
  assert.match(svg, /viewBox="0 0 4 4"/);
  assert.match(svg, /<path d="M0 0h1v1h-1z"\/>/);
});
