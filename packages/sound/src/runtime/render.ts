import { audibleLength } from "../core/length.ts";
import { MAX_SECONDS } from "../core/schema.ts";
import type { SoundDefinition } from "../core/schema.ts";
import { measure, shape } from "../core/stats.ts";
import type { SoundRender } from "../core/stats.ts";
import { encodeWav } from "../core/wav.ts";
import { synthesize } from "./synth.ts";

export async function renderSound(definition: SoundDefinition): Promise<SoundRender> {
  const samples = shape(await synthesize(definition, Math.min(MAX_SECONDS, audibleLength(definition))));
  return { wav: encodeWav(samples), ...measure(samples) };
}
