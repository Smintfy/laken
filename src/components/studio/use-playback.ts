"use client";

import { useEffect, useEffectEvent, useMemo, useReducer } from "react";

import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";
import { Replay } from "@/lib/studio/replay";
import { createPlayback, playbackReducer, resolvePlayback, stepsPerSecond } from "./playback";
import type { Speed } from "./playback";
import { useAsset } from "./use-asset";

/** The selected asset's painting, stepped through: play, pause, seek, and a fresh replay each time Claude repaints it. */
export function usePlayback(studio: ArtStudio, { selected, version, repaint: cue }: ArtStudioSnapshot) {
  const [playback, dispatch] = useReducer(playbackReducer, cue, createPlayback);
  // Claude repainted the selected asset: replay it from the first step.
  if (playback.cue !== cue) { dispatch({ type: "replay", target: selected, cue }); }

  const loaded = useAsset(studio, version, selected, true);
  const payload = loaded?.payload ?? null;
  const replay = useMemo(() => (payload ? new Replay(payload) : null), [payload]);
  const last = Math.max(0, (replay?.length ?? 1) - 1);
  const { step, playing, atEnd } = resolvePlayback(playback, selected, last);
  const pic = useMemo(() => replay?.at(step) ?? null, [replay, step]);

  const rate = stepsPerSecond(playback.speed, last + 1);
  const advance = useEffectEvent((by: number) => dispatch({ type: "advance", target: selected, by, last }));
  // Until the repainted asset's pixels arrive there are no steps to advance through.
  const ready = replay !== null && loaded?.version === version;
  useEffect(() => {
    if (!playing || !ready) { return; }
    let frame = 0;
    let previous = performance.now();
    let owed = 0;
    const tick = (now: number) => {
      owed += ((now - previous) / 1000) * rate;
      previous = now;
      if (owed >= 1) {
        const by = Math.floor(owed);
        owed -= by;
        advance(by);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, ready, rate]);

  return {
    payload,
    pic,
    step,
    last,
    playing,
    atEnd,
    speed: playback.speed,
    seek: (to: number) => dispatch({ type: "seek", target: selected, step: Math.min(Math.max(to, 0), last), last }),
    togglePlay: () => dispatch(playing ? { type: "pause" } : { type: "play", target: selected, last }),
    setSpeed: (speed: Speed) => dispatch({ type: "speed", speed }),
  };
}

export type PlaybackControls = ReturnType<typeof usePlayback>;
