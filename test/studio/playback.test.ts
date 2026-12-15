import { test } from "node:test";
import assert from "node:assert/strict";
import { createPlayback, playbackReducer, resolvePlayback } from "../../src/components/studio/playback.ts";
import type { Playback, PlaybackAction } from "../../src/components/studio/playback.ts";

const LAST = 10;
const run = (actions: ReadonlyArray<PlaybackAction>, from: Playback = createPlayback(0)) => actions.reduce(playbackReducer, from);
const shown = (state: Playback, target: string | null = "a", last = LAST) => resolvePlayback(state, target, last);

test("a fresh playback shows the finished image, paused", () => {
  assert.deepEqual(shown(createPlayback(0)), { step: 10, playing: false, atEnd: true });
});

test("play from the finished image starts over, and advance stops on the last step", () => {
  const playing = run([{ type: "play", target: "a", last: LAST }]);
  assert.deepEqual(shown(playing), { step: 0, playing: true, atEnd: false });
  const moved = run([{ type: "advance", target: "a", by: 4, last: LAST }], playing);
  assert.deepEqual(shown(moved), { step: 4, playing: true, atEnd: false });
  const done = run([{ type: "advance", target: "a", by: 7, last: LAST }], moved);
  assert.deepEqual(shown(done), { step: 10, playing: false, atEnd: true });
  assert.deepEqual(shown(done, "a", 15), { step: 15, playing: false, atEnd: true });
});

test("pause holds the step, and play goes on from it", () => {
  const paused = run([{ type: "play", target: "a", last: LAST }, { type: "advance", target: "a", by: 3, last: LAST }, { type: "pause" }]);
  assert.deepEqual(shown(paused), { step: 3, playing: false, atEnd: false });
  assert.equal(run([{ type: "pause" }], paused), paused);
  assert.equal(run([{ type: "advance", target: "a", by: 1, last: LAST }], paused), paused);
  assert.deepEqual(shown(run([{ type: "play", target: "a", last: LAST }], paused)), { step: 3, playing: true, atEnd: false });
});

test("seek pauses on the step, and a seek to the last step stays on the last when steps are added", () => {
  const playing = run([{ type: "play", target: "a", last: LAST }]);
  assert.deepEqual(shown(run([{ type: "seek", target: "a", step: 6, last: LAST }], playing)), { step: 6, playing: false, atEnd: false });
  assert.deepEqual(shown(run([{ type: "seek", target: "a", step: -2, last: LAST }], playing)), { step: 0, playing: false, atEnd: false });
  const atLast = run([{ type: "seek", target: "a", step: LAST, last: LAST }], playing);
  assert.deepEqual(shown(atLast, "a", 15), { step: 15, playing: false, atEnd: true });
});

test("another asset reads as finished and paused, and its advances change nothing", () => {
  const playing = run([{ type: "play", target: "a", last: LAST }]);
  assert.deepEqual(shown(playing, "b"), { step: 10, playing: false, atEnd: true });
  assert.equal(run([{ type: "advance", target: "b", by: 2, last: LAST }], playing), playing);
  assert.deepEqual(shown(run([{ type: "play", target: "b", last: LAST }], playing), "b"), { step: 0, playing: true, atEnd: false });
});

test("a replay plays the new painting from its first step and answers its cue", () => {
  const replayed = run([{ type: "seek", target: "a", step: 4, last: LAST }, { type: "replay", target: "a", cue: 3 }]);
  assert.deepEqual(shown(replayed), { step: 0, playing: true, atEnd: false });
  assert.equal(replayed.cue, 3);
});

test("play with no steps does nothing", () => {
  const start = createPlayback(0);
  assert.equal(run([{ type: "play", target: "a", last: 0 }], start), start);
});
