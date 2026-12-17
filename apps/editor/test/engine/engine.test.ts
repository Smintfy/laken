import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../../src/lib/engine/runtime/engine.ts";

const RED = `use("pico8")\nsprite("a", "8")`;
const WHITE = `use("pico8")\nsprite("a", "7")`;

test("each call answers about the source it names, whatever was built in between", () => {
  const engine = new Engine();
  assert.equal(engine.build(RED).status, "loaded");
  assert.equal(engine.build(WHITE).status, "loaded");
  assert.equal(engine.ascii(RED, "a"), "    0\n  0 8");
  assert.equal(engine.ascii(WHITE, "a"), "    0\n  0 7");
  assert.deepEqual([...engine.asset(RED, "a", false)!.image], [0xff_00_4d_ff]);
  assert.deepEqual([...engine.asset(WHITE, "a", false)!.image], [0xff_f1_e8_ff]);
});

test("a source that was never built, or was evicted, is built on demand", () => {
  const engine = new Engine(2);
  assert.equal(engine.ascii(RED, "a"), "    0\n  0 8");
  for (const color of "9abc") { engine.build(`use("pico8")\nsprite("a", "${color}")`); }
  assert.equal(engine.ascii(RED, "a"), "    0\n  0 8");
  assert.equal(engine.exportAsset(WHITE, "a", "png", 1).filename, "a.png");
});

test("a source that does not load answers every question with the reason", () => {
  const engine = new Engine();
  const broken = `sprite("a", "8"`;
  const state = engine.build(broken);
  assert.deepEqual(state.status === "failed" && state.error, { message: "art.js:1:16: missing ) after argument list", loc: "art.js:1:16" });
  assert.equal(engine.asset(broken, "a", true), null);
  assert.throws(() => engine.preview(broken, "a"), /art\.js has not built successfully yet/);
});
