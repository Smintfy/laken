import assert from "node:assert/strict";
import test from "node:test";
import { feather, featherBands, featherDown, featherCells } from "../src/lib/feather.ts";

test("a feather starts clear, ends opaque and fills in between as its stops rise", () => {
  const cells = featherCells("right", [[0, 0], [8, 0.2], [22, 0.87], [32, 1]]);
  assert.equal(cells.length, 4);
  const filled = Array.from({ length: 32 }, (_, at) => cells.filter((row) => row[at]).length);
  assert.equal(filled[0], 0);
  assert.deepEqual(filled.slice(-2), [4, 4]);
  for (let band = 4; band < 32; band += 4) {
    const sum = (from: number) => filled.slice(from, from + 4).reduce((total, count) => total + count, 0);
    assert.ok(sum(band) >= sum(band - 4), `the band at ${band} holds fewer cells than the one before it`);
  }
});

test("a feather toward the left mirrors the fade", () => {
  const stops = [[0, 0], [12, 1]] as const;
  const column = (toward: "right" | "left", x: number) => featherCells(toward, stops).filter((row) => row[x]).length;
  assert.ok(column("right", 0) < column("right", 11));
  assert.ok(column("left", 0) > column("left", 11));
  assert.match(decodeURIComponent(feather("right", stops)), /viewBox="0 0 12 4".*M8 0h4v1h-4z/);
});

test("a feather toward the bottom is flat bands that only grow more opaque", () => {
  const stops = [[0, 0], [6, 0.13], [23, 0.73], [48, 1], [120, 1]] as const;
  const bands = featherBands(stops, 4, 8);
  assert.equal(bands.length, 30);
  assert.equal(bands[0], 0);
  assert.ok(bands.every((opacity, at) => at === 0 || opacity >= bands[at - 1]));
  assert.ok(bands.slice(12).every((opacity) => opacity === 1));
  const svg = decodeURIComponent(featherDown(stops));
  assert.match(svg, /viewBox="0 0 1 120"/);
  assert.doesNotMatch(svg, /<path/);
});
