"use client";

import { useMemo } from "react";

import { hexOf, paletteKeys } from "@/lib/studio/pixels";
import type { Pic } from "@/lib/studio/pixels";
import { cn } from "@/lib/utils";
import { Heading } from "./asset-panel";
import type { Vec } from "./viewport";

type PaletteInspectorProps = {
  palette: Record<string, string>;
  pic: Pic | null;
  hover: Vec | null;
};

/** The Palette heading and swatches. The heading counts the colours, or reads out the pixel under the pointer. */
export function PaletteInspector({ palette, pic, hover }: PaletteInspectorProps) {
  const keys = useMemo(() => paletteKeys(palette), [palette]);
  const entries = Object.entries(palette);

  const inside = pic !== null && hover !== null && hover.x < pic.w && hover.y < pic.h;
  const color = inside ? pic.data[hover.y * pic.w + hover.x] : null;
  const key = color === null ? null : color === 0 ? "." : (keys.get(color) ?? "?");

  const count = entries.length > 0 ? entries.length : undefined;

  return (
    <>
      <Heading title="Palette" aside={inside && color !== null ? <Readout at={hover} color={color} /> : count} />
      {entries.length > 0 && (
        // Each cell's ring lies in the 1px gap beside it, so neighbours share one ink line.
        <div className="ml-px grid grid-cols-[repeat(auto-fill,31px)] gap-px" data-testid="palette">
          {entries.map(([k, hex]) => (
            <span
              key={k}
              title={`${k} · ${hex}`}
              className={cn(
                "aspect-square shadow-[0_0_0_1px_var(--ink)]",
                key === k && "relative z-10 ring-2 ring-ring",
              )}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** The pixel at `at`: where it is, a swatch, and its hex. Colour 0 is transparent. */
function Readout({ at, color }: { at: Vec; color: number }) {
  const hex = color === 0 ? null : hexOf(color);
  return (
    <span className="flex items-center gap-2 text-muted-foreground" data-testid="inspector">
      {at.x}, {at.y}
      <span className={cn("size-4 shrink-0 border border-ink", hex === null && "bg-checker")} style={hex === null ? undefined : { background: hex }} />
      <span className="text-foreground">{hex ?? "transparent"}</span>
    </span>
  );
}
