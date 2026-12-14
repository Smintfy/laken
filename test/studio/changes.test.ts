import { test } from "node:test";
import assert from "node:assert/strict";
import { Session } from "../../src/lib/engine/runtime/session.ts";
import { EMPTY_BASELINE, trackChanges } from "../../src/lib/studio/changes.ts";
import type { Baseline } from "../../src/lib/studio/changes.ts";

/** Builds each source in turn, carrying the baseline, and lists [name, changed, edited] per build. */
function flags(...sources: Array<string>): Array<Array<Array<string | boolean>>> {
  let baseline: Baseline = EMPTY_BASELINE;
  return sources.map((source) => {
    const tracked = trackChanges(baseline, new Session(source).build);
    baseline = tracked.baseline;
    return tracked.state.status === "loaded" ? tracked.state.assets.map((a) => [a.name, a.changed, a.edited]) : [["failed"]];
  });
}

const TWO = `use("pico8")\nsprite("a", "8")\nsprite("b", { w: 1, h: 1 }, stamp("a", 0, 0))`;

test("the first build changes everything and edits nothing", () => {
  assert.deepEqual(flags(TWO), [[["a", true, false], ["b", true, false]]]);
});

test("a rebuild flags what changed and what was edited", () => {
  // Only a's definition is touched; b changes because it stamps a.
  assert.deepEqual(flags(TWO, TWO, TWO.replace('sprite("a", "8")', 'sprite("a", "9")')), [
    [["a", true, false], ["b", true, false]],
    [["a", false, false], ["b", false, false]],
    [["a", true, true], ["b", true, false]],
  ]);
});

test("a file that does not load leaves the baseline as it was", () => {
  assert.deepEqual(flags(TWO, `sprite("a"`, TWO), [
    [["a", true, false], ["b", true, false]],
    [["failed"]],
    [["a", false, false], ["b", false, false]],
  ]);
  const before = trackChanges(EMPTY_BASELINE, new Session(TWO).build).baseline;
  assert.equal(trackChanges(before, new Session(`sprite("a"`).build).baseline, before);
});

test("an asset that fails always counts as changed, and once fixed it changes again", () => {
  const bad = `use("pico8")\nsprite("a", "z")`, good = `use("pico8")\nsprite("a", "8")`;
  assert.deepEqual(flags(good, bad, bad, good), [[["a", true, false]], [["a", true, true]], [["a", true, false]], [["a", true, true]]]);
});

test("a name that disappears is forgotten: when it comes back it is new again", () => {
  const one = `use("pico8")\nsprite("a", "8")`;
  assert.deepEqual(flags(TWO, one, TWO), [
    [["a", true, false], ["b", true, false]],
    [["a", false, false]],
    [["a", false, false], ["b", true, true]],
  ]);
});
