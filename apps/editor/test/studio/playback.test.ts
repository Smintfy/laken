import { test } from "node:test";
import assert from "node:assert/strict";
import { createPlayback, frameDelay, playbackReducer, resolvePlayback } from "../../src/components/studio/playback.ts";
import type { Playback, PlaybackAction } from "../../src/components/studio/playback.ts";

const FRAMES = 4;
const run = (actions: ReadonlyArray<PlaybackAction>, from: Playback = createPlayback(0)) => actions.reduce(playbackReducer, from);
const shown = (state: Playback, target: string | null = "a", frames = FRAMES) => resolvePlayback(state, target, frames);
const advance = (target = "a"): PlaybackAction => ({ type: "advance", target, frames: FRAMES });
const toggle: PlaybackAction = { type: "toggle", target: "a", frames: FRAMES };

test("a fresh state plays an animation from its first frame, and a still asset does not play", () => {
  assert.deepEqual(shown(createPlayback(0)), { frame: 0, playing: true });
  assert.deepEqual(shown(createPlayback(0), "a", 1), { frame: 0, playing: false });
  assert.deepEqual(shown(createPlayback(0), "a", 0), { frame: 0, playing: false });
});

test("advance loops past the last frame back to the first, and changes nothing while paused", () => {
  const last = run([advance(), advance(), advance()]);
  assert.deepEqual(shown(last), { frame: 3, playing: true });
  assert.deepEqual(shown(run([advance()], last)), { frame: 0, playing: true });
  const paused = run([toggle], last);
  assert.equal(run([advance()], paused), paused);
});

test("toggle pauses and holds the frame, and toggle again resumes from it", () => {
  const paused = run([advance(), advance(), toggle]);
  assert.deepEqual(shown(paused), { frame: 2, playing: false });
  assert.deepEqual(shown(run([toggle], paused)), { frame: 2, playing: true });
});

test("toggle on a still asset changes nothing", () => {
  const start = createPlayback(0);
  assert.equal(run([{ type: "toggle", target: "a", frames: 1 }], start), start);
});

test("seek pauses on the frame, clamped to the frames there are", () => {
  assert.deepEqual(shown(run([{ type: "seek", target: "a", frame: 2 }])), { frame: 2, playing: false });
  assert.deepEqual(shown(run([{ type: "seek", target: "a", frame: 9 }])), { frame: 3, playing: false });
  assert.deepEqual(shown(run([{ type: "seek", target: "a", frame: -2 }])), { frame: 0, playing: false });
});

test("a state for asset a reads fresh for asset b, and b's advance takes it over", () => {
  const onA = run([advance(), toggle]);
  assert.deepEqual(shown(onA, "b"), { frame: 0, playing: true });
  const onB = run([advance("b")], onA);
  assert.deepEqual(shown(onB, "b"), { frame: 1, playing: true });
  assert.deepEqual(shown(onB, "a"), { frame: 0, playing: true });
});

test("a repaint plays from the first frame and answers its cue", () => {
  const repainted = run([advance(), toggle, { type: "repaint", target: "a", cue: 3 }]);
  assert.deepEqual(shown(repainted), { frame: 0, playing: true });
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
