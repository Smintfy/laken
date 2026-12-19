import { test } from "node:test";
import assert from "node:assert/strict";
import { SoundRenderError, createSoundRenderer } from "../src/runtime/client.ts";
import { soundChildren, until } from "./helpers.ts";

const BLIP = { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.05 }, gain: 0.5 };

const onlyChild = () => {
  const children = soundChildren();
  assert.equal(children.length, 1, `one sound child runs: ${JSON.stringify(children)}`);
  return children[0];
};

test("the child runs under the permission model with addons and read grants only", async (t) => {
  const renderer = createSoundRenderer();
  t.after(() => renderer.dispose());
  await renderer.render(BLIP);
  const flags = onlyChild().args.split(" ").filter((arg) => arg.startsWith("--") && !arg.startsWith("--disable-warning"));
  assert.deepEqual(flags.filter((flag) => !flag.startsWith("--allow-fs-read=")), ["--permission", "--allow-addons", "--max-old-space-size=256"]);
  assert.ok(flags.some((flag) => flag.endsWith("/node-web-audio-api")), "it may read node-web-audio-api");
});

test("the child refuses an invalid definition sent to it, with each problem", async (t) => {
  const renderer = createSoundRenderer();
  t.after(() => renderer.dispose());
  const refused = await renderer.render({ source: { type: "sample", url: "https://example.com/boom.wav" }, gain: Number.NaN }).then(() => null, (error: unknown) => error);
  assert.ok(refused instanceof SoundRenderError);
  assert.deepEqual(refused.problems, [
    'source.type: source type "sample" is not available (Laken synthesizes every sound and loads no audio files or URLs). Use one of: sine, triangle, square, sawtooth, noise, wavetable',
    "gain: Invalid input: expected number, received NaN",
  ]);
  assert.equal(refused.message, `the sound definition is not valid:\n- ${refused.problems.join("\n- ")}`);
  assert.equal((await renderer.render(BLIP)).silent, false, "the child still renders after refusing one");
});

test("a render that times out fails, and the next one starts a new child and works", async (t) => {
  const renderer = createSoundRenderer({ timeoutMs: 1500 });
  t.after(() => renderer.dispose());
  await renderer.render(BLIP);
  const stuck = onlyChild();
  process.kill(stuck.pid, "SIGSTOP");
  await assert.rejects(renderer.render(BLIP), (error: unknown) => error instanceof SoundRenderError && error.message === "the render took longer than 1.5 s and was stopped");
  await until(() => !soundChildren().some((child) => child.pid === stuck.pid), "the stuck child to be gone");
  assert.equal((await renderer.render(BLIP)).silent, false);
  assert.notEqual(onlyChild().pid, stuck.pid);
});

test("a child killed mid-render fails that render, renders queued behind it still run, and the next works", async (t) => {
  const renderer = createSoundRenderer();
  t.after(() => renderer.dispose());
  await renderer.render(BLIP);
  const doomed = onlyChild();
  process.kill(doomed.pid, "SIGSTOP");
  const pending = renderer.render(BLIP);
  const queued = renderer.render(BLIP);
  process.kill(doomed.pid, "SIGKILL");
  await assert.rejects(pending, (error: unknown) => error instanceof SoundRenderError && error.message === "the sound renderer stopped (SIGKILL)");
  assert.equal((await queued).silent, false);
  assert.equal((await renderer.render(BLIP)).silent, false);
});

test("dispose ends the child and fails what was waiting, leaving no process behind", async () => {
  const renderer = createSoundRenderer();
  await renderer.render(BLIP);
  const child = onlyChild();
  process.kill(child.pid, "SIGSTOP");
  const waiting = [renderer.render(BLIP), renderer.render(BLIP)];
  const ended = renderer.dispose();
  for (const call of waiting) { await assert.rejects(call, (error: unknown) => error instanceof SoundRenderError && error.message === "the sound renderer was shut down"); }
  await ended;
  assert.deepEqual(soundChildren(), [], "no sound child is left once dispose settles");
});
