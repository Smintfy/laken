"use client";

import { PALETTE } from "@/lib/sprite";

type PalettePanelProps = {
  color: string;
  onColorChange: (color: string) => void;
};

export function PalettePanel({ color, onColorChange }: PalettePanelProps) {
  return (
    <aside className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r border-ink bg-card p-4 slab">
      <section className="flex flex-col gap-3">
        <h2>Palette</h2>
        <div className="grid grid-cols-8 gap-2">
          {PALETTE.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={swatch}
              aria-pressed={swatch === color}
              onClick={() => onColorChange(swatch)}
              className="aspect-square border border-ink outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:ring-2 aria-pressed:ring-ring"
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>
      </section>
      <section className="flex items-center gap-3">
        <span
          className="size-10 shrink-0 border border-ink"
          style={{ backgroundColor: color }}
        />
        <div className="flex flex-col">
          <span className="text-muted-foreground">Current</span>
          <span className="tabular-nums">{color}</span>
        </div>
      </section>
    </aside>
  );
}
