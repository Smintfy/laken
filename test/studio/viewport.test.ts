import { test } from "node:test";
import assert from "node:assert/strict";
import { cellAt, geometry, resolveView, viewReducer } from "../../src/components/studio/viewport.ts";
import type { Stage, View } from "../../src/components/studio/viewport.ts";

const art = { width: 320, height: 180 };
const stageAt = (dpr: number, covered = 0): Stage => ({ width: 1280, height: 800, dpr, covered });
const at = (zoom: number | "fit", pan = { x: 0, y: 0 }): View => (zoom === "fit" ? { mode: "fit", target: "a" } : { mode: "zoomed", target: "a", zoom, pan });

test("at any pixel ratio the image is drawn on whole device pixels", () => {
  for (const dpr of [1, 1.25, 1.5, 2, 2.2, 3]) {
    for (const zoom of ["fit", 1, 3, 8] as const) {
      const geo = geometry(at(zoom, { x: 7.3, y: -2.6 }), stageAt(dpr), art);
      for (const css of [geo.zoom, geo.origin.x, geo.origin.y]) {
        assert.ok(Math.abs(css * dpr - Math.round(css * dpr)) < 1e-9, `dpr ${dpr} zoom ${zoom}: ${css} css px is ${css * dpr} device px`);
      }
    }
  }
});

test("the pixel under the pointer is the pixel drawn there, out to the far edge", () => {
  // At 1.5x a level of 3 is drawn as 5 device pixels per art pixel: 3.33 CSS px, not 3.
  const geo = geometry(at(3), stageAt(1.5), art);
  assert.deepEqual([geo.level, geo.zoom], [3, 5 / 1.5]);
  for (const [x, y] of [[0, 0], [160, 90], [319, 179]]) {
    const middle = { x: geo.origin.x + (x + 0.5) * geo.zoom, y: geo.origin.y + (y + 0.5) * geo.zoom };
    assert.deepEqual(cellAt(geo, art, middle), { x, y });
  }
  assert.equal(cellAt(geo, art, { x: geo.origin.x + 320 * geo.zoom + 1, y: geo.origin.y }), null);
});

test("fit keeps the image inside the room left by the label and the transport", () => {
  for (const dpr of [1, 1.25, 1.5, 2]) {
    const stage = stageAt(dpr);
    const geo = geometry(at("fit"), stage, art);
    assert.ok(geo.zoom * art.width <= stage.width - 96 || geo.level === 1, `dpr ${dpr}: ${geo.zoom * art.width}px wide`);
    assert.ok(geo.zoom * art.height <= stage.height - 200 || geo.level === 1, `dpr ${dpr}: ${geo.zoom * art.height}px tall`);
  }
  assert.deepEqual(geometry(at("fit"), stageAt(2), art).level, 3);
});

test("fit keeps the image clear of the controls floating over the bottom of the stage", () => {
  const geo = geometry(at("fit"), stageAt(1, 300), art);
  assert.deepEqual([geo.level, geo.origin.y + art.height * geo.zoom <= 800 - 300], [2, true]);
});

test("controls taller than the stage leave the fitted image below the islands", () => {
  const geo = geometry(at("fit"), stageAt(1, 2000), art);
  assert.deepEqual([geo.level, geo.origin.y >= 96], [1, true]);
});

test("a zoomed image stays put when the floating controls change height", () => {
  const view = at(4, { x: 12, y: -30 });
  assert.deepEqual(geometry(view, stageAt(1.5, 300), art), geometry(view, stageAt(1.5, 120), art));
});

test("panning or zooming from fit starts where the fitted image is, with controls floating over the stage", () => {
  const stage = stageAt(1, 300);
  const fitted = geometry(at("fit"), stage, art);
  const panned = viewReducer(at("fit"), { type: "pan", target: "a", delta: { x: 12, y: -5 }, stage, art });
  assert.deepEqual(geometry(panned, stage, art).origin, { x: fitted.origin.x + 12, y: fitted.origin.y - 5 });
  const anchor = { x: fitted.origin.x + 100.5 * fitted.zoom, y: fitted.origin.y + 40.5 * fitted.zoom };
  const zoomed = viewReducer(at("fit"), { type: "zoom", target: "a", direction: 1, anchor, stage, art });
  assert.deepEqual(cellAt(geometry(zoomed, stage, art), art, anchor), { x: 100, y: 40 });
});

test("zooming keeps the art pixel under the pointer in place", () => {
  const stage = stageAt(1.5);
  const before = geometry(at(2), stage, art);
  const anchor = { x: before.origin.x + 100.5 * before.zoom, y: before.origin.y + 40.5 * before.zoom };
  const view = viewReducer(at(2), { type: "zoom", target: "a", direction: 1, anchor, stage, art });
  const after = geometry(view, stage, art);
  assert.equal(after.level, 3);
  assert.deepEqual(cellAt(after, art, anchor), { x: 100, y: 40 });
});

test("a pan from fit keeps the fitted level and moves the image", () => {
  const stage = stageAt(1);
  const fitted = geometry(at("fit"), stage, art);
  const view = viewReducer(at("fit"), { type: "pan", target: "a", delta: { x: 12, y: -5 }, stage, art });
  const after = geometry(view, stage, art);
  assert.equal(after.level, fitted.level);
  assert.deepEqual(after.origin, { x: fitted.origin.x + 12, y: fitted.origin.y - 5 });
});

test("another asset shows fitted, and fit lets go of the zoom and the pan", () => {
  const stage = stageAt(1);
  const fitted = geometry(at("fit"), stage, art);
  const zoomed = viewReducer(at(8, { x: 30, y: 30 }), { type: "pan", target: "a", delta: { x: 1, y: 1 }, stage, art });
  assert.deepEqual(geometry(resolveView(zoomed, "b"), stage, art), fitted);
  assert.deepEqual(geometry(viewReducer(zoomed, { type: "fit", target: "a" }), stage, art), fitted);
  const other = viewReducer(zoomed, { type: "pan", target: "b", delta: { x: 3, y: 0 }, stage, art });
  assert.deepEqual(geometry(other, stage, art).origin, { x: fitted.origin.x + 3, y: fitted.origin.y });
});

test("zoom past the largest level returns the view it was given", () => {
  const stage = stageAt(1);
  const largest = at(64);
  assert.equal(viewReducer(largest, { type: "zoom", target: "a", direction: 1, stage, art }), largest);
});
