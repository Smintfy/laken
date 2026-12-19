import type { SoundFacts } from "@laken/sound/core/stats";

export const decibels = (level: number) => (level <= 0 ? "-inf" : (20 * Math.log10(level)).toFixed(1));

export const soundLength = (seconds: number) => `${Number(seconds.toFixed(2))} s`;

const rounded = (value: number, places: number) => Number(value.toFixed(places));

/** A sound's facts in one line: its length, peak and RMS, and whether it clips. */
export function factsLine({ seconds, peak, rms, clips }: Pick<SoundFacts, "seconds" | "peak" | "rms" | "clips">): string {
  const clipping = clips ? "it clips: some samples went past full scale and are clamped in the WAV, so lower a gain" : "no clipping";
  return `${rounded(seconds, 3)} s long, peak ${rounded(peak, 3)} (${decibels(peak)} dBFS), RMS ${rounded(rms, 3)} (${decibels(rms)} dBFS), ${clipping}.`;
}
