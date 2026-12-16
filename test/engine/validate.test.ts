import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKS } from "../../src/lib/engine/core/validate.ts";
import type { Check } from "../../src/lib/engine/core/validate.ts";
import { Engine } from "../../src/lib/engine/runtime/engine.ts";
import type { ValidateAgainst } from "../../src/lib/engine/runtime/protocol.ts";

/** A walker on a ground shadow, its frames given so a fault can be planted in one. */
const walker = (name: string, frames: string, opts = "w: 10, h: 12") => `anim("${name}", { ${opts} }, grid(1, 11, GROUND), ${frames})`;
const ART = (...anims: Array<string>) => [
  `pal({ k: "#000000", s: "#ffccaa", b: "#3355aa", z: "#88bb99" })`,
  `const HEAD = "..kkkk..\\n.kssssk.\\n.kssssk.\\n..kkkk.."`,
  `const BODY = ".kbbbbk.\\n.kbbbbk.\\n.kbbbbk.\\n..kbbk.."`,
  `const TOGETHER = "..k..k..\\n..k..k..\\n..k..k.."`,
  `const APART = ".k....k.\\n.k....k.\\n.k....k."`,
  `const GROUND = "zzzzzzzz"`,
  `const pose = (legs, headX = 0, legsY = 8) => frame(grid(1 + headX, 0, HEAD), grid(1, 4, BODY), grid(1, legsY, legs))`,
  ...anims,
].join("\n");
const STEPS = "pose(TOGETHER), pose(APART), pose(TOGETHER), pose(APART)";

const engine = new Engine();
const check = (source: string, names: Array<string>, checks: Array<Check> = [...CHECKS], against?: ValidateAgainst) =>
  engine.validate(names.map((name) => ({ source, name })), checks, against);

test("a clean walk on its ground shadow has no findings, in any direction", () => {
  const source = ART(walker("walk_ne", STEPS), walker("walk_sw", STEPS));
  assert.deepEqual(check(source, ["walk_ne", "walk_sw"]), { findings: [], errors: [] });
});

test("baseline finds a frame whose feet leave the ground row, with the shadow left out, and directions on different rows", () => {
  const lifted = ART(walker("walk_ne", "pose(TOGETHER), pose(APART), pose(TOGETHER), pose(APART, 0, 7)"));
  assert.deepEqual(check(lifted, ["walk_ne"]).findings, [{
    check: "baseline", parts: [0], frames: [3], at: { frame: 3, x: 2, y: 9 },
    message: "The figure stands on row 10 in 3 frames, but its lowest pixel is on row 9 in frame 3.",
  }]);
  const apart = ART(walker("walk_ne", STEPS), `anim("walk_sw", { w: 10, h: 13 }, grid(1, 12, GROUND), ${STEPS.replaceAll("pose(", "frame(").replaceAll("TOGETHER)", "grid(1, 1, HEAD), grid(1, 5, BODY), grid(1, 9, TOGETHER))").replaceAll("APART)", "grid(1, 1, HEAD), grid(1, 5, BODY), grid(1, 9, APART))")})`);
  assert.deepEqual(check(apart, ["walk_ne", "walk_sw"], ["baseline"]).findings, [{
    check: "baseline", parts: [0, 1], message: "The walk directions stand on different rows: row 10 (walk_ne); row 11 (walk_sw).",
  }]);
});

test("jump finds the head moving apart from the body, and size finds directions of one asset drawn at different sizes", () => {
  const nodding = ART(walker("walk_ne", "pose(TOGETHER), pose(APART, 2), pose(TOGETHER), pose(APART)"));
  assert.deepEqual(check(nodding, ["walk_ne"], ["jump"]).findings.map((f) => [f.frames, f.box, f.message]), [
    [[0, 1], [2, 0, 6, 3], "From frame 0 to 1, the top 3 rows of the figure move 2 right while the 3 rows under them move not at all."],
    [[1, 2], [4, 0, 6, 3], "From frame 1 to 2, the top 3 rows of the figure move 2 left while the 3 rows under them move not at all."],
  ]);
  const sizes = ART(walker("walk_ne", STEPS), walker("walk_sw", STEPS, "w: 11, h: 12"), walker("run_ne", STEPS));
  assert.deepEqual(check(sizes, ["walk_ne", "walk_sw", "run_ne"], ["size"]).findings, [{
    check: "size", parts: [0, 1], message: "The walk directions are not one size: 10x12 (walk_ne); 11x12 (walk_sw).",
  }]);
});

test("loop finds a last frame that repeats the first and a jump back to it, but leaves frames that hold a pose alone", () => {
  const twice = ART(walker("walk_ne", "pose(TOGETHER), pose(APART), pose(APART), pose(TOGETHER)"));
  assert.deepEqual(check(twice, ["walk_ne"], ["loop"]).findings, [{
    check: "loop", parts: [0], frames: [3, 0], message: "The last frame is the same as frame 0, so the loop shows that pose twice in a row.",
  }]);
  const slide = `anim("slide", { w: 12, h: 3, frames: 8, fps: 10 }, (c) => { for (let i = 0; i < 9; i++) { c.px(c.frame + (i % 3), Math.floor(i / 3), "8") } })`;
  assert.deepEqual(check(slide, ["slide"], ["loop"]).findings, [{
    check: "loop", parts: [0], frames: [7, 0], box: [0, 0, 10, 3],
    message: "From the last frame back to frame 0, 18 pixels change, more than twice the most between any other two frames (6).",
  }]);
});

test("palette finds colors outside the file's palettes or the colors given, and partly transparent pixels, each with a pixel that has it", () => {
  const stray = ART(`anim("walk_ne", { w: 10, h: 12 }, grid(1, 11, GROUND), px(0, 0, "#123456"), px(9, 0, "#ff000080"), ${STEPS})`);
  assert.deepEqual(check(stray, ["walk_ne"], ["palette"]).findings, [
    { check: "palette", parts: [0], at: { frame: 0, x: 0, y: 0 }, message: "#123456 (4 pixels over 4 frames) is not in the file's palettes." },
    { check: "palette", parts: [0], at: { frame: 0, x: 9, y: 0 }, message: "4 pixels are partly transparent over 4 frames." },
  ]);
  const clean = ART(walker("walk_ne", STEPS));
  assert.deepEqual(check(clean, ["walk_ne"], ["palette"], { colors: ["#000000", "#ffccaa", "#3355aa"], what: "the style's colors" }).findings, [
    { check: "palette", parts: [0], at: { frame: 0, x: 1, y: 11 }, message: "#88bb99 (32 pixels over 4 frames) is not in the style's colors." },
  ]);
  assert.deepEqual(check(clean, ["walk_ne"], ["palette"], { source: stray, what: "that file's palettes" }).findings, []);
});

test("validate says which assets it could not check, and keeps each finding's parts in the call's order", () => {
  const source = ART(walker("walk_ne", STEPS), walker("walk_sw", STEPS, "w: 11, h: 12"));
  assert.deepEqual(check(source, ["nope", "walk_ne", "walk_sw"], ["size"]), {
    findings: [{ check: "size", parts: [1, 2], message: "The walk directions are not one size: 10x12 (walk_ne); 11x12 (walk_sw)." }],
    errors: [{ part: 0, error: "unknown asset 'nope'" }],
  });
});
