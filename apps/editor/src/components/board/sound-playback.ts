import { defineReducerMachine } from "glimse/reducer";
import { messageOf } from "@laken/engine/core/errors";

import type { NodeId } from "../../lib/board/doc.ts";

export type PlaybackState =
  | { status: "idle" }
  | { status: "loading"; node: NodeId; take: string }
  | { status: "playing"; node: NodeId; take: string }
  | { status: "failed"; node: NodeId; error: string };

export type PlaybackEvent =
  | { type: "toggle"; node: NodeId; take: string }
  | { type: "loaded" }
  | { type: "ended" }
  | { type: "fail"; error: string };

export interface Playback {
  /** Fetches and decodes the take, once: it is kept by take id. */
  load(node: NodeId, take: string): Promise<void>;
  /** Starts the decoded take and calls `ended` when it stops by itself. Returns what stops it early. */
  play(take: string, ended: () => void): () => void;
}

/** What a card shows for its own take: the board plays one sound at a time, so every other card is idle. */
export type CardPlayback = { status: "idle" } | { status: "loading" } | { status: "playing" } | { status: "failed"; error: string };

export function cardPlayback(state: PlaybackState, node: NodeId, take: string | null): CardPlayback {
  if (state.status === "idle" || state.node !== node) { return { status: "idle" }; }
  if (state.status === "failed") { return { status: "failed", error: state.error }; }
  return state.take === take ? { status: state.status } : { status: "idle" };
}

type Toggle = Extract<PlaybackEvent, { type: "toggle" }>;

const load = (_state: PlaybackState, { node, take }: Toggle): PlaybackState => ({ status: "loading", node, take });
const stop = (): PlaybackState => ({ status: "idle" });

/**
 * The events a press of play sends: a toggle stops what loads or plays, so another sound sends a second toggle in the
 * same batch, which leaves the state and enters it again and so starts its effect afresh.
 */
export function togglesFor(state: PlaybackState, node: NodeId, take: string): Array<Toggle> {
  const toggle: Toggle = { type: "toggle", node, take };
  const busy = state.status === "loading" || state.status === "playing";
  return busy && (state.node !== node || state.take !== take) ? [toggle, toggle] : [toggle];
}

export const playbackMachine = defineReducerMachine<PlaybackState, PlaybackEvent, Playback>()({
  id: "sound-playback",
  discriminant: "status",
  states: {
    idle: { on: { toggle: load } },
    loading: {
      on: {
        toggle: stop,
        loaded: ({ node, take }) => ({ status: "playing", node, take }),
        fail: ({ node }, { error }) => ({ status: "failed", node, error }),
      },
      effect: ({ node, take }, send, input) => {
        let live = true;
        input().load(node, take).then(
          () => { if (live) { send({ type: "loaded" }); } },
          (error: unknown) => { if (live) { send({ type: "fail", error: `Could not play: ${messageOf(error)}` }); } },
        );
        return () => { live = false; };
      },
    },
    playing: {
      on: { toggle: stop, ended: stop },
      effect: ({ take }, send, input) => input().play(take, () => send({ type: "ended" })),
    },
    failed: { on: { toggle: load } },
  },
});

/** Fetches each take's WAV from the host once, decodes it, and plays it through one AudioContext made on the first play. */
export function webPlayback(fetchWav: (node: NodeId) => Promise<{ take: string; wav: Uint8Array }>): Playback {
  let context: AudioContext | null = null;
  const decoded = new Map<string, Promise<AudioBuffer>>();
  const kept = new Map<string, AudioBuffer>();
  const audio = () => {
    context ??= new AudioContext();
    return context;
  };
  return {
    load(node, take) {
      const playing = audio();
      // A context made outside a click starts suspended; it plays once resumed from one.
      if (playing.state === "suspended") { void playing.resume(); }
      let buffer = decoded.get(take);
      if (buffer === undefined) {
        buffer = fetchWav(node).then(async ({ take: got, wav }) => {
          if (got !== take) { throw new Error("the sound changed while it loaded. Press play again"); }
          const bytes = new Uint8Array(wav);
          const done = await playing.decodeAudioData(bytes.buffer);
          kept.set(take, done);
          return done;
        });
        decoded.set(take, buffer);
        buffer.catch(() => decoded.delete(take));
      }
      return buffer.then(() => undefined);
    },
    play(take, ended) {
      const buffer = kept.get(take);
      if (buffer === undefined) { return () => {}; }
      const source = audio().createBufferSource();
      source.buffer = buffer;
      source.connect(audio().destination);
      source.addEventListener("ended", ended, { once: true });
      source.start();
      return () => {
        source.removeEventListener("ended", ended);
        source.stop();
        source.disconnect();
      };
    },
  };
}
