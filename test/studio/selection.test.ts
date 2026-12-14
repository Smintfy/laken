import { test } from "node:test";
import assert from "node:assert/strict";
import type { AssetInfo, BuildState } from "../../src/lib/engine/runtime/protocol.ts";
import { pickSelection } from "../../src/lib/studio/selection.ts";

type Flags = Partial<Pick<AssetInfo, "kind" | "changed" | "edited">> & { error?: boolean; side?: number };
const build = (assets: Record<string, Flags>): BuildState => ({
  status: "loaded", ms: 0, logs: [], groups: [], sheets: [],
  assets: Object.entries(assets).map(([name, f]) => ({
    name, kind: f.kind ?? "sprite", part: name.startsWith("_"), changed: f.changed ?? false, edited: f.edited ?? false,
    result: f.error ? { ok: false, error: { message: "boom" } } : { ok: true, w: f.side ?? 1, h: f.side ?? 1, hash: "h", steps: 1, frames: 0, loopMs: 0 },
  })),
});

test("first build: keep a valid selection, else the first scene, else the biggest exported asset", () => {
  const state = build({ _part: {}, slime: {}, meadow: { kind: "scene" } });
  assert.deepEqual(pickSelection("slime", state, true), { selected: "slime", repainted: false });
  assert.deepEqual(pickSelection("gone", state, true), { selected: "meadow", repainted: false });
  assert.deepEqual(pickSelection(null, build({ _part: {}, slime: {} }), true), { selected: "slime", repainted: false });
  assert.deepEqual(pickSelection(null, build({ _big: { side: 99 }, fungus: { side: 8 }, cave: { kind: "anim", side: 64 }, bat: { side: 8 } }), true), { selected: "cave", repainted: false });
  assert.deepEqual(pickSelection(null, build({ _only_parts: {} }), true), { selected: "_only_parts", repainted: false });
  assert.deepEqual(pickSelection(null, build({}), true), { selected: null, repainted: false });
});

const edit = (assets: Record<string, Flags>, current = "slime") => pickSelection(current, build(assets), false);

test("later builds follow what was edited, errors first", () => {
  assert.deepEqual(edit({ slime: {}, cat: {} }), { selected: "slime", repainted: false });
  assert.deepEqual(edit({ slime: {}, cat: { changed: true, edited: true } }), { selected: "cat", repainted: true });
  // Both edited: stay on the one being looked at.
  assert.deepEqual(edit({ cat: { changed: true, edited: true }, slime: { changed: true, edited: true } }), { selected: "slime", repainted: true });
  assert.deepEqual(edit({ slime: { changed: true, edited: true }, cat: { changed: true, edited: true, error: true } }), { selected: "cat", repainted: false });
  // A part was edited and a scene changed because it stamps the part: show the exported one.
  assert.deepEqual(edit({ slime: {}, _eye: { changed: true, edited: true }, face: { changed: true } }, "slime"), { selected: "_eye", repainted: true });
  assert.deepEqual(edit({ slime: {}, _eye: { changed: true }, face: { changed: true } }, "slime"), { selected: "face", repainted: true });
});

const allEdited = (flags: Record<string, Flags>) => Object.fromEntries(Object.entries(flags).map(([n, f]) => [n, { ...f, changed: true, edited: true }]));

test("a whole new file lands on its main asset, not on whichever sprite comes first", () => {
  const cave = build(allEdited({ fungus: { kind: "anim", side: 8 }, bat: { side: 8 }, cave: { kind: "anim", side: 64 }, _stone: { side: 99 } }));
  assert.deepEqual(pickSelection(null, cave, false), { selected: "cave", repainted: true });
  const shop = build(allEdited({ sign: { side: 30 }, shop: { kind: "scene", side: 20 } }));
  assert.deepEqual(pickSelection("gone", shop, false), { selected: "shop", repainted: true });
});

test("a file that does not load keeps the selection for when it is fixed", () => {
  const failed: BuildState = { status: "failed", ms: 0, logs: [], error: { message: "x" } };
  assert.deepEqual(pickSelection("slime", failed, false), { selected: "slime", repainted: false });
});
