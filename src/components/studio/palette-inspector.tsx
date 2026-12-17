"use client";

import { useMemo } from "react";

import { hexOf, paletteKeys } from "@/lib/studio/pixels";
import type { Pic } from "@/lib/studio/pixels";
import { cn } from "@/lib/utils";
import type { Vec } from "./viewport";

type PaletteInspectorProps = {
  palette: Record<string, string>;
  pic: Pic | null;
  hover: Vec | null;
};

export function PaletteInspector({ palette, pic, hover }: PaletteInspectorProps) {
  const keys = useMemo(() => paletteKeys(palette), [palette]);
  const entries = Object.entries(palette);

  const inside = pic !== null && hover !== null && hover.x < pic.w && hover.y < pic.h;
  const color = inside ? pic.data[hover.y * pic.w + hover.x] : null;
  const key = color === null ? null : color === 0 ? "." : (keys.get(color) ?? "?");

  return (
    <>
      {entries.length > 0 && (
        <div className="grid grid-cols-9 gap-1" data-testid="palette">
          {entries.map(([k, hex]) => (
            <span
              key={k}
              title={hex}
              className={cn(
                "aspect-square shadow-[inset_0_0_0_1px_var(--border)]",
                key === k && "ring-2 ring-ring",
              )}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
      )}
      <div className="flex h-control-lg items-center gap-2 px-2 inset-ring inset-ring-border" data-testid="inspector">
        {inside && color !== null ? (
          <>
            <span className="w-14 tabular-nums">
              {hover.x}, {hover.y}
            </span>
            <span className={cn("size-6 shrink-0 border", color === 0 && "bg-checker")} style={color === 0 ? undefined : { background: hexOf(color) }} />
            <span className="flex-1 truncate">{color === 0 ? "transparent" : hexOf(color)}</span>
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
