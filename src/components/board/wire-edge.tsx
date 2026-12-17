"use client";

import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath } from "@xyflow/react";
import type { EdgeProps } from "@xyflow/react";

import { cn } from "@/lib/utils";
import type { Tint, WireFlowEdge } from "./flow";

const STROKE: Record<Tint, string> = { art: "var(--wire-art)", style: "var(--wire-style)", component: "var(--wire-component)" };
const SWATCH: Record<Tint, string> = { art: "bg-port-art", style: "bg-port-style", component: "bg-port-component" };

/** Where a wire's name sits: just before the port it leads into, a little above the wire. */
const LABEL_OFFSET = { x: -34, y: -16 };

/** Lengths along a wire, in screen pixels at any zoom below 100%: board-canvas.tsx sets --wire-scale. */
const px = (n: number) => `calc(${n}px * var(--wire-scale, 1))`;
const DASH = `${px(6)} ${px(4)}`;

/** A wire turns at right angles: 2px in its tint over a 4px ink line, so it reads on any ground. Zoomed out, it keeps that width on screen. */
export function WireEdge({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data }: EdgeProps<WireFlowEdge>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 0 });
  if (data === undefined) { return null; }
  const dash = data.dashed ? DASH : undefined;
  return (
    <>
      <BaseEdge path={path} interactionWidth={0} shapeRendering="crispEdges" style={{ stroke: "var(--ink)", strokeWidth: px(4), strokeDasharray: dash }} />
      <BaseEdge path={path} interactionWidth={0} shapeRendering="crispEdges" style={{ stroke: STROKE[data.tint], strokeWidth: px(2), strokeDasharray: dash }} />
      {data.label !== null && (
        <EdgeLabelRenderer>
          <div
            className="absolute top-0 left-0 flex h-control-sm items-center gap-2 bevel bg-secondary px-2 text-secondary-foreground"
            style={{ transform: `translate(-50%, -50%) translate(${targetX + LABEL_OFFSET.x}px, ${targetY + LABEL_OFFSET.y}px)` }}
          >
            <span className={cn("size-2 ring-1 ring-ink", SWATCH[data.tint])} />
            {data.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
