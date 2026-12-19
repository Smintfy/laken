import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { EFFECT_TYPES, LIMITS, MAX_SECONDS, parseSoundDefinition } from "../src/core/schema.ts";
import { createSoundRenderer } from "../src/runtime/client.ts";

const guide = await readFile(new URL("../src/docs/guide.md", import.meta.url), "utf8");
const examples = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]) as unknown);

const renderer = createSoundRenderer();
after(() => renderer.dispose());

const SOURCES = ["sine", "triangle", "square", "sawtooth", "noise", "wavetable"];
const FILTERS = ["lowpass", "highpass", "bandpass", "notch", "allpass", "peaking", "lowshelf", "highshelf"];
const LFO_TARGETS = ["frequency", "detune", "gain", "filter.frequency", "filter.detune", "filter.Q", "filter.gain"];

const usedTypes = (value: unknown, into = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) { for (const item of value) { usedTypes(item, into); } }
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if ((key === "type" || key === "target") && typeof item === "string") { into.add(item); }
      usedTypes(item, into);
    }
  }
  return into;
};

test("every example in the guide is a definition Laken accepts", () => {
  assert.ok(examples.length >= 10, `${examples.length} examples`);
  for (const [i, example] of examples.entries()) {
    const parsed = parseSoundDefinition(example);
    assert.deepEqual(parsed.ok ? [] : parsed.problems, [], `example ${i + 1}`);
  }
});

test("every example in the guide renders heard and without clipping", async () => {
  for (const [i, example] of examples.entries()) {
    const sound = await renderer.render(example);
    assert.deepEqual([sound.silent, sound.clips], [false, false], `example ${i + 1}: peak ${sound.peak}`);
  }
});

test("the guide names every source, filter, LFO target and effect type, and its examples use each one", () => {
  const used = usedTypes(examples);
  for (const type of [...SOURCES, ...FILTERS, ...LFO_TARGETS, ...EFFECT_TYPES]) {
    assert.ok(guide.includes(`\`${type}\``), `the guide names ${type}`);
    assert.ok(used.has(type), `an example uses ${type}`);
  }
});

const ROWS: Record<keyof typeof LIMITS, string> = {
  layers: "Layers in a sound",
  effects: "Effects in one list",
  filters: "Filters on a layer",
  lfos: "LFOs on a layer",
  harmonics: "Harmonics in a wavetable",
  eqBands: "Bands in an eq",
};

test("the guide's table of limits gives every limit at its value", () => {
  const limits = Object.keys(LIMITS).filter((limit): limit is keyof typeof LIMITS => limit in ROWS);
  const rows = [...limits.map((limit) => `| ${ROWS[limit]} | ${LIMITS[limit]} |`), `| Length | ${MAX_SECONDS} seconds |`];
  for (const row of rows) { assert.ok(guide.includes(row), `the guide has the row ${row}`); }
  assert.equal(limits.length, Object.keys(LIMITS).length, "every limit has a row");
});
