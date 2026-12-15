"use client";

import { Handle, Position } from "@xyflow/react";

import { KINDS } from "@/lib/board/doc";
import type { NodeKind } from "@/lib/board/doc";
import { portOffset } from "./flow";

/**
 * The ports of a kind that an edge uses, where flow.ts tells React Flow they are; the stylesheet
 * alone would center each on its side. Edges are drawn from flow.ts's positions, so a port left out
 * only hides its dot.
 */
export function PortHandles({ kind, wired }: { kind: NodeKind; wired: ReadonlyArray<string> }) {
  const { inputs, outputs } = KINDS[kind];
  return (
    <>
      {inputs.map((port, i) => wired.includes(port.id) && (
        <Handle key={port.id} type="target" position={Position.Left} id={port.id} isConnectable={false} style={{ top: `${portOffset(100, i, inputs.length)}%` }} />
      ))}
      {outputs.map((port, i) => wired.includes(port.id) && (
        <Handle key={port.id} type="source" position={Position.Right} id={port.id} isConnectable={false} style={{ top: `${portOffset(100, i, outputs.length)}%` }} />
      ))}
    </>
  );
}
