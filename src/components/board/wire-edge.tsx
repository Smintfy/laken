"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath } from "@xyflow/react";
import type { EdgeProps } from "@xyflow/react";

import { cn } from "@/lib/utils";
import type { Tint, WireFlowEdge } from "./flow";

const STROKE: Record<Tint, string> = { art: "var(--port-art)", style: "var(--port-style)", component: "var(--port-component)" };
const SWATCH: Record<Tint, string> = { art: "bg-port-art", style: "bg-port-style", component: "bg-port-component" };

/** Where a wire's name sits: just before the port it leads into, a little above the wire. */
const LABEL_OFFSET = { x: -34, y: -14 };

export function WireEdge({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data }: EdgeProps<WireFlowEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  if (data === undefined) { return null; }
  return (
    <>
      <BaseEdge path={path} interactionWidth={0} style={{ stroke: STROKE[data.tint], strokeWidth: 1.5, strokeDasharray: data.dashed ? "5 4" : undefined }} />
      {data.label !== null && (
        <EdgeLabelRenderer>
          <div
            className="absolute top-0 left-0 flex items-center gap-1.5 border bg-background px-1.5 py-[3px] font-mono text-[10px] leading-none text-muted-foreground"
            style={{ transform: `translate(-50%, -50%) translate(${targetX + LABEL_OFFSET.x}px, ${targetY + LABEL_OFFSET.y}px)` }}
          >
            <span className={cn("size-1.5", SWATCH[data.tint])} />
            {data.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
