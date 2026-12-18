import { test } from "node:test";
import assert from "node:assert/strict";
import { pack, toHex } from "../src/core/color.ts";
import { Img } from "../src/core/image.ts";
import { changes } from "../src/core/render.ts";
import { Engine } from "../src/runtime/engine.ts";
import type { ViewOptions } from "../src/runtime/protocol.ts";

const ART = [
  `use("pico8")`,
  `pal({ k: "#000000", r: "#ff0000" })`,
  `sprite("dot", { w: 4, h: 3 }, px(1, 1, "k"), px(2, 1, "r"), px(2, 2, "r"))`,
  `sprite("glass", { w: 2, h: 1 }, px(0, 0, "#ff000080"))`,
  `anim("blink", { w: 3, h: 3, fps: 10 }, px(1, 2, "k"), frame(), frame({ ms: 300 }, px(1, 0, "r")), frame(), frame(px(0, 0, "r"), px(2, 0, "r")))`,
  `anim("spin", { w: 8, h: 8, frames: 40, fps: 20 }, (c) => c.px(c.frame % 8, Math.floor(c.frame / 8), "k"))`,
  `scene("room", { w: 4, h: 3, bg: "1" }, stamp("blink", 0, 0))`,
].join("\n");

const engine = new Engine();
const view = (names: Array<string>, options: Partial<ViewOptions> = {}) =>
  engine.view(names.map((name) => ({ source: ART, name, label: "" })), { layout: "strip", rulers: true, onion: false, ...options });
const size = (png: Uint8Array) => { const v = new DataView(png.buffer, png.byteOffset); return [v.getUint32(16), v.getUint32(20)]; };

test("stats counts a still asset's colors by key, bounds its opaque pixels, and counts transparent and partly transparent pixels", () => {
  assert.deepEqual(engine.stats(ART, "dot"), {
    name: "dot", kind: "sprite", size: [4, 3], layers: [], bbox: [1, 1, 2, 2], transparent: 9, semi: 0,
    palette: [{ color: "#ff0000", key: "r", count: 2 }, { color: "#000000", key: "k", count: 1 }],
  });
  assert.deepEqual([engine.stats(ART, "glass").semi, engine.stats(ART, "glass").palette], [1, [{ color: "#ff000080", count: 1 }]]);
});

test("stats lists an anim's durations as runs and each frame with what changed from the frame before it", () => {
  const { anim, bbox, palette } = engine.stats(ART, "blink");
  assert.deepEqual(bbox, [0, 0, 3, 3]);
  assert.deepEqual(palette.map((p) => [p.key, p.count]), [["k", 4], ["r", 3]]);
  assert.deepEqual(anim, {
    frames: 4, loopMs: 600, durations: [[100, 1], [300, 1], [100, 2]],
    each: [
      { frame: 0, ms: 100, bbox: [1, 2, 1, 1], changed: 2, changedBox: [0, 0, 3, 1] },
      { frame: 1, ms: 300, bbox: [1, 0, 1, 3], changed: 1, changedBox: [1, 0, 1, 1] },
      { frame: 2, ms: 100, bbox: [1, 2, 1, 1], changed: 1, changedBox: [1, 0, 1, 1] },
      { frame: 3, ms: 100, bbox: [0, 0, 3, 3], changed: 2, changedBox: [0, 0, 3, 1] },
    ],
  });
  assert.deepEqual(engine.stats(ART, "blink", [3]).anim?.each.map((f) => f.frame), [3]);
  assert.equal(engine.stats(ART, "blink", [3]).anim?.picked, "asked");
  assert.throws(() => engine.stats(ART, "blink", [4]), /'blink' has frames 0 to 3, not 4/);
});

test("view shows each asset as its own image, an anim's frames labelled, and says which frames it shows", () => {
  const { images, notes } = view(["dot", "blink", "nope"]);
  assert.deepEqual(notes, ["Could not show 'nope': unknown asset 'nope'"]);
  assert.deepEqual(images.map((i) => i.caption), [
    "dot: 4x3; shown at 16x, rulers in art pixels",
    "blink: 3x3, 4 frames over 600ms; every frame; shown at 16x, rulers in art pixels",
  ]);
});

test("view of a long anim shows the frames that differ most, and of an animated scene its frames", () => {
  const spin = view(["spin"]).images[0];
  assert.equal(spin.caption, "spin: 8x8, 40 frames over 2000ms; frames 0, 5, 10, 15, 20, 25, 30, 35 of 40, the ones that differ most; shown at 16x, rulers in art pixels");
  assert.equal(view(["room"]).images[0].caption, "room: 4x3, 6 frames over 600ms; every frame; shown at 16x, rulers in art pixels");
  assert.equal(view(["spin"], { frames: [1, 39] }).images[0].caption, "spin: 8x8, 40 frames over 2000ms; frames 1, 39; shown at 16x, rulers in art pixels");
  assert.deepEqual(view(["dot"], { frames: [2] }).notes, ["Could not show 'dot': 'dot' is not animated, so it has no frame 2"]);
});

test("a grid wraps an anim's frames into rows, larger than a strip of them, and a sheet puts every asset in one image", () => {
  const frames = Array.from({ length: 16 }, (_, i) => i);
  const strip = view(["spin"], { frames }).images[0];
  const grid = view(["spin"], { frames, layout: "grid" }).images[0];
  assert.ok(grid.scale > strip.scale, `${grid.scale} > ${strip.scale}`);
  const [w, h] = size(grid.png);
  assert.ok(Math.abs(w - h) < w / 2, `${w}x${h} is near square`);
  const sheet = view(["dot", "blink"], { layout: "sheet" });
  assert.equal(sheet.images.length, 1);
  assert.equal(sheet.images[0].caption, "A sheet of 2 assets, a row each, shown at 16x, rulers in art pixels:\ndot: 4x3\nblink: 3x3, 4 frames over 600ms; every frame");
});

test("view zooms into a region, can leave the rulers out, and an onion skin changes only pixels the frame leaves transparent", () => {
  const zoom = view(["spin"], { frames: [0], region: [0, 0, 2, 2] }).images[0];
  assert.equal(zoom.scale, 32);
  assert.ok(size(view(["dot"], { rulers: false }).images[0].png)[0] < size(view(["dot"]).images[0].png)[0]);
  const plain = view(["blink"], { frames: [2] }).images[0].png;
  const skinned = view(["blink"], { frames: [2], onion: true }).images[0].png;
  assert.notDeepEqual(skinned, plain);
  assert.deepEqual(view(["dot"], { onion: true }).images[0].png, view(["dot"]).images[0].png);
});

const EDITED = ART
  .replace(`pal({ k: "#000000", r: "#ff0000" })`, `pal({ k: "#000000", r: "#ff0000", g: "#00ff00" })`)
  .replace(`px(1, 1, "k"), px(2, 1, "r")`, `px(1, 1, "r"), px(2, 1, "r"), px(0, 0, "g")`)
  .replace(`frame(px(0, 0, "r"), px(2, 0, "r"))`, `frame(px(0, 0, "r"))`);
const side = (source: string, name: string, label: string, frame?: number) => ({ source, name, label, ...(frame === undefined ? null : { frame }) });

test("compare counts the pixels that differ, boxes them, lists colors gained and lost, and shows A, B and the change", () => {
  const { pairs, image, notes } = engine.compare([{ a: side(ART, "dot", "A"), b: side(EDITED, "dot", "B") }]);
  assert.deepEqual(pairs, [{
    a: { size: [4, 3] }, b: { size: [4, 3] }, changed: 2, bbox: [0, 0, 2, 2],
    added: [{ color: "#00ff00", key: "g", count: 1 }], removed: [{ color: "#000000", key: "k", count: 1 }], shown: {},
  }]);
  assert.deepEqual(notes, []);
  assert.equal(image?.caption, "A, then B, then B again faded with every pixel that differs from A in magenta; shown at 16x, rulers in art pixels");
  const same = engine.compare([{ a: side(ART, "dot", "A"), b: side(ART, "dot", "B") }]);
  assert.deepEqual([same.pairs[0], same.image], [{ a: { size: [4, 3] }, b: { size: [4, 3] }, changed: 0, bbox: null, added: [], removed: [] }, null]);
});

test("compare takes two frames of one anim, or two anims frame by frame, and shows the frame that differs most", () => {
  assert.deepEqual(engine.compare([{ a: side(ART, "blink", "A", 1), b: side(ART, "blink", "B", 3) }]).pairs, [{
    a: { size: [3, 3] }, b: { size: [3, 3] }, changed: 3, bbox: [0, 0, 3, 1], added: [], removed: [], shown: {},
  }]);
  assert.deepEqual(engine.compare([{ a: side(ART, "blink", "A"), b: side(EDITED, "blink", "B") }]).pairs, [{
    a: { size: [3, 3], frames: 4 }, b: { size: [3, 3], frames: 4 }, changed: 1, bbox: [2, 0, 1, 1],
    each: [{ frame: 3, changed: 1, bbox: [2, 0, 1, 1] }], added: [], removed: [], shown: { frame: 3 },
  }]);
});

test("compare lays images of different sizes over each other, a still against every frame, and says which pairs it could not compare", () => {
  const { pairs } = engine.compare([
    { a: side(ART, "dot", "A"), b: side(ART, "blink", "B") },
    { a: side(ART, "dot", "A"), b: side(ART, "nope", "B") },
    { a: side(ART, "dot", "A", 2), b: side(ART, "dot", "B") },
  ]);
  const [mixed, ...failed] = pairs;
  assert.ok(!("error" in mixed));
  assert.deepEqual([mixed.a, mixed.b, mixed.each?.map((e) => e.frame)], [{ size: [4, 3] }, { size: [3, 3], frames: 4 }, [0, 1, 2, 3]]);
  assert.deepEqual(failed, [{ error: "unknown asset 'nope'" }, { error: "'dot' is not animated, so it has no frame 2" }]);
});

const dots = (region: [number, number, number, number]) => engine.compare([{ a: side(ART, "dot", "A"), b: side(EDITED, "dot", "B") }], region);

test("compare of a region counts only the pixels inside it, boxed in the asset's own pixels, and zooms in on it", () => {
  const corner = dots([1, 0, 3, 2]);
  assert.deepEqual(corner.pairs.map((p) => ("error" in p ? p : [p.changed, p.bbox])), [[1, [1, 1, 1, 1]]]);
  assert.equal(corner.image?.scale, 32);
  assert.deepEqual([dots([2, 1, 2, 2]).pairs.map((p) => ("error" in p ? p : p.changed)), dots([2, 1, 2, 2]).image], [[0], null]);
});

test("the change tile marks each pixel that differs in magenta, fades the rest of B, and covers both sizes", () => {
  const a = new Img(2, 1), b = new Img(3, 1);
  a.set(0, 0, pack(0, 0, 0));
  b.set(0, 0, pack(0, 0, 0));
  b.set(1, 0, pack(0, 0, 0));
  b.set(2, 0, pack(0, 0, 0));
  const tile = changes(a, b);
  assert.deepEqual([tile.w, tile.h], [3, 1]);
  assert.deepEqual([0, 1, 2].map((x) => toHex(tile.get(x, 0))), ["#b2b2b2", "#ff00ff", "#ff00ff"]);
});

test("stats keeps frequency and RGBA tie order across a histogram resize and the 48-color cutoff", () => {
  const source = `sprite("many", { w: 515, h: 1 }, c => {
    for (let i = 0; i < 512; i++) c.plot(i, 0, ((512 - i) << 8) | 128)
    c.plot(512, 0, (512 << 8) | 128)
    c.plot(513, 0, (256 << 8) | 128)
  })`;
  const { palette, morePalette, transparent, semi } = engine.stats(source, "many");
  assert.deepEqual([morePalette, transparent, semi], [464, 1, 514]);
  assert.deepEqual(palette.slice(0, 2), [{ color: "#00010080", count: 2 }, { color: "#00020080", count: 2 }]);
  assert.deepEqual(palette.slice(2).map((c) => c.color), Array.from({ length: 46 }, (_, i) => toHex(pack(0, 0, i + 1, 128))));
});
