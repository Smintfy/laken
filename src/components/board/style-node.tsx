"use client";

import { NodeToolbar, Position, useReactFlow } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { Copy, Trash2 } from "lucide-react";
import { memo } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_STYLE_TEXT, MAX_STYLE_TITLE } from "@/lib/agent/config";
import { DEFAULT_STYLE_TITLE, toNodeId } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import type { StyleFlowNode } from "./flow";
import { PortHandles } from "./port-handles";
import { getBoard } from "./use-board";

// React Flow ignores keys typed into an input or a textarea, Cmd+Backspace included: typing in the fields never deletes the node.
export const StyleNodeCard = memo(function StyleNodeCard({ id: flowId, data, selected }: NodeProps<StyleFlowNode>) {
  const id = toNodeId(flowId);
  const { style } = data;
  const flow = useReactFlow();
  const { store } = getBoard();

  return (
    <>
      <NodeToolbar isVisible={selected} position={Position.Top}>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" data-testid="node-duplicate" onClick={() => store.duplicate([id])}>
            <Copy data-icon="inline-start" />
            Duplicate
          </Button>
          {/* Takes the Delete key's path: the canvas hears a remove change and asks first. */}
          <Button variant="outline" size="sm" data-testid="node-delete" onClick={() => void flow.deleteElements({ nodes: [{ id }] })}>
            <Trash2 data-icon="inline-start" />
            Delete
          </Button>
        </div>
      </NodeToolbar>
      <Card
        size="sm"
        className={cn("size-full", selected && "ring-2 ring-ring", data.attached && "outline-2 outline-offset-2 outline-ring outline-dashed")}
        data-testid="style-node"
        data-title={style.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
      >
        <CardHeader>
          <Input
            value={style.title}
            aria-label="Style name"
            data-testid="style-title"
            placeholder={DEFAULT_STYLE_TITLE}
            maxLength={MAX_STYLE_TITLE}
            spellCheck={false}
            autoComplete="off"
            className="nodrag"
            onChange={(event) => store.dispatch({ type: "style/patch", id, patch: { title: event.target.value } })}
            onBlur={() => {
              if (style.title.trim() === "") { store.dispatch({ type: "style/patch", id, patch: { title: DEFAULT_STYLE_TITLE } }); }
            }}
          />
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col">
          <Textarea
            value={style.text}
            aria-label="Style instructions"
            data-testid="style-text"
            placeholder="Size, palette, outline, shading, a game to look like…"
            maxLength={MAX_STYLE_TEXT}
            className="nodrag nowheel min-h-0 flex-1 resize-none"
            onChange={(event) => store.dispatch({ type: "style/patch", id, patch: { text: event.target.value } })}
          />
        </CardContent>
      </Card>
      <PortHandles kind="style" wired={data.wired} />
    </>
  );
});
