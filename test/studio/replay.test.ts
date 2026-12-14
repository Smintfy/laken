import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLES } from "../../src/lib/engine/examples.ts";
import { Session } from "../../src/lib/engine/runtime/session.ts";
import { Replay, hexOf, paletteKeys, rgbaBytes } from "../../src/lib/studio/replay.ts";

test("replay rebuilds each step from the recorded changes", () => {
  const s = new Session(`use("pico8")\nsprite("a", { w: 2, h: 1, outline: "0" }, px(0, 0, "8"), px(1, 0, "7"))`);
  const replay = new Replay(s.asset("a", true)!);
  const red = 0xff_00_4d_ff, white = 0xff_f1_e8_ff, black = 0x00_00_00_ff;
  assert.equal(replay.length, 3);
  assert.deepEqual([...replay.at(0).data], [red, 0]);
  assert.deepEqual([...replay.at(1).data], [red, white]);
  // The outline step grows the canvas by a pixel on every side.
  assert.deepEqual([replay.at(2).w, replay.at(2).h], [4, 3]);
  assert.deepEqual([...replay.at(2).data], [0, black, black, 0, black, red, white, black, 0, black, black, 0]);
  assert.deepEqual([...replay.at(99).data], [...replay.at(2).data]);
  assert.deepEqual([...replay.at(-5).data], [red, 0]);
});

test("scrubbing in any order gives the same image as playing forward, and ends on the built image", () => {
  const s = new Session(EXAMPLES.find((e) => e.name === "cave")!.source);
  const payload = s.asset("cave", true)!;
  const forward = new Replay(payload), scrub = new Replay(payload);
  const last = forward.length - 1;
  assert.ok(last > 64, `expected a long build, got ${last} steps`);
  const sequential = Array.from({ length: forward.length }, (_, i) => forward.at(i).data);
  for (const n of [last, 70, 3, 33, 64, 65, 0, last - 1]) {
    assert.deepEqual(scrub.at(n).data, sequential[n], `step ${n}`);
  }
  assert.deepEqual(forward.at(last).data, payload.image);
});

test("an asset without recorded steps shows its built image", () => {
  const s = new Session(`use("pico8")\nsprite("a", "8")`);
  const replay = new Replay(s.asset("a", false)!);
  assert.equal(replay.length, 0);
  assert.deepEqual([...replay.at(0).data], [0xff_00_4d_ff]);
});

test("pixel helpers", () => {
  assert.deepEqual([...rgbaBytes({ w: 2, h: 1, data: Uint32Array.of(0xff_00_4d_ff, 0x11_22_33_80) })], [255, 0, 77, 255, 17, 34, 51, 128]);
  assert.deepEqual([hexOf(0xff_00_4d_ff), hexOf(0x11_22_33_80)], ["#ff004d", "#11223380"]);
  const keys = paletteKeys({ "8": "#ff004d", r: "#ff004d", "0": "#000000" });
  assert.deepEqual([keys.size, keys.get(0xff_00_4d_ff), keys.get(0x00_00_00_ff)], [2, "r", "0"]);
});
