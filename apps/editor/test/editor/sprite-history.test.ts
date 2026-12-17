import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyPixels } from "../../src/lib/sprite.ts";
import { createDoc, spriteMachine } from "../../src/lib/sprite-history.ts";
import type { DocAction, DocState } from "../../src/lib/sprite-history.ts";

const RED = "#ff0000";
const BLANK = createDoc(emptyPixels());
const run = (actions: ReadonlyArray<DocAction>, from: DocState = BLANK) => actions.reduce(spriteMachine.reducer, from);
const stroke = (...points: Array<[number, number]>): Array<DocAction> => [
  { type: "strokeStart" },
  ...points.map((point): DocAction => ({ type: "paint", points: [point], color: RED })),
  { type: "strokeEnd" },
];
const counts = (state: DocState) => ({
  painted: state.pixels.filter((pixel) => pixel !== null).length,
  past: state.past.length,
  future: state.future.length,
});

test("a stroke is one undo step, however many paints it takes", () => {
  const drawn = run(stroke([0, 0], [1, 0], [2, 0]));
  assert.deepEqual(counts(drawn), { painted: 3, past: 1, future: 0 });
  const undone = run([{ type: "undo" }], drawn);
  assert.deepEqual(counts(undone), { painted: 0, past: 0, future: 1 });
  assert.deepEqual(counts(run([{ type: "redo" }], undone)), { painted: 3, past: 1, future: 0 });
});

test("paint outside a stroke changes nothing", () => {
  assert.equal(run([{ type: "paint", points: [[0, 0]], color: RED }]), BLANK);
  assert.equal(run([{ type: "strokeEnd" }]), BLANK);
});

test("undo, redo and clear wait until the stroke ends", () => {
  const drawn = run([...stroke([0, 0]), ...stroke([1, 1]), { type: "undo" }]);
  const midStroke = run([{ type: "strokeStart" }, { type: "paint", points: [[2, 2]], color: RED }], drawn);
  for (const type of ["undo", "redo", "clear", "strokeStart"] as const) {
    assert.equal(run([{ type }], midStroke), midStroke, type);
  }
  assert.deepEqual(counts(run([{ type: "strokeEnd" }], midStroke)), { painted: 2, past: 2, future: 0 });
});

test("a stroke that paints nothing new leaves no undo step", () => {
  const drawn = run(stroke([0, 0]));
  assert.deepEqual(counts(run(stroke([0, 0]), drawn)), { painted: 1, past: 1, future: 0 });
});

test("a second stroke start keeps the stroke's own starting point for undo", () => {
  const drawn = run([{ type: "strokeStart" }, { type: "paint", points: [[0, 0]], color: RED }, { type: "strokeStart" }, { type: "paint", points: [[1, 0]], color: RED }, { type: "strokeEnd" }]);
  assert.deepEqual(counts(run([{ type: "undo" }], drawn)), { painted: 0, past: 0, future: 1 });
});

test("clear is one undo step, and a blank sprite has nothing to clear", () => {
  assert.equal(run([{ type: "clear" }]), BLANK);
  const cleared = run([...stroke([0, 0], [5, 5]), { type: "clear" }]);
  assert.deepEqual(counts(cleared), { painted: 0, past: 2, future: 0 });
  assert.deepEqual(counts(run([{ type: "undo" }], cleared)), { painted: 2, past: 1, future: 1 });
});

test("undo with no past and redo with no future change nothing", () => {
  assert.equal(run([{ type: "undo" }]), BLANK);
  assert.equal(run([{ type: "redo" }]), BLANK);
});
