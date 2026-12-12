"use client";

import { ChevronDown, Film, Grid3x3, Highlighter, Minus, Pause, Play, Plus, Scan, SkipBack, SkipForward, StepBack, StepForward } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { Hint } from "@/components/editor/hint";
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
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Toggle } from "@/components/ui/toggle";
import type { PaintStep } from "@/lib/pxl/runtime/protocol";
import { SPEEDS, type Speed } from "./playback";

export type Display = { animate: boolean; grid: boolean; highlight: boolean };

type TransportProps = {
  steps: PaintStep[];
  step: number;
  playing: boolean;
  speed: Speed;
  animated: boolean;
  display: Display;
  zoom: number | null;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onSeek: (step: number) => void;
  onTogglePlay: () => void;
  onSpeedChange: (speed: Speed) => void;
  onDisplayChange: (key: keyof Display) => void;
  onZoom: (direction: 1 | -1) => void;
  onFit: () => void;
};

const speedLabel = (speed: Speed) => (speed === "auto" ? "Auto" : `${speed}/s`);

function IconButton({ label, shortcut, disabled, onClick, children }: { label: string; shortcut?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Hint label={label} shortcut={shortcut} render={<Button variant="ghost" size="icon" aria-label={label} disabled={disabled} onClick={onClick} />}>
      {children}
    </Hint>
  );
}

function DisplayToggle({ label, shortcut, icon: Icon, pressed, disabled, onToggle }: { label: string; shortcut?: string; icon: ComponentType; pressed: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <Hint
      label={label}
      shortcut={shortcut}
      render={
        <Toggle
          aria-label={label}
          pressed={pressed}
          disabled={disabled}
          onPressedChange={onToggle}
          className="w-8 px-0 text-muted-foreground aria-pressed:bg-foreground/[0.08] aria-pressed:text-foreground"
        />
      }
    >
      <Icon />
    </Hint>
  );
}

export function Transport({
  steps,
  step,
  playing,
  speed,
  animated,
  display,
  zoom,
  canZoomIn,
  canZoomOut,
  onSeek,
  onTogglePlay,
  onSpeedChange,
  onDisplayChange,
  onZoom,
  onFit,
}: TransportProps) {
  const last = Math.max(0, steps.length - 1);
  const current = steps[step];
  const noSteps = steps.length <= 1;

  return (
    <div
      data-testid="transport"
      className="absolute bottom-4 left-1/2 flex w-[min(720px,calc(100%-2rem))] -translate-x-1/2 flex-col rounded-xl border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-8px_rgb(0_0_0/0.16)]"
    >
      <div className="flex h-8 min-w-0 items-center gap-2 border-b px-3 text-xs">
        <span className="shrink-0 font-mono text-muted-foreground tabular-nums" data-testid="step-counter">
          {step} / {last}
        </span>
        <span className="min-w-0 truncate font-mono text-foreground" title={current?.label}>
          {current?.label ?? "No painting steps"}
        </span>
        {current?.loc !== undefined && (
          <span className="ml-auto shrink-0 font-mono text-muted-foreground/80">{current.loc}</span>
        )}
      </div>
      <div className="flex items-center gap-0.5 p-1">
        <IconButton label="First step" shortcut="Home" disabled={noSteps || step === 0} onClick={() => onSeek(0)}>
          <SkipBack />
        </IconButton>
        <IconButton label="Previous step" shortcut="←" disabled={noSteps || step === 0} onClick={() => onSeek(step - 1)}>
          <StepBack />
        </IconButton>
        <Hint
          label={playing ? "Pause" : "Play"}
          shortcut="Space"
          render={
            <Button
              size="icon"
              aria-label={playing ? "Pause" : "Play"}
              data-testid="play"
              disabled={noSteps}
              onClick={onTogglePlay}
              className="mx-0.5 rounded-full bg-foreground text-background hover:bg-foreground/85"
            />
          }
        >
          {playing ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
        </Hint>
        <IconButton label="Next step" shortcut="→" disabled={noSteps || step >= last} onClick={() => onSeek(step + 1)}>
          <StepForward />
        </IconButton>
        <IconButton label="Last step" shortcut="End" disabled={noSteps || step >= last} onClick={() => onSeek(last)}>
          <SkipForward />
        </IconButton>

        <Slider
          aria-label="Painting step"
          data-testid="scrubber"
          className="mx-3 min-w-16 flex-1"
          min={0}
          max={Math.max(1, last)}
          step={1}
          value={[step]}
          disabled={noSteps}
          onValueChange={(value) => onSeek(Array.isArray(value) ? value[0] : value)}
        />

        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="sm" className="w-[4.5rem] justify-between px-2 font-normal text-muted-foreground tabular-nums" />}
          >
            {speedLabel(speed)}
            <ChevronDown data-icon="inline-end" className="opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Playback speed</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={String(speed)}
                onValueChange={(value) => {
                  const next = SPEEDS.find((s) => String(s) === value);
                  if (next !== undefined) onSpeedChange(next);
                }}
              >
                {SPEEDS.map((s) => (
                  <DropdownMenuRadioItem key={s} value={String(s)}>
                    {s === "auto" ? "Auto · about 3 s" : `${s} steps a second`}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Separator orientation="vertical" className="mx-1 my-1.5" />
        <DisplayToggle label="Animate" icon={Film} pressed={display.animate} disabled={!animated} onToggle={() => onDisplayChange("animate")} />
        <DisplayToggle label="Pixel grid" shortcut="G" icon={Grid3x3} pressed={display.grid} onToggle={() => onDisplayChange("grid")} />
        <DisplayToggle label="Highlight step" icon={Highlighter} pressed={display.highlight} onToggle={() => onDisplayChange("highlight")} />
        <Separator orientation="vertical" className="mx-1 my-1.5" />

        <IconButton label="Zoom out" shortcut="−" disabled={!canZoomOut} onClick={() => onZoom(-1)}>
          <Minus />
        </IconButton>
        <span className="w-9 text-center text-xs text-muted-foreground tabular-nums" data-testid="zoom">
          {zoom === null ? "–" : `${zoom}×`}
        </span>
        <IconButton label="Zoom in" shortcut="+" disabled={!canZoomIn} onClick={() => onZoom(1)}>
          <Plus />
        </IconButton>
        <IconButton label="Fit to view" shortcut="F" onClick={onFit}>
          <Scan />
        </IconButton>
      </div>
    </div>
  );
}
