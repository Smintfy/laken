"use client";

import type { NodeProps } from "@xyflow/react";
import { memo } from "react";

import type { PaletteFlowNode } from "./flow";
import { NodeFrame } from "./node-frame";
import { PortHandles } from "./port-handles";

export const PaletteNodeCard = memo(function PaletteNodeCard({ data, selected }: NodeProps<PaletteFlowNode>) {
  const { palette } = data;

  return (
    <>
      <NodeFrame
        kind="palette"
        title={<span className="min-w-0 flex-1 truncate">{palette.title}</span>}
        selected={selected}
        attached={data.attached}
        data-testid="palette-node"
        data-title={palette.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
        footer={<span>{palette.colors.length === 1 ? "1 color" : `${palette.colors.length} colors`}</span>}
      >
        <div className="flex min-h-0 flex-1 flex-wrap content-start gap-1 overflow-hidden bg-well p-2">
          {palette.colors.map((color) => (
            <span key={color.key} title={color.name === "" ? color.hex : `${color.hex} ${color.name}`} className="size-6 ring-1 ring-ink" style={{ backgroundColor: color.hex }} />
          ))}
        </div>
      </NodeFrame>
      <PortHandles kind="palette" wired={data.wired} />
    </>
  );
});
