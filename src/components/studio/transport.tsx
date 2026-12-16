"use client";

import { ChevronDown, Film, Grid3x3, Highlighter, Minus, Pause, Play, Plus, Scan, SkipBack, SkipForward, StepBack, StepForward } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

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
import type { PaintStep } from "@/lib/engine/runtime/protocol";
import { SPEEDS } from "./playback";
import type { Speed } from "./playback";

export type Display = { animate: boolean; grid: boolean; highlight: boolean };

type TransportProps = {
  steps: Array<PaintStep>;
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
    <Hint label={label} shortcut={shortcut} render={<Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} className="text-muted-foreground" onClick={onClick} />}>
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
          size="sm"
          aria-label={label}
          className="w-7 px-0 text-muted-foreground aria-pressed:text-foreground"
          pressed={pressed}
          disabled={disabled}
          onPressedChange={onToggle}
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
    <Island data-testid="transport" className="pointer-events-auto w-full max-w-160 flex-col items-stretch gap-0 p-0">
      <div className="flex h-8 min-w-0 items-center gap-3 border-b px-3 font-mono text-[11px] text-muted-foreground">
        <span className="shrink-0 tabular-nums" data-testid="step-counter">
          <span className="font-medium text-foreground">{step}</span> / {last}
        </span>
        <span className="min-w-0 truncate" title={current?.label}>
          {current?.label ?? "No painting steps"}
        </span>
        {current?.loc !== undefined && (
          <span className="ml-auto shrink-0">{current.loc}</span>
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
              size="icon-sm"
              aria-label={playing ? "Pause" : "Play"}
              data-testid="play"
              disabled={noSteps}
              onClick={onTogglePlay}
            />
          }
        >
          {playing ? <Pause /> : <Play />}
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
          onValueChange={(value: number | ReadonlyArray<number>) => onSeek(typeof value === "number" ? value : value[0])}
        />

        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="sm" className="text-muted-foreground" />}
          >
            {speedLabel(speed)}
            <ChevronDown data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-44">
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
                  <DropdownMenuRadioItem key={s} value={String(s)}>
                    {s === "auto" ? "Auto · about 3 s" : `${s} steps a second`}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <IslandSeparator />
        <DisplayToggle label="Animate" icon={Film} pressed={display.animate} disabled={!animated} onToggle={() => onDisplayChange("animate")} />
        <DisplayToggle label="Pixel grid" shortcut="G" icon={Grid3x3} pressed={display.grid} onToggle={() => onDisplayChange("grid")} />
        <DisplayToggle label="Highlight step" icon={Highlighter} pressed={display.highlight} onToggle={() => onDisplayChange("highlight")} />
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
          <Scan />
        </IconButton>
      </div>
    </Island>
  );
}
