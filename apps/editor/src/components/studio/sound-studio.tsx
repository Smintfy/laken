"use client";

import type { ReactNode } from "react";
import { useDefaultLayout } from "react-resizable-panels";

import { ArrowLeft, Download, History, Loader, Play, Stop, TriangleAlert } from "@laken/ui/components/icons";
import { Hint } from "@/components/editor/hint";
import { getBoard, useBoardSnapshot, useRuns } from "@/components/board/use-board";
import { saveWav } from "@/components/board/add-to-assets";
import { Elapsed, RunOutcome } from "@/components/board/node-status";
import { NO_SOUND, soundFace } from "@/components/board/run-outcome";
import { Waveform, Working, soundReadout } from "@/components/board/sound-node";
import { soundLength } from "@/lib/board/sound-facts";
import { cardPlayback } from "@/components/board/sound-playback";
import { useSoundPlayer } from "@/components/board/sound-player";
import { Button } from "@laken/ui/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@laken/ui/components/ui/resizable";
import type { NodeId } from "@/lib/board/doc";
import { cn } from "@laken/ui/lib/utils";
import { Heading } from "./asset-panel";
import { BarSeparator } from "./bar-separator";
import { NodeHistory } from "./node-history";
import { useShortcuts } from "./use-shortcuts";

const PANEL_TOGGLE = "text-muted-foreground aria-pressed:bevel-in aria-pressed:bg-well aria-pressed:text-foreground";

type SoundStudioProps = {
  id: NodeId;
  historyOpen: boolean;
  onHistoryOpenChange: (open: boolean) => void;
  dock: ReactNode;
  alert: ReactNode;
};

/** An open sound: its conversation beside it, its waveform to play, and the composer to prompt from it. */
export function SoundStudio({ id, historyOpen, onHistoryOpenChange, dock, alert }: SoundStudioProps) {
  const { store } = getBoard();
  const node = useBoardSnapshot().doc.nodes[id];
  const run = useRuns().get(id)?.state;
  const player = useSoundPlayer();
  const layout = useDefaultLayout({ id: "laken:open-sound", panelIds: [...(historyOpen ? ["history"] : []), "stage"] });
  const sound = node?.kind === "sound" ? node.data : null;
  const take = sound?.take ?? null;
  const face = sound === null ? null : soundFace(sound, run);
  const working = face?.working ?? null;
  const playback = cardPlayback(player.state, id, take?.id ?? null);
  const toggle = () => { if (take !== null) { player.toggle(id, take.id); } };
  useShortcuts({ " ": toggle, Escape: () => store.unfocus() });
  const PlayIcon = playback.status === "playing" ? Stop : playback.status === "loading" ? Loader : Play;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden" data-testid="sound-studio">
      <header className="box-content flex h-control-lg shrink-0 items-center gap-1 border-b border-ink bg-card px-2 slab">
        <Button variant="ghost" className="text-muted-foreground" data-testid="back-to-board" onClick={() => store.unfocus()}>
          <ArrowLeft data-icon="inline-start" />
          Board
        </Button>
        <BarSeparator />
        <h2 className="min-w-0 flex-1 truncate px-2" data-testid="node-title" title={sound?.title}>
          {sound?.title}
        </h2>
        <Hint
          label={historyOpen ? "Hide history" : "Show history"}
          side="bottom"
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle history"
              aria-pressed={historyOpen}
              data-testid="toggle-history"
              className={PANEL_TOGGLE}
              onClick={() => onHistoryOpenChange(!historyOpen)}
            />
          }
        >
          <History />
        </Hint>
        <Button className="ml-1" data-testid="sound-export" disabled={take === null || sound === null} onClick={() => take && sound && void saveWav(take.id, sound.title)}>
          <Download data-icon="inline-start" />
          Export .wav
        </Button>
      </header>
      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1" {...layout}>
        {historyOpen && (
          <>
            <ResizablePanel id="history" defaultSize={320} minSize={240} maxSize={640} groupResizeBehavior="preserve-pixel-size">
              <aside className="flex size-full flex-col bg-card slab" data-testid="history-panel">
                <div className="px-4 pt-2">
                  <Heading title="History" />
                </div>
                <NodeHistory id={id} className="px-4 py-2" />
              </aside>
            </ResizablePanel>
            <ResizableHandle className="bg-ink" />
          </>
        )}
        <ResizablePanel id="stage" minSize={400} className="flex flex-col">
          <main className="relative min-h-0 flex-1 bg-dot-grid shadow-[inset_2px_2px_0_var(--ground-edge)]">
            <div className="absolute inset-x-4 top-16 flex justify-center">
              <div className="flex w-full max-w-160 flex-col bg-card p-px shadow-island" data-testid="sound-stage">
                <div className={cn("relative flex h-40 overflow-hidden bg-well", take === null && "items-center justify-center text-muted-foreground")}>
                  {take !== null ? (
                    <div className={cn("flex size-full", working !== null && "opacity-30 saturate-60")}>
                      <Waveform outline={take.facts.outline} clips={take.facts.clips} />
                    </div>
                  ) : (
                    working === null && <span data-testid="sound-empty">{NO_SOUND}</span>
                  )}
                  {working !== null && <Working />}
                </div>
                <div className="flex h-control shrink-0 items-center justify-between gap-2 border-t border-ink px-2 text-muted-foreground shadow-[inset_0_1px_0_var(--bevel-hi)]" data-testid="sound-stage-footer">
                  <span className="flex min-w-0 items-center gap-2">
                    {take !== null && (
                      <Button variant="ghost" size="icon-sm" aria-label={playback.status === "playing" ? "Stop" : "Play"} data-testid="sound-play" className="-ml-1 text-foreground" onClick={toggle}>
                        <PlayIcon />
                      </Button>
                    )}
                    {playback.status === "failed" ? (
                      <span className="truncate text-destructive" title={playback.error}>{playback.error}</span>
                    ) : (
                      take !== null && <span title={soundReadout(take.facts)} data-testid="sound-length">{soundLength(take.facts.seconds)}</span>
                    )}
                    {take?.facts.clips && (
                      <span className="inline-flex items-center gap-1 text-destructive" title="Some samples went past full scale and are clamped">
                        <TriangleAlert />
                        Clips
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2" data-testid="node-status">
                    {working !== null ? <Elapsed since={working} /> : face?.outcome && <RunOutcome outcome={face.outcome} />}
                  </span>
                </div>
              </div>
            </div>
            <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex flex-col items-center gap-2">{alert}</div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center p-4">{dock}</div>
          </main>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
