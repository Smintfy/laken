"use client";

import { NodeToolbar, Position } from "@xyflow/react";
import { BrushCleaning, Copy, Maximize2, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { NodeId } from "@/lib/board/doc";
import { activeNode } from "@/lib/board/store";
import { getBoard, useBoardSnapshot } from "./use-board";

const OFFSET = 10;

/** The room the toolbar takes over the selection, in pixels at any zoom: its `sm` buttons, which are h-7, and the gap under them. */
export const TOOLBAR_ROOM = 28 + OFFSET;

/**
 * What can be done with the selected nodes, over all of them. Only one art node opens, and only
 * several are tidied up. `onDelete` asks before anything is deleted. It has to be rendered inside
 * React Flow.
 */
export function SelectionToolbar({ onDelete }: { onDelete: (ids: ReadonlyArray<NodeId>) => void }) {
  const { store } = getBoard();
  const { doc, view } = useBoardSnapshot();
  if (view.mode !== "board" || view.selected.length === 0) { return null; }
  const { selected } = view;
  const active = activeNode(view);
  const opens = active !== null && doc.nodes[active]?.kind === "art" ? active : null;

  return (
    <NodeToolbar nodeId={[...selected]} isVisible position={Position.Top} offset={OFFSET}>
      <div className="flex gap-1">
        {selected.length > 1 && (
          <Button variant="outline" size="sm" data-testid="node-tidy" onClick={() => store.tidy(selected)}>
            <BrushCleaning data-icon="inline-start" />
            Tidy up
          </Button>
        )}
        {opens !== null && (
          <Button variant="outline" size="sm" data-testid="node-open" onClick={() => store.focus(opens)}>
            <Maximize2 data-icon="inline-start" />
            Open
          </Button>
        )}
        <Button variant="outline" size="sm" data-testid="node-duplicate" onClick={() => store.duplicate(selected)}>
          <Copy data-icon="inline-start" />
          Duplicate
        </Button>
        <Button variant="outline" size="sm" data-testid="node-delete" onClick={() => onDelete(selected)}>
          <Trash2 data-icon="inline-start" />
          Delete
        </Button>
      </div>
    </NodeToolbar>
  );
}
