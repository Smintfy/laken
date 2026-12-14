import { emptyPixels, isBlank, paint } from "./sprite";
import type { Pixels, Point } from "./sprite";

const HISTORY_LIMIT = 200;

export type DocState = {
  pixels: Pixels;
  past: ReadonlyArray<Pixels>;
  future: ReadonlyArray<Pixels>;
  strokeBase: Pixels | null;
};

export type DocAction =
  | { type: "strokeStart" }
  | { type: "paint"; points: ReadonlyArray<Point>; color: string | null }
  | { type: "strokeEnd" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" };

export function createDoc(pixels: Pixels): DocState {
  return { pixels, past: [], future: [], strokeBase: null };
}

function commit(state: DocState, previous: Pixels, pixels: Pixels): DocState {
  return {
    pixels,
    past: [...state.past, previous].slice(-HISTORY_LIMIT),
    future: [],
    strokeBase: null,
  };
}

export function docReducer(state: DocState, action: DocAction): DocState {
  switch (action.type) {
    case "strokeStart":
      return state.strokeBase === null ? { ...state, strokeBase: state.pixels } : state;
    case "paint": {
      if (state.strokeBase === null) { return state; }
      const pixels = paint(state.pixels, action.points, action.color);
      return pixels === state.pixels ? state : { ...state, pixels };
    }
    case "strokeEnd":
      if (state.strokeBase === null) { return state; }
      if (state.strokeBase === state.pixels) { return { ...state, strokeBase: null }; }
      return commit(state, state.strokeBase, state.pixels);
    case "undo": {
      const previous = state.past.at(-1);
      if (state.strokeBase !== null || previous === undefined) { return state; }
      return {
        pixels: previous,
        past: state.past.slice(0, -1),
        future: [state.pixels, ...state.future],
        strokeBase: null,
      };
    }
    case "redo": {
      if (state.strokeBase !== null || state.future.length === 0) { return state; }
      return {
        pixels: state.future[0],
        past: [...state.past, state.pixels],
        future: state.future.slice(1),
        strokeBase: null,
      };
    }
    case "clear":
      if (state.strokeBase !== null || isBlank(state.pixels)) { return state; }
      return commit(state, state.pixels, emptyPixels());
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
