import { test } from "node:test";
import assert from "node:assert/strict";
import { createToolRunner } from "../../src/lib/agent/execute.ts";
import type { PxlClientApi } from "../../src/lib/pxl/runtime/client.ts";
import { Session } from "../../src/lib/pxl/runtime/session.ts";
import { type StoredStudio, StudioStore } from "../../src/lib/studio/store.ts";

const STARTER = { title: "Untitled", source: `use("pico8")\nsprite("slime", "8")\nsprite("cat", "9")` };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An engine in this process. `delays` maps a source to how long its build takes. */
function setup(stored: StoredStudio | null = null, delays: Record<string, number> = {}) {
  const session = new Session();
  const saved: StoredStudio[] = [];
  const builds: string[] = [];
  const client: PxlClientApi = {
    build: async (source) => { builds.push(source); await pause(delays[source] ?? 1); return session.build(source); },
    asset: async (...a) => session.asset(...a),
    ascii: async (...a) => session.ascii(...a),
    preview: async (...a) => session.preview(...a),
    exportAsset: async (...a) => session.exportAsset(...a),
    exportAll: async () => session.exportAll(),
  };
  const store = new StudioStore(client, { load: () => stored, save: (doc) => saved.push(doc) }, STARTER);
  return { store, saved, builds };
}

const settled = async (store: StudioStore) => { while (store.getSnapshot().building) await pause(5); return store.getSnapshot(); };

test("opens the stored document, or the starter, and builds it", async () => {
  const fresh = await settled(setup().store);
  assert.deepEqual([fresh.title, fresh.version, fresh.selected, fresh.replay, fresh.build?.status], ["Untitled", 1, "slime", 0, "loaded"]);
  const stored = await settled(setup({ title: "Mine", source: `sprite("a", "8")` }).store);
  assert.deepEqual([stored.title, stored.source, stored.selected], ["Mine", `sprite("a", "8")`, "a"]);
});

test("typing shows at once, builds once after a pause, and is saved", async () => {
  const { store, saved, builds } = setup();
  await settled(store);
  store.edit(STARTER.source + "\n// a");
  store.edit(STARTER.source + "\n// ab");
  assert.equal(store.getSnapshot().source, STARTER.source + "\n// ab");
  assert.equal(store.getSnapshot().building, true);
  const after = await settled(store);
  assert.deepEqual(builds, [STARTER.source, STARTER.source + "\n// ab"]);
  assert.equal(after.version, 2);
  assert.deepEqual(saved.at(-1), { title: "Untitled", source: STARTER.source + "\n// ab" });
});

test("Claude's edits build immediately, move the canvas to the edited asset and cue a replay; typing does not", async () => {
  const { store } = setup();
  await settled(store);
  const state = await store.host.applySource(STARTER.source.replace('"cat", "9"', '"cat", "a"'));
  assert.equal(state.status, "loaded");
  assert.deepEqual([store.getSnapshot().selected, store.getSnapshot().replay, store.getSnapshot().version], ["cat", 1, 2]);

  store.edit(store.getSnapshot().source.replace('"slime", "8"', '"slime", "7"'));
  const typed = await settled(store);
  assert.deepEqual([typed.selected, typed.replay], ["slime", 1]);
});

test("artChanged tracks whether the file is as Claude last saw it", async () => {
  const { store } = setup();
  await settled(store);
  assert.equal(store.artChanged, true);
  store.host.markSeen(STARTER.source);
  assert.equal(store.artChanged, false);
  store.edit(STARTER.source + "\n");
  assert.equal(store.artChanged, true);

  // Claude writes, and the user types before the build is back: Claude saw only its own text.
  const written = `sprite("a", "8")`;
  const building = store.host.applySource(written);
  store.edit(written + "\n// mine");
  await building;
  store.host.markSeen(written);
  assert.equal(store.artChanged, true);

  store.host.markSeen(store.getSnapshot().source);
  assert.equal(store.artChanged, false);
  store.forgetSeen();
  assert.equal(store.artChanged, true, "a new conversation has seen nothing");
});

test("a slow build that finishes after a newer one does not replace it", async () => {
  const slow = `sprite("slow", "8")`, fast = `sprite("fast", "8")`;
  const { store } = setup(null, { [slow]: 60 });
  await settled(store);
  const first = store.host.applySource(slow);
  const second = store.host.applySource(fast);
  assert.equal((await second).status, "loaded");
  await first;
  const snap = store.getSnapshot();
  assert.deepEqual([snap.source, snap.selected, snap.building], [fast, "fast", false]);
});

test("asset payloads are fetched once per build", async () => {
  const { store } = setup();
  await settled(store);
  const a = store.asset("slime", true);
  assert.equal(store.asset("slime", true), a);
  assert.deepEqual([...(await a)!.image], [0xff004dff]);
  await store.host.applySource(STARTER.source.replace('"slime", "8"', '"slime", "7"'));
  assert.deepEqual([...(await store.asset("slime", true))!.image], [0xfff1e8ff]);
});

test("open replaces the document and its title", async () => {
  const { store, saved } = setup();
  await settled(store);
  await store.open({ title: "cave", source: `scene("cave", { w: 2, h: 1 })` });
  assert.deepEqual([store.getSnapshot().title, store.getSnapshot().selected], ["cave", "cave"]);
  assert.deepEqual(saved.at(-1), { title: "cave", source: `scene("cave", { w: 2, h: 1 })` });
});

test("Claude's tools work through the store exactly as through the engine: every argument arrives", async () => {
  const { store } = setup({ title: "t", source: `use("pico8")\nanim("blink", { w: 12, h: 2, frames: 2 }, (c) => c.px(10 + c.frame, 1, "8"))` });
  await settled(store);
  const run = createToolRunner(store.host);
  assert.deepEqual(await run({ toolName: "ascii_asset", input: { name: "blink", frame: 1, region: [9, 1, 3, 1] } }), {
    ok: true, toolName: "ascii_asset", output: "frame 1 (125ms)\nregion x 9..11, y 1..1\n     1 \n    901\n  1 ..8",
  });
  const shown = await run({ toolName: "view_assets", input: { names: ["blink"] } });
  assert.deepEqual(shown.ok && shown.toolName === "view_assets" && shown.output.previews.map((p) => [p.name, p.frames, p.totalFrames]), [["blink", 2, 2]]);
  const edited = await run({ toolName: "edit_art", input: { old_string: `"8"`, new_string: `"7"`, view: ["blink"] } });
  assert.equal(edited.ok && edited.toolName === "edit_art" && edited.output.report.includes("changed (1):\n  anim blink 12x2 (2 frames, 250ms)"), true);
  assert.equal(store.artChanged, false);
});
