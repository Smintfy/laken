"use client";

import { PALETTE } from "@/lib/sprite";

type PalettePanelProps = {
  color: string;
  onColorChange: (color: string) => void;
};

export function PalettePanel({ color, onColorChange }: PalettePanelProps) {
  return (
    <aside className="flex w-64 shrink-0 flex-col gap-5 overflow-y-auto px-4 pt-3 pb-4">
      <section className="flex flex-col gap-3">
        <h2 className="text-[13px] font-semibold">Palette</h2>
        <div className="grid grid-cols-8 gap-1.5">
          {PALETTE.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={swatch}
              aria-pressed={swatch === color}
              onClick={() => onColorChange(swatch)}
              className="aspect-square rounded-[5px] inset-ring-1 inset-ring-black/10 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-95 aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-foreground"
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>
      </section>
      <section className="flex items-center gap-3">
        <span
          className="size-9 shrink-0 rounded-lg inset-ring-1 inset-ring-black/10"
          style={{ backgroundColor: color }}
        />
        <div className="flex flex-col">
          <span className="text-xs text-muted-foreground">Current</span>
          <span className="font-mono text-sm tabular-nums">{color}</span>
        </div>
      </section>
    </aside>
  );
}
