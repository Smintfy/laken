"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, Dispatch, PointerEvent as ReactPointerEvent } from "react";

import { Hash } from "@/components/icons";
import { line, pixelAt, SIZE, toImageData } from "@/lib/sprite";
import type { Pixels, Point } from "@/lib/sprite";
import type { DocAction } from "@/lib/sprite-history";
import { cellAt, spriteOrigin } from "@/lib/view";
import type { Vec, View, ViewAction } from "@/lib/view";
import type { ToolId } from "./tools";

const WHEEL_ZOOM_STEP = 50;
const GRID_MIN_ZOOM = 4;

const CHECKERBOARD = "repeating-conic-gradient(var(--checker-a) 0 25%, var(--checker-b) 0 50%)";
const GRID_LINE = "color-mix(in srgb, var(--foreground) 8%, transparent)";

type Gesture =
  | { kind: "paint"; pointerId: number; last: Point; color: string | null }
  | { kind: "pan"; pointerId: number; last: Vec };

type CanvasViewportProps = {
  view: View | null;
  onViewChange: Dispatch<ViewAction>;
  pixels: Pixels;
  onDocChange: Dispatch<DocAction>;
  title: string;
  tool: ToolId;
  color: string;
  grid: boolean;
  hover: Point | null;
  spaceHeld: boolean;
  altHeld: boolean;
  onPointerChange: (pointer: Vec | null) => void;
  onPickColor: (color: string) => void;
};

function localPoint(element: Element, event: { clientX: number; clientY: number }): Vec {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function cursorFor(tool: ToolId, panMode: "none" | "ready" | "dragging", altHeld: boolean) {
  if (panMode === "dragging") { return "grabbing"; }
  if (panMode === "ready") { return "grab"; }
  if (tool === "zoom") { return altHeld ? "zoom-out" : "zoom-in"; }
  return "crosshair";
}

export function CanvasViewport({
  view,
  onViewChange,
  pixels,
  onDocChange,
  title,
  tool,
  color,
  grid,
  hover,
  spaceHeld,
  altHeld,
  onPointerChange,
  onPickColor,
}: CanvasViewportProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const [panning, setPanning] = useState(false);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (element === null) { return; }
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      onViewChange({ type: "resize", size: { width, height } });
    };
    // Measure before first paint so the sprite never flashes in at the wrong spot.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onViewChange]);

  useEffect(() => {
    const element = viewportRef.current;
    if (element === null) { return; }
    let zoomDelta = 0;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? element.clientHeight
            : 1;
      if (event.ctrlKey || event.metaKey) {
        zoomDelta += event.deltaY * unit;
        if (Math.abs(zoomDelta) < WHEEL_ZOOM_STEP) { return; }
        onViewChange({
          type: "zoom",
          direction: zoomDelta < 0 ? 1 : -1,
          anchor: localPoint(element, event),
        });
        zoomDelta = 0;
        return;
      }
      onViewChange({ type: "pan", delta: { x: -event.deltaX * unit, y: -event.deltaY * unit } });
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [onViewChange]);

  function startStroke(event: ReactPointerEvent<HTMLDivElement>, cell: Point, strokeColor: string | null) {
    event.currentTarget.setPointerCapture(event.pointerId);
    gestureRef.current = { kind: "paint", pointerId: event.pointerId, last: cell, color: strokeColor };
    onDocChange({ type: "strokeStart" });
    onDocChange({ type: "paint", points: [cell], color: strokeColor });
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (gestureRef.current !== null || view === null) { return; }
    if (event.button === 1 || (event.button === 0 && spaceHeld)) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      gestureRef.current = {
        kind: "pan",
        pointerId: event.pointerId,
        last: { x: event.clientX, y: event.clientY },
      };
      setPanning(true);
      return;
    }
    const point = localPoint(event.currentTarget, event);
    const cell = cellAt(view, point);
    switch (tool) {
      case "pencil": {
        if (event.button === 0 && event.altKey) {
          const picked = pixelAt(pixels, cell);
          if (picked !== null) { onPickColor(picked); }
        } else if (event.button === 0 || event.button === 2) {
          startStroke(event, cell, event.button === 0 ? color : null);
        }
        return;
      }
      case "eraser":
        if (event.button === 0) { startStroke(event, cell, null); }
        return;
      case "zoom":
        if (event.button === 0) {
          onViewChange({ type: "zoom", direction: event.altKey ? -1 : 1, anchor: point });
        }
        return;
      default: {
        const exhaustive: never = tool;
        return exhaustive;
      }
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current;
    if (gesture?.kind === "pan" && gesture.pointerId === event.pointerId) {
      onViewChange({
        type: "pan",
        delta: { x: event.clientX - gesture.last.x, y: event.clientY - gesture.last.y },
      });
      gestureRef.current = { ...gesture, last: { x: event.clientX, y: event.clientY } };
      return;
    }
    const element = event.currentTarget;
    onPointerChange(localPoint(element, event));
    if (gesture?.kind !== "paint" || gesture.pointerId !== event.pointerId || view === null) { return; }

    // Coalesced samples keep fast curved strokes from turning into straight chords.
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const samples = coalesced.length > 0 ? coalesced : [event.nativeEvent];
    const points: Array<Point> = [];
    let last = gesture.last;
    for (const sample of samples) {
      const cell = cellAt(view, localPoint(element, sample));
      if (cell[0] === last[0] && cell[1] === last[1]) { continue; }
      points.push(...line(last[0], last[1], cell[0], cell[1]).slice(1));
      last = cell;
    }
    if (points.length === 0) { return; }
    gestureRef.current = { ...gesture, last };
    onDocChange({ type: "paint", points, color: gesture.color });
  }

  function endGesture(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) { return; }
    gestureRef.current = null;
    if (gesture.kind === "paint") { onDocChange({ type: "strokeEnd" }); }
    else { setPanning(false); }
  }

  const panMode = panning ? "dragging" : spaceHeld ? "ready" : "none";
  const origin = view === null ? null : spriteOrigin(view);

  return (
    <div
      ref={viewportRef}
      data-testid="canvas-viewport"
      className="absolute inset-0 touch-none overflow-hidden bg-dot-grid shadow-[inset_2px_2px_0_var(--ground-edge)] select-none"
      style={{
        cursor: cursorFor(tool, panMode, altHeld),
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onLostPointerCapture={endGesture}
      onPointerLeave={() => onPointerChange(null)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {view !== null && origin !== null && (
        <>
          <div
            className="pointer-events-none absolute top-0 left-0 flex -translate-y-full items-center gap-1 pb-2 whitespace-nowrap text-ground-muted"
            style={{ transform: `translate(${origin.x}px, ${origin.y}px)` }}
          >
            <Hash />
            <span className="max-w-60 truncate">{title}</span>
            <span className="ml-1 tabular-nums">
              {SIZE} × {SIZE}
            </span>
          </div>
          <div
            className="absolute top-0 left-0 shadow-[4px_4px_0_1px_var(--hard-shadow)] outline outline-ink"
            style={{
              width: SIZE * view.zoom,
              height: SIZE * view.zoom,
              transform: `translate(${origin.x}px, ${origin.y}px)`,
              backgroundImage: CHECKERBOARD,
              backgroundSize: `${view.zoom * 2}px ${view.zoom * 2}px`,
            }}
          >
            <SpriteCanvas pixels={pixels} />
            {grid && view.zoom >= GRID_MIN_ZOOM && <PixelGrid zoom={view.zoom} />}
            {hover !== null && panMode === "none" && tool !== "zoom" && (
              <div
                className="pointer-events-none absolute top-0 left-0 outline outline-ground-foreground"
                style={{
                  width: view.zoom,
                  height: view.zoom,
                  transform: `translate(${hover[0] * view.zoom}px, ${hover[1] * view.zoom}px)`,
                  backgroundColor: tool === "pencil" ? `${color}99` : undefined,
                }}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SpriteCanvas({ pixels }: { pixels: Pixels }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    canvasRef.current?.getContext("2d")?.putImageData(toImageData(pixels), 0, 0);
  }, [pixels]);

  return (
    <canvas
      ref={canvasRef}
      width={SIZE}
      height={SIZE}
      className="absolute inset-0 size-full [image-rendering:pixelated]"
    />
  );
}

// Each layer starts 1px in and shifts its lines back by 1px, which clips the line on the
// sprite's outer edge so only the 31 interior lines show inside the frame outline.
function PixelGrid({ zoom }: { zoom: number }) {
  const columns: CSSProperties = {
    backgroundImage: `linear-gradient(to right, ${GRID_LINE} 1px, transparent 1px)`,
    backgroundSize: `${zoom}px 100%`,
    backgroundPosition: "-1px 0",
  };
  const rows: CSSProperties = {
    backgroundImage: `linear-gradient(to bottom, ${GRID_LINE} 1px, transparent 1px)`,
    backgroundSize: `100% ${zoom}px`,
    backgroundPosition: "0 -1px",
  };
  return (
    <>
      <div className="pointer-events-none absolute inset-y-0 right-0 left-px" style={columns} />
      <div className="pointer-events-none absolute inset-x-0 top-px bottom-0" style={rows} />
    </>
  );
}
