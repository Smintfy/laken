"use client";

import { useMemo } from "react";

import { hexOf, paletteKeys } from "@/lib/studio/replay";
import type { Pic } from "@/lib/studio/replay";
import { cn } from "@/lib/utils";
import type { Vec } from "./viewport";

type PaletteInspectorProps = {
  palette: Record<string, string>;
  pic: Pic | null;
  hover: Vec | null;
};

/** Dark text on light swatches, light text on dark ones. */
function inkFor(hex: string): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const luma = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma > 150 ? "rgb(0 0 0 / 0.7)" : "rgb(255 255 255 / 0.9)";
}

export function PaletteInspector({ palette, pic, hover }: PaletteInspectorProps) {
  const keys = useMemo(() => paletteKeys(palette), [palette]);
  const entries = Object.entries(palette);

  const inside = pic !== null && hover !== null && hover.x < pic.w && hover.y < pic.h;
  const color = inside ? pic.data[hover.y * pic.w + hover.x] : null;
  const key = color === null ? null : color === 0 ? "." : (keys.get(color) ?? "?");

  return (
    <>
      {entries.length > 0 && (
        <div className="grid grid-cols-8 gap-1.5 px-2" data-testid="palette">
          {entries.map(([k, hex]) => (
            <span
              key={k}
              title={`${k}  ${hex}`}
              className={cn(
                "flex aspect-square items-center justify-center rounded-sm border font-mono text-xs",
                key === k && "ring-2 ring-ring",
              )}
              style={{ backgroundColor: hex, color: inkFor(hex) }}
            >
              {k}
            </span>
          ))}
        </div>
      )}
      <div className="flex h-10 items-center gap-2 rounded-lg border px-3 text-sm" data-testid="inspector">
        {inside && color !== null ? (
          <>
            <span className="w-14 font-mono tabular-nums">
              {hover.x}, {hover.y}
            </span>
            <span
              className="size-5 shrink-0 rounded-sm border"
              style={{
                background:
                  color === 0 ? "repeating-conic-gradient(#e4e4e7 0 25%, #ffffff 0 50%) 0 0 / 10px 10px" : hexOf(color),
              }}
            />
            <span className="flex-1 truncate font-mono">{color === 0 ? "transparent" : hexOf(color)}</span>
            <span className="font-mono text-muted-foreground">
              key {key}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">Hover the canvas to inspect a pixel</span>
        )}
      </div>
    </>
  );
}
