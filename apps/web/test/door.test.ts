import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DOOR, doorAt, doorway, zoomFor } from "../src/lib/door.ts";

test("the door strip holds one frame for each step of the leaf: the 10x16 opening and a pixel of rim", () => {
  const png = readFileSync(new URL("../public/art/cottage_door.png", import.meta.url));
  assert.equal(png.readUInt32BE(16), 60);
  assert.equal(png.readUInt32BE(20), 18);
  assert.equal(DOOR.leaf.length, 5);
  assert.equal(DOOR.rows.length, DOOR.height);
});

test("the doorway is one outline that widens as the door swings in", () => {
  assert.deepEqual(doorway(0), []);
  assert.deepEqual(doorway(1), [[8, 1], [8, 16], [10, 16], [10, 2], [9, 2], [9, 1]]);
  assert.deepEqual(doorway(2), [[6, 0], [6, 16], [10, 16], [10, 2], [9, 2], [9, 1], [7, 1], [7, 0]]);
  assert.deepEqual(doorway(4), [[2, 0], [2, 16], [10, 16], [10, 2], [9, 2], [9, 1], [7, 1], [7, 0]]);
});

test("the zoom ends with the open doorway's body centred on the window and just covering it", () => {
  const door = { left: 700, top: 400, width: 40, height: 64 };
  const view = { left: 0, top: 130, width: 1420, height: 820 };
  const { origin, scale } = zoomFor(door, view);
  assert.equal(scale, 46.15);
  assert.deepEqual(origin.map((value) => Number(value.toFixed(4))), [724.3101, 433.6966]);

  const at = (x: number, y: number) => [origin[0] + scale * (x - origin[0]), origin[1] + scale * (y - origin[1])];
  const [left, top] = at(708, 408);
  const [right, bottom] = at(740, 464);
  assert.ok(left < view.left && right > view.left + view.width);
  assert.ok(top < view.top && bottom > view.top + view.height);
  assert.ok(Math.abs((left + right) / 2 - 710) < 1e-9);
  assert.ok(Math.abs((top + bottom) / 2 - 540) < 1e-9);
});

test("the board holds still for the first fifth of the pin, then the door opens a step at each threshold", () => {
  assert.deepEqual(doorAt(0, 46.15), { scale: 1, frame: 0, through: false });
  assert.deepEqual(doorAt(0.2, 46.15), { scale: 1, frame: 0, through: false });
  assert.deepEqual([0.43, 0.45, 0.5, 0.55, 0.6].map((progress) => doorAt(progress, 46.15).frame), [0, 1, 2, 3, 4]);
  assert.ok(Math.abs(doorAt(0.6, 16).scale - 4) < 1e-9);
  assert.deepEqual(doorAt(1, 46.15), { scale: 46.15, frame: 4, through: true });
});
