import { test } from "node:test";
import assert from "node:assert/strict";
import { viewReducer } from "../../src/lib/view.ts";
import type { View, ViewAction } from "../../src/lib/view.ts";

const run = (actions: ReadonlyArray<ViewAction>, from: View | null = null) => actions.reduce(viewReducer, from);

test("until the viewport has a size, zoom, pan and fit do nothing", () => {
  for (const action of [{ type: "zoom", direction: 1 }, { type: "pan", delta: { x: 5, y: 5 } }, { type: "fit" }] as const) {
    assert.equal(run([action]), null, action.type);
  }
});

test("the first size fits the sprite in the middle", () => {
  assert.deepEqual(run([{ type: "resize", size: { width: 800, height: 600 } }]), {
    size: { width: 800, height: 600 },
    zoom: 8,
    pan: { x: 272, y: 172 },
  });
});

test("zoom keeps the point under the anchor, pan moves, and fit goes back", () => {
  const measured = run([{ type: "resize", size: { width: 800, height: 600 } }]);
  const zoomed = run([{ type: "zoom", direction: 1, anchor: { x: 272, y: 172 } }], measured);
  assert.deepEqual(zoomed, { size: { width: 800, height: 600 }, zoom: 12, pan: { x: 272, y: 172 } });
  const panned = run([{ type: "pan", delta: { x: -10, y: 4 } }], zoomed);
  assert.deepEqual(panned?.pan, { x: 262, y: 176 });
  assert.deepEqual(run([{ type: "fit" }], panned), measured);
});

test("a resize keeps a centered sprite centered, and the same size changes nothing", () => {
  const measured = run([{ type: "resize", size: { width: 800, height: 600 } }]);
  assert.equal(run([{ type: "resize", size: { width: 800, height: 600 } }], measured), measured);
  assert.deepEqual(run([{ type: "resize", size: { width: 1000, height: 600 } }], measured), {
    size: { width: 1000, height: 600 },
    zoom: 8,
    pan: { x: 372, y: 172 },
  });
});

test("zoom stops at the largest level", () => {
  let state = run([{ type: "resize", size: { width: 800, height: 600 } }]);
  for (let i = 0; i < 20; i++) { state = run([{ type: "zoom", direction: 1 }], state); }
  assert.equal(state?.zoom, 64);
  assert.equal(run([{ type: "zoom", direction: 1 }], state), state);
});
