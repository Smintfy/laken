"use client";

import { useEffect, useEffectEvent, useMemo, useReducer, useRef } from "react";

import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";
import type { Pic } from "@/lib/studio/pixels";
import { createPlayback, frameDelay, playbackReducer, resolvePlayback } from "./playback";
import type { Speed } from "./playback";
import { useAsset } from "./use-asset";

type FrameTimer = { delay: number | null; target: string | null; frame: number; frames: number };

function useFrameTimer({ delay, target, frame, frames }: FrameTimer, onFrameEnd: () => void): void {
  const firedAt = useRef<number | null>(null);
  const fire = useEffectEvent(() => {
    firedAt.current = performance.now();
    onFrameEnd();
  });
  useEffect(() => {
    const late = firedAt.current === null ? 0 : performance.now() - firedAt.current;
    firedAt.current = null;
    if (delay === null) { return; }
    const timer = setTimeout(() => fire(), Math.max(0, delay - late));
    return () => clearTimeout(timer);
  }, [delay, target, frame, frames]);
}

export function usePlayback(studio: ArtStudio, { selected, version, repaint: cue }: ArtStudioSnapshot) {
  const [playback, dispatch] = useReducer(playbackReducer, cue, createPlayback);
  if (playback.cue !== cue) { dispatch({ type: "repaint", target: selected, cue }); }

  const payload = useAsset(studio, version, selected, true)?.payload ?? null;
  const frames = payload?.anim.length ?? 0;
  const { frame, playing } = resolvePlayback(playback, selected, frames);

  const pic = useMemo<Pic | null>(() => {
    if (payload === null) { return null; }
    return { w: payload.w, h: payload.h, data: frames > 1 ? payload.anim[frame].image : payload.image };
  }, [payload, frames, frame]);

  const ms = payload?.anim[frame]?.ms ?? 0;
  const { speed } = playback;
  useFrameTimer({ delay: playing ? frameDelay(ms, speed) : null, target: selected, frame, frames }, () => dispatch({ type: "advance", target: selected, frames }));

  const seek = (to: number) => {
    if (frames > 1) { dispatch({ type: "seek", target: selected, frame: to }); }
  };

  return {
    payload,
    pic,
    frame,
    frames,
    playing,
    speed,
    seek,
    stepFrame: (by: 1 | -1) => seek((frame + by + frames) % frames),
    togglePlay: () => dispatch({ type: "toggle", target: selected, frames }),
    setSpeed: (to: Speed) => dispatch({ type: "speed", speed: to }),
  };
}

export type PlaybackControls = ReturnType<typeof usePlayback>;
