"use client";

import { useTheme } from "next-themes";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import type { AssetPayload, PaintStep } from "@/lib/engine/runtime/protocol";
import type { Pic } from "@/lib/studio/replay";
import { drawStage, STAGE_INK } from "./draw-stage";
import { cellAt } from "./viewport";
import type { Geometry, StageSize, Vec } from "./viewport";

type CanvasStageProps = {
  pic: Pic | null;
  /** Loop these frames instead of `pic`. Empty for no animation. */
  frames: AssetPayload["anim"];
  change: PaintStep | null;
  grid: boolean;
  geo: Geometry | null;
  stage: StageSize | null;
  label: { name: string; kind: string; frames: number } | null;
  hover: Vec | null;
  onStageChange: (stage: StageSize) => void;
  onHover: (cell: Vec | null) => void;
  onPan: (delta: Vec) => void;
  onZoom: (direction: 1 | -1, anchor: Vec) => void;
};

const WHEEL_ZOOM_STEP = 40;

function localPoint(element: Element, event: { clientX: number; clientY: number }): Vec {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

export function CanvasStage({
  pic,
  frames,
  change,
  grid,
  geo,
  stage,
  label,
  hover,
  onStageChange,
  onHover,
  onPan,
  onZoom,
}: CanvasStageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ pointerId: number; last: Vec } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [frame, setFrame] = useState(0);
  const { resolvedTheme } = useTheme();
  const ink = STAGE_INK[resolvedTheme === "light" ? "light" : "dark"];

  const animating = frames.length > 1;
  const shown = useMemo<Pic | null>(
    () => (animating && pic ? { w: pic.w, h: pic.h, data: frames[frame % frames.length].image } : pic),
    [animating, pic, frames, frame],
  );

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (element === null) { return; }
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      onStageChange({ width, height, dpr: window.devicePixelRatio || 1 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // The pixel ratio changes without a resize when the window moves to another display or the
    // page is zoomed. A resolution query matches one ratio, so it is renewed after every change.
    let density: MediaQueryList;
    const watchDensity = () => {
      density = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      density.addEventListener("change", densityChanged, { once: true });
    };
    const densityChanged = () => {
      measure();
      watchDensity();
    };
    watchDensity();
    return () => {
      observer.disconnect();
      density.removeEventListener("change", densityChanged);
    };
  }, [onStageChange]);

  useEffect(() => {
    if (!animating) { return; }
    let index = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(() => {
        index = (index + 1) % frames.length;
        setFrame(index);
        next();
      }, Math.max(20, frames[index].ms));
    };
    next();
    return () => {
      clearTimeout(timer);
      setFrame(0);
    };
  }, [animating, frames]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || stage === null) { return; }
    const width = Math.round(stage.width * stage.dpr);
    const height = Math.round(stage.height * stage.dpr);
    if (canvas.width !== width) { canvas.width = width; }
    if (canvas.height !== height) { canvas.height = height; }
    drawStage(canvas, { pic: shown, geo, dpr: stage.dpr, grid, change: animating ? null : change, ink });
  }, [shown, geo, stage, grid, change, animating, ink]);

  const zoomFromWheel = useEffectEvent((direction: 1 | -1, anchor: Vec) => onZoom(direction, anchor));
  useEffect(() => {
    const element = rootRef.current;
    if (element === null) { return; }
    let delta = 0;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      // Pinch arrives as ctrl+wheel with small deltas; scale it up so both feel alike.
      delta += event.deltaY * (event.ctrlKey ? 4 : 1);
      if (Math.abs(delta) < WHEEL_ZOOM_STEP) { return; }
      zoomFromWheel(delta < 0 ? 1 : -1, localPoint(element, event));
      delta = 0;
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, []);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.button !== 1) { return; }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, last: { x: event.clientX, y: event.clientY } };
    setDragging(true);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag !== null && drag.pointerId === event.pointerId) {
      onPan({ x: event.clientX - drag.last.x, y: event.clientY - drag.last.y });
      dragRef.current = { ...drag, last: { x: event.clientX, y: event.clientY } };
    }
    const cell = geo && pic ? cellAt(geo, { width: pic.w, height: pic.h }, localPoint(event.currentTarget, event)) : null;
    if (cell?.x !== hover?.x || cell?.y !== hover?.y) { onHover(cell); }
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) { return; }
    dragRef.current = null;
    setDragging(false);
  }

  return (
    <div
      ref={rootRef}
      data-testid="stage"
      className="absolute inset-0 touch-none overflow-hidden select-none"
      style={{
        cursor: dragging ? "grabbing" : "grab",
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onPointerLeave={() => onHover(null)}
    >
      <canvas ref={canvasRef} data-testid="stage-canvas" className="absolute inset-0 size-full" />
      {geo !== null && pic !== null && label !== null && (
        <div
          className="pointer-events-none absolute top-0 left-0 flex -translate-y-full items-baseline gap-2 pb-3 text-xs whitespace-nowrap"
          style={{ transform: `translate(${geo.origin.x}px, ${geo.origin.y}px)` }}
        >
          <span className="max-w-60 truncate font-medium text-foreground">{label.name}</span>
          <span className="font-mono text-[11px] text-faint tabular-nums">
            {[`${pic.w} × ${pic.h}`, label.kind, label.frames > 1 ? `${label.frames} frames` : ""].filter(Boolean).join(" · ")}
          </span>
        </div>
      )}
      {geo !== null && hover !== null && !dragging && (
        <div
          className="pointer-events-none absolute top-0 left-0 outline outline-foreground"
          style={{
            width: geo.zoom,
            height: geo.zoom,
            transform: `translate(${geo.origin.x + hover.x * geo.zoom}px, ${geo.origin.y + hover.y * geo.zoom}px)`,
          }}
        />
      )}
    </div>
  );
}
