"use client";

import type { NodeProps } from "@xyflow/react";
import { memo } from "react";

import { MAX_STYLE_TEXT, MAX_STYLE_TITLE } from "@/lib/agent/config";
import { DEFAULT_STYLE_TITLE, toNodeId } from "@/lib/board/doc";
import type { StyleFlowNode } from "./flow";
import { NodeFrame } from "./node-frame";
import { NodeTitleField } from "./node-title-field";
import { PortHandles } from "./port-handles";
import { getBoard } from "./use-board";

export const StyleNodeCard = memo(function StyleNodeCard({ id: flowId, data, selected }: NodeProps<StyleFlowNode>) {
  const id = toNodeId(flowId);
  const { style } = data;
  const { store } = getBoard();

  return (
    <>
      <NodeFrame
        kind="style"
        title={
          <NodeTitleField
            value={style.title}
            fallback={DEFAULT_STYLE_TITLE}
            maxLength={MAX_STYLE_TITLE}
            label="Style name"
            testId="style-title"
            onTitle={(title) => store.dispatch({ type: "style/patch", id, patch: { title } })}
          />
        }
        selected={selected}
        attached={data.attached}
        data-testid="style-node"
        data-title={style.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
        footer={<span>Style</span>}
      >
        <textarea
          value={style.text}
          aria-label="Style instructions"
          data-testid="style-text"
          placeholder="Size, palette, outline, shading, a game to look like…"
          maxLength={MAX_STYLE_TEXT}
          className="nodrag nowheel min-h-0 flex-1 resize-none bg-well p-2 leading-normal outline-none placeholder:text-muted-foreground"
          onChange={(event) => store.dispatch({ type: "style/patch", id, patch: { text: event.target.value } })}
          onBlur={() => store.seal()}
        />
      </NodeFrame>
      <PortHandles kind="style" wired={data.wired} />
    </>
  );
});
