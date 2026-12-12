"use client";

import type { ReactNode } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parseHex, SIZE, type Point } from "@/lib/sprite";
import { canZoom, type Zoom, type ZoomDirection } from "@/lib/view";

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

const ROW_CONTROL_HOVER = "hover:bg-foreground/[0.06]";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="px-1 pb-0.5 text-[13px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-2 rounded-lg bg-muted pr-1.5 pl-3 text-sm">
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
      className="h-7 w-24 border-transparent bg-transparent px-1.5 text-right font-mono text-sm tabular-nums shadow-none hover:bg-foreground/[0.06] focus-visible:bg-background md:text-sm dark:bg-transparent"
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.currentTarget.value = color;
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const hex = parseHex(event.currentTarget.value);
        event.currentTarget.value = hex ?? color;
        if (hex !== null && hex !== color) onCommit(hex);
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
    <aside className="flex w-64 shrink-0 flex-col gap-5 overflow-y-auto border-l p-2">
      <div className="flex self-start rounded-lg bg-muted p-0.5">
        <span className="rounded-md bg-background px-2.5 py-1 text-sm font-medium shadow-[0_1px_2px_rgb(0_0_0/0.06)]">
          Properties
        </span>
      </div>

      <Section title="Canvas">
        <Row label="Size">
          <span className="px-1.5 tabular-nums">
            {SIZE} × {SIZE}
          </span>
        </Row>
        <Row label="Grid">
          <ToggleGroup
            aria-label="Grid"
            size="sm"
            spacing={0.5}
            value={[grid ? "on" : "off"]}
            onValueChange={(value) => {
              if (value.length > 0) onGridChange(value[0] === "on");
            }}
          >
            {(["off", "on"] as const).map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className={`px-2.5 text-[13px] font-normal text-muted-foreground capitalize ${ROW_CONTROL_HOVER} aria-pressed:bg-foreground/[0.08] aria-pressed:text-foreground`}
              >
                {value}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Row>
        <Button variant="outline" className="mt-0.5 h-9 w-full" disabled={!canClear} onClick={onClear}>
          <Trash2 />
          Clear canvas
        </Button>
      </Section>

      <Section title="View">
        <Row label="Zoom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom out"
            className={ROW_CONTROL_HOVER}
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
            className={ROW_CONTROL_HOVER}
            disabled={zoom === null || !canZoom(zoom, 1)}
            onClick={() => onZoom(1)}
          >
            <Plus />
          </Button>
        </Row>
        <Row label="Cursor">
          {cursor === null ? (
            <span className="px-1.5 text-muted-foreground">–</span>
          ) : (
            <span className="px-1.5 font-mono text-[13px] tabular-nums">
              {cursor[0]}, {cursor[1]}
            </span>
          )}
        </Row>
      </Section>

      <Section title="Color">
        <Row label="Hex">
          <HexField color={color} onCommit={onColorChange} />
          <label
            className="relative size-6 shrink-0 cursor-pointer rounded-md inset-ring-1 inset-ring-black/10 transition-shadow hover:inset-ring-black/25 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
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
