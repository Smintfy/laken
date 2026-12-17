import { test } from "node:test";
import assert from "node:assert/strict";
import { hexOf, paletteKeys, rgbaBytes } from "../../src/lib/studio/pixels.ts";

test("pixel helpers", () => {
  assert.deepEqual([...rgbaBytes({ w: 2, h: 1, data: Uint32Array.of(0xff_00_4d_ff, 0x11_22_33_80) })], [255, 0, 77, 255, 17, 34, 51, 128]);
  assert.deepEqual([hexOf(0xff_00_4d_ff), hexOf(0x11_22_33_80)], ["#ff004d", "#11223380"]);
  const keys = paletteKeys({ "8": "#ff004d", r: "#ff004d", "0": "#000000" });
  assert.deepEqual([keys.size, keys.get(0xff_00_4d_ff), keys.get(0x00_00_00_ff)], [2, "r", "0"]);
});
