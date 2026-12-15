// Replay of the selected asset's painting steps. The state remembers which asset it belongs
// to: once the selection moves on, it reads as "finished image, paused" without a reset effect.

export const SPEEDS = ["auto", 4, 15, 60, 240] as const;
export type Speed = (typeof SPEEDS)[number];

type Answered = {
  target: string | null;
  speed: Speed;
  /** The store's `replay` counter this state has answered. */
  cue: number;
};

/** Ended shows the last step, so the view stays on the finished image when a rebuild adds steps. */
export type Playback =
  | (Answered & { status: "playing"; step: number })
  | (Answered & { status: "paused"; step: number })
  | (Answered & { status: "ended" });

export type PlaybackAction =
  | { type: "seek"; target: string | null; step: number; last: number }
  | { type: "play"; target: string | null; last: number }
  | { type: "pause" }
  | { type: "advance"; target: string | null; by: number; last: number }
  | { type: "speed"; speed: Speed }
  | { type: "replay"; target: string | null; cue: number };

export function createPlayback(cue: number): Playback {
  return { status: "ended", target: null, speed: "auto", cue };
}

/** The step on screen and whether it is advancing, for the asset `target` with steps 0..last. */
export function resolvePlayback(state: Playback, target: string | null, last: number) {
  const mine = state.target === target;
  const step = mine && state.status !== "ended" ? Math.min(Math.max(state.step, 0), last) : last;
  return { step, playing: mine && state.status === "playing", atEnd: step >= last };
}

/** Steps per second. Auto paints the whole build in about three seconds. */
export function stepsPerSecond(speed: Speed, count: number): number {
  return speed === "auto" ? Math.max(8, count / 3) : speed;
}

export function playbackReducer(state: Playback, action: PlaybackAction): Playback {
  const { speed, cue } = state;
  switch (action.type) {
    case "seek": {
      const { target, step, last } = action;
      return step >= last ? { status: "ended", target, speed, cue } : { status: "paused", target, step: Math.max(0, step), speed, cue };
    }
    case "play": {
      if (action.last <= 0) { return state; }
      const { step } = resolvePlayback(state, action.target, action.last);
      return { status: "playing", target: action.target, step: step >= action.last ? 0 : step, speed, cue };
    }
    case "pause":
      return state.status === "playing" ? { ...state, status: "paused" } : state;
    case "advance": {
      if (state.status !== "playing" || state.target !== action.target) { return state; }
      const next = state.step + action.by;
      return next >= action.last ? { status: "ended", target: state.target, speed, cue } : { ...state, step: next };
    }
    case "speed":
      return { ...state, speed: action.speed };
    case "replay":
      return { status: "playing", target: action.target, step: 0, speed, cue: action.cue };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
