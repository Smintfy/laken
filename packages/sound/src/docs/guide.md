# Writing a sound for Laken

A sound in Laken is a JSON definition that Laken renders once into a WAV: mono, 44100 Hz, 16-bit, at most 5 seconds. You write the definition with `write_sound`; Laken checks it, renders it, stores the WAV in a sound node and answers with what it measured. The WAV is kept and never rendered again, so a sound with noise or reverb sounds the same every time it is played or exported.

This guide says how each part of a definition behaves. It does not say what a sound should sound like: that is up to the user and you.

## The shape of a definition

A definition is either one **layer**:

```json
{ "source": { "type": "sine", "frequency": 440 }, "envelope": { "decay": 0.3 }, "gain": 0.5 }
```

or several layers played together, with optional effects on their sum:

```json
{
  "layers": [
    { "source": { "type": "square", "frequency": 660 }, "envelope": { "decay": 0.08 }, "gain": 0.3 },
    { "source": { "type": "square", "frequency": 990 }, "envelope": { "decay": 0.2 }, "gain": 0.3, "delay": 0.08 }
  ],
  "effects": [{ "type": "reverb", "decay": 0.4, "mix": 0.2 }]
}
```

Every object is strict: a field the guide does not list is refused, with its path. A layer has these fields, and only `source` is required:

| Field | What it is |
| --- | --- |
| `source` | What makes the sound (see Sources). |
| `filter` | One filter, or a list of up to 4 applied in order (see Filters). |
| `envelope` | How the layer's volume rises and falls (see Envelope). Without one, the layer starts at full gain and fades out over about half a second. |
| `gain` | The layer's peak volume, 0 to 1. Default 0.5. |
| `delay` | Seconds from the start of the sound to the start of this layer, 0 to 5. Use it to put notes one after another. |
| `lfo` | One LFO, or a list of up to 4 (see LFOs). |
| `effects` | Up to 8 effects on this layer, applied in order after its envelope (see Effects). |

A multi-layer sound has `layers` (1 to 16 layers) and `effects` (up to 8, applied to the sum of the layers). Nothing else.

## Sources

Every layer has one `source`, chosen by its `type`.

**`sine`, `triangle`, `square`, `sawtooth`**: an oscillator of that wave.
- `frequency`: Hz, 20 to 20000, or a sweep `{ "start": Hz, "end": Hz }` that glides from start to end over the layer's envelope.
- `detune`: cents, -2400 to 2400 (100 cents is a semitone). Optional.
- `fm`: frequency modulation, optional. `ratio` (0.01 to 32) sets the modulator's frequency as a multiple of the start frequency; `depth` (0 to 20000) is how many Hz the modulator swings the frequency up and down. A whole-number ratio keeps the result harmonic; other ratios give inharmonic, metallic partials. Large depths are harsh and can alias.

A sine has no overtones; a triangle has a few weak ones; a square has odd overtones; a sawtooth has all of them and is the brightest. Bright waves carry more energy above a filter's cutoff, so filters change them more.

**`noise`**: random samples.
- `color`: `white` (flat, hiss), `pink` (softer highs), or `brown` (mostly low rumble). Default `white`.

Noise has no frequency: give it a filter to shape it. A `frequency` or `detune` LFO does nothing on noise.

**`wavetable`**: a wave built from harmonics.
- `harmonics`: 1 to 64 amplitudes, -1 to 1, the first for the fundamental, the second for twice its frequency, and so on. `[1, 0, 0.33, 0, 0.2]` is close to a square; `[1, 0.5, 0.33, 0.25]` is close to a sawtooth.
- `frequency`: as for an oscillator, a number or a sweep.

Laken loads no audio files: there is no `sample`, `stream`, `constant`, `iir` filter, `convolver` or `pan`, and the error says so if you use one.

## Envelope

The envelope shapes a layer's volume over time. Only `decay` is required.

| Field | Range | What it does |
| --- | --- | --- |
| `attack` | 0 to 5 s | Rises in a straight line from silence to `gain`. Default 0, a sudden start. |
| `decay` | 0.001 to 5 s | Falls from `gain` towards `sustain`. The fall is exponential: after `decay` seconds the level is about 5% of the way from the sustain level up. |
| `sustain` | 0 to 1 | The level the decay falls towards, as a fraction of `gain`. Default 0: the layer fades to silence. |
| `release` | 0 to 5 s | Starts when the decay ends and fades to silence, exponentially. Default 0. |

There is no hold: with a `sustain` above 0, the level stays near it only until `attack + decay` ends and the release begins. Give a layer with a sustain a `release`; without one it holds until its source stops and Laken fades the end.

A short decay (0.02 to 0.1 s) makes a click or a pluck; a long attack makes a swell.

## Filters

A layer's `filter` is one filter or a list of up to 4, run in order before the envelope. Each filter:

- `type`: `lowpass` (keeps what is below `frequency`), `highpass` (keeps what is above), `bandpass` (keeps a band around it), `notch` (removes a band around it), `allpass` (keeps everything but shifts its phase; mostly useful with an LFO), `peaking` (raises or lowers a band by `gain`), `lowshelf` (raises or lowers everything below by `gain`), `highshelf` (raises or lowers everything above by `gain`).
- `frequency`: the cutoff or centre, 20 to 20000 Hz.
- `resonance`: the filter's Q, 0.0001 to 100, default 1. Above about 5 a lowpass or highpass rings at its cutoff and gets louder there; high values can push the peak past full scale.
- `gain`: dB, -40 to 40, for `peaking`, `lowshelf` and `highshelf` only.
- `envelope`: sweeps the cutoff once. `attack` (0 to 5 s, default 0) ramps it in a straight line from `frequency` to `peak` (20 to 20000 Hz); then it falls exponentially back to `frequency` over `decay` (0.001 to 5 s).

## LFOs

An LFO wobbles one value of its layer. A layer takes one LFO or a list of up to 4.

- `type`: `sine`, `triangle`, `square` or `sawtooth`, the shape of the wobble.
- `frequency`: how fast, 0.01 to 1000 Hz. Below about 20 Hz you hear a wobble; above it, a change of tone.
- `depth`: how far, 0 to 20000, in the target's own unit.
- `target`: what it moves:
  - `frequency`: the source's frequency, in Hz (depth 20 is a swing of 20 Hz each way). Vibrato.
  - `detune`: the source's detune, in cents.
  - `gain`: the layer's volume, as a linear amount added to and taken from the envelope's level. Keep it at or below the layer's `gain`. Tremolo.
  - `filter.frequency`: the first filter's cutoff, in Hz.
  - `filter.detune`: the first filter's cutoff, in cents.
  - `filter.Q`: the first filter's resonance.
  - `filter.gain`: the first filter's gain, in dB.

The `filter.*` targets move only the first filter of the layer, and do nothing on a layer without one.

## Effects

Effects run in the order listed: on one layer (its `effects`) or on the sum of all layers (the multi-layer `effects`). Up to 8 in each list. Every field but `type` is optional, and `mix` is always 0 (dry) to 1 (wet).

| Type | Fields (range, default) | What it does |
| --- | --- | --- |
| `reverb` | `decay` 0.01 to 5 s (0.5), `preDelay` 0 to 1 s (0), `damping` 0 to 1 (0), `roomSize` 0.1 to 2 (1), `mix` (0.3) | A room. The tail lasts `preDelay + decay × roomSize`. Damping darkens the tail. Its noise is random, which is why a render is kept. |
| `delay` | `time` 0.001 to 2 s (0.25), `feedback` 0 to 0.95 (0.3), `feedbackFilter` `{ type, frequency, Q }`, `mix` (0.3) | Echoes, each `time` after the last and `feedback` times as loud. A lowpass `feedbackFilter` darkens each echo. |
| `distortion` | `amount` 0 to 1000 (50), `mix` (0.5) | Clips the wave softly. Raises loudness and adds overtones. |
| `chorus` | `rate` 0.01 to 50 Hz (1.5), `depth` 0 to 0.01 s (0.003), `mix` (0.3) | Thickens with slightly delayed, wobbling copies. |
| `flanger` | `rate` 0.01 to 50 Hz (0.5), `depth` 0 to 0.004 s (0.002), `feedback` 0 to 0.95 (0.5), `mix` (0.5) | A sweeping comb, from a very short delay. |
| `phaser` | `rate` 0.01 to 50 Hz (0.5), `depth` 0 to 10000 Hz (1000), `stages` 1 to 12 (4), `feedback` 0 to 0.95 (0.5), `mix` (0.5) | Sweeping notches from allpass stages. |
| `tremolo` | `rate` 0.01 to 50 Hz (4), `depth` 0 to 1 (0.5) | Volume wobble. |
| `vibrato` | `rate` 0.01 to 50 Hz (5), `depth` 0 to 0.01 s (0.002) | Pitch wobble from a moving delay. |
| `bitcrusher` | `bits` 1 to 16 (8), `sampleRateReduction` 1 to 64 (1), `mix` (1) | Fewer levels and a lower sample rate: grit and aliasing. |
| `compressor` | `threshold` -100 to 0 dB (-24), `knee` 0 to 40 dB (30), `ratio` 1 to 20 (4), `attack` 0 to 1 s (0.003), `release` 0 to 1 s (0.25) | Turns down what goes above the threshold. Use it to tame peaks. |
| `eq` | `bands`: 1 to 8 of `{ type, frequency, gain, Q }`, type `lowshelf`, `highshelf` or `peaking`, gain -40 to 40 dB, Q default 1 | Several shelf or peaking filters in one. |
| `gain` | `value` 0 to 4 (required) | Multiplies the level. Above 1 it makes the sound louder and can make it clip. |

## Limits

| Limit | Value |
| --- | --- |
| Layers in a sound | 16 |
| Effects in one list | 8 |
| Filters on a layer | 4 |
| LFOs on a layer | 4 |
| Harmonics in a wavetable | 64 |
| Bands in an eq | 8 |
| Length | 5 seconds |

## How long a sound is

Laken works out the length from the definition, renders that long, then trims the silence at the end:

1. Each layer's envelope ends at `delay + attack + decay + release` (or `delay + 0.5` without an envelope). A layer whose envelope would end after 5 seconds is refused: shorten its delay or envelope.
2. Its source keeps running 0.1 s after that, and its effects add their tails: reverb `preDelay + decay × roomSize`, delay `time` for each echo until the echoes have fallen by 60 dB, and a few milliseconds for chorus, flanger and vibrato.
3. The longest layer, plus the tails of the sound's own effects, plus 0.05 s for filters to ring, is how long Laken renders, but never more than 5 seconds. A tail cut off at 5 seconds gets a short fade.
4. Everything after the last sample louder than -54 dBFS is trimmed, so the file ends where the sound becomes inaudible. A layer with a decay of 0.3 s and no release usually still sounds when its source stops at 0.4 s, so its file is about 0.4 s long and ends with Laken's short fade.

## What Laken tells you about a sound

`write_sound` answers with the facts it measured from the render:

- **length**: seconds, after the trim.
- **peak**: the loudest sample, before the WAV's 16-bit clamp, and in dBFS (0 dBFS is full scale).
- **RMS**: the average loudness, and in dBFS. Two sounds with the same peak can have very different RMS: a click is mostly silence.
- **clips**: some sample went past full scale. Laken stores the sound, but those samples are clamped in the WAV and sound harsh. Lower a gain and write it again.
- **silent**: no sample reaches -54 dBFS. Laken stores nothing and says so.

`look` on a sound node gives these facts and the definition as JSON, so you can change one value and write it again.

## Headroom

Layers add up. Two layers at gain 0.6 that peak together reach 1.2 and clip. Keep the sum of the gains of layers that sound at the same time below about 0.9, or check the peak in the answer.

Some parts raise the peak past what the gains suggest: a resonant filter, a `peaking` or shelf boost, `distortion`, a `gain` effect above 1, and feedback near 0.95. Noise is random, so its peak changes from one render to the next even with the same definition: keep a noise layer's gain where a few dB more would still not clip. A `compressor` at the end of the sound's effects keeps peaks down.

## Worked examples

A short downward sweep:

```json
{ "source": { "type": "square", "frequency": { "start": 880, "end": 220 } }, "envelope": { "decay": 0.15 }, "gain": 0.35 }
```

A noise burst through a lowpass that closes:

```json
{
  "source": { "type": "noise", "color": "white" },
  "filter": { "type": "lowpass", "frequency": 300, "resonance": 2, "envelope": { "peak": 6000, "decay": 0.12 } },
  "envelope": { "decay": 0.18 },
  "gain": 0.5
}
```

Three notes one after another, each its own layer with a `delay`:

```json
{
  "layers": [
    { "source": { "type": "triangle", "frequency": 523.25 }, "envelope": { "decay": 0.12 }, "gain": 0.4 },
    { "source": { "type": "triangle", "frequency": 659.25 }, "envelope": { "decay": 0.12 }, "gain": 0.4, "delay": 0.09 },
    { "source": { "type": "triangle", "frequency": 783.99 }, "envelope": { "decay": 0.3 }, "gain": 0.4, "delay": 0.18 }
  ]
}
```

A held tone that swells, holds and releases:

```json
{ "source": { "type": "sawtooth", "frequency": 110 }, "filter": { "type": "lowpass", "frequency": 900 }, "envelope": { "attack": 0.2, "decay": 0.4, "sustain": 0.6, "release": 0.5 }, "gain": 0.4 }
```

An inharmonic FM tone with a long decay and a little reverb:

```json
{ "source": { "type": "sine", "frequency": 600, "fm": { "ratio": 3.5, "depth": 400 } }, "envelope": { "decay": 1.2 }, "gain": 0.4, "effects": [{ "type": "reverb", "decay": 0.8, "mix": 0.25 }] }
```

A wavetable tone with vibrato from an LFO:

```json
{ "source": { "type": "wavetable", "harmonics": [1, 0.5, 0.25, 0.12], "frequency": 330 }, "envelope": { "attack": 0.05, "decay": 0.6 }, "gain": 0.4, "lfo": { "type": "sine", "frequency": 6, "depth": 8, "target": "frequency" } }
```

A low thump made of a falling sine and a short click of noise, with a compressor on the sum:

```json
{
  "layers": [
    { "source": { "type": "sine", "frequency": { "start": 150, "end": 45 } }, "envelope": { "decay": 0.25 }, "gain": 0.7 },
    { "source": { "type": "noise", "color": "pink" }, "filter": { "type": "highpass", "frequency": 2000 }, "envelope": { "decay": 0.02 }, "gain": 0.2 }
  ],
  "effects": [{ "type": "compressor", "threshold": -12, "ratio": 4 }]
}
```

An echoing blip, with each echo darker than the last:

```json
{ "source": { "type": "sine", "frequency": 1200 }, "envelope": { "decay": 0.05 }, "gain": 0.4, "effects": [{ "type": "delay", "time": 0.12, "feedback": 0.45, "feedbackFilter": { "type": "lowpass", "frequency": 2500 }, "mix": 0.4 }] }
```

A gritty tone through a bitcrusher, an eq and a phaser:

```json
{
  "source": { "type": "sawtooth", "frequency": 220 },
  "envelope": { "decay": 0.4 },
  "gain": 0.3,
  "effects": [
    { "type": "bitcrusher", "bits": 5, "sampleRateReduction": 4 },
    { "type": "eq", "bands": [{ "type": "lowshelf", "frequency": 200, "gain": -6 }, { "type": "peaking", "frequency": 1500, "gain": 4, "Q": 2 }] },
    { "type": "phaser", "rate": 2, "stages": 6 }
  ]
}
```

A tone thickened by chorus, flanger, vibrato and tremolo, with a notch and an allpass filter, a light distortion and a gain stage:

```json
{
  "source": { "type": "triangle", "frequency": 440, "detune": -10 },
  "filter": [{ "type": "notch", "frequency": 1760 }, { "type": "allpass", "frequency": 800 }, { "type": "bandpass", "frequency": 900, "resonance": 0.7 }, { "type": "highshelf", "frequency": 4000, "gain": -6 }],
  "envelope": { "attack": 0.02, "decay": 0.5 },
  "gain": 0.3,
  "lfo": [{ "type": "triangle", "frequency": 0.5, "depth": 300, "target": "filter.frequency" }, { "type": "square", "frequency": 4, "depth": 0.5, "target": "filter.Q" }],
  "effects": [
    { "type": "chorus", "rate": 1.2, "depth": 0.004, "mix": 0.4 },
    { "type": "flanger", "rate": 0.3, "feedback": 0.4 },
    { "type": "vibrato", "rate": 5, "depth": 0.001 },
    { "type": "tremolo", "rate": 7, "depth": 0.3 },
    { "type": "distortion", "amount": 20, "mix": 0.3 },
    { "type": "gain", "value": 0.8 }
  ]
}
```

A sweep through a peaking filter whose gain an LFO moves, with a detune LFO and a filter.detune LFO:

```json
{
  "source": { "type": "sawtooth", "frequency": 180 },
  "filter": { "type": "peaking", "frequency": 1200, "gain": 6, "resonance": 3 },
  "envelope": { "decay": 0.8 },
  "gain": 0.3,
  "lfo": [
    { "type": "sine", "frequency": 3, "depth": 6, "target": "filter.gain" },
    { "type": "sawtooth", "frequency": 2, "depth": 30, "target": "detune" },
    { "type": "sine", "frequency": 1, "depth": 600, "target": "filter.detune" },
    { "type": "square", "frequency": 8, "depth": 0.15, "target": "gain" }
  ]
}
```

A low rumble: brown noise through a lowshelf, with a long reverb:

```json
{ "source": { "type": "noise", "color": "brown" }, "filter": { "type": "lowshelf", "frequency": 120, "gain": 6 }, "envelope": { "attack": 0.3, "decay": 1.5 }, "gain": 0.5, "effects": [{ "type": "reverb", "decay": 1.5, "roomSize": 1.5, "damping": 0.6, "preDelay": 0.02, "mix": 0.4 }] }
```

## When something is wrong

A refused definition lists every problem as `path: what is wrong`, for example `layers.1.envelope.decay: Too small: expected number to be >=0.001`. Fix each one and write the sound again: nothing was stored. A render that clips is stored, and the answer says it clips. A render that breaks down (a sample becomes NaN or Infinity, usually from an extreme resonance, FM depth or feedback) is refused with the time it happened.
