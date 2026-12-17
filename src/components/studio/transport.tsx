"use client";

import type { ReactNode } from "react";

import { ChevronDown, FitView, Grid, Minus, Pause, Play, Plus, StepBack, StepForward } from "@/components/icons";
import { Hint } from "@/components/editor/hint";
import { Island, IslandSeparator } from "@/components/island";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Toggle } from "@/components/ui/toggle";
import type { AssetPayload } from "@/lib/engine/runtime/protocol";
import { cn } from "@/lib/utils";
import { SPEEDS } from "./playback";
import type { Speed } from "./playback";

type TransportProps = {
  /** The asset's animation; empty or a single frame for a still. */
  anim: AssetPayload["anim"];
  frame: number;
  playing: boolean;
  speed: Speed;
  grid: boolean;
  zoom: number | null;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onSeek: (frame: number) => void;
  onStepFrame: (by: 1 | -1) => void;
  onTogglePlay: () => void;
  onSpeedChange: (speed: Speed) => void;
  onGridToggle: () => void;
  onZoom: (direction: 1 | -1) => void;
  onFit: () => void;
};

const speedLabel = (speed: Speed) => `${speed}×`;

function IconButton({ label, shortcut, disabled, onClick, children }: { label: string; shortcut?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Hint label={label} shortcut={shortcut} render={<Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} className="text-muted-foreground" onClick={onClick} />}>
      {children}
    </Hint>
  );
}

/** Animation playback for the selected asset, with the view's grid and zoom; a still asset gets only the view controls. */
export function Transport({
  anim,
  frame,
  playing,
  speed,
  grid,
  zoom,
  canZoomIn,
  canZoomOut,
  onSeek,
  onStepFrame,
  onTogglePlay,
  onSpeedChange,
  onGridToggle,
  onZoom,
  onFit,
}: TransportProps) {
  const frames = anim.length;
  const animated = frames > 1;
  const loop = anim.reduce((total, f) => total + f.ms, 0);

  return (
    <Island data-testid="transport" className={cn("pointer-events-auto flex-col items-stretch gap-0 p-0", animated && "w-full max-w-160")}>
      {animated && (
        <div className="flex h-8 min-w-0 items-center gap-3 border-b px-3 font-mono text-[11px] text-muted-foreground">
          <span className="shrink-0 tabular-nums" data-testid="frame-counter">
            <span className="font-medium text-foreground">{frame}</span> / {frames - 1}
          </span>
          <span className="shrink-0 tabular-nums">{anim[frame].ms} ms</span>
          <span className="ml-auto min-w-0 truncate tabular-nums">
            {frames} frames · {loop} ms loop
          </span>
        </div>
      )}
      <div className="flex items-center gap-0.5 p-1">
        {animated && (
          <>
            <IconButton label="Previous frame" shortcut="←" onClick={() => onStepFrame(-1)}>
              <StepBack />
            </IconButton>
            <Hint
              label={playing ? "Pause" : "Play"}
              shortcut="Space"
              render={<Button size="icon-sm" aria-label={playing ? "Pause" : "Play"} data-testid="play" onClick={onTogglePlay} />}
            >
              {playing ? <Pause /> : <Play />}
            </Hint>
            <IconButton label="Next frame" shortcut="→" onClick={() => onStepFrame(1)}>
              <StepForward />
            </IconButton>

            <Slider
              aria-label="Frame"
              data-testid="scrubber"
              className="mx-3 min-w-16 flex-1"
              min={0}
              max={frames - 1}
              step={1}
              value={[frame]}
              onValueChange={(value: number | ReadonlyArray<number>) => onSeek(typeof value === "number" ? value : value[0])}
            />

            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="text-muted-foreground" />}>
                {speedLabel(speed)}
                <ChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top" className="w-36">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Playback speed</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={String(speed)}
                    onValueChange={(value) => {
                      const next = SPEEDS.find((s) => String(s) === value);
                      if (next !== undefined) { onSpeedChange(next); }
                    }}
                  >
                    {SPEEDS.map((s) => (
                      <DropdownMenuRadioItem key={s} value={String(s)} closeOnClick>
                        {speedLabel(s)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <IslandSeparator />
          </>
        )}

        <Hint
          label="Pixel grid"
          shortcut="G"
          render={<Toggle size="sm" aria-label="Pixel grid" className="w-7 px-0 text-muted-foreground aria-pressed:text-foreground" pressed={grid} onPressedChange={onGridToggle} />}
        >
          <Grid />
        </Hint>
        <IslandSeparator />

        <IconButton label="Zoom out" shortcut="−" disabled={!canZoomOut} onClick={() => onZoom(-1)}>
          <Minus />
        </IconButton>
        <span className="w-7 text-center font-mono text-[11px] text-muted-foreground tabular-nums" data-testid="zoom">
          {zoom === null ? "–" : `${zoom}×`}
        </span>
        <IconButton label="Zoom in" shortcut="+" disabled={!canZoomIn} onClick={() => onZoom(1)}>
          <Plus />
        </IconButton>
        <IconButton label="Fit to view" shortcut="F" onClick={onFit}>
          <FitView />
        </IconButton>
      </div>
    </Island>
  );
}
