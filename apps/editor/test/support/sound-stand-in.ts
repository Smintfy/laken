import { SAMPLE_RATE } from "@laken/sound/core/schema";
import type { SoundDefinition } from "@laken/sound/core/schema";
import { measure, shape } from "@laken/sound/core/stats";
import type { SoundRender } from "@laken/sound/core/stats";
import type { SoundRendering } from "../../src/lib/board/sounds.ts";

function wavOf(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, word: string) => { for (let i = 0; i < word.length; i++) { view.setUint8(at + i, word.charCodeAt(i)); } };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), true));
  return bytes;
}

const gainOf = (definition: SoundDefinition) => ("layers" in definition ? definition.layers.reduce((sum, layer) => sum + (layer.gain ?? 1), 0) : (definition.gain ?? 1));

/**
 * A stand-in for the host's renderer child, not a synthesizer: every definition plays a 440 Hz sine
 * for a quarter second at the sum of its gains, so a gain of 0 renders silent and one above 1 clips.
 * The facts are measured from those samples as the real renderer measures its own.
 */
export function standInRenderer() {
  const rendered: Array<SoundDefinition> = [];
  let hold: Promise<void> | null = null;
  const renderer: SoundRendering = {
    render: async (definition) => {
      rendered.push(definition);
      await hold;
      const gain = gainOf(definition);
      const samples = shape(Float32Array.from({ length: SAMPLE_RATE / 4 }, (_, i) => gain * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE)));
      const render: SoundRender = { wav: wavOf(samples), ...measure(samples) };
      return render;
    },
  };
  return { renderer, rendered, holdUntil: (released: Promise<void>) => { hold = released; } };
}
