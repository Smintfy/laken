import { test } from "node:test";
import assert from "node:assert/strict";
import { createPlayback, frameDelay, playbackReducer, resolvePlayback } from "../../src/components/studio/playback.ts";
import type { Playback, PlaybackAction } from "../../src/components/studio/playback.ts";

const FRAMES = 4;
const STEPS = 10;
const run = (actions: ReadonlyArray<PlaybackAction>, from: Playback = createPlayback(0)) => actions.reduce(playbackReducer, from);
const shown = (state: Playback, target: string | null = "a", frames = FRAMES, steps = STEPS) => resolvePlayback(state, target, frames, steps);
const advance = (target = "a"): PlaybackAction => ({ type: "advance", target, frames: FRAMES });
const toggle: PlaybackAction = { type: "toggle", target: "a", frames: FRAMES };

test("a fresh state plays an animation from its first frame, and a still asset does not play", () => {
  assert.deepEqual(shown(createPlayback(0)), { frame: 0, playing: true, step: null });
  assert.deepEqual(shown(createPlayback(0), "a", 1, 3), { frame: 0, playing: false, step: null });
  assert.deepEqual(shown(createPlayback(0), "a", 0, 0), { frame: 0, playing: false, step: null });
});

test("advance loops past the last frame back to the first, and changes nothing while paused", () => {
  const last = run([advance(), advance(), advance()]);
  assert.deepEqual(shown(last), { frame: 3, playing: true, step: null });
  assert.deepEqual(shown(run([advance()], last)), { frame: 0, playing: true, step: null });
  const paused = run([toggle], last);
  assert.equal(run([advance()], paused), paused);
});

test("toggle pauses and holds the frame, and toggle again resumes from it", () => {
  const paused = run([advance(), advance(), toggle]);
  assert.deepEqual(shown(paused), { frame: 2, playing: false, step: null });
  assert.deepEqual(shown(run([toggle], paused)), { frame: 2, playing: true, step: null });
});

test("toggle on a still asset with no step changes nothing", () => {
  const start = createPlayback(0);
  assert.equal(run([{ type: "toggle", target: "a", frames: 1 }], start), start);
});

test("seek pauses on the frame, clamped to the frames there are", () => {
  assert.deepEqual(shown(run([{ type: "seek", target: "a", frame: 2 }])), { frame: 2, playing: false, step: null });
  assert.deepEqual(shown(run([{ type: "seek", target: "a", frame: 9 }])), { frame: 3, playing: false, step: null });
  assert.deepEqual(shown(run([{ type: "seek", target: "a", frame: -2 }])), { frame: 0, playing: false, step: null });
});

test("inspect stops playback on the step, clamped to the steps there are, and inspect(null) resumes what was there", () => {
  const playing = run([advance()]);
  const inspected = run([{ type: "inspect", target: "a", step: 4 }], playing);
  assert.deepEqual(shown(inspected), { frame: 1, playing: false, step: 4 });
  assert.deepEqual(shown(inspected, "a", FRAMES, 3), { frame: 1, playing: false, step: 2 });
  assert.deepEqual(shown(inspected, "a", FRAMES, 0), { frame: 1, playing: true, step: null });
  assert.equal(run([advance()], inspected), inspected);
  assert.deepEqual(shown(run([{ type: "inspect", target: "a", step: null }], inspected)), { frame: 1, playing: true, step: null });

  const paused = run([toggle, { type: "inspect", target: "a", step: 4 }, { type: "inspect", target: "a", step: null }], playing);
  assert.deepEqual(shown(paused), { frame: 1, playing: false, step: null });
});

test("toggle while a step shows leaves the step and plays", () => {
  const inspected = run([advance(), toggle, { type: "inspect", target: "a", step: 4 }]);
  assert.deepEqual(shown(run([toggle], inspected)), { frame: 1, playing: true, step: null });
});

test("a state for asset a reads fresh for asset b, and b's advance takes it over", () => {
  const onA = run([advance(), toggle, { type: "inspect", target: "a", step: 4 }]);
  assert.deepEqual(shown(onA, "b"), { frame: 0, playing: true, step: null });
  const onB = run([advance("b")], onA);
  assert.deepEqual(shown(onB, "b"), { frame: 1, playing: true, step: null });
  assert.deepEqual(shown(onB, "a"), { frame: 0, playing: true, step: null });
});

test("a repaint plays from the first frame with no step and answers its cue", () => {
  const repainted = run([advance(), toggle, { type: "inspect", target: "a", step: 4 }, { type: "repaint", target: "a", cue: 3 }]);
  assert.deepEqual(shown(repainted), { frame: 0, playing: true, step: null });
  assert.equal(repainted.cue, 3);
});

test("the speed survives a change of asset", () => {
  const fast = run([{ type: "speed", speed: 2 }, advance("b")]);
  assert.equal(fast.speed, 2);
  assert.equal(fast.target, "b");
});

test("a frame lasts its ms divided by the speed, and never less than 20 ms", () => {
  assert.equal(frameDelay(100, 2), 50);
  assert.equal(frameDelay(100, 0.25), 400);
  assert.equal(frameDelay(10, 1), 20);
});
