import { test } from "node:test";
import assert from "node:assert/strict";
import { measure, shape } from "../src/core/stats.ts";

const at = (length: number, values: Record<number, number>) => {
  const samples = new Float32Array(length).fill(0.5);
  for (const [index, value] of Object.entries(values)) { samples[Number(index)] = value; }
  return samples;
};

const BROKE_AT_ONE_SECOND = "the sound broke down: from 1.000 s its samples are not numbers (NaN or Infinity). Lower the most extreme value in it, such as a filter's resonance or gain, an FM depth or a feedback, and render it again";

test("a render with a NaN sample fails, saying when it broke and what to change, instead of being trimmed away as silence", () => {
  assert.throws(() => shape(at(88_200, { 44_100: Number.NaN })), { message: BROKE_AT_ONE_SECOND });
});

test("a render with an infinite sample fails the same way", () => {
  assert.throws(() => shape(at(88_200, { 44_100: Number.POSITIVE_INFINITY, 50_000: Number.NEGATIVE_INFINITY })), { message: BROKE_AT_ONE_SECOND });
});

test("a render whose last samples are NaN fails rather than ending early", () => {
  const samples = at(4, {});
  samples.set([0.5, 0.5, Number.NaN, Number.NaN]);
  assert.throws(() => shape(samples), /broke down: from 0\.000 s/);
});

test("finite samples are shaped and measured: the tail under -54 dB is trimmed", () => {
  const kept = shape(new Float32Array([0.5, -0.25, 0.0019, 0]));
  assert.deepEqual([...kept], [0.5, -0.25]);
  const facts = measure(kept);
  assert.deepEqual({ peak: facts.peak, clips: facts.clips, silent: facts.silent }, { peak: 0.5, clips: false, silent: false });
});
