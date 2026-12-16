import { test } from "node:test";
import assert from "node:assert/strict";
import { Img } from "../../src/lib/engine/core/image.ts";
import { sheetLua } from "../../src/lib/engine/core/render.ts";
import { loadSource } from "../../src/lib/engine/runtime/load.ts";
import { buildOutputs } from "../../src/lib/engine/runtime/outputs.ts";
import type { OutputOptions, OutputResult } from "../../src/lib/engine/runtime/outputs.ts";
import { PAL } from "./helpers.ts";

const BLINK = `anim("blink", { fps: 4, w: 3, h: 1 }, rect(0, 0, 3, 1, "r"),
  frame(), frame(px(1, 0, "w")), frame({ hold: 2 }, px(1, 0, "g")))`;
const GAME = { folders: false, gif: false, preview: false };

const build = (body: string, opts: OutputOptions = GAME) => buildOutputs(loadSource(PAL + BLINK + "\n" + body, "t.js"), opts);
const textOf = (out: OutputResult, path: string) => new TextDecoder().decode(out.files.find((f) => f.path === path)?.bytes);

test("an anim's frames come as a Lua table too: tags count from 1, each frame has its duration", () => {
  assert.equal(textOf(build(""), "blink.lua"), [
    "-- Frames of blink.png. Tag numbers count from 1, into frames.",
    "return {",
    '\timage = "blink.png",',
    "\twidth = 9,",
    "\theight = 1,",
    "\tframes = {",
    '\t\t{ name = "blink_0", x = 0, y = 0, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "blink_1", x = 3, y = 0, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "blink_2", x = 6, y = 0, w = 3, h = 1, duration = 500 },',
    "\t},",
    "\ttags = {",
    '\t\t["blink"] = { from = 1, to = 3 },',
    "\t},",
    "}",
    "",
  ].join("\n"));
});

test("a sheet's Lua table gives a still entry no duration, and a sheet of stills no tags", () => {
  const out = build(`sprite("dot", "r")\nsheet("mixed", ["dot", "blink"])\nsheet("stills", ["dot"])`);
  assert.equal(textOf(out, "mixed.lua"), [
    "-- Frames of mixed.png. Tag numbers count from 1, into frames.",
    "return {",
    '\timage = "mixed.png",',
    "\twidth = 6,",
    "\theight = 2,",
    "\tframes = {",
    '\t\t{ name = "dot", x = 0, y = 0, w = 1, h = 1 },',
    '\t\t{ name = "blink_0", x = 1, y = 0, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "blink_1", x = 0, y = 1, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "blink_2", x = 3, y = 1, w = 3, h = 1, duration = 500 },',
    "\t},",
    "\ttags = {",
    '\t\t["blink"] = { from = 2, to = 4 },',
    "\t},",
    "}",
    "",
  ].join("\n"));
  assert.equal(textOf(out, "stills.lua").split("\n").slice(6).join("\n"), '\t\t{ name = "dot", x = 0, y = 0, w = 1, h = 1 },\n\t},\n\ttags = {},\n}\n');
});

test("Lua strings escape quotes, backslashes and control characters, never as JSON does", () => {
  const img = new Img(1, 1);
  const lua = sheetLua(String.raw`a"b\c.png`, img, [{ name: "q\"\\\n\r\u0001\u007f9é", img, x: 0, y: 0 }], [{ name: "t\u001b", from: 0, to: 0 }]);
  assert.equal(lua, [
    String.raw`-- Frames of a\"b\\c.png. Tag numbers count from 1, into frames.`,
    "return {",
    '\timage = "a\\"b\\\\c.png",',
    "\twidth = 1,",
    "\theight = 1,",
    "\tframes = {",
    '\t\t{ name = "q\\"\\\\\\n\\r\\001\\1279é", x = 0, y = 0, w = 1, h = 1 },',
    "\t},",
    "\ttags = {",
    '\t\t["t\\027"] = { from = 1, to = 1 },',
    "\t},",
    "}",
    "",
  ].join("\n"));
});

test("for a game, every file sits at the root but a layer, with no GIFs or previews", () => {
  const out = build([
    `sprite("dot", "r")`,
    `sprite("hero", { w: 2, h: 1, layers: true }, layer("body", px(0, 0, "r")), layer("hat", px(1, 0, "w")))`,
    `sheet("all", ["dot", "blink"])`,
  ].join("\n"));
  assert.deepEqual(out.files.map((f) => f.path).sort(), [
    "all.json", "all.lua", "all.png",
    "blink.json", "blink.lua", "blink.png",
    "dot.png",
    "hero.png", "hero/body.png", "hero/hat.png",
  ]);
  assert.deepEqual(out.lines, ["anim blink 3x1 (3 frames, 1000ms)", "sprite dot 1x1", "sprite hero 2x1", "sheet all 6x2 (4 frames)"]);
  assert.deepEqual(out.errors, []);
});

test("for a game, an asset or sheet that would write a file another already writes, even in another case, writes none and says so", () => {
  const out = build(`sprite("Blink", "r")\nsheet("dot", ["blink"])\nsprite("dot", "r")`);
  assert.deepEqual(out.files.map((f) => f.path), ["blink.png", "blink.json", "blink.lua", "dot.png"]);
  assert.deepEqual(out.lines, ["anim blink 3x1 (3 frames, 1000ms)", "sprite dot 1x1"]);
  assert.deepEqual(out.errors.map((e) => e.message), [
    "t.js:3:1: sprite 'Blink': Blink.png is already written by another asset or sheet (names that differ only in case clash too); rename one of them",
    "t.js:4:1: sheet 'dot': dot.png is already written by another asset or sheet (names that differ only in case clash too); rename one of them",
  ]);
});

/** Builds for a game with `rename`, only of `only`. */
const renamed = (body: string, only: Array<string>, rename: Record<string, string>) => build(body, { ...GAME, only, rename: new Map(Object.entries(rename)) });

test("an asset written under another name names every file after it: its normal map, its layers in its own folder, and the line says both names", () => {
  const out = renamed(`sprite("desk", "rr", normals(0, 0, "69"))\nsprite("hero", { w: 2, h: 1, layers: true }, layer("body", px(0, 0, "r")), layer("hat", px(1, 0, "w")))`, ["desk", "hero"], { desk: "office_desk", hero: "player" });
  assert.deepEqual([out.files.map((f) => f.path), out.lines, out.errors], [
    ["office_desk.png", "office_desk_n.png", "player.png", "player/body.png", "player/hat.png"],
    ["sprite desk as office_desk 2x1", "sprite hero as player 2x1"],
    [],
  ]);
});

test("an anim written under another name points its frame data at its strip, and names its tag and frames after it too", () => {
  const out = renamed("", ["blink"], { blink: "worker_blink" });
  assert.deepEqual([out.files.map((f) => f.path), out.lines], [["worker_blink.png", "worker_blink.json", "worker_blink.lua"], ["anim blink as worker_blink 3x1 (3 frames, 1000ms)"]]);
  assert.deepEqual(textOf(out, "worker_blink.lua").split("\n").slice(1, 13), [
    "return {",
    '\timage = "worker_blink.png",',
    "\twidth = 9,",
    "\theight = 1,",
    "\tframes = {",
    '\t\t{ name = "worker_blink_0", x = 0, y = 0, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "worker_blink_1", x = 3, y = 0, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "worker_blink_2", x = 6, y = 0, w = 3, h = 1, duration = 500 },',
    "\t},",
    "\ttags = {",
    '\t\t["worker_blink"] = { from = 1, to = 3 },',
    "\t},",
  ]);
  const json: { frames: object; meta: { image: string; frameTags: Array<{ name: string }> } } = JSON.parse(textOf(out, "worker_blink.json"));
  assert.deepEqual([Object.keys(json.frames), json.meta.image, json.meta.frameTags.map((t) => t.name)], [["worker_blink_0", "worker_blink_1", "worker_blink_2"], "worker_blink.png", ["worker_blink"]]);
});

test("a sheet written under another name renames only its files; its frames and tags keep its entries' names", () => {
  const out = renamed(`sprite("dot", "r")\nsheet("mixed", ["dot", "blink"])`, ["mixed"], { mixed: "tiles", dot: "unused" });
  assert.deepEqual([out.files.map((f) => f.path), out.lines], [["tiles.png", "tiles.json", "tiles.lua"], ["sheet mixed as tiles 6x2 (4 frames)"]]);
  assert.deepEqual(textOf(out, "tiles.lua").split("\n").slice(2, 12).filter((line) => line.includes("name") || line.includes("image")), [
    '\timage = "tiles.png",',
    '\t\t{ name = "dot", x = 0, y = 0, w = 1, h = 1 },',
    '\t\t{ name = "blink_0", x = 1, y = 0, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "blink_1", x = 0, y = 1, w = 3, h = 1, duration = 250 },',
    '\t\t{ name = "blink_2", x = 3, y = 1, w = 3, h = 1, duration = 500 },',
  ]);
  assert.equal(textOf(out, "tiles.lua").includes('["blink"] = { from = 2, to = 4 }'), true);
});
