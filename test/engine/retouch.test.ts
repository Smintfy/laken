import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../../src/lib/engine/runtime/engine.ts";
import type { RetouchOp } from "../../src/lib/engine/runtime/protocol.ts";

const engine = new Engine();
const ART = [
  `use("pico8")`,
  `pal({ k: "#000000", s: "#ffccaa" })`,
  `sprite("box", "8888\\n8..8\\n8888")`,
  `sprite("half", { mx: true }, "k8\\nk.")`,
  `anim("blink", { w: 3, h: 2, fps: 4 }, frame(px(0, 0, "7")), frame(px(1, 0, "7")), frame(px(2, 0, "7")))`,
  `scene("room", { w: 4, h: 2, bg: "1" }, stamp("blink", 1, 0))`,
].join("\n");
const art = (...retouches: Array<string>) => [ART, ...retouches].join("\n");
/** The pixel rows of an asset's text dump, or of one of its frames, without rulers or headers. */
const rows = (source: string, name: string, frame?: number) => engine.ascii(source, name, frame).split("\n").flatMap((line) => /^ *\d+ (.*)$/.exec(line)?.slice(1) ?? []);
/** Why the file did not load, or why one of its assets did not build. */
const failure = (source: string, name: string) => {
  const build = engine.build(source);
  if (build.status === "failed") { return build.error.message; }
  const result = build.assets.find((a) => a.name === name)?.result;
  return result && !result.ok ? result.error.message : null;
};

test("retouch runs its ops on the finished image, after the asset's own mirror, and what stamps the asset sees the change", () => {
  assert.deepEqual(rows(art(`retouch("half", px(3, 1, "s"))`), "half"), ["k88k", "k..s"]);
  assert.deepEqual(rows(art(`retouch("box", px(1, 1, "c"))`, `retouch("box", px(2, 1, "_"), px(0, 0, "."))`), "box"), ["8888", "8c.8", "8888"]);
  assert.deepEqual(rows(art(`retouch("blink", recolor({ 7: "c" }))`), "room", 0), ["1c11", "1111"]);
});

test("move leaves its region clear and lands the opaque pixels, copy keeps the region, and flip mirrors it in place", () => {
  assert.deepEqual(rows(art(`retouch("box", move([0, 0, 2, 2], 2, 1))`), "box"), ["..88", "..88", "8888"]);
  assert.deepEqual(rows(art(`retouch("box", copy([0, 0, 1, 3], 2, 0))`), "box"), ["8888", "8.88", "8888"]);
  assert.deepEqual(rows(art(`retouch("box", px(0, 1, "c"), flip([0, 0, 4, 3], "x"))`), "box"), ["8888", "8..c", "8888"]);
  assert.deepEqual(rows(art(`retouch("box", px(0, 0, "c"), flip([0, 0, 4, 3], "y"))`), "box"), ["8888", "8..8", "c888"]);
});

test("retouch with frames changes only those frames of an anim, and of a scene that places one, as look numbers them", () => {
  const source = art(`retouch("blink", { frames: [1] }, px(0, 1, "c"))`, `retouch("room", { frames: [2] }, px(0, 0, "8"))`);
  assert.deepEqual([0, 1, 2].map((f) => rows(source, "blink", f)), [["7..", "..."], [".7.", "c.."], ["..7", "..."]]);
  assert.deepEqual([0, 1, 2].map((f) => rows(source, "room", f)), [["1711", "1111"], ["1171", "1c11"], ["8117", "1111"]]);
});

test("a scene that places a retouched scene shows the retouch on the frames it was made for, even at a finer time step", () => {
  const source = [
    `use("pico8")`,
    `anim("a", { w: 2, h: 1, fps: 8 }, frame(px(0, 0, "7")), frame(px(1, 0, "7")))`,
    `scene("s", { w: 2, h: 1 }, stamp("a", 0, 0))`,
    `retouch("s", { frames: [1] }, px(0, 0, "8"))`,
    `anim("b", { w: 1, h: 1, fps: 10 }, frame(px(0, 0, "7")), frame(px(0, 0, "8")))`,
    `scene("p", { w: 3, h: 1 }, stamp("s", 0, 0), stamp("b", 2, 0))`,
  ].join("\n");
  assert.deepEqual([0, 1].map((f) => rows(source, "s", f)), [["7."], ["87"]]);
  // p steps every 25ms: s shows its frame 0 until 125ms, its frame 1 from then on.
  assert.deepEqual([3, 4, 5, 6].map((f) => rows(source, "p", f)[0].slice(0, 2)), ["7.", "7.", "87", "87"]);
});

test("retouch names an asset the file defines, frames it has, ops and a region of [x, y, w, h], or says where it went wrong", () => {
  assert.equal(failure(art(`retouch("boxx", px(0, 0, "c"))`), "box"), "art.js:7:1: retouch: no asset is named 'boxx' (did you mean 'box'?)");
  assert.equal(failure(art(`retouch("box", { frames: [1] }, px(0, 0, "c"))`), "box"), "art.js:7:1: sprite 'box': retouch 'box': frames is for animated assets, and 'box' has one picture");
  assert.equal(failure(art(`retouch("blink", { frames: [3] }, px(0, 0, "c"))`), "blink"), "art.js:7:1: anim 'blink': retouch 'blink': frame 3 is past its last frame, 2");
  assert.equal(failure(art(`retouch("box", layer("x", px(0, 0, "c")))`), "box"), "art.js:7:1: retouch 'box': layers and frame() go in the asset itself; retouch takes ops, run on its finished image");
  assert.equal(failure(art(`retouch("box", move([0, 0, 2], 1, 1))`), "box"), "art.js:7:16: sprite 'box' > retouch > move: the region must be [x, y, w, h] in whole pixels, with w and h at least 1");
});

test("an asset's definition lists the lines of the retouch statements that change it", () => {
  const source = art(`retouch("box", px(0, 0, "c"))`, `retouch("box",\n  px(1, 0, "c"),\n)`);
  assert.deepEqual(engine.definitions(source).filter((d) => d.name === "box").map((d) => [d.lines, d.retouched]), [[[3, 3], [[7, 7], [8, 10]]]]);
});

const retouched = (ops: Array<RetouchOp>, source = ART) => {
  const result = engine.retouch(source, ops);
  return "source" in result ? result.source.slice(source.length) : result;
};

test("pixel edits become retouch() calls at the end of the file, one per run of edits on the same asset and frames, an op a line when long", () => {
  assert.equal(retouched([
    { op: "px", asset: "box", pixels: [[1, 1, "c"], [2, 1, "#ff0000"]] },
    { op: "move", asset: "box", region: [0, 0, 2, 2], by: [1, 0] },
    { op: "flip", asset: "blink", frames: [0, 2], region: [0, 0, 3, 2], axis: "x" },
    { op: "copy", asset: "box", region: [0, 0, 1, 3], to: [3, 0] },
    { op: "recolor", from: "8", to: "k", assets: ["box", "half"], region: [0, 0, 2, 2] },
  ]), [
    "",
    "",
    `retouch("box", px(1, 1, "c"), px(2, 1, "#ff0000"), move([0, 0, 2, 2], 1, 0))`,
    `retouch("blink", { frames: [0, 2] }, flip([0, 0, 3, 2], "x"))`,
    `retouch("box", copy([0, 0, 1, 3], 3, 0), recolor({ "8": "k" }, [0, 0, 2, 2]))`,
    `retouch("half", recolor({ "8": "k" }, [0, 0, 2, 2]))`,
    "",
  ].join("\n"));
  const many = retouched([{ op: "px", asset: "box", pixels: [[0, 0, "c"], [1, 0, "c"], [2, 0, "c"], [3, 0, "c"], [0, 1, "c"], [3, 1, "c"], [0, 2, "c"]] }]);
  assert.equal(many, `\n\nretouch("box",\n${["0, 0", "1, 0", "2, 0", "3, 0", "0, 1", "3, 1", "0, 2"].map((at) => `  px(${at}, "c"),\n`).join("")})\n`);
  assert.deepEqual(rows(ART + many, "box"), ["cccc", "c..c", "c888"]);
});

test("a recolor that names no assets changes the pal() entries that set the key, or the color, and refuses what it cannot change", () => {
  const source = `pal({ k: "#000000", s: "#FFCCAA" })\nsprite("a", "ks")\npal({ k: 0 })\nsprite("b", "k")`;
  assert.deepEqual(engine.retouch(source, [{ op: "recolor", from: "k", to: "#112233" }]), { source: source.replace(`k: "#000000"`, `k: "#112233"`).replace("k: 0", `k: "#112233"`) });
  assert.deepEqual(engine.retouch(source, [{ op: "recolor", from: "#ffccaa", to: "#aabbcc" }]), { source: source.replace(`"#FFCCAA"`, `"#aabbcc"`) });
  const computed = `const k = "s"\npal({ k: "#000000", [k]: "#FFCCAA" })\nsprite("a", "ks")`;
  assert.deepEqual(engine.retouch(computed, [{ op: "recolor", from: "k", to: "#112233" }]), { source: computed.replace(`k: "#000000"`, `k: "#112233"`) });
  assert.deepEqual(retouched([{ op: "recolor", from: "8", to: "#112233" }]), { problem: `op 1 (recolor): no pal() entry of the art file sets "8". Name the assets to recolor instead.` });
  assert.deepEqual(retouched([{ op: "recolor", from: "k", to: "s" }]), { problem: `op 1 (recolor): a recolor without assets changes the pal() entry, so give to as "#rrggbb".` });
  assert.deepEqual(retouched([{ op: "recolor", from: "k", to: "#123456", frames: [0] }]), {
    problem: "op 1 (recolor): a recolor without assets changes the pal() entry, which has no frames or region. Name the assets to recolor only some of their pixels.",
  });
});

test("pixel edits name an asset the file has and colors its palette knows, in a file that loads", () => {
  assert.deepEqual(retouched([{ op: "px", asset: "bxo", pixels: [[0, 0, "c"]] }]), { problem: `op 1 (px): the art file has no asset "bxo" (did you mean 'box'?).` });
  assert.deepEqual(retouched([{ op: "move", asset: "box", region: [0, 0, 1, 1], by: [1, 0] }, { op: "px", asset: "box", pixels: [[0, 0, "z"]] }]), {
    problem: "op 2 (px), on box: unknown color key 'z' (have: 0123456789abcdefks).",
  });
  assert.deepEqual(engine.retouch("sprite(", [{ op: "px", asset: "box", pixels: [[0, 0, "c"]] }]), { problem: "art.js does not load, so its assets cannot be edited: art.js:1:8: Unexpected end of input" });
});
