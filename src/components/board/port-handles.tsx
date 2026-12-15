"use client";

import { Handle, Position } from "@xyflow/react";

import { KINDS } from "@/lib/board/doc";
import type { NodeKind } from "@/lib/board/doc";
import { portOffset } from "./flow";

/** A kind's ports where flow.ts tells React Flow they are; the stylesheet alone would center each on its side. */
export function PortHandles({ kind }: { kind: NodeKind }) {
  const { inputs, outputs } = KINDS[kind];
  return (
    <>
      {inputs.map((port, i) => (
        <Handle key={port.id} type="target" position={Position.Left} id={port.id} isConnectable={false} style={{ top: `${portOffset(100, i, inputs.length)}%` }} />
      ))}
      {outputs.map((port, i) => (
        <Handle key={port.id} type="source" position={Position.Right} id={port.id} isConnectable={false} style={{ top: `${portOffset(100, i, outputs.length)}%` }} />
      ))}
    </>
  );
}
