import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createSoundRenderer } from "../src/runtime/client.ts";
import { readWav } from "./helpers.ts";
import { TABLE } from "./table.ts";

const renderer = createSoundRenderer();
after(() => renderer.dispose());

const sustained = (decay: number) => ({ source: { type: "sine", frequency: 220 }, envelope: { decay, sustain: 1 }, gain: 0.5 });

for (const row of TABLE) {
  test(`${row.name}: a mono 44100 Hz 16-bit WAV that is heard, and ends where it should`, async () => {
    const sound = await renderer.render(row.definition);
    const wav = readWav(sound.wav);
    assert.deepEqual({ riff: wav.riff, format: wav.format, channels: wav.channels, sampleRate: wav.sampleRate, byteRate: wav.byteRate, bits: wav.bits }, { riff: "RIFF", format: 1, channels: 1, sampleRate: 44_100, byteRate: 88_200, bits: 16 });
    assert.equal(wav.samples.length, Math.round(sound.seconds * 44_100), "seconds counts the WAV's samples");
    assert.equal(sound.wav.buffer.byteLength, sound.wav.byteLength, "the WAV's buffer holds the file and nothing else");
    assert.equal(sound.silent, false);
    assert.ok(sound.rms > 0.001, `rms ${sound.rms}`);
    const [shortest, longest] = row.ends;
    assert.ok(sound.seconds >= shortest && sound.seconds <= longest, `${sound.seconds} s is outside ${shortest} to ${longest} s: ${row.why}`);
    assert.equal(sound.outline.length, 64);
    assert.ok(sound.outline.every((point) => point >= 0 && point <= 1), "the outline stays in 0..1");
    assert.equal(Math.max(...sound.outline), Math.min(1, sound.peak), "the outline's loudest point is the peak");
  });
}

test("trailing silence is trimmed: a blip with no tail ends by the time its oscillator stops, not at the estimate's margin", async () => {
  const sound = await renderer.render({ source: { type: "square", frequency: { start: 260, end: 640 } }, envelope: { attack: 0.005, decay: 0.16 }, gain: 0.28 });
  assert.ok(sound.seconds > 0.258 && sound.seconds <= 0.265, `${sound.seconds} s: the envelope falls under -54 dB a few ms before the oscillator stops at 0.265 s, far short of the 0.315 s estimate`);
});

test("a sound cut by the five-second cap fades to zero at its end instead of clicking", async () => {
  const sound = await renderer.render(sustained(4.95));
  const { samples } = readWav(sound.wav);
  assert.equal(sound.seconds, 5);
  const loudestIn = (from: number, to: number) => Math.max(...Array.from(samples.subarray(from, to), Math.abs)) / 32_768;
  assert.ok(loudestIn(samples.length - 4410, samples.length - 2205) > 0.45, "still at full level 50 ms before the end");
  assert.ok(loudestIn(samples.length - 441, samples.length) < 0.26, "the 20 ms fade has halved it 10 ms before the end");
  assert.ok(loudestIn(samples.length - 44, samples.length) < 0.03, "and nearly reached zero in the last millisecond");
  assert.equal(samples.at(-1), 0);
});

test("a definition that sums past full scale reports that it clips", async () => {
  const loud = { source: { type: "square", frequency: 220 }, envelope: { decay: 0.2 }, gain: 1 };
  const sound = await renderer.render({ layers: [loud, loud] });
  assert.equal(sound.clips, true);
  assert.ok(sound.peak > 1.5, `peak ${sound.peak}`);
  assert.equal(Math.max(...sound.outline), 1);
});

test("a definition that peaks under full scale does not clip", async () => {
  const sound = await renderer.render({ source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain: 0.5 });
  assert.equal(sound.clips, false);
  assert.ok(Math.abs(sound.peak - 0.5) < 0.01, `peak ${sound.peak}`);
});

test("a zero-gain definition reports silent, and its WAV holds no samples, though the package leaves a -80 dB floor", async () => {
  const sound = await renderer.render({ source: { type: "noise" }, gain: 0 });
  assert.deepEqual({ silent: sound.silent, seconds: sound.seconds, peak: sound.peak, rms: sound.rms, clips: sound.clips, bytes: sound.wav.length }, { silent: true, seconds: 0, peak: 0, rms: 0, clips: false, bytes: 44 });
  assert.deepEqual(sound.outline, Array.from({ length: 64 }, () => 0));
});

test("sixteen zero-gain layers in phase still report silent, though each leaves the package's -80 dB floor", async () => {
  const hushed = { source: { type: "square", frequency: 220 }, envelope: { decay: 0.1 }, gain: 0 };
  const sound = await renderer.render({ layers: Array.from({ length: 16 }, () => hushed) });
  assert.deepEqual({ silent: sound.silent, seconds: sound.seconds, bytes: sound.wav.length }, { silent: true, seconds: 0, bytes: 44 });
});

test("noise renders differently each time, so a render is a record, not a recipe", async () => {
  const definition = { source: { type: "noise" }, envelope: { decay: 0.05 }, gain: 0.5 };
  const [one, two] = [await renderer.render(definition), await renderer.render(definition)];
  assert.notDeepEqual(one.wav, two.wav);
});
