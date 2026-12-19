"use client";

import type { NodeProps } from "@xyflow/react";
import { memo } from "react";

import type { SoundFacts } from "@laken/sound/core/stats";
import { Loader, Play, Stop, TriangleAlert } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";
import { MAX_SOUND_TITLE } from "@/lib/agent/config";
import { DEFAULT_SOUND_TITLE, toNodeId } from "@/lib/board/doc";
import { decibels } from "@/lib/board/sound-facts";
import { cn } from "@laken/ui/lib/utils";
import type { SoundFlowNode } from "./flow";
import { NodeFrame } from "./node-frame";
import { Elapsed, RunOutcome } from "./node-status";
import { NodeTitleField } from "./node-title-field";
import { PaintingDots } from "./painting-dots";
import { PortHandles } from "./port-handles";
import { NO_SOUND, soundFace } from "./run-outcome";
import { cardPlayback } from "./sound-playback";
import type { CardPlayback } from "./sound-playback";
import { useSoundPlayer } from "./sound-player";
import { getBoard, useRuns } from "./use-board";

export const soundLength = (seconds: number) => `${Number(seconds.toFixed(2))} s`;

export const soundReadout = ({ seconds, peak, rms }: SoundFacts) => `${Number(seconds.toFixed(3))} s · peak ${decibels(peak)} dBFS · RMS ${decibels(rms)} dBFS`;

export function Waveform({ outline, clips }: { outline: ReadonlyArray<number>; clips: boolean }) {
  return (
    <svg
      className="size-full"
      viewBox={`0 0 ${outline.length} 2`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      aria-hidden
      data-testid="sound-wave"
    >
      <rect x={0} y={0.995} width={outline.length} height={0.01} className="fill-faint" />
      {outline.map((level, i) => (
        <rect
          key={i}
          x={i + 0.15}
          y={1 - level}
          width={0.7}
          height={Math.max(level * 2, 0.02)}
          className={clips && level >= 1 ? "fill-destructive" : "fill-port-sound"}
        />
      ))}
    </svg>
  );
}

const PLAY_LABEL: Record<CardPlayback["status"], string> = { idle: "Play", loading: "Loading", playing: "Stop", failed: "Play" };

function PlayButton({ playback, onToggle }: { playback: CardPlayback; onToggle: () => void }) {
  const Icon = playback.status === "playing" ? Stop : playback.status === "loading" ? Loader : Play;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={PLAY_LABEL[playback.status]}
      title={PLAY_LABEL[playback.status]}
      data-testid="sound-play"
      className="nodrag -ml-1 text-foreground"
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <Icon />
    </Button>
  );
}

/** The sheen and sliding bar a card shows while its run works, as an art card does. */
export function Working() {
  return (
    <>
      <div className="pointer-events-none absolute inset-0 painting-sheen motion-safe:animate-sheen motion-reduce:hidden" />
      <div className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-port-sound/25">
        <div className="absolute inset-y-0 left-[-38%] w-[38%] bg-port-sound motion-safe:animate-slide motion-reduce:hidden" />
      </div>
    </>
  );
}

function Clips() {
  return (
    <span className="inline-flex items-center gap-1 text-destructive" title="Some samples went past full scale and are clamped" data-testid="sound-clips">
      <TriangleAlert />
      Clips
    </span>
  );
}

export const SoundNodeCard = memo(function SoundNodeCard({ id: flowId, data, selected }: NodeProps<SoundFlowNode>) {
  const id = toNodeId(flowId);
  const { sound } = data;
  const { take } = sound;
  const { store } = getBoard();
  const player = useSoundPlayer();
  const playback = cardPlayback(player.state, id, take?.id ?? null);
  const face = soundFace(sound, useRuns().get(id)?.state);
  const working = face.working !== null;

  return (
    <>
      <NodeFrame
        kind="sound"
        title={
          <NodeTitleField
            value={sound.title}
            fallback={DEFAULT_SOUND_TITLE}
            maxLength={MAX_SOUND_TITLE}
            label="Sound name"
            testId="sound-title"
            onTitle={(title) => store.dispatch({ type: "sound/rename", id, title })}
          />
        }
        selected={selected}
        attached={data.attached}
        slots={data.slots}
        data-testid="sound-node"
        data-title={sound.title}
        data-take={take?.id}
        data-playback={playback.status}
        data-working={working || undefined}
        data-selected={selected || undefined}
        footer={
          <>
            <span className="flex min-w-0 items-center gap-1" data-testid="node-status">
              {face.working !== null ? (
                <span className="flex items-center gap-2">
                  <PaintingDots />
                  Working
                </span>
              ) : take !== null ? (
                <>
                  <PlayButton playback={playback} onToggle={() => player.toggle(id, take.id)} />
                  {playback.status === "failed" ? (
                    <span className="truncate text-destructive" title={playback.error} data-testid="sound-failed">{playback.error}</span>
                  ) : (
                    <span title={soundReadout(take.facts)} data-testid="sound-length">{soundLength(take.facts.seconds)}</span>
                  )}
                </>
              ) : face.outcome !== null ? (
                <RunOutcome outcome={face.outcome} />
              ) : (
                <span>Sound</span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {face.working !== null ? <Elapsed since={face.working} /> : take !== null && face.outcome !== null ? <RunOutcome outcome={face.outcome} /> : take?.facts.clips && <Clips />}
            </span>
          </>
        }
      >
        <div className={cn("relative flex min-h-0 flex-1 overflow-hidden bg-well", take === null && "items-center justify-center px-2 text-muted-foreground")}>
          {take !== null ? (
            <div className={cn("flex size-full", working && "opacity-30 saturate-60")}>
              <Waveform outline={take.facts.outline} clips={take.facts.clips} />
            </div>
          ) : (
            !working && <span className="truncate" data-testid="sound-empty">{NO_SOUND}</span>
          )}
          {working && <Working />}
        </div>
      </NodeFrame>
      <PortHandles kind="sound" wired={data.wired} />
    </>
  );
});
