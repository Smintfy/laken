import { defineReducerMachine } from "glimse/reducer";

import { emptyPixels, isBlank, paint } from "./sprite.ts";
import type { Pixels, Point } from "./sprite.ts";

const HISTORY_LIMIT = 200;

type History = {
  pixels: Pixels;
  past: ReadonlyArray<Pixels>;
  future: ReadonlyArray<Pixels>;
};

/** While a stroke is drawn, `base` is the sprite as it was when the stroke started: undo goes back to it in one step. */
export type DocState = (History & { status: "idle" }) | (History & { status: "stroking"; base: Pixels });

export type DocAction =
  | { type: "strokeStart" }
  | { type: "paint"; points: ReadonlyArray<Point>; color: string | null }
  | { type: "strokeEnd" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" };

export function createDoc(pixels: Pixels): DocState {
  return { status: "idle", pixels, past: [], future: [] };
}

function commit(state: History, previous: Pixels, pixels: Pixels): DocState {
  return { status: "idle", pixels, past: [...state.past, previous].slice(-HISTORY_LIMIT), future: [] };
}

/** Undo, redo and clear wait until a stroke ends. */
export const spriteMachine = defineReducerMachine<DocState, DocAction>()({
  id: "sprite",
  discriminant: "status",
  states: {
    idle: {
      on: {
        strokeStart: (state) => ({ ...state, status: "stroking", base: state.pixels }),
        undo: (state) => {
          const previous = state.past.at(-1);
          if (previous === undefined) { return state; }
          return { status: "idle", pixels: previous, past: state.past.slice(0, -1), future: [state.pixels, ...state.future] };
        },
        redo: (state) => {
          if (state.future.length === 0) { return state; }
          return { status: "idle", pixels: state.future[0], past: [...state.past, state.pixels], future: state.future.slice(1) };
        },
        clear: (state) => (isBlank(state.pixels) ? state : commit(state, state.pixels, emptyPixels())),
      },
    },
    stroking: {
      on: {
        paint: (state, event) => {
          const pixels = paint(state.pixels, event.points, event.color);
          return pixels === state.pixels ? state : { ...state, pixels };
        },
        strokeEnd: ({ base, pixels, past, future }) => (base === pixels ? { status: "idle", pixels, past, future } : commit({ pixels, past, future }, base, pixels)),
      },
    },
  },
});
