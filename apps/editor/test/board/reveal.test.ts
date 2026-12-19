import { test } from "node:test";
import assert from "node:assert/strict";
import { revealViewport } from "../../src/components/board/reveal.ts";

const screen = { width: 1000, clear: 600, above: 0 };
const home = { x: 0, y: 0, zoom: 1 };
const art = (x: number, y: number) => ({ kind: "art" as const, position: { x, y } });

test("nodes already on screen leave the view where it is", () => {
  assert.equal(revealViewport(home, [art(100, 100)], screen), null);
  assert.equal(revealViewport(home, [], screen), null);
});

test("a node partly off screen is moved in just past the edge it crossed, and no further", () => {
  assert.deepEqual(revealViewport(home, [art(100, 500)], screen), { x: 0, y: -196, zoom: 1 });
  assert.deepEqual(revealViewport(home, [art(-500, 100)], screen), { x: 532, y: 0, zoom: 1 });
});

test("a copy made below a node near the bottom comes into sight with the original still on screen", () => {
  const next = revealViewport({ x: 0, y: 200, zoom: 1 }, [art(0, 296)], screen);
  assert.deepEqual(next, { x: 0, y: 8, zoom: 1 });
});

test("nodes that do not fit zoom out about the middle of the screen, only as far as it takes", () => {
  const column = [art(0, 0), art(0, 296), art(0, 592)];
  assert.deepEqual(revealViewport(home, column, { width: 1000, clear: 460, above: 0 }), { x: 250, y: 16, zoom: 0.5 });
});

test("nodes come down far enough to keep the toolbar over them on screen", () => {
  assert.deepEqual(revealViewport(home, [art(100, 10)], { width: 1000, clear: 600, above: 40 }), { x: 0, y: 62, zoom: 1 });
  const column = [art(0, 0), art(0, 296), art(0, 592)];
  assert.deepEqual(revealViewport(home, column, { width: 1000, clear: 500, above: 40 }), { x: 250, y: 56, zoom: 0.5 });
});

test("a short sound card is revealed by its own height", () => {
  const sound = { kind: "sound" as const, position: { x: 100, y: 450 } };
  assert.equal(revealViewport(home, [sound], screen), null);
  assert.deepEqual(revealViewport(home, [{ ...sound, position: { x: 100, y: 500 } }], screen), { x: 0, y: -52, zoom: 1 });
});
