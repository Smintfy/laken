import { renderToBuffer } from "@web-kits/audio";
import { SAMPLE_RATE } from "../core/schema.ts";
import type { SoundDefinition } from "../core/schema.ts";
import "./web-audio.ts";

export async function synthesize(definition: SoundDefinition, seconds: number): Promise<Float32Array> {
  const buffer = await renderToBuffer(definition, { duration: seconds, sampleRate: SAMPLE_RATE, numberOfChannels: 1 });
  return buffer.getChannelData(0).slice();
}
