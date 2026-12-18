import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { UNDERGROUND, townAt } from "../src/lib/town.ts";

test("the exported layers and sprite strips fit the town's camera and animation timing", () => {
  for (const [name, width, height, count, ms] of [
    ["market_street_day", 768, 120, 1, 0],
    ["market_street_lit", 768, 120, 1, 0],
    ["town_horizon", 512, 120, 1, 0],
    ["town_horizon_morning", 512, 120, 1, 0],
    ["under_soil", 768, 480, 1, 0],
    ["hero_a", 24, 32, 1, 0],
    ["hero_a_day", 24, 32, 1, 0],
    ["hero_walk_left", 24, 32, 8, 75],
    ["hero_walk_right", 24, 32, 8, 75],
    ["hero_walk_left_day", 24, 32, 8, 75],
    ["hero_walk_right_day", 24, 32, 8, 75],
    ["moth_fly", 24, 20, 4, 90],
  ] as const) {
    const art = new URL("../public/art/", import.meta.url);
    const png = readFileSync(new URL(`${name}.png`, art));
    assert.equal(png.readUInt32BE(16), width * count, name);
    assert.equal(png.readUInt32BE(20), height, name);
    if (count === 1) { continue; }
    const sheet = JSON.parse(readFileSync(new URL(`${name}.json`, art), "utf8"));
    const frames = Object.values<{ duration: number }>(sheet.frames);
    assert.deepEqual(frames.map((frame) => frame.duration), Array(count).fill(ms), name);
  }
});

test("the dungeon's frames are stacked down one street-wide strip, each shown for 140 ms", () => {
  const art = new URL("../public/art/", import.meta.url);
  const png = readFileSync(new URL("under_dungeon.png", art));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [768, 8 * 320]);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [UNDERGROUND.width, UNDERGROUND.frames * UNDERGROUND.dungeon]);
  const soil = readFileSync(new URL("under_soil.png", art));
  assert.deepEqual([soil.readUInt32BE(16), soil.readUInt32BE(20)], [UNDERGROUND.width, UNDERGROUND.soil]);
  const sheet = JSON.parse(readFileSync(new URL("under_dungeon.json", art), "utf8"));
  const frames = Object.values<{ duration: number; frame: { x: number; y: number } }>(sheet.frames);
  assert.deepEqual(frames.map(({ duration, frame }) => [duration, frame.x, frame.y]), [0, 1, 2, 3, 4, 5, 6, 7].map((at) => [140, 0, at * 320]));
});

test("the street and horizon always cover the viewport as the lamplighter turns back", () => {
  for (const width of [160, 195, 356, 384]) {
    for (let t = 0; t < 49_800; t += 25) {
      const { street, horizon, walker } = townAt(t, width);
      assert.ok(Math.abs(street) + width / 2 <= 768 / 2);
      assert.ok(Math.abs(horizon) + width / 2 <= 512 / 2);
      assert.ok(Math.abs(walker) + 14 < width * 0.4);
    }
    assert.deepEqual(townAt(49_800, width), townAt(0, width));
  }
});

test("the camera eases to rest while each walking pose still covers two street pixels", () => {
  for (const turn of [12_000, 36_900]) {
    const at = (ms: number) => townAt(turn + ms, 384);
    const distance = (ms: number) => at(ms).walker - at(ms).street;
    for (let t = -600; t < 0; t += 75) {
      assert.equal(Math.abs(distance(t + 75) - distance(t)), 2);
      assert.equal(at(t).frame, (t + 600) / 75);
    }
    assert.ok(Math.abs(at(-75).street - at(0).street) < 0.01);
    assert.equal(at(0).facing, "front");
    assert.equal(at(0).street, at(900).street);
    assert.equal(distance(0), distance(900));
    assert.notEqual(at(-75).facing, at(900).facing);
  }
});
