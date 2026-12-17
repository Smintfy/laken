"use client";

import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import type { AssetPayload } from "@laken/engine/runtime/protocol";

import { ChevronDown, FitView, Grid, Minus, Pause, Play, Plus, StepBack, StepForward } from "@laken/ui/components/icons";
import { Hint } from "@/components/editor/hint";
import { Button } from "@laken/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@laken/ui/components/ui/dropdown-menu";
import { Toggle } from "@laken/ui/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@laken/ui/components/ui/tooltip";
import { cn } from "@laken/ui/lib/utils";
import { BarSeparator } from "./bar-separator";
import { SPEEDS } from "./playback";
import type { Speed } from "./playback";

type TransportProps = {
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
    <Hint label={label} shortcut={shortcut} render={<Button variant="ghost" size="icon" aria-label={label} disabled={disabled} className="text-muted-foreground" onClick={onClick} />}>
      {children}
    </Hint>
  );
}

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

  return (
    <div data-testid="transport" className="box-content flex h-control-lg shrink-0 items-center justify-center gap-1 border-t border-ink bg-card px-2 slab">
      {animated && (
        <>
          <IconButton label="Previous frame" shortcut="←" onClick={() => onStepFrame(-1)}>
            <StepBack />
          </IconButton>
          <Hint
            label={playing ? "Pause" : "Play"}
            shortcut="Space"
            render={<Button variant="secondary" size="icon" aria-label={playing ? "Pause" : "Play"} data-testid="play" onClick={onTogglePlay} />}
          >
            {playing ? <Pause /> : <Play />}
          </Hint>
          <IconButton label="Next frame" shortcut="→" onClick={() => onStepFrame(1)}>
            <StepForward />
          </IconButton>

          <BarSeparator />
          <FrameCells frames={frames} frame={frame} onSeek={onSeek} />
          <FrameCounter anim={anim} frame={frame} />

          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" className="text-muted-foreground" />}>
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
          <BarSeparator />
        </>
      )}

      <Hint
        label="Pixel grid"
        shortcut="G"
        render={<Toggle aria-label="Pixel grid" className="px-0 text-muted-foreground aria-pressed:text-foreground" pressed={grid} onPressedChange={onGridToggle} />}
      >
        <Grid />
      </Hint>
      <BarSeparator />

      <IconButton label="Zoom out" shortcut="−" disabled={!canZoomOut} onClick={() => onZoom(-1)}>
        <Minus />
      </IconButton>
      <span className="w-8 text-center text-muted-foreground tabular-nums" data-testid="zoom">
        {zoom === null ? "–" : `${zoom}×`}
      </span>
      <IconButton label="Zoom in" shortcut="+" disabled={!canZoomIn} onClick={() => onZoom(1)}>
        <Plus />
      </IconButton>
      <IconButton label="Fit to view" shortcut="F" onClick={onFit}>
        <FitView />
      </IconButton>
    </div>
  );
}

const seconds = (ms: number) => String(Math.round(ms / 100) / 10);

function FrameCounter({ anim, frame }: { anim: AssetPayload["anim"]; frame: number }) {
  const last = anim.length - 1;
  const loop = anim.reduce((total, f) => total + f.ms, 0);
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className="mx-2 shrink-0 text-right text-muted-foreground tabular-nums" style={{ width: `${String(last).length * 2 + 1}ch` }} />}
        data-testid="frame-counter"
      >
        <span className="text-foreground">{frame}</span>/{last}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={8} data-testid="frame-timing">
        {`${anim[frame].ms}\u00a0ms · ${anim.length}\u00a0frames · ${seconds(loop)}\u00a0s loop`}
      </TooltipContent>
    </Tooltip>
  );
}

const STRIP_WIDTH = 256;
const LABEL_MIN_WIDTH = 16;

function cellWidths(frames: number): Array<number> | null {
  const room = STRIP_WIDTH - (frames + 1);
  if (room < frames * 2) { return null; }
  const base = Math.floor(room / frames);
  const extra = room % frames;
  return Array.from({ length: frames }, (_, i) => base + (i < extra ? 1 : 0));
}

function FrameCells({ frames, frame, onSeek }: { frames: number; frame: number; onSeek: (frame: number) => void }) {
  const widths = cellWidths(frames);
  const last = frames - 1;

  function seekAt(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const at = Math.min(Math.max(Math.floor(((event.clientX - rect.left) / rect.width) * frames), 0), last);
    if (at !== frame) { onSeek(at); }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const to = {
      ArrowLeft: frame - 1,
      ArrowDown: frame - 1,
      ArrowRight: frame + 1,
      ArrowUp: frame + 1,
      PageDown: frame - 10,
      PageUp: frame + 10,
      Home: 0,
      End: last,
    }[event.key];
    if (to === undefined) { return; }
    event.preventDefault();
    onSeek(Math.min(Math.max(to, 0), last));
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Frame"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={frame}
      data-testid="scrubber"
      className="mx-1 grid h-control-sm shrink-0 touch-none bg-ink p-px outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50"
      style={{
        width: STRIP_WIDTH,
        gap: widths === null ? 0 : 1,
        gridTemplateColumns: widths === null ? `repeat(${frames}, 1fr)` : widths.map((w) => `${w}px`).join(" "),
      }}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) { return; }
        event.currentTarget.setPointerCapture(event.pointerId);
        seekAt(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) { seekAt(event); }
      }}
    >
      {Array.from({ length: frames }, (_, i) => {
        const labelled = widths !== null && widths[i] >= LABEL_MIN_WIDTH;
        return (
          <span
            key={i}
            className={cn(
              "flex min-w-0 items-center justify-center overflow-hidden tabular-nums",
              i === frame ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:bg-raised-hover",
              labelled && i !== frame && "shadow-[inset_1px_1px_0_var(--bevel-hi)]",
            )}
          >
            {labelled ? i : null}
          </span>
        );
      })}
    </div>
  );
}
