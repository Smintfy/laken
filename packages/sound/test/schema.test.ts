import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { EFFECT_TYPES, parseSoundDefinition, soundDefinitionSchema } from "../src/core/schema.ts";
import { TABLE } from "./table.ts";

const JUMP = { source: { type: "square", frequency: { start: 260, end: 640 } }, envelope: { attack: 0.005, decay: 0.16 }, gain: 0.28 };
const blip = (extra: object = {}) => ({ source: { type: "sine", frequency: 440 }, envelope: { decay: 0.1 }, ...extra });

const problems = (input: unknown) => {
  const parsed = parseSoundDefinition(input);
  return parsed.ok ? [] : parsed.problems;
};

test("a definition in the package's own format reads back as it was written", () => {
  assert.deepEqual(parseSoundDefinition(JUMP), { ok: true, definition: JUMP });
  for (const row of TABLE) { assert.deepEqual(problems(row.definition), [], row.name); }
});

test("sample, stream and constant sources are refused, saying why and what to use", () => {
  assert.deepEqual(problems({ source: { type: "sample", url: "https://example.com/boom.wav" } }), [
    'source.type: source type "sample" is not available (Laken synthesizes every sound and loads no audio files or URLs). Use one of: sine, triangle, square, sawtooth, noise, wavetable',
  ]);
  assert.deepEqual(problems({ source: { type: "stream" } }), [
    'source.type: source type "stream" is not available (Laken renders sounds offline and reads no live input). Use one of: sine, triangle, square, sawtooth, noise, wavetable',
  ]);
  assert.deepEqual(problems({ source: { type: "constant", offset: 1 } }), [
    'source.type: source type "constant" is not available (a constant source makes no sound on its own). Use one of: sine, triangle, square, sawtooth, noise, wavetable',
  ]);
});

test("convolver, pan and IIR filters are refused, saying why", () => {
  assert.deepEqual(problems({ layers: [blip()], effects: [{ type: "convolver", url: "https://example.com/hall.wav" }] }), [
    'effects.0.type: effect type "convolver" is not available (Laken loads no impulse files or URLs; use reverb, which needs none). Use one of: reverb, delay, distortion, chorus, flanger, phaser, tremolo, vibrato, bitcrusher, compressor, eq, gain',
  ]);
  assert.deepEqual(problems(blip({ effects: [{ type: "pan", value: -1 }] })), [
    'effects.0.type: effect type "pan" is not available (sounds are mono, so there is nothing to pan). Use one of: reverb, delay, distortion, chorus, flanger, phaser, tremolo, vibrato, bitcrusher, compressor, eq, gain',
  ]);
  assert.deepEqual(problems(blip({ pan: 0.5 })), ['(the sound): "pan" is not a field here']);
  assert.deepEqual(problems(blip({ filter: { type: "iir", feedforward: [1], feedback: [1] } }))[0], 'filter.type: filter type "iir" is not available (use one of the biquad filter types). Use one of: lowpass, highpass, bandpass, notch, allpass, peaking, lowshelf, highshelf');
});

test("a URL cannot ride along in any object, since every object refuses keys it does not know", () => {
  assert.deepEqual(problems({ source: { type: "sine", frequency: 440, url: "https://example.com/a.wav" } }), ['source: "url" is not a field here']);
  assert.deepEqual(problems(blip({ effects: [{ type: "reverb", url: "https://example.com/ir.wav" }] })), ['effects.0: "url" is not a field here']);
  assert.deepEqual(problems({ layers: [blip()], src: "https://example.com/a.wav", panner: {} }), ['(the sound): "src", "panner" are not fields here']);
});

test("numbers must be finite and within the bounds a sound can use", () => {
  assert.deepEqual(problems({ source: { type: "sine", frequency: Number.NaN } }), ['source.frequency: expected a number of Hz from 20 to 20000, or a sweep { "start": Hz, "end": Hz }']);
  assert.deepEqual(problems(blip({ gain: Number.POSITIVE_INFINITY })), ["gain: Invalid input: expected number, received Infinity"]);
  assert.deepEqual(problems({ source: { type: "sine", frequency: 5 }, envelope: { decay: 0.1, attack: -1 } }), ["source.frequency: Too small: expected number to be >=20", "envelope.attack: Too small: expected number to be >=0"]);
  assert.deepEqual(problems(blip({ effects: [{ type: "bitcrusher", bits: 4.5 }] })), ["effects.0.bits: Invalid input: expected int, received number"]);
});

test("a layer that runs past five seconds is refused, naming the layer", () => {
  assert.deepEqual(problems({ layers: [blip(), blip({ delay: 4.8, envelope: { decay: 0.3 } })] }), [
    "layers.1: this layer runs until 5.100 s (its delay plus its envelope), past the 5 s a sound may last. Shorten its delay or envelope.",
  ]);
  assert.deepEqual(problems({ source: { type: "noise" } , delay: 4.7 }), [
    "(the sound): this layer runs until 5.200 s (its delay plus its envelope), past the 5 s a sound may last. Shorten its delay or envelope.",
  ]);
});

test("a long reverb tail is not an error: only the layers count against the cap", () => {
  assert.deepEqual(problems(blip({ delay: 4.5, effects: [{ type: "reverb", decay: 5, roomSize: 2 }] })), []);
});

test("a field given the wrong kind of value says what it expected", () => {
  assert.deepEqual(problems({ source: "sine" }), ['source: expected a source object with a "type": one of sine, triangle, square, sawtooth, noise, wavetable']);
  assert.deepEqual(problems(blip({ filter: [{ type: "lowpass", frequency: 20_001 }] })), ["filter.0.frequency: Too big: expected number to be <=20000"]);
  assert.deepEqual(problems({ source: { type: "square", frequency: { start: 200 } } }), ["source.frequency.end: Invalid input: expected number, received undefined"]);
});

test("too many layers, effects or harmonics are refused with the limit", () => {
  assert.deepEqual(problems({ layers: Array.from({ length: 16 }, () => blip()) }), [], "a jingle of sixteen notes, one layer each, is allowed");
  assert.deepEqual(problems({ layers: Array.from({ length: 17 }, () => blip()) }), ["layers: Too big: expected array to have <=16 items"]);
  assert.deepEqual(problems(blip({ effects: Array.from({ length: 9 }, () => ({ type: "gain", value: 1 })) })), ["effects: Too big: expected array to have <=8 items"]);
  assert.deepEqual(problems({ source: { type: "wavetable", frequency: 220, harmonics: Array.from({ length: 65 }, () => 0.5) } }), ["source.harmonics: Too big: expected array to have <=64 items"]);
});

test("the schema converts to a JSON Schema a model can be given as tool input", () => {
  const json = JSON.stringify(z.toJSONSchema(soundDefinitionSchema));
  assert.equal(JSON.parse(json).anyOf.length, 2);
  for (const type of EFFECT_TYPES) { assert.ok(json.includes(`"const":"${type}"`), `${type} is in the JSON Schema`); }
  for (const refused of ["sample", "stream", "constant", "convolver", "iir", "panner"]) { assert.ok(!json.includes(`"${refused}"`), `${refused} is not in the JSON Schema`); }
});
