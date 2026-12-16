"use client";

import type { NodeProps } from "@xyflow/react";
import { memo } from "react";

import { MAX_STYLE_TEXT, MAX_STYLE_TITLE } from "@/lib/agent/config";
import { DEFAULT_STYLE_TITLE, toNodeId } from "@/lib/board/doc";
import type { StyleFlowNode } from "./flow";
import { NodeFrame } from "./node-frame";
import { PortHandles } from "./port-handles";
import { getBoard } from "./use-board";

// React Flow ignores keys typed into an input or a textarea, Cmd+Backspace included: typing in the fields never deletes the node.
export const StyleNodeCard = memo(function StyleNodeCard({ id: flowId, data, selected }: NodeProps<StyleFlowNode>) {
  const id = toNodeId(flowId);
  const { style } = data;
  const { store } = getBoard();

  return (
    <>
      <NodeFrame
        kind="style"
        title={
          // Reads as the node's title until hovered or focused.
          <input
            value={style.title}
            aria-label="Style name"
            data-testid="style-title"
            placeholder={DEFAULT_STYLE_TITLE}
            maxLength={MAX_STYLE_TITLE}
            spellCheck={false}
            autoComplete="off"
            className="nodrag -mx-1 h-[18px] min-w-0 flex-1 truncate bg-transparent px-1 outline-none placeholder:text-muted-foreground hover:bg-muted focus:bg-muted"
            onChange={(event) => store.dispatch({ type: "style/patch", id, patch: { title: event.target.value } })}
            onBlur={() => {
              if (style.title.trim() === "") { store.dispatch({ type: "style/patch", id, patch: { title: DEFAULT_STYLE_TITLE } }); }
              store.seal();
            }}
          />
        }
        meta="style"
        selected={selected}
        attached={data.attached}
        data-testid="style-node"
        data-title={style.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
        footer={
          <>
            <span>Style</span>
            <span className="font-mono text-[10.5px] text-faint tabular-nums">{style.text.length} chars</span>
          </>
        }
      >
        <textarea
          value={style.text}
          aria-label="Style instructions"
          data-testid="style-text"
          placeholder="Size, palette, outline, shading, a game to look like…"
          maxLength={MAX_STYLE_TEXT}
          className="nodrag nowheel min-h-0 flex-1 resize-none bg-transparent p-3 text-[12.5px] leading-normal outline-none placeholder:text-muted-foreground"
          onChange={(event) => store.dispatch({ type: "style/patch", id, patch: { text: event.target.value } })}
          onBlur={() => store.seal()}
        />
      </NodeFrame>
      <PortHandles kind="style" wired={data.wired} />
    </>
  );
});
