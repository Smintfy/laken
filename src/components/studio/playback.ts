// Replay of the selected asset's painting steps. The state remembers which asset it belongs
// to: once the selection moves on, it reads as "finished image, paused" without a reset effect.

export const SPEEDS = ["auto", 4, 15, 60, 240] as const;
export type Speed = (typeof SPEEDS)[number];

export type Playback = {
  target: string | null;
  /** null shows the last step. */
  step: number | null;
  playing: boolean;
  speed: Speed;
  /** The store's `replay` counter this state has answered. */
  cue: number;
};

export type PlaybackAction =
  | { type: "seek"; target: string | null; step: number; last: number }
  | { type: "play"; target: string | null; last: number }
  | { type: "pause" }
  | { type: "advance"; target: string | null; by: number; last: number }
  | { type: "speed"; speed: Speed }
  | { type: "replay"; target: string | null; cue: number };

export function createPlayback(cue: number): Playback {
  return { target: null, step: null, playing: false, speed: "auto", cue };
}

/** The step on screen and whether it is advancing, for the asset `target` with steps 0..last. */
export function resolvePlayback(state: Playback, target: string | null, last: number) {
  const mine = state.target === target;
  const step = mine && state.step !== null ? Math.min(Math.max(state.step, 0), last) : last;
  return { step, playing: mine && state.playing, atEnd: step >= last };
}

/** Steps per second. Auto paints the whole build in about three seconds. */
export function stepsPerSecond(speed: Speed, count: number): number {
  return speed === "auto" ? Math.max(8, count / 3) : speed;
}

export function playbackReducer(state: Playback, action: PlaybackAction): Playback {
  switch (action.type) {
    case "seek":
      // The last step is stored as null so the view stays on the finished image when a rebuild adds steps.
      return { ...state, target: action.target, step: action.step >= action.last ? null : Math.max(0, action.step), playing: false };
    case "play": {
      const { step } = resolvePlayback(state, action.target, action.last);
      if (action.last <= 0) { return state; }
      return { ...state, target: action.target, step: step >= action.last ? 0 : step, playing: true };
    }
    case "pause":
      return state.playing ? { ...state, playing: false } : state;
    case "advance": {
      if (state.target !== action.target || !state.playing) { return state; }
      const next = (state.step ?? action.last) + action.by;
      return next >= action.last
        ? { ...state, step: null, playing: false }
        : { ...state, step: next };
    }
    case "speed":
      return { ...state, speed: action.speed };
    case "replay":
      return { ...state, target: action.target, step: 0, playing: true, cue: action.cue };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
