"use client";

import { useMachineReducer } from "glimse/reducer";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { ArrowLeft, History, PanelRight } from "@/components/icons";
import { Hint } from "@/components/editor/hint";
import { getBoard, useBoardSnapshot, useLeasedStudio, useStudioSnapshot } from "@/components/board/use-board";
import { Island, IslandSeparator } from "@/components/island";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { AssetInfo } from "@/lib/engine/runtime/protocol";
import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";
import { groupAssets, neighbor } from "./asset-groups";
import { AssetPanel } from "./asset-panel";
import { CanvasStage } from "./canvas-stage";
import { CodeView } from "./code-view";
import { exportArtMachine, exportNotice } from "./export-art";
import type { ExportJob } from "./export-art";
import { ExportMenu } from "./export-menu";
import type { ExportTarget } from "./export-menu";
import { NodeHistory } from "./node-history";
import { Notice } from "./notice";
import { StageEmpty } from "./stage-empty";
import { StageError, StageStatus } from "./stage-status";
import { Transport } from "./transport";
import { usePlayback } from "./use-playback";
import type { PlaybackControls } from "./use-playback";
import { useShortcuts } from "./use-shortcuts";
import { useStageView } from "./use-stage-view";
import type { StageView } from "./use-stage-view";
import { nextZoom } from "./viewport";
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
  /** The composer, floating over the bottom of the stage. */
  dock: ReactNode;
  /** A problem with the whole board, shown above the stage's own messages. */
  alert: ReactNode;
};

/** One art node, open: its stage or code, its history and assets, a composer, and a way back to the board. */
export function NodeStudio({ id, ...rest }: NodeStudioProps) {
  const studio = useLeasedStudio(id);
  return studio === null ? null : <OpenNode id={id} studio={studio} {...rest} />;
}

function OpenNode({ id, studio, historyOpen, onHistoryOpenChange, dock, alert }: NodeStudioProps & { studio: ArtStudio }) {
  const { store } = getBoard();
  const node = useBoardSnapshot().doc.nodes[id];
  const state = useStudioSnapshot(studio);
  const { build, selected, version } = state;
  const source = node?.kind === "art" ? node.data.source : "";

  const [mode, setMode] = useState<Mode>("canvas");
  const [panelOpen, setPanelOpen] = useState(true);
  const [grid, setGrid] = useState(true);
  const [filter, setFilter] = useState("");
  const [hover, setHover] = useState<Vec | null>(null);
  const [exported, dispatchExport] = useMachineReducer(exportArtMachine, { status: "idle" }, { input: { studio } });
  const notice = exportNotice(exported);

  const assets = useMemo(() => (build?.status === "loaded" ? build.assets : []), [build]);
  const info = assets.find((a) => a.name === selected) ?? null;
  const groups = useMemo(() => groupAssets(assets, filter), [assets, filter]);

  // The transport and the composer float over the bottom of the stage; the art and the code keep clear of them.
  const controls = useRef<HTMLDivElement>(null);
  const [covered, setCovered] = useState(0);
  useLayoutEffect(() => {
    const element = controls.current;
    if (element === null) { return; }
    const observer = new ResizeObserver(() => setCovered(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const playback = usePlayback(studio, state);
  const { payload, frames, seek, stepFrame, togglePlay, inspect } = playback;
  const inspected = mode === "canvas" ? playback.step : null;
  const stageView = useStageView(selected, playback.pic, covered);
  const { zoom, fit, geo } = stageView;

  function navigate(direction: 1 | -1) {
    const name = neighbor(groups, selected, direction);
    if (name !== null) { studio.select(name); }
  }

  const toggleGrid = () => setGrid((on) => !on);
  useShortcuts({
    " ": togglePlay,
    ArrowLeft: () => stepFrame(-1),
    ArrowRight: () => stepFrame(1),
    Home: () => seek(0),
    End: () => seek(frames - 1),
    ArrowUp: () => navigate(-1),
    ArrowDown: () => navigate(1),
    g: toggleGrid,
    G: toggleGrid,
    f: fit,
    F: fit,
    "0": fit,
    "+": () => zoom(1),
    "=": () => zoom(1),
    "-": () => zoom(-1),
    _: () => zoom(-1),
    Escape: () => (inspected !== null ? inspect(null) : store.unfocus()),
  });

  const exportTarget =
    info?.result.ok === true ? { name: info.name, w: info.result.w, h: info.result.h, animated: info.result.frames > 1 } : null;

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden" data-testid="node-studio">
      {historyOpen && (
        <aside className="flex w-80 shrink-0 flex-col border-r bg-popover" data-testid="history-panel">
          <h3 className="px-3.5 pt-3 text-xs font-semibold">History</h3>
          <NodeHistory id={id} className="px-3.5 py-3" />
        </aside>
      )}
      <main className="relative min-w-0 flex-1 bg-dot-grid">
        {mode === "canvas" ? (
          <CanvasMode
            playback={playback}
            stageView={stageView}
            grid={grid}
            hover={hover}
            onHover={setHover}
            snapshot={state}
            info={info}
          />
        ) : (
          <CodeView studio={studio} source={source} build={build} building={state.building} covered={covered} />
        )}
        <Island className="absolute top-4 left-4 max-w-[calc(50%-1.5rem)]">
          <Button variant="ghost" size="sm" data-testid="back-to-board" onClick={() => store.unfocus()}>
            <ArrowLeft data-icon="inline-start" />
            Board
          </Button>
          <IslandSeparator />
          <h2 className="min-w-0 truncate px-1 text-[13px] font-medium" data-testid="node-title" title={node?.data.title}>
            {node?.data.title}
          </h2>
          {build?.status === "loaded" && (
            <span className="shrink-0 pr-2 pl-1 font-mono text-[11px] text-faint tabular-nums">
              {assets.length} asset{assets.length === 1 ? "" : "s"}
            </span>
          )}
        </Island>
        <OpenNodeActions
          historyOpen={historyOpen}
          onHistoryOpenChange={onHistoryOpenChange}
          mode={mode}
          onModeChange={setMode}
          exportTarget={exportTarget}
          canExportAll={assets.length > 0}
          exporting={exported.status === "exporting"}
          onExport={(job) => dispatchExport({ type: "export", job })}
          panelOpen={panelOpen}
          onPanelOpenChange={setPanelOpen}
        />
        <div className="pointer-events-none absolute inset-x-4 top-17 z-10 flex flex-col items-center gap-2">
          {alert}
          {mode === "canvas" && <StageError build={build} info={info} />}
          {inspected !== null && payload !== null && (
            <StepInspect step={inspected} of={payload.steps.length} label={payload.steps[inspected].label} onClose={() => inspect(null)} />
          )}
          {notice !== null && <Notice notice={notice} onDismiss={() => dispatchExport({ type: "dismiss" })} />}
        </div>
        <div ref={controls} className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-4">
          {mode === "canvas" && payload !== null && (
            <Transport
              anim={payload.anim}
              frame={playback.frame}
              playing={playback.playing}
              speed={playback.speed}
              grid={grid}
              zoom={geo?.level ?? null}
              canZoomIn={geo !== null && nextZoom(geo.level, 1) !== geo.level}
              canZoomOut={geo !== null && nextZoom(geo.level, -1) !== geo.level}
              onSeek={seek}
              onStepFrame={stepFrame}
              onTogglePlay={togglePlay}
              onSpeedChange={playback.setSpeed}
              onGridToggle={toggleGrid}
              onZoom={(direction) => zoom(direction)}
              onFit={fit}
            />
          )}
          {dock}
        </div>
      </main>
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
          step={playback.step}
          onInspect={inspect}
          pic={playback.pic}
          hover={hover}
        />
      )}
    </div>
  );
}

type CanvasModeProps = {
  playback: PlaybackControls;
  stageView: StageView;
  grid: boolean;
  hover: Vec | null;
  onHover: (cell: Vec | null) => void;
  snapshot: ArtStudioSnapshot;
  info: AssetInfo | null;
};

/** The selected asset on the stage, with its build status. */
function CanvasMode({ playback, stageView, grid, hover, onHover, snapshot, info }: CanvasModeProps) {
  const { payload, pic, change } = playback;
  const { geo } = stageView;
  const empty = snapshot.build?.status === "loaded" && snapshot.build.assets.length === 0;

  return (
    <>
      <CanvasStage
        pic={pic}
        change={change}
        grid={grid}
        geo={geo}
        stage={stageView.stage}
        label={payload ? { name: payload.name, kind: payload.kind, frames: payload.anim.length } : null}
        hover={hover}
        onStageChange={stageView.setStage}
        onHover={onHover}
        onPan={stageView.pan}
        onZoom={stageView.zoom}
      />
      <StageStatus build={snapshot.build} building={snapshot.building} />
      {empty && <StageEmpty />}
    </>
  );
}

/** The painting step on the stage, picked from the Steps list, and the way back to the finished art. */
function StepInspect({ step, of, label, onClose }: { step: number; of: number; label: string; onClose: () => void }) {
  return (
    <Island data-testid="step-inspect" className="pointer-events-auto max-w-lg gap-2 pl-3">
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        Painting step <span className="font-medium text-foreground">{step}</span> / {of - 1}
      </span>
      <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={label}>
        {label}
      </span>
      <IslandSeparator />
      <Button variant="ghost" size="sm" data-testid="show-finished" onClick={onClose}>
        Show finished
      </Button>
    </Island>
  );
}

type OpenNodeActionsProps = {
  historyOpen: boolean;
  onHistoryOpenChange: (open: boolean) => void;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  exportTarget: ExportTarget | null;
  canExportAll: boolean;
  exporting: boolean;
  onExport: (job: ExportJob) => void;
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
};

/** History, the view, Export, and the assets panel, at the top right of the stage. */
function OpenNodeActions({ historyOpen, onHistoryOpenChange, mode, onModeChange, exportTarget, canExportAll, exporting, onExport, panelOpen, onPanelOpenChange }: OpenNodeActionsProps) {
  return (
    <Island className="absolute top-4 right-4">
      <Hint
        label={historyOpen ? "Hide history" : "Show history"}
        side="bottom"
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Toggle history"
            aria-pressed={historyOpen}
            data-testid="toggle-history"
            className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            onClick={() => onHistoryOpenChange(!historyOpen)}
          />
        }
      >
        <History />
      </Hint>
      <IslandSeparator />
      <ToggleGroup
        aria-label="View"
        variant="outline"
        size="sm"
        spacing={0}
        value={[mode]}
        className="border"
        onValueChange={(value) => {
          const next = MODES.find((m) => m.value === value[0]);
          if (next) { onModeChange(next.value); }
        }}
      >
        {MODES.map(({ value, label }) => (
          <ToggleGroupItem key={value} value={value} data-testid={`mode-${value}`} className="h-[26px] border-0 text-[12.5px] text-muted-foreground aria-pressed:text-foreground">
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <IslandSeparator />
      <ExportMenu target={exportTarget} canExportAll={canExportAll} busy={exporting} onExport={onExport} />
      <Hint
        label={panelOpen ? "Hide assets" : "Show assets"}
        side="bottom"
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Toggle assets"
            aria-pressed={panelOpen}
            className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            onClick={() => onPanelOpenChange(!panelOpen)}
          />
        }
      >
        <PanelRight />
      </Hint>
    </Island>
  );
}
