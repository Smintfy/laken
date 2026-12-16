import { test } from "node:test";
import assert from "node:assert/strict";
import { createToolRunner } from "../../src/lib/agent/execute.ts";
import { noReferences } from "../agent/host.ts";
import type { ArtData } from "../../src/lib/board/doc.ts";
import { ArtStudio } from "../../src/lib/studio/art-studio.ts";
import type { ArtFile, ArtStudioSnapshot } from "../../src/lib/studio/art-studio.ts";
import { inProcessClient } from "../engine/support/in-process.ts";

const STARTER = `use("pico8")\nsprite("slime", "8")\nsprite("cat", "9")`;

type Slice = Pick<ArtData, "source" | "versions" | "wrote" | "unseen" | "preview" | "built">;

/** A studio on a node held in memory, built by an engine in this process. */
function setup(source = STARTER, holds: Record<string, Promise<void>> = {}) {
  const node: { data: Slice | null } = { data: { source, versions: [], wrote: null, unseen: false, preview: null, built: null } };
  const writes: Array<Partial<Slice>> = [];
  let onPreview: (() => void) | undefined;
  const file: ArtFile = {
    read: () => node.data,
    write: (patch) => {
      writes.push(patch);
      if (node.data) { node.data = { ...node.data, ...patch }; }
      if ("preview" in patch) { onPreview?.(); }
    },
  };
  const { client, calls, idle } = inProcessClient(holds);
  const studio = new ArtStudio(client, file);
  /** Resolves at the next preview write. Ask before the build that writes it finishes. */
  const previewWritten = () => new Promise<void>((resolve) => { onPreview = resolve; });
  return { studio, node, writes, calls, idle, previewWritten };
}

/** Resolves with the snapshot once no build is scheduled or running. */
function settled(studio: ArtStudio): Promise<ArtStudioSnapshot> {
  return new Promise((resolve) => {
    const check = () => {
      const snap = studio.getSnapshot();
      if (!snap.building) { stop(); resolve(snap); }
    };
    const stop = studio.subscribe(check);
    check();
  });
}
const data = (node: { data: Slice | null }) => node.data!;

test("builds the node's source at once and shows its main asset", async () => {
  const { studio } = setup();
  const snap = await settled(studio);
  assert.deepEqual([snap.version, snap.selected, snap.repaint, snap.build?.status], [1, "slime", 0, "loaded"]);
});

test("after a build it writes the counts, and the main asset as a 1x PNG once the build loaded", async () => {
  const { studio, node, writes, previewWritten } = setup(`use("pico8")\nsprite("dot", "8")\nscene("room", { w: 3, h: 2 }, stamp("dot", 1, 1))\nsprite("bad", "z")`);
  await previewWritten();
  const { preview, built } = data(node);
  assert.deepEqual(built, { assets: 3, errors: 1 });
  assert.deepEqual(preview && [preview.asset, preview.w, preview.h, [...preview.png.subarray(1, 4)]], ["room", 3, 2, [80, 78, 71]]);
  assert.deepEqual(writes.map((w) => Object.keys(w)), [["built"], ["preview"]]);

  studio.edit(`sprite("room"`);
  await settled(studio);
  assert.deepEqual(data(node).built, { assets: 0, errors: 1 });
  assert.equal(data(node).preview, preview, "a file that does not load keeps the last preview");
});

test("a main asset with an error keeps its last picture; a file with no assets has none", async () => {
  const { studio, node, previewWritten } = setup(`use("pico8")\nsprite("dot", "8")`);
  await previewWritten();
  const first = data(node).preview;
  assert.equal(first?.asset, "dot");

  studio.edit(`use("pico8")\nsprite("dot", "z")`);
  await settled(studio);
  assert.deepEqual(data(node).built, { assets: 1, errors: 1 });
  assert.equal(data(node).preview, first);

  studio.edit(`use("pico8")`);
  await settled(studio);
  assert.deepEqual(data(node).built, { assets: 0, errors: 0 });
  assert.equal(data(node).preview, null);
});

test("typing writes the source at once, flags it unseen, and builds once after a pause", async () => {
  const { studio, node, calls } = setup();
  await settled(studio);
  studio.edit(STARTER + "\n// a");
  studio.edit(STARTER + "\n// ab");
  assert.deepEqual([data(node).source, data(node).unseen, studio.getSnapshot().building], [STARTER + "\n// ab", true, true]);
  const after = await settled(studio);
  assert.deepEqual(calls.filter(([m]) => m === "build").map(([, s]) => s), [STARTER, STARTER + "\n// ab"]);
  assert.equal(after.version, 2);
});

test("Claude's edits build immediately, move the canvas to the edited asset and cue a repaint; typing does not", async () => {
  const { studio, node } = setup();
  await settled(studio);
  const state = await studio.host.applySource(STARTER.replace('"cat", "9"', '"cat", "a"'));
  assert.equal(state.status, "loaded");
  assert.deepEqual([studio.getSnapshot().selected, studio.getSnapshot().repaint, studio.getSnapshot().version], ["cat", 1, 2]);

  studio.edit(data(node).source.replace('"slime", "8"', '"slime", "7"'));
  const typed = await settled(studio);
  assert.deepEqual([typed.selected, typed.repaint], ["slime", 1]);
});

test("unseen: a typed edit or a write sets it, and only seeing the current source clears it", async () => {
  const { studio, node } = setup();
  await settled(studio);
  studio.host.markSeen(STARTER + "\n// other");
  assert.equal(data(node).unseen, false);
  studio.edit(STARTER + "\n");
  assert.equal(data(node).unseen, true);
  studio.host.markSeen(STARTER);
  assert.equal(data(node).unseen, true, "seeing an older source does not clear it");
  studio.host.markSeen(STARTER + "\n");
  assert.equal(data(node).unseen, false);

  // Claude writes, and the user types before the build is back: Claude saw only its own text.
  const written = `sprite("a", "8")`;
  const building = studio.host.applySource(written);
  assert.equal(data(node).unseen, true);
  studio.edit(written + "\n// mine");
  await building;
  studio.host.markSeen(written);
  assert.equal(data(node).unseen, true);
  studio.host.markSeen(data(node).source);
  assert.equal(data(node).unseen, false);
});

test("a slow build that finishes after a newer one does not replace it", async () => {
  const slow = `sprite("slow", "8")`, fast = `sprite("fast", "8")`;
  const held = Promise.withResolvers<void>();
  const { studio, node } = setup(STARTER, { [slow]: held.promise });
  await settled(studio);
  const first = studio.host.applySource(slow);
  const second = studio.host.applySource(fast);
  assert.equal((await second).status, "loaded");
  held.resolve();
  await first;
  const snap = studio.getSnapshot();
  assert.deepEqual([data(node).source, snap.selected, snap.building], [fast, "fast", false]);
});

test("asset payloads are fetched once per build, from the build on screen", async () => {
  const { studio, calls } = setup();
  await settled(studio);
  const a = studio.asset("slime", true);
  assert.equal(studio.asset("slime", true), a);
  assert.deepEqual([...(await a)!.image], [0xff_00_4d_ff]);
  const changed = STARTER.replace('"slime", "8"', '"slime", "7"');
  await studio.host.applySource(changed);
  assert.deepEqual([...(await studio.asset("slime", true))!.image], [0xff_f1_e8_ff]);
  assert.deepEqual(calls.filter(([m]) => m === "asset"), [["asset", STARTER], ["asset", changed]]);
});

test("when the build on screen did not load, nothing is asked of the engine", async () => {
  const { studio, calls } = setup(`sprite("a"`);
  await settled(studio);
  const before = calls.length;
  assert.equal(await studio.asset("a", true), null);
  await assert.rejects(studio.host.engine.preview("a"), /^Error: art\.js has not built successfully yet$/);
  await assert.rejects(studio.host.engine.ascii("a"), /art\.js has not built successfully yet/);
  await assert.rejects(studio.exportAsset("a", "png", 1), /art\.js has not built successfully yet/);
  await assert.rejects(studio.exportAll(), /art\.js has not built successfully yet/);
  await assert.rejects(studio.exportFiles(), /art\.js has not built successfully yet/);
  assert.equal(calls.length, before);
});

test("Claude's tools work through the studio exactly as through the engine: every argument arrives", async () => {
  const { studio, node } = setup(`use("pico8")\nanim("blink", { w: 12, h: 2, frames: 2 }, (c) => c.px(10 + c.frame, 1, "8"))`);
  await settled(studio);
  const run = createToolRunner(studio.host, noReferences);
  assert.deepEqual(await run({ toolName: "ascii_asset", input: { name: "blink", frame: 1, region: [9, 1, 3, 1] } }), {
    ok: true, toolName: "ascii_asset", output: "frame 1 (125ms)\nregion x 9..11, y 1..1\n     1 \n    901\n  1 ..8",
  });
  const shown = await run({ toolName: "view_assets", input: { names: ["blink"] } });
  assert.deepEqual(shown.ok && shown.toolName === "view_assets" && shown.output.previews.map((p) => [p.name, p.frames, p.totalFrames]), [["blink", 2, 2]]);
  const edited = await run({ toolName: "edit_art", input: { old_string: `"8"`, new_string: `"7"`, view: ["blink"] } });
  assert.equal(edited.ok && edited.toolName === "edit_art" && edited.output.report.includes("changed (1):\n  anim blink 12x2 (2 frames, 250ms)"), true);
  assert.equal(data(node).unseen, false);
});

test("after dispose the studio writes nothing to the node", async () => {
  const held = Promise.withResolvers<void>();
  const { studio, writes, idle } = setup(STARTER, { [STARTER]: held.promise });
  studio.dispose();
  studio.edit("x");
  await studio.host.applySource(`sprite("a", "8")`);
  held.resolve();
  await idle();
  assert.deepEqual(writes, []);
});

test("a node that is gone is not built", async () => {
  const { studio, node, calls } = setup();
  await settled(studio);
  node.data = null;
  studio.edit("x");
  assert.deepEqual([studio.host.getSource(), calls.filter(([m]) => m === "build").length], ["", 1]);
});
