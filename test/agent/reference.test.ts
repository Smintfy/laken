import { test } from "node:test";
import assert from "node:assert/strict";
import { referenceSize } from "../../src/lib/agent/reference.ts";

test("small images are enlarged by a whole factor with hard edges, large ones shrunk to fit, the rest kept", () => {
  assert.deepEqual(referenceSize(32, 16), { w: 768, h: 384, scale: 24, smooth: false });
  assert.deepEqual(referenceSize(200, 120), { w: 600, h: 360, scale: 3, smooth: false });
  assert.deepEqual(referenceSize(256, 256), { w: 768, h: 768, scale: 3, smooth: false });
  assert.deepEqual(referenceSize(1, 1), { w: 768, h: 768, scale: 768, smooth: false });
  assert.deepEqual(referenceSize(640, 480), { w: 640, h: 480, scale: 1, smooth: false });
  assert.deepEqual(referenceSize(1024, 300), { w: 1024, h: 300, scale: 1, smooth: false });
  assert.deepEqual(referenceSize(4000, 3000), { w: 1024, h: 768, scale: 0.256, smooth: true });
  assert.deepEqual(referenceSize(300, 3000), { w: 102, h: 1024, scale: 1024 / 3000, smooth: true });
});

test("a smaller edge, for a JPEG that must shrink to fit, keeps pixel art on a whole factor", () => {
  assert.deepEqual(referenceSize(200, 120, 512), { w: 400, h: 240, scale: 2, smooth: false });
  assert.deepEqual(referenceSize(32, 16, 512), { w: 512, h: 256, scale: 16, smooth: false });
  assert.deepEqual(referenceSize(640, 480, 512), { w: 512, h: 384, scale: 0.8, smooth: true });
});
