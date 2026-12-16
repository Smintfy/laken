"use client";

import { useMemo, useReducer, useState } from "react";

import type { Pic } from "@/lib/studio/replay";
import { geometry, resolveView, viewReducer } from "./viewport";
import type { StageSize, Vec } from "./viewport";

/** Where the art sits on the stage, clear of the `covered` pixels at its bottom: zoom and pan, kept per asset, and the geometry they give. */
export function useStageView(selected: string | null, pic: Pic | null, covered: number) {
  const [size, setStage] = useState<StageSize | null>(null);
  const stage = useMemo(() => (size ? { ...size, covered } : null), [size, covered]);
  const [state, dispatch] = useReducer(viewReducer, { mode: "fit", target: null });

  const view = useMemo(() => resolveView(state, selected), [state, selected]);
  const artWidth = pic?.w ?? 0;
  const artHeight = pic?.h ?? 0;
  const art = useMemo(() => ({ width: artWidth, height: artHeight }), [artWidth, artHeight]);
  const geo = useMemo(() => (stage && art.width > 0 ? geometry(view, stage, art) : null), [view, stage, art]);
  const sized = stage !== null && art.width > 0 ? stage : null;

  return {
    stage,
    setStage,
    geo,
    zoom: (direction: 1 | -1, anchor?: Vec) => {
      if (sized) { dispatch({ type: "zoom", target: selected, direction, anchor, stage: sized, art }); }
    },
    pan: (delta: Vec) => {
      if (sized) { dispatch({ type: "pan", target: selected, delta, stage: sized, art }); }
    },
    fit: () => dispatch({ type: "fit", target: selected }),
  };
}

export type StageView = ReturnType<typeof useStageView>;
