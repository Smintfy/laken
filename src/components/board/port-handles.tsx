"use client";

import { Handle, Position } from "@xyflow/react";

import { KINDS } from "@/lib/board/doc";
import type { NodeKind } from "@/lib/board/doc";
import { portY, tintOf } from "./flow";
import type { Tint } from "./flow";

/** Each port in its wire's tint, which reads on the ground. The library's stylesheet sets the background from this variable. */
const PORT_COLOR: Record<Tint, string> = {
  art: "[--xy-handle-background-color:var(--wire-art)]",
  style: "[--xy-handle-background-color:var(--wire-style)]",
  component: "[--xy-handle-background-color:var(--wire-component)]",
};

/**
 * The ports of a kind that an edge uses, where flow.ts tells React Flow they are; the stylesheet
 * alone would center each on its side. Edges are drawn from flow.ts's positions, so a port left out
 * only hides its square.
 */
export function PortHandles({ kind, wired }: { kind: NodeKind; wired: ReadonlyArray<string> }) {
  const { inputs, outputs } = KINDS[kind];
  return (
    <>
      {inputs.map((port, i) => wired.includes(port.id) && (
        <Handle key={port.id} type="target" position={Position.Left} id={port.id} isConnectable={false} className={PORT_COLOR[tintOf(port)]} style={{ top: portY(i, inputs.length) }} />
      ))}
      {outputs.map((port, i) => wired.includes(port.id) && (
        <Handle key={port.id} type="source" position={Position.Right} id={port.id} isConnectable={false} className={PORT_COLOR[tintOf(port)]} style={{ top: portY(i, outputs.length) }} />
      ))}
    </>
  );
}
