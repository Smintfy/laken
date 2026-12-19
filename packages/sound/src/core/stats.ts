import { SAMPLE_RATE } from "./schema.ts";

export const OUTLINE_POINTS = 64;
/**
 * -54 dBFS. @web-kits/audio holds every envelope at 0.0001 (-80 dBFS) rather than zero, even at zero
 * gain, so "silent" must sit above that floor summed over LIMITS.layers (16) layers in phase: 0.0016.
 */
export const SILENT_BELOW = 0.002;
const FADE_SECONDS = 0.02;

/** What a render made: the WAV as stored and exported, and facts read from its samples before the 16-bit clamp. */
export interface SoundRender {
  wav: Uint8Array<ArrayBuffer>;
  seconds: number;
  peak: number;
  rms: number;
  /** Some sample went past 1, so the WAV holds it clamped. */
  clips: boolean;
  /** No sample reaches SILENT_BELOW: the WAV holds no samples. */
  silent: boolean;
  /** The peak of each of OUTLINE_POINTS equal spans, each in 0..1: a waveform a card can draw. */
  outline: Array<number>;
}

export type SoundFacts = Omit<SoundRender, "wav">;

function lastHeard(samples: Float32Array): number {
  for (let i = samples.length - 1; i >= 0; i--) {
    if (Math.abs(samples[i]) >= SILENT_BELOW) { return i; }
  }
  return -1;
}

/**
 * The samples a render keeps: trailing silence trimmed, so the file ends when the sound does, and a
 * short fade where the render stopped a sound that could still be heard, so it ends without a click.
 * Throws when a sample is NaN or Infinity, which no WAV can hold.
 */
export function shape(rendered: Float32Array): Float32Array {
  const broken = rendered.findIndex((sample) => !Number.isFinite(sample));
  if (broken !== -1) {
    throw new Error(`the sound broke down: from ${(broken / SAMPLE_RATE).toFixed(3)} s its samples are not numbers (NaN or Infinity). Lower the most extreme value in it, such as a filter's resonance or gain, an FM depth or a feedback, and render it again`);
  }
  const end = lastHeard(rendered) + 1;
  const kept = rendered.slice(0, end);
  const fade = Math.round(FADE_SECONDS * SAMPLE_RATE);
  if (end === rendered.length && end > 0) {
    const from = Math.max(0, end - fade);
    for (let i = from; i < end; i++) { kept[i] *= (end - 1 - i) / (end - from); }
  }
  return kept;
}

export function measure(samples: Float32Array): SoundFacts {
  let peak = 0;
  let squares = 0;
  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
    squares += sample * sample;
  }
  const outline = Array.from({ length: OUTLINE_POINTS }, (_, point) => {
    let loudest = 0;
    const until = Math.floor(((point + 1) * samples.length) / OUTLINE_POINTS);
    for (let i = Math.floor((point * samples.length) / OUTLINE_POINTS); i < until; i++) { loudest = Math.max(loudest, Math.abs(samples[i])); }
    return Math.min(1, loudest);
  });
  return {
    seconds: samples.length / SAMPLE_RATE,
    peak,
    rms: samples.length === 0 ? 0 : Math.sqrt(squares / samples.length),
    clips: peak > 1,
    silent: peak < SILENT_BELOW,
    outline,
  };
}
