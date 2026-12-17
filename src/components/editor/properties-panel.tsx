"use client";

import type { ReactNode } from "react";

import { Minus, Plus, Trash } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parseHex, SIZE } from "@/lib/sprite";
import type { Point } from "@/lib/sprite";
import { canZoom } from "@/lib/view";
import type { Zoom, ZoomDirection } from "@/lib/view";

type PropertiesPanelProps = {
  grid: boolean;
  onGridChange: (grid: boolean) => void;
  canClear: boolean;
  onClear: () => void;
  zoom: Zoom | null;
  onZoom: (direction: ZoomDirection) => void;
  cursor: Point | null;
  color: string;
  onColorChange: (color: string) => void;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-2 text-sm">
      <span className="flex-1 text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function HexField({ color, onCommit }: { color: string; onCommit: (color: string) => void }) {
  return (
    <Input
      key={color}
      defaultValue={color}
      aria-label="Hex color"
      spellCheck={false}
      autoComplete="off"
      maxLength={7}
      className="w-24 font-mono"
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.currentTarget.blur(); }
        if (event.key === "Escape") {
          event.currentTarget.value = color;
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const hex = parseHex(event.currentTarget.value);
        event.currentTarget.value = hex ?? color;
        if (hex !== null && hex !== color) { onCommit(hex); }
      }}
    />
  );
}

export function PropertiesPanel({
  grid,
  onGridChange,
  canClear,
  onClear,
  zoom,
  onZoom,
  cursor,
  color,
  onColorChange,
}: PropertiesPanelProps) {
  return (
    <aside className="flex w-64 shrink-0 flex-col gap-6 overflow-y-auto border-l p-4">

      <Section title="Canvas">
        <Row label="Size">
          <span className="tabular-nums">
            {SIZE} × {SIZE}
          </span>
        </Row>
        <Row label="Grid">
          <ToggleGroup
            aria-label="Grid"
            variant="outline"
            size="sm"
            spacing={0}
            value={[grid ? "on" : "off"]}
            onValueChange={(value) => {
              if (value.length > 0) { onGridChange(value[0] === "on"); }
            }}
          >
            {(["off", "on"] as const).map((value) => (
              <ToggleGroupItem key={value} value={value}>
                {value === "on" ? "On" : "Off"}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Row>
        <Button variant="outline" disabled={!canClear} onClick={onClear}>
          <Trash data-icon="inline-start" />
          Clear canvas
        </Button>
      </Section>

      <Section title="View">
        <Row label="Zoom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom out"
            disabled={zoom === null || !canZoom(zoom, -1)}
            onClick={() => onZoom(-1)}
          >
            <Minus />
          </Button>
          <span className="w-12 text-center tabular-nums">{zoom === null ? "–" : `${zoom * 100}%`}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom in"
            disabled={zoom === null || !canZoom(zoom, 1)}
            onClick={() => onZoom(1)}
          >
            <Plus />
          </Button>
        </Row>
        <Row label="Cursor">
          {cursor === null ? (
            <span className="text-muted-foreground">–</span>
          ) : (
            <span className="font-mono tabular-nums">
              {cursor[0]}, {cursor[1]}
            </span>
          )}
        </Row>
      </Section>

      <Section title="Color">
        <Row label="Hex">
          <HexField color={color} onCommit={onColorChange} />
          <label
            className="relative size-8 shrink-0 cursor-pointer rounded-lg border has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            style={{ backgroundColor: color }}
          >
            <input
              type="color"
              aria-label="Pick color"
              value={color}
              onChange={(event) => onColorChange(event.target.value)}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
        </Row>
      </Section>
    </aside>
  );
}
