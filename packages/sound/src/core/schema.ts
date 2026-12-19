import { z } from "zod";
import { layerEnd } from "./length.ts";

export const SAMPLE_RATE = 44_100;
export const MAX_SECONDS = 5;

export const LIMITS = { layers: 16, effects: 8, filters: 4, lfos: 4, harmonics: 64, eqBands: 8 } as const;

const between = (min: number, max: number) => z.number().min(min).max(max);
const audible = between(20, 20_000);
const seconds = between(0, MAX_SECONDS);
const mix = between(0, 1);
const q = between(0.0001, 100);
const decibels = between(-40, 40);
const rate = between(0.01, 50);

const BIQUAD_TYPES = ["lowpass", "highpass", "bandpass", "notch", "allpass", "peaking", "lowshelf", "highshelf"] as const;
const biquadType = z.enum(BIQUAD_TYPES);

const frequency = z.union([audible, z.strictObject({ start: audible, end: audible })], { error: "expected a number of Hz from 20 to 20000, or a sweep { \"start\": Hz, \"end\": Hz }" });

const oscillator = z.strictObject({
  type: z.enum(["sine", "triangle", "square", "sawtooth"]),
  frequency,
  detune: between(-2400, 2400).optional(),
  fm: z.strictObject({ ratio: between(0.01, 32), depth: between(0, 20_000) }).optional(),
});

const noise = z.strictObject({
  type: z.literal("noise"),
  color: z.enum(["white", "pink", "brown"]).optional(),
});

const wavetable = z.strictObject({
  type: z.literal("wavetable"),
  harmonics: z.array(between(-1, 1)).min(1).max(LIMITS.harmonics),
  frequency,
});

const NOT_OFFERED: Readonly<Record<string, string>> = {
  sample: "Laken synthesizes every sound and loads no audio files or URLs",
  stream: "Laken renders sounds offline and reads no live input",
  constant: "a constant source makes no sound on its own",
  iir: "use one of the biquad filter types",
  convolver: "Laken loads no impulse files or URLs; use reverb, which needs none",
  pan: "sounds are mono, so there is nothing to pan",
};

function typeNotOffered(what: string, options: ReadonlyArray<string>, given: unknown): string {
  if (typeof given !== "string") { return `expected ${what === "effect" ? "an" : "a"} ${what} object with a "type": one of ${options.join(", ")}`; }
  const why = Object.hasOwn(NOT_OFFERED, given) ? ` (${NOT_OFFERED[given]})` : "";
  return `${what} type ${JSON.stringify(given)} is not available${why}. Use one of: ${options.join(", ")}`;
}

/** The message for an object whose `type` the subset leaves out, or that is no object at all. */
const objectNotOffered = (what: string, options: ReadonlyArray<string>) => ({ input }: { input?: unknown }) =>
  typeNotOffered(what, options, typeof input === "object" && input !== null && "type" in input ? input.type : undefined);

const SOURCE_TYPES = ["sine", "triangle", "square", "sawtooth", "noise", "wavetable"];
const source = z.discriminatedUnion("type", [oscillator, noise, wavetable], { error: objectNotOffered("source", SOURCE_TYPES) });

const filterEnvelope = z.strictObject({
  attack: seconds.optional(),
  peak: audible,
  decay: between(0.001, MAX_SECONDS),
});

const biquad = z.strictObject({
  type: z.enum(BIQUAD_TYPES, { error: ({ input }) => typeNotOffered("filter", BIQUAD_TYPES, input) }),
  frequency: audible,
  resonance: q.optional(),
  gain: decibels.optional(),
  envelope: filterEnvelope.optional(),
});

const envelope = z.strictObject({
  attack: seconds.optional(),
  decay: between(0.001, MAX_SECONDS),
  sustain: between(0, 1).optional(),
  release: seconds.optional(),
});

const lfo = z.strictObject({
  type: z.enum(["sine", "triangle", "square", "sawtooth"]),
  frequency: between(0.01, 1000),
  depth: between(0, 20_000),
  target: z.enum(["frequency", "detune", "gain", "filter.frequency", "filter.detune", "filter.Q", "filter.gain"]),
});

const effectSchemas = [
  z.strictObject({ type: z.literal("reverb"), decay: between(0.01, MAX_SECONDS).optional(), preDelay: between(0, 1).optional(), damping: between(0, 1).optional(), roomSize: between(0.1, 2).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("delay"), time: between(0.001, 2).optional(), feedback: between(0, 0.95).optional(), feedbackFilter: z.strictObject({ type: biquadType, frequency: audible, Q: q.optional() }).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("distortion"), amount: between(0, 1000).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("chorus"), rate: rate.optional(), depth: between(0, 0.01).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("flanger"), rate: rate.optional(), depth: between(0, 0.004).optional(), feedback: between(0, 0.95).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("phaser"), rate: rate.optional(), depth: between(0, 10_000).optional(), stages: z.int().min(1).max(12).optional(), feedback: between(0, 0.95).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("tremolo"), rate: rate.optional(), depth: between(0, 1).optional() }),
  z.strictObject({ type: z.literal("vibrato"), rate: rate.optional(), depth: between(0, 0.01).optional() }),
  z.strictObject({ type: z.literal("bitcrusher"), bits: z.int().min(1).max(16).optional(), sampleRateReduction: between(1, 64).optional(), mix: mix.optional() }),
  z.strictObject({ type: z.literal("compressor"), threshold: between(-100, 0).optional(), knee: between(0, 40).optional(), ratio: between(1, 20).optional(), attack: between(0, 1).optional(), release: between(0, 1).optional() }),
  z.strictObject({ type: z.literal("eq"), bands: z.array(z.strictObject({ type: z.enum(["lowshelf", "highshelf", "peaking"]), frequency: audible, gain: decibels, Q: q.optional() })).min(1).max(LIMITS.eqBands) }),
  z.strictObject({ type: z.literal("gain"), value: between(0, 4) }),
] as const;

export const EFFECT_TYPES = effectSchemas.map((schema) => schema.shape.type.value);

const effect = z.discriminatedUnion("type", effectSchemas, { error: objectNotOffered("effect", EFFECT_TYPES) });
const effects = z.array(effect).max(LIMITS.effects);

const oneOrMore = <T extends z.ZodType>(item: T, max: number) => z.union([item, z.array(item).min(1).max(max)]);

const layer = z.strictObject({
  source,
  filter: oneOrMore(biquad, LIMITS.filters).optional(),
  envelope: envelope.optional(),
  gain: between(0, 1).optional(),
  delay: seconds.optional(),
  lfo: oneOrMore(lfo, LIMITS.lfos).optional(),
  effects: effects.optional(),
});

const multiLayer = z.strictObject({
  layers: z.array(layer).min(1).max(LIMITS.layers),
  effects: effects.optional(),
});

/** The sounds Laken renders: a strict, mono, at most five-second subset of @web-kits/audio's SoundDefinition. */
export const soundDefinitionSchema = z.union([layer, multiLayer]);

export type SoundLayer = z.output<typeof layer>;
export type SoundEffect = z.output<typeof effect>;
export type SoundDefinition = z.output<typeof soundDefinitionSchema>;

export type ParsedSound = { ok: true; definition: SoundDefinition } | { ok: false; problems: Array<string> };

const at = (path: ReadonlyArray<PropertyKey>) => (path.length === 0 ? "(the sound)" : path.map(String).join("."));

/** A branch's issues are worth showing when they are more than "this is not my type at all". */
const fits = (branch: ReadonlyArray<z.core.$ZodIssue>) => branch.some((issue) => issue.path.length > 0 || issue.code !== "invalid_type");

function describe(issue: z.core.$ZodIssue, prefix: ReadonlyArray<PropertyKey> = []): Array<string> {
  const path = [...prefix, ...issue.path];
  if (issue.code === "invalid_union") {
    const fitting = issue.errors.filter(fits);
    if (fitting.length === 1) { return fitting[0].flatMap((inner) => describe(inner, path)); }
  }
  if (issue.code === "unrecognized_keys") { return [`${at(path)}: ${issue.keys.map((key) => JSON.stringify(key)).join(", ")} ${issue.keys.length === 1 ? "is not a field" : "are not fields"} here`]; }
  return [`${at(path)}: ${issue.message}`];
}

const layersPastTheCap = (layers: ReadonlyArray<SoundLayer>, prefix: ReadonlyArray<PropertyKey>): Array<string> => layers.flatMap((one, index) => {
  const end = layerEnd(one);
  if (end <= MAX_SECONDS) { return []; }
  const where = at([...prefix, ...(prefix.length > 0 ? [index] : [])]);
  return [`${where}: this layer runs until ${end.toFixed(3)} s (its delay plus its envelope), past the ${MAX_SECONDS} s a sound may last. Shorten its delay or envelope.`];
});

/** Reads a definition a model or a person wrote: the sound, or every problem as `path: what is wrong`. */
export function parseSoundDefinition(input: unknown): ParsedSound {
  const multi = typeof input === "object" && input !== null && "layers" in input;
  const parsed = (multi ? multiLayer : layer).safeParse(input);
  if (!parsed.success) { return { ok: false, problems: parsed.error.issues.flatMap((issue) => describe(issue)) }; }
  const definition = parsed.data;
  const problems = "layers" in definition ? layersPastTheCap(definition.layers, ["layers"]) : layersPastTheCap([definition], []);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, definition };
}
