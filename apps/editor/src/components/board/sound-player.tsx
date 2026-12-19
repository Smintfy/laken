"use client";

import { useMachineReducer } from "glimse/reducer";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { NodeId } from "@/lib/board/doc";
import { playbackMachine, togglesFor, webPlayback } from "./sound-playback";
import type { PlaybackState } from "./sound-playback";
import { getBoard } from "./use-board";

type Player = { state: PlaybackState; toggle: (node: NodeId, take: string) => void };

const IDLE: Player = { state: { status: "idle" }, toggle: () => {} };

const PlayerContext = createContext<Player>(IDLE);

export function SoundPlayer({ children }: { children: ReactNode }) {
  const [playback] = useState(() => webPlayback((take) => getBoard().store.soundOf(take)));
  const [state, send] = useMachineReducer(playbackMachine, { status: "idle" }, { input: playback });
  const player = useMemo<Player>(() => ({ state, toggle: (node, take) => { for (const event of togglesFor(state, node, take)) { send(event); } } }), [state, send]);
  return <PlayerContext value={player}>{children}</PlayerContext>;
}

export const useSoundPlayer = (): Player => use(PlayerContext);
