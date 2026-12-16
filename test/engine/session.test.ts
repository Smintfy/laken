import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import { Session } from "../../src/lib/engine/runtime/session.ts";
import type { EngineAsset, EngineBuild } from "../../src/lib/engine/runtime/protocol.ts";

const TWO_PIXELS = `use("pico8")\nsprite("a", { w: 2, h: 1 }, px(0, 0, "8"), px(1, 0, "7"))`;

function assets(state: EngineBuild): Array<EngineAsset> {
  assert.equal(state.status, "loaded", state.status === "failed" ? state.error.message : "");
  return state.status === "loaded" ? state.assets : [];
}

function pngSize(png: Uint8Array): [number, number] {
  const view = new DataView(png.buffer, png.byteOffset);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  return [view.getUint32(16), view.getUint32(20)];
}

test("build: one entry per asset with its size and painting steps", () => {
  const s = new Session(TWO_PIXELS);
  const [a] = assets(s.build);
  assert.deepEqual({ ...a, print: "", result: { ...a.result, hash: "" } }, {
    name: "a", kind: "sprite", part: false, loc: "art.js:2:1", print: "",
    result: { ok: true, w: 2, h: 1, hash: "", steps: 2, frames: 0, loopMs: 0 },
  });
  const payload = s.asset("a", true)!;
  assert.deepEqual(payload.steps.map((f) => f.label), ['px(0, 0, "8")', 'px(1, 0, "7")']);
  assert.equal(payload.steps[1].loc, "art.js:2:44");
  assert.deepEqual([...payload.image], [0xff_00_4d_ff, 0xff_f1_e8_ff]);
  assert.equal(payload.palette["8"], "#ff004d");
  assert.deepEqual(s.asset("a", false)!.steps, []);
  assert.equal(s.asset("nope", true), null);
});

const prints = (src: string) => assets(new Session(src).build).map((a) => a.print);

test("an asset's print follows its own definition, not where it sits or what it uses", () => {
  const two = `use("pico8")\nsprite("a", "8")\nsprite("b", { w: 1, h: 1 }, stamp("a", 0, 0))`;
  const [a, b] = prints(two);
  assert.notEqual(a, b);
  assert.deepEqual(prints("// moved down a line\n" + two), [a, b]);
  const [a2, b2] = prints(two.replace('sprite("a", "8")', 'sprite("a", "9")'));
  assert.notEqual(a2, a);
  assert.equal(b2, b);
});

test("a file that does not load is a failed state with the position", () => {
  const s = new Session(`use("pico8")\nsprite("a", "8"\nsprite("b", "8")`);
  const state = s.build;
  assert.equal(state.status, "failed");
  assert.equal(state.status === "failed" && state.error.loc, "art.js:3:1");
  assert.equal(s.asset("a", true), null);
  assert.throws(() => s.ascii("a"), /art\.js has not built successfully yet/);
});

test("one broken asset does not stop the others", () => {
  const [good, bad] = assets(new Session(`use("pico8")\nsprite("good", "8")\nsprite("bad", "z")`).build);
  assert.equal(good.result.ok, true);
  assert.equal(bad.result.ok === false && bad.result.error.message.startsWith("art.js:3:1: sprite 'bad' > grid #1: unknown color key 'z'"), true, JSON.stringify(bad.result));
});

test("art files run in strict mode, may shadow DSL names, and cannot reach the network", () => {
  assert.equal(assets(new Session(`const rect = 3\nsprite("a", { w: rect, h: 1 }, px(0, 0, "8"))`).build)[0].result.ok, true);

  const leak = new Session(`use("pico8")\ncount = 1`).build;
  assert.deepEqual(leak.status === "failed" && leak.error, { message: "art.js:2:7: count is not defined", loc: "art.js:2:7" });

  const [net] = assets(new Session(`sprite("a", { w: 1, h: 1 }, () => fetch("/secret"))`).build);
  assert.equal(net.result.ok === false && net.result.error.message, "art.js:1:35: sprite 'a' > function: fetch is not a function");
});

test("console output from the art file is captured, at load and at build time", () => {
  const state = new Session(`console.log("loading", { n: 1 })\nsprite("a", { w: 1, h: 1 }, () => console.warn("building"))`).build;
  assert.deepEqual(state.logs, ['loading {"n":1}', "building"]);
});

test("anims report their frames; payload carries one loop", () => {
  const s = new Session(`anim("blink", { fps: 4, w: 2, h: 1 }, frame(px(0, 0, "8")), frame({ hold: 2 }, px(1, 0, "7")))`);
  const [blink] = assets(s.build);
  assert.deepEqual(blink.result.ok && [blink.result.frames, blink.result.loopMs], [2, 750]);
  assert.deepEqual(s.asset("blink", true)!.anim.map((f) => [f.ms, [...f.image]]), [[250, [0xff_00_4d_ff, 0]], [500, [0, 0xff_f1_e8_ff]]]);
  // The image-only payload, used for thumbnails, leaves the frames out.
  assert.deepEqual([s.asset("blink", false)!.anim, [...s.asset("blink", false)!.image]], [[], [0xff_00_4d_ff, 0]]);
  assert.equal(s.ascii("blink"), "frame 0 (250ms)\n    01\n  0 8.\n\nframe 1 (500ms)\n    01\n  0 .7");
});

test("sheets and groups are listed; a sheet that matches nothing is an error on that sheet", () => {
  const state = new Session(`sprite("a", "8")\ngroup("g", ["a"])\nsheet("all", ["a"])\nsheet("none", ["zz*"])`).build;
  assert.equal(state.status, "loaded");
  if (state.status !== "loaded") { return; }
  assert.deepEqual(state.groups, [{ name: "g", members: ["a"] }]);
  assert.deepEqual(state.sheets[0], { name: "all", loc: "art.js:3:1", result: { ok: true, w: 1, h: 1, frames: 1 } });
  assert.equal(state.sheets[1].result.ok === false && state.sheets[1].result.error.message, "art.js:4:1: sheet 'none': sheet is empty (no entries matched)");
});

test("ascii, preview and exports read the build", () => {
  const s = new Session(TWO_PIXELS + `\nanim("spin", { w: 1, h: 1, frames: 2 }, (c) => c.px(0, 0, c.frame ? "8" : "7"))\nsprite("_part", "7")`);
  assert.equal(s.ascii("a"), "    01\n  0 87");
  assert.throws(() => s.ascii("b"), /unknown asset 'b' \(did you mean 'a'\?\)/);

  const p = s.preview("a");
  assert.deepEqual([p.w, p.h, p.scale, p.frames, p.totalFrames], [2, 1, 16, 1, 1]);
  assert.deepEqual(pngSize(p.png), [32, 16]);
  // Rulers add a margin on the left for the widest y number ("0" plus 2 on each side) and on top for a line of digits.
  assert.deepEqual(pngSize(s.preview("a", { rulers: true }).png), [10 + 32, 14 + 16]);
  // An anim's preview lays its frames side by side with a 1px gap.
  assert.deepEqual([s.preview("spin").frames, ...pngSize(s.preview("spin").png)], [2, 48, 16]);

  const png = s.exportAsset("a", "png", 4);
  assert.deepEqual([png.filename, png.mime, ...pngSize(png.bytes)], ["a@4x.png", "image/png", 8, 4]);
  assert.equal(s.exportAsset("a", "png", 1).filename, "a.png");
  assert.equal(new TextDecoder().decode(s.exportAsset("spin", "gif", 2).bytes.subarray(0, 6)), "GIF89a");
  assert.throws(() => s.exportAsset("a", "gif", 1), /'a' is not animated, so it has no GIF/);

  const all = s.exportAll();
  assert.equal(all.file.filename, "art.zip");
  assert.deepEqual(Object.keys(unzipSync(all.file.bytes)).sort(), ["anims/spin.gif", "anims/spin.json", "anims/spin.lua", "anims/spin.png", "sprites/a.png"]);
  assert.deepEqual(all.lines, ["sprite a 2x1", "anim spin 1x1 (2 frames, 250ms)"]);

  const game = s.exportFiles();
  assert.deepEqual([game.files.map((f) => f.path), game.lines, game.errors], [["a.png", "spin.png", "spin.json", "spin.lua"], ["sprite a 2x1", "anim spin 1x1 (2 frames, 250ms)"], []]);
  const only = s.exportFiles(["spin", "nope"]);
  assert.deepEqual([only.files.map((f) => f.path), only.errors], [["spin.png", "spin.json", "spin.lua"], [{ message: "unknown asset or sheet 'nope'", loc: undefined }]]);
  assert.deepEqual(all.errors, []);
});

const buildError = (src: string) => {
  const state = new Session(src).build;
  return state.status === "failed" ? state.error.message : "loaded";
};

test("syntax errors never mention the wrapper the source is compiled in", () => {
  assert.equal(buildError(`sprite("a", "8"\n`), "art.js:2:1: missing ) after argument list");
  assert.equal(buildError(`sprite(`), "art.js:1:8: Unexpected end of input");
  assert.equal(buildError(`if (true) {`), "art.js:1:12: Unexpected end of input");
  assert.equal(buildError(`}`), "art.js:1:1: Unexpected token '}'");
  assert.equal(buildError(`sprite("a", "8"))`), "art.js:1:17: Unexpected token ')'");
});

test("previews stay a size a vision model accepts, however many frames or pixels the asset has", () => {
  const s = new Session([
    `use("pico8")`,
    `anim("wide", { w: 320, h: 180, frames: 32 }, (c) => c.px(c.frame, 0, "8"))`,
    `anim("tiny", { w: 4, h: 4, frames: 12 }, (c) => c.px(c.frame % 4, 0, "8"))`,
    `sprite("_dot", "8")`,
    `scene("lively", { w: 100, h: 50 }, stamp("tiny", 0, 0))`,
    `scene("huge", { w: 2001, h: 10 })`,
  ].join("\n"));
  // 32 frames of 320px would be a 10,271px strip. Four fit in 1568px: frames 0, 8, 16, 24.
  const wide = s.preview("wide");
  assert.deepEqual([wide.frames, wide.totalFrames, wide.scale, ...pngSize(wide.png)], [4, 32, 1, 1283, 180]);
  const tiny = s.preview("tiny");
  assert.deepEqual([tiny.frames, tiny.totalFrames, tiny.scale, ...pngSize(tiny.png)], [8, 12, 16, 624, 64]);
  // A scene that stamps an anim is animated too, so it shows as a strip of frames like an anim.
  const lively = s.preview("lively");
  assert.deepEqual([lively.frames, lively.totalFrames, ...pngSize(lively.png)], [8, 12, 807, 50]);
  assert.throws(() => s.preview("huge"), /'huge' is 2001x10, too large to show as one image \(the limit is 2000 pixels a side\)/);
});

test("ascii can print one frame or a region with the image's real coordinates", () => {
  const s = new Session(`use("pico8")\nsprite("a", { w: 12, h: 3 }, px(11, 2, "8"), px(10, 1, "7"))\nanim("b", { w: 2, h: 1, frames: 2 }, (c) => c.px(c.frame, 0, "8"))`);
  assert.equal(s.ascii("a", undefined, [9, 1, 3, 2]), "region x 9..11, y 1..2\n     1 \n    901\n  1 .7.\n  2 ..8");
  assert.equal(s.ascii("b", 1), "frame 1 (125ms)\n    01\n  0 .8");
  assert.throws(() => s.ascii("b", 2), /'b' has frames 0 to 1, not 2/);
  assert.throws(() => s.ascii("nope", 1), /unknown asset 'nope'/);
  // Row numbers from 1000 on are a character wider; the pixels must not shift with them.
  const tall = new Session(`use("pico8")\nsprite("tall", { w: 12, h: 1003 }, px(11, 999, "8"), px(11, 1001, "7"))`);
  assert.equal(tall.ascii("tall", undefined, [9, 999, 3, 3]), "region x 9..11, y 999..1001\n     1 \n    901\n999 ..8\n1000 ...\n1001 ..7");
});

test("a preview can zoom into a region, even of an asset too large to show whole, or show one frame of an anim", () => {
  const s = new Session([
    `use("pico8")`,
    `sprite("a", { w: 12, h: 3 }, px(11, 2, "8"), px(10, 1, "7"))`,
    `anim("b", { w: 2, h: 1, frames: 2 }, (c) => c.px(c.frame, 0, "8"))`,
    `scene("huge", { w: 2001, h: 10 })`,
  ].join("\n"));
  // The region is clipped to the asset, then zoomed past the 16x a whole asset stops at.
  const zoom = s.preview("a", { region: [9, 1, 5, 2] });
  assert.deepEqual([zoom.region, zoom.scale, ...pngSize(zoom.png)], [[9, 1, 3, 2], 32, 96, 64]);
  assert.deepEqual(pngSize(s.preview("a", { region: [9, 1, 3, 2], rulers: true }).png), [10 + 96, 14 + 64]);
  assert.throws(() => s.preview("a", { region: [20, 0, 2, 2] }), /region \[20, 0, 2, 2\] is outside the 12x3 image/);
  const corner = s.preview("huge", { region: [1990, 0, 11, 10] });
  assert.deepEqual([corner.region, corner.scale, ...pngSize(corner.png)], [[1990, 0, 11, 10], 32, 352, 320]);
  assert.throws(() => s.preview("huge", { region: [0, 0, 2001, 1] }), /the region of 'huge' is 2001x1, too large/);
  // An anim's region is cut from every frame of its strip.
  const strip = s.preview("b", { region: [1, 0, 1, 1] });
  assert.deepEqual([strip.frames, ...pngSize(strip.png)], [2, 96, 32]);
  const one = s.preview("b", { frame: 1 });
  assert.deepEqual([one.frame, one.frames, one.totalFrames, ...pngSize(one.png)], [1, 1, 2, 32, 16]);
  assert.throws(() => s.preview("b", { frame: 2 }), /'b' has frames 0 to 1, not 2/);
  assert.throws(() => s.preview("a", { frame: 1 }), /'a' is not animated, so it has no frame 1/);
});

test("an error the file throws while running keeps its line, even when it is a SyntaxError", () => {
  const state = new Session(`use("pico8")\nconst data = JSON.parse("{bad")`).build;
  assert.equal(state.status, "failed");
  assert.equal(state.status === "failed" && state.error.loc, "art.js:2:19");
  assert.match(state.status === "failed" ? state.error.message : "", /^art\.js:2:19: .*JSON/);
});

test("a scene that places an anim animates: its preview is a strip of frames, and ascii prints any frame of it", () => {
  const s = new Session(`use("pico8")\nanim("blink", { fps: 10 }, "8", frame(), frame(px(0, 0, "7")), frame())\nscene("room", { w: 2, h: 1, bg: "1" }, stamp("blink", 1, 0))`);
  const room = s.preview("room");
  assert.deepEqual([room.frames, room.totalFrames], [3, 3]);
  assert.equal(s.ascii("room", 1), "frame 1 (100ms)\n    01\n  0 17");
  assert.equal(s.ascii("room").split("\n\n").length, 3);
});
