"use client";

import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath } from "@xyflow/react";
import type { EdgeProps } from "@xyflow/react";

import { cn } from "@laken/ui/lib/utils";
import type { Tint, WireFlowEdge } from "./flow";

const STROKE: Record<Tint, string> = { art: "var(--wire-art)", style: "var(--wire-style)", palette: "var(--wire-palette)", sound: "var(--wire-sound)", component: "var(--wire-component)" };
const SWATCH: Record<Tint, string> = { art: "bg-port-art", style: "bg-port-style", palette: "bg-port-palette", sound: "bg-port-sound", component: "bg-port-component" };

const LABEL_OFFSET = { x: -34, y: -16 };

const px = (n: number) => `calc(${n}px * var(--wire-scale, 1))`;
const DASH = `${px(6)} ${px(4)}`;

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
