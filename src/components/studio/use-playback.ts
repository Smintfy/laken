"use client";

import { useEffect, useMemo, useReducer, useRef } from "react";

import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";
import type { Pic } from "@/lib/studio/pixels";
import { createPlayback, frameDelay, playbackReducer, resolvePlayback } from "./playback";
import type { Speed } from "./playback";
import { useAsset } from "./use-asset";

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
  const fired = useRef<number | null>(null);
  useEffect(() => {
    const late = fired.current === null ? 0 : performance.now() - fired.current;
    fired.current = null;
    if (!playing) { return; }
    const timer = setTimeout(() => {
      fired.current = performance.now();
      dispatch({ type: "advance", target: selected, frames });
    }, Math.max(0, frameDelay(ms, speed) - late));
    return () => clearTimeout(timer);
  }, [playing, frame, frames, ms, speed, selected]);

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
