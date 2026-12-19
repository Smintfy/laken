import type { SoundDefinition, SoundEffect, SoundLayer } from "./schema.ts";

/** @web-kits/audio gives a layer with no envelope a half-second fade. */
const DEFAULT_ENVELOPE_SECONDS = 0.5;
/** @web-kits/audio stops each source this long after its envelope ends. */
const SOURCE_RUNS_ON = 0.1;
/** Filters and short delay lines ring briefly after their input stops. */
const RING = 0.05;
/** A feedback loop is heard until it has fallen by 60 dB. */
const FADED = 0.001;

const echoes = (feedback: number) => (feedback > 0 ? Math.ceil(Math.log(FADED) / Math.log(feedback)) : 0);

/** How long an effect keeps sounding after its input stops, from @web-kits/audio's defaults. Every other effect stops with its input. */
function effectTail(effect: SoundEffect): number {
  switch (effect.type) {
    case "reverb": return (effect.preDelay ?? 0) + (effect.decay ?? 0.5) * (effect.roomSize ?? 1);
    case "delay": return (effect.time ?? 0.25) * (1 + echoes(effect.feedback ?? 0.3));
    case "flanger": return (0.005 + (effect.depth ?? 0.002)) * (1 + echoes(effect.feedback ?? 0.5));
    case "chorus": return 0.016 + (effect.depth ?? 0.003);
    case "vibrato": return 2 * (effect.depth ?? 0.002);
    default: return 0;
  }
}

const chainTail = (effects: ReadonlyArray<SoundEffect> = []) => effects.reduce((sum, effect) => sum + effectTail(effect), 0);

/** When a layer's envelope ends: the length the definition asks for, before any tail. */
export function layerEnd({ delay = 0, envelope }: SoundLayer): number {
  if (envelope === undefined) { return delay + DEFAULT_ENVELOPE_SECONDS; }
  return delay + (envelope.attack ?? 0) + envelope.decay + (envelope.release ?? 0);
}

const layers = (definition: SoundDefinition): ReadonlyArray<SoundLayer> => ("layers" in definition ? definition.layers : [definition]);

/** How long the sound can be heard, tails included, before the cap. */
export function audibleLength(definition: SoundDefinition): number {
  const end = Math.max(...layers(definition).map((layer) => layerEnd(layer) + SOURCE_RUNS_ON + chainTail(layer.effects)));
  return end + ("layers" in definition ? chainTail(definition.effects) : 0) + RING;
}
