export const SPEEDS = [0.25, 0.5, 1, 2] as const;
export type Speed = (typeof SPEEDS)[number];

export type Playback = {
  target: string | null;
  frame: number;
  paused: boolean;
  speed: Speed;
  cue: number;
};

export type PlaybackAction =
  | { type: "seek"; target: string | null; frame: number }
  | { type: "toggle"; target: string | null; frames: number }
  | { type: "advance"; target: string | null; frames: number }
  | { type: "speed"; speed: Speed }
  | { type: "repaint"; target: string | null; cue: number };

export function createPlayback(cue: number): Playback {
  return { target: null, frame: 0, paused: false, speed: 1, cue };
}

function own(state: Playback, target: string | null): Playback {
  return state.target === target ? state : { ...state, target, frame: 0, paused: false };
}

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), Math.max(max, 0));

export function resolvePlayback(state: Playback, target: string | null, frames: number) {
  const { frame, paused } = own(state, target);
  return { frame: clamp(frame, frames - 1), playing: !paused && frames > 1 };
}

export function frameDelay(ms: number, speed: Speed): number {
  return Math.max(20, ms / speed);
}

export function playbackReducer(state: Playback, action: PlaybackAction): Playback {
  switch (action.type) {
    case "seek":
      return { ...own(state, action.target), frame: action.frame, paused: true };
    case "toggle": {
      const owned = own(state, action.target);
      return action.frames < 2 ? state : { ...owned, paused: !owned.paused };
    }
    case "advance": {
      const owned = own(state, action.target);
      if (owned.paused || action.frames < 2) { return state; }
      return { ...owned, frame: (clamp(owned.frame, action.frames - 1) + 1) % action.frames };
    }
    case "speed":
      return { ...state, speed: action.speed };
    case "repaint":
      return { ...state, target: action.target, frame: 0, paused: false, cue: action.cue };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
