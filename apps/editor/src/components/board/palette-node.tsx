"use client";

import type { NodeProps } from "@xyflow/react";
import { memo, useState } from "react";
import { toast } from "sonner";

import { Trash } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { Input } from "@laken/ui/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@laken/ui/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@laken/ui/components/ui/tooltip";
import { HexField } from "@/components/editor/hex-field";
import { MAX_COLOR_NAME, MAX_PALETTE_COLORS, MAX_PALETTE_TITLE } from "@/lib/agent/config";
import { DEFAULT_PALETTE_TITLE, toNodeId } from "@/lib/board/doc";
import type { NodeId } from "@/lib/board/doc";
import { hexesIn, hexSchema, renamed, repainted, withPasted, without } from "@/lib/board/palette";
import type { PaletteColor, PaletteColors } from "@/lib/board/palette";
import { plural } from "@/lib/steer/outline";
import type { PaletteFlowNode } from "./flow";
import { NodeFrame } from "./node-frame";
import { NodeTitleField } from "./node-title-field";
import { PortHandles } from "./port-handles";
import { getBoard } from "./use-board";

const colorLabel = (color: PaletteColor) => [color.key, color.hex, ...(color.name === "" ? [] : [color.name])].join(" · ");

function patch(id: NodeId, colors: PaletteColors) {
  getBoard().store.dispatch({ type: "palette/patch", id, patch: { colors } });
}

export const PaletteNodeCard = memo(function PaletteNodeCard({ id: flowId, data, selected }: NodeProps<PaletteFlowNode>) {
  const id = toNodeId(flowId);
  const { palette, linked } = data;
  const { store } = getBoard();

  return (
    <>
      <NodeFrame
        kind="palette"
        title={
          <NodeTitleField
            value={palette.title}
            fallback={DEFAULT_PALETTE_TITLE}
            maxLength={MAX_PALETTE_TITLE}
            label="Palette name"
            testId="palette-title"
            onTitle={(title) => store.dispatch({ type: "palette/patch", id, patch: { title } })}
          />
        }
        selected={selected}
        attached={data.attached}
        data-testid="palette-node"
        data-title={palette.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
        footer={
          <>
            <span data-testid="palette-count">{plural(palette.colors.length, "color")}</span>
            {linked > 0 && <span className="text-faint" title={`${plural(linked, "art node")} linked`} data-testid="palette-linked">{linked} linked</span>}
          </>
        }
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2 bg-well p-2">
          {palette.colors.length === 0 ? (
            <p className="flex-1 text-muted-foreground" data-testid="palette-empty">No colors yet</p>
          ) : (
            <div className="nodrag nowheel grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,24px)] content-start gap-px overflow-y-auto p-px" data-testid="palette-swatches">
              {palette.colors.map((color) => (
                <Swatch key={color.key} id={id} color={color} colors={palette.colors} />
              ))}
            </div>
          )}
          <AddColors id={id} colors={palette.colors} />
        </div>
      </NodeFrame>
      <PortHandles kind="palette" wired={data.wired} />
    </>
  );
});

function Swatch({ id, color, colors }: { id: NodeId; color: PaletteColor; colors: PaletteColors }) {
  const { store } = getBoard();
  const label = colorLabel(color);
  const repaint = (hex: string) => patch(id, repainted(colors, color.key, hexSchema.parse(hex)));

  return (
    <Popover onOpenChange={(open) => !open && store.seal()}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={label}
                  data-testid="palette-swatch"
                  data-key={color.key}
                  data-hex={color.hex}
                  data-name={color.name}
                  className="nodrag size-6 shadow-[0_0_0_1px_var(--ink)] outline-none hover:relative hover:z-10 hover:ring-2 hover:ring-ring focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring aria-expanded:relative aria-expanded:z-10 aria-expanded:ring-2 aria-expanded:ring-ring"
                  style={{ backgroundColor: color.hex }}
                />
              }
            />
          }
        />
        <TooltipContent side="top" sideOffset={8}>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent side="bottom" align="start" className="w-56" data-testid="palette-color">
        <div className="flex items-center gap-2">
          <HexField color={color.hex} onCommit={repaint} className="flex-1" data-testid="palette-color-hex" />
          <label className="relative size-control shrink-0 cursor-pointer border border-ink has-focus-visible:ring-3 has-focus-visible:ring-ring/50" style={{ backgroundColor: color.hex }}>
            <input
              type="color"
              aria-label="Pick color"
              data-testid="palette-color-pick"
              value={color.hex}
              onChange={(event) => repaint(event.target.value)}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
        </div>
        <Input
          key={color.name}
          defaultValue={color.name}
          aria-label="Color name"
          data-testid="palette-color-name"
          placeholder="Name"
          maxLength={MAX_COLOR_NAME}
          spellCheck={false}
          autoComplete="off"
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          onBlur={(event) => {
            if (event.currentTarget.value !== color.name) { patch(id, renamed(colors, color.key, event.currentTarget.value)); }
            store.seal();
          }}
        />
        <Button
          variant="destructive"
          data-testid="palette-color-remove"
          onClick={() => {
            patch(id, without(colors, color.key));
            store.seal();
          }}
        >
          <Trash data-icon="inline-start" />
          Remove
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function AddColors({ id, colors }: { id: NodeId; colors: PaletteColors }) {
  const { store } = getBoard();
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);

  function add(from: string): boolean {
    if (hexesIn(from).length === 0) { return false; }
    const { colors: next, left } = withPasted(colors, from);
    if (next.length !== colors.length) { patch(id, next); }
    store.seal();
    if (left > 0) { toast.error(`${plural(left, "color")} did not fit: a palette holds ${MAX_PALETTE_COLORS}`); }
    return true;
  }

  return (
    <Input
      value={text}
      aria-label="Add colors"
      aria-invalid={invalid || undefined}
      data-testid="palette-add"
      placeholder="Add #hex or paste a list"
      spellCheck={false}
      autoComplete="off"
      className="nodrag shrink-0"
      onChange={(event) => {
        setText(event.target.value);
        setInvalid(false);
      }}
      onPaste={(event) => {
        const pasted = event.clipboardData.getData("text");
        if (!/[\r\n]/.test(pasted) && hexesIn(pasted).length < 2) { return; }
        event.preventDefault();
        setInvalid(!add(pasted));
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || text.trim() === "") { return; }
        if (add(text)) { setText(""); } else { setInvalid(true); }
      }}
    />
  );
}
