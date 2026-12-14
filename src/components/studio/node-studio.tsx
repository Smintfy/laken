"use client";

import { ArrowLeft, History, PanelRight } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useReducer, useState } from "react";
import type { ReactNode } from "react";

import { Hint } from "@/components/editor/hint";
import { getBoard, useBoardSnapshot, useLeasedStudio, useStudioSnapshot } from "@/components/board/use-board";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { ArtStudio } from "@/lib/studio/art-studio";
import { Replay } from "@/lib/studio/replay";
import { cn } from "@/lib/utils";
import { groupAssets, neighbor } from "./asset-groups";
import { AssetPanel } from "./asset-panel";
import { CanvasStage } from "./canvas-stage";
import type { StageSize } from "./canvas-stage";
import { CodeView } from "./code-view";
import { ExportMenu } from "./export-menu";
import { handlesOwnKeys } from "./handles-own-keys";
import { NodeHistory } from "./node-history";
import { Notice } from "./notice";
import type { NoticeValue } from "./notice";
import { createPlayback, playbackReducer, resolvePlayback, stepsPerSecond } from "./playback";
import { StageEmpty } from "./stage-empty";
import { StageStatus } from "./stage-status";
import { Transport } from "./transport";
import type { Display } from "./transport";
import { useAsset } from "./use-asset";
import { geometry, nextZoom, resolveView, viewReducer } from "./viewport";
import type { Vec } from "./viewport";

type Mode = "canvas" | "code";

const MODES: Array<{ value: Mode; label: string }> = [
  { value: "canvas", label: "Canvas" },
  { value: "code", label: "Code" },
];

type NodeStudioProps = {
  id: NodeId;
  historyOpen: boolean;
  onHistoryOpenChange: (open: boolean) => void;
  /** The composer, placed under the stage. */
  dock: ReactNode;
};

/** One art node, open: its replay stage or code, its history and assets, a composer, and a way back to the board. */
export function NodeStudio({ id, ...rest }: NodeStudioProps) {
  const studio = useLeasedStudio(id);
  return studio === null ? null : <OpenNode id={id} studio={studio} {...rest} />;
}

function OpenNode({ id, studio, historyOpen, onHistoryOpenChange, dock }: NodeStudioProps & { studio: ArtStudio }) {
  const { store } = getBoard();
  const node = useBoardSnapshot().doc.nodes[id];
  const state = useStudioSnapshot(studio);
  const { build, selected, version } = state;
  const source = node?.data.source ?? "";

  const [mode, setMode] = useState<Mode>("canvas");
  const [panelOpen, setPanelOpen] = useState(true);
  const [display, setDisplay] = useState<Display>({ animate: true, grid: true, highlight: true });
  const [filter, setFilter] = useState("");
  const [stage, setStage] = useState<StageSize | null>(null);
  const [hover, setHover] = useState<Vec | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [playback, dispatchPlayback] = useReducer(playbackReducer, state.replay, createPlayback);
  const [viewState, dispatchView] = useReducer(viewReducer, { target: null, zoom: "fit", pan: { x: 0, y: 0 } });

  // Claude repainted the selected asset: replay it from the first step.
  if (playback.cue !== state.replay) { dispatchPlayback({ type: "replay", target: selected, cue: state.replay }); }

  const assets = useMemo(() => (build?.status === "loaded" ? build.assets : []), [build]);
  const info = assets.find((a) => a.name === selected) ?? null;
  const groups = useMemo(() => groupAssets(assets, filter), [assets, filter]);

  const loaded = useAsset(studio, version, selected, true);
  const payload = loaded?.payload ?? null;
  const replay = useMemo(() => (payload ? new Replay(payload) : null), [payload]);
  const last = Math.max(0, (replay?.length ?? 1) - 1);
  const { step, playing, atEnd } = resolvePlayback(playback, selected, last);
  const pic = useMemo(() => replay?.at(step) ?? null, [replay, step]);

  const view = useMemo(() => resolveView(viewState, selected), [viewState, selected]);
  const artWidth = pic?.w ?? 0;
  const artHeight = pic?.h ?? 0;
  const art = useMemo(() => ({ width: artWidth, height: artHeight }), [artWidth, artHeight]);
  const geo = useMemo(() => (stage && art.width > 0 ? geometry(view, stage, art) : null), [view, stage, art]);

  const animated = (payload?.anim.length ?? 0) > 1;
  const frames = useMemo(
    () => (payload && animated && display.animate && atEnd && !playing ? payload.anim : []),
    [payload, animated, display.animate, atEnd, playing],
  );
  const change = display.highlight && !atEnd && payload ? (payload.steps[step] ?? null) : null;

  const stale = loaded !== null && loaded.version !== version;
  const rate = stepsPerSecond(playback.speed, last + 1);
  const advance = useEffectEvent((by: number) => dispatchPlayback({ type: "advance", target: selected, by, last }));
  const ready = replay !== null && !stale;
  useEffect(() => {
    // Until the repainted asset's pixels arrive there are no steps to advance through.
    if (!playing || !ready) { return; }
    let frame = 0;
    let previous = performance.now();
    let owed = 0;
    const tick = (now: number) => {
      owed += ((now - previous) / 1000) * rate;
      previous = now;
      if (owed >= 1) {
        const by = Math.floor(owed);
        owed -= by;
        advance(by);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, ready, rate]);

  function seek(to: number) {
    dispatchPlayback({ type: "seek", target: selected, step: Math.min(Math.max(to, 0), last), last });
  }
  function togglePlay() {
    dispatchPlayback(playing ? { type: "pause" } : { type: "play", target: selected, last });
  }
  function zoom(direction: 1 | -1, anchor?: Vec) {
    if (stage && art.width > 0) { dispatchView({ type: "zoom", target: selected, direction, anchor, stage, art }); }
  }
  function fit() {
    dispatchView({ type: "fit", target: selected });
  }
  function navigate(direction: 1 | -1) {
    const name = neighbor(groups, selected, direction);
    if (name !== null) { studio.select(name); }
  }
  function pan(delta: Vec) {
    if (stage && art.width > 0) { dispatchView({ type: "pan", target: selected, delta, stage, art }); }
  }
  const dismissNotice = useCallback(() => setNotice(null), []);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || handlesOwnKeys(event.target)) { return; }
    const handled = () => event.preventDefault();
    switch (event.key) {
      case " ":
        handled();
        togglePlay();
        return;
      case "ArrowLeft":
        handled();
        seek(step - 1);
        return;
      case "ArrowRight":
        handled();
        seek(step + 1);
        return;
      case "Home":
        handled();
        seek(0);
        return;
      case "End":
        handled();
        seek(last);
        return;
      case "ArrowUp":
      case "ArrowDown":
        handled();
        navigate(event.key === "ArrowDown" ? 1 : -1);
        return;
      case "g":
      case "G":
        setDisplay((d) => ({ ...d, grid: !d.grid }));
        return;
      case "f":
      case "F":
      case "0":
        fit();
        return;
      case "+":
      case "=":
        zoom(1);
        return;
      case "-":
      case "_":
        zoom(-1);
        return;
      case "Escape":
        store.unfocus();
        return;
    }
  });
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    // Space would also click a focused button when released.
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && !handlesOwnKeys(event.target)) { event.preventDefault(); }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, []);

  const exportTarget =
    info?.result.ok === true ? { name: info.name, w: info.result.w, h: info.result.h, animated: info.result.frames > 1 } : null;
  const empty = build?.status === "loaded" && build.assets.length === 0;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden" data-testid="node-studio">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
        <Button variant="ghost" data-testid="back-to-board" onClick={() => store.unfocus()}>
          <ArrowLeft data-icon="inline-start" />
          Board
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="node-title">
          {node?.data.title}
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
              onClick={() => onHistoryOpenChange(!historyOpen)}
            />
          }
        >
          <History />
        </Hint>
        <ToggleGroup
          aria-label="View"
          variant="outline"
          spacing={0}
          value={[mode]}
          onValueChange={(value) => {
            const next = MODES.find((m) => m.value === value[0]);
            if (next) { setMode(next.value); }
          }}
        >
          {MODES.map(({ value, label }) => (
            <ToggleGroupItem key={value} value={value} data-testid={`mode-${value}`}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ExportMenu studio={studio} target={exportTarget} canExportAll={assets.length > 0} onNotice={setNotice} />
        <Hint
          label={panelOpen ? "Hide assets" : "Show assets"}
          side="bottom"
          render={<Button variant="ghost" size="icon" aria-label="Toggle assets" aria-pressed={panelOpen} onClick={() => setPanelOpen((open) => !open)} />}
        >
          <PanelRight />
        </Hint>
      </div>
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {historyOpen && (
          <aside className="flex w-80 shrink-0 flex-col border-r" data-testid="history-panel">
            <h3 className="px-4 pt-3 text-sm font-medium">History</h3>
            <NodeHistory id={id} className="px-4 py-3" />
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 min-w-0 flex-1">
            {mode === "canvas" ? (
              <>
                <CanvasStage
                  pic={pic}
                  frames={frames}
                  change={change}
                  grid={display.grid}
                  geo={geo}
                  stage={stage}
                  label={payload ? { name: payload.name, kind: payload.kind } : null}
                  hover={hover}
                  onStageChange={setStage}
                  onHover={setHover}
                  onPan={pan}
                  onZoom={zoom}
                />
                <StageStatus build={build} info={info} building={state.building} />
                {empty && <StageEmpty />}
                {payload !== null && (
                  <Transport
                    steps={payload.steps}
                    step={step}
                    playing={playing}
                    speed={playback.speed}
                    animated={animated}
                    display={display}
                    zoom={geo?.level ?? null}
                    canZoomIn={geo !== null && nextZoom(geo.level, 1) !== geo.level}
                    canZoomOut={geo !== null && nextZoom(geo.level, -1) !== geo.level}
                    onSeek={seek}
                    onTogglePlay={togglePlay}
                    onSpeedChange={(speed) => dispatchPlayback({ type: "speed", speed })}
                    onDisplayChange={(key) => setDisplay((d) => ({ ...d, [key]: !d[key] }))}
                    onZoom={(direction) => zoom(direction)}
                    onFit={fit}
                  />
                )}
              </>
            ) : (
              <CodeView studio={studio} source={source} build={build} building={state.building} />
            )}
            {notice !== null && <Notice notice={notice} onDismiss={dismissNotice} />}
          </div>
          {/* Muted under the canvas, so the composer sits on the stage. */}
          <div className={cn("flex shrink-0 justify-center p-3", mode === "canvas" ? "bg-muted" : "border-t")}>
            {dock}
          </div>
        </div>
        {panelOpen && (
          <AssetPanel
            studio={studio}
            groups={groups}
            total={assets.length}
            loadFailed={build?.status === "failed"}
            selected={selected}
            version={version}
            filter={filter}
            onFilterChange={setFilter}
            onNavigate={navigate}
            payload={payload}
            step={step}
            onSeek={seek}
            pic={pic}
            hover={hover}
          />
        )}
      </main>
    </div>
  );
}
