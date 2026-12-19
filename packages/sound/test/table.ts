export interface Row {
  name: string;
  definition: object;
  /** The shortest and longest the file may be, in seconds. */
  ends: [number, number];
  why: string;
}

const env = (decay: number, attack = 0) => ({ attack, decay });

/** Between them the rows use every source, filter, effect and LFO target the schema allows. */
export const TABLE: ReadonlyArray<Row> = [
  {
    name: "sine sweep with FM and a frequency LFO",
    definition: { source: { type: "sine", frequency: { start: 300, end: 900 }, fm: { ratio: 2, depth: 200 } }, envelope: env(0.2, 0.01), gain: 0.5, lfo: { type: "sine", frequency: 8, depth: 20, target: "frequency" } },
    ends: [0.309, 0.311],
    why: "it ends when its oscillator stops, 0.1 s after its 0.21 s envelope",
  },
  {
    name: "detuned triangle through a lowpass with a filter envelope and a filter.frequency LFO",
    definition: { source: { type: "triangle", frequency: 220, detune: -30 }, filter: { type: "lowpass", frequency: 400, resonance: 4, envelope: { attack: 0.02, peak: 4000, decay: 0.2 } }, envelope: env(0.3), gain: 0.6, lfo: { type: "triangle", frequency: 5, depth: 300, target: "filter.frequency" } },
    ends: [0.4, 0.42],
    why: "its oscillator stops at 0.4 s and the resonant lowpass rings on briefly",
  },
  {
    name: "square through a highpass, a gain LFO and tremolo",
    definition: { source: { type: "square", frequency: 440 }, filter: { type: "highpass", frequency: 200 }, envelope: { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.1 }, gain: 0.3, lfo: { type: "square", frequency: 12, depth: 0.1, target: "gain" }, effects: [{ type: "tremolo", rate: 9, depth: 0.6 }] },
    ends: [0.41, 0.42],
    why: "its oscillator stops 0.1 s after attack, decay and release (0.31 s), and the highpass rings on briefly",
  },
  {
    name: "sawtooth through bandpass and notch, a detune LFO and distortion",
    definition: { source: { type: "sawtooth", frequency: { start: 500, end: 120 } }, filter: [{ type: "bandpass", frequency: 800, resonance: 2 }, { type: "notch", frequency: 1200 }], envelope: env(0.25), gain: 0.4, lfo: { type: "sawtooth", frequency: 6, depth: 50, target: "detune" }, effects: [{ type: "distortion", amount: 30, mix: 0.6 }] },
    ends: [0.35, 0.37],
    why: "its oscillator stops at 0.35 s, and distortion lifts the ringing of the filters for a few milliseconds more",
  },
  {
    name: "white noise through an allpass, a filter.Q LFO and a bitcrusher",
    definition: { source: { type: "noise", color: "white" }, filter: { type: "allpass", frequency: 1000 }, envelope: env(0.15), gain: 0.4, lfo: { type: "sine", frequency: 3, depth: 2, target: "filter.Q" }, effects: [{ type: "bitcrusher", bits: 5, sampleRateReduction: 2 }] },
    ends: [0.1, 0.26],
    why: "five-bit crushing often rounds the fading noise to zero before its source stops at 0.25 s",
  },
  {
    name: "pink noise through a peaking filter, a filter.gain LFO and a compressor",
    definition: { source: { type: "noise", color: "pink" }, filter: { type: "peaking", frequency: 2000, gain: 12, resonance: 1.5 }, envelope: env(0.2), gain: 0.8, lfo: { type: "sine", frequency: 4, depth: 6, target: "filter.gain" }, effects: [{ type: "compressor", threshold: -30, ratio: 8 }] },
    ends: [0.25, 0.32],
    why: "its noise stops at 0.3 s, though the fading noise can dip under -54 dB a little sooner, and the peaking filter rings on briefly",
  },
  {
    name: "brown noise through low and high shelves, a filter.detune LFO and an EQ",
    definition: { source: { type: "noise", color: "brown" }, filter: [{ type: "lowshelf", frequency: 300, gain: 6 }, { type: "highshelf", frequency: 3000, gain: -6 }], envelope: env(0.2), gain: 0.9, lfo: { type: "triangle", frequency: 2, depth: 100, target: "filter.detune" }, effects: [{ type: "eq", bands: [{ type: "peaking", frequency: 500, gain: 4, Q: 2 }, { type: "highshelf", frequency: 6000, gain: -10 }] }] },
    ends: [0.25, 0.32],
    why: "its noise stops at 0.3 s, though the fading noise can dip under -54 dB a little sooner, and the shelves ring on briefly",
  },
  {
    name: "wavetable with a gain stage and vibrato",
    definition: { source: { type: "wavetable", harmonics: [1, 0.5, 0.25, 0.125], frequency: 330 }, envelope: env(0.3), gain: 0.5, effects: [{ type: "gain", value: 1.5 }, { type: "vibrato", rate: 6, depth: 0.003 }] },
    ends: [0.4, 0.41],
    why: "its oscillator stops at 0.4 s and the vibrato delay line holds 6 ms more",
  },
  {
    name: "two layers through chorus, flanger and phaser",
    definition: { layers: [{ source: { type: "square", frequency: 330 }, envelope: env(0.2), gain: 0.3 }, { source: { type: "sine", frequency: 660 }, envelope: env(0.3), gain: 0.3, delay: 0.1 }], effects: [{ type: "chorus", rate: 2, depth: 0.004 }, { type: "flanger", rate: 0.8, feedback: 0.6 }, { type: "phaser", stages: 6, depth: 800, feedback: 0.4 }] },
    ends: [0.5, 0.6],
    why: "the later layer stops at 0.5 s and the feedback of the flanger rings on",
  },
  {
    name: "a blip through reverb",
    definition: { source: { type: "triangle", frequency: 880 }, envelope: env(0.08), gain: 0.5, effects: [{ type: "reverb", decay: 0.8, preDelay: 0.02, damping: 0.4, roomSize: 1.2, mix: 0.5 }] },
    ends: [0.6, 1.21],
    why: "the reverb tail far outlasts the 0.18 s blip, and its random impulse falls under -54 dB before the 1.21 s estimate",
  },
  {
    name: "a blip through a delay with a filter in its feedback",
    definition: { source: { type: "square", frequency: 660 }, envelope: env(0.05), gain: 0.3, effects: [{ type: "delay", time: 0.12, feedback: 0.5, mix: 0.5, feedbackFilter: { type: "lowpass", frequency: 2000, Q: 0.7 } }] },
    ends: [0.85, 1.52],
    why: "echoes every 0.12 s at half volume fall under -54 dB after about seven repeats, before the 1.52 s estimate",
  },
];
