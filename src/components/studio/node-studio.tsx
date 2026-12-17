"use client";

import { useMachineReducer } from "glimse/reducer";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useDefaultLayout } from "react-resizable-panels";

import { ArrowLeft, History, PanelRight } from "@/components/icons";
import { Hint } from "@/components/editor/hint";
import { getBoard, useBoardSnapshot, useLeasedStudio, useStudioSnapshot } from "@/components/board/use-board";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { AssetInfo } from "@/lib/engine/runtime/protocol";
import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";
import { groupAssets, neighbor } from "./asset-groups";
import { AssetPanel, Heading } from "./asset-panel";
import { BarSeparator } from "./bar-separator";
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

/** A ghost button that shows a panel: pressed in while the panel is open. */
const PANEL_TOGGLE = "text-muted-foreground aria-pressed:bevel-in aria-pressed:bg-well aria-pressed:text-foreground";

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
  const layout = useDefaultLayout({ id: "laken:open-node", panelIds: [...(historyOpen ? ["history"] : []), "stage", ...(panelOpen ? ["assets"] : [])] });
  const [grid, setGrid] = useState(true);
  const [filter, setFilter] = useState("");
  const [hover, setHover] = useState<Vec | null>(null);
  const [exported, dispatchExport] = useMachineReducer(exportArtMachine, { status: "idle" }, { input: { studio } });
  const notice = exportNotice(exported);

  const assets = useMemo(() => (build?.status === "loaded" ? build.assets : []), [build]);
  const info = assets.find((a) => a.name === selected) ?? null;
  const groups = useMemo(() => groupAssets(assets, filter), [assets, filter]);

  // The composer floats over the bottom of the stage; the art and the code keep clear of it.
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
  const { payload, frames, seek, stepFrame, togglePlay } = playback;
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
    Escape: () => store.unfocus(),
  });

  const exportTarget =
    info?.result.ok === true ? { name: info.name, w: info.result.w, h: info.result.h, animated: info.result.frames > 1 } : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden" data-testid="node-studio">
      <header className="box-content flex h-control-lg shrink-0 items-center gap-1 border-b border-ink bg-card px-2 slab">
        <Button variant="ghost" className="text-muted-foreground" data-testid="back-to-board" onClick={() => store.unfocus()}>
          <ArrowLeft data-icon="inline-start" />
          Board
        </Button>
        <BarSeparator />
        <h2 className="min-w-0 flex-1 truncate px-2" data-testid="node-title" title={node?.data.title}>
          {node?.data.title}
        </h2>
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
            <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex flex-col items-center gap-2">
              {alert}
              {mode === "canvas" && <StageError build={build} info={info} />}
              {notice !== null && <Notice notice={notice} onDismiss={() => dispatchExport({ type: "dismiss" })} />}
            </div>
            <div ref={controls} className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center p-4">
              {dock}
            </div>
          </main>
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
        </ResizablePanel>
        {panelOpen && (
          <>
            <ResizableHandle className="bg-ink" />
            <ResizablePanel id="assets" defaultSize={320} minSize={240} maxSize={560} groupResizeBehavior="preserve-pixel-size">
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
                pic={playback.pic}
                hover={hover}
              />
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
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
  const { payload, pic } = playback;
  const { geo } = stageView;
  const empty = snapshot.build?.status === "loaded" && snapshot.build.assets.length === 0;

  return (
    <>
      <CanvasStage
        pic={pic}
        grid={grid}
        geo={geo}
        stage={stageView.stage}
        label={payload?.name ?? null}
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

/** History, the view, Export, and the assets panel, at the right of the top bar. */
function OpenNodeActions({ historyOpen, onHistoryOpenChange, mode, onModeChange, exportTarget, canExportAll, exporting, onExport, panelOpen, onPanelOpenChange }: OpenNodeActionsProps) {
  return (
    <div className="flex shrink-0 items-center gap-1">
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
      <ToggleGroup
        aria-label="View"
        variant="outline"
        spacing={0}
        className="mx-1"
        value={[mode]}
        onValueChange={(value) => {
          const next = MODES.find((m) => m.value === value[0]);
          if (next) { onModeChange(next.value); }
        }}
      >
        {MODES.map(({ value, label }) => (
          <ToggleGroupItem key={value} value={value} data-testid={`mode-${value}`} className="px-3 not-first:-ml-px aria-pressed:bg-muted">
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ExportMenu target={exportTarget} canExportAll={canExportAll} busy={exporting} onExport={onExport} />
      <Hint
        label={panelOpen ? "Hide assets" : "Show assets"}
        side="bottom"
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle assets"
            aria-pressed={panelOpen}
            className={PANEL_TOGGLE}
            onClick={() => onPanelOpenChange(!panelOpen)}
          />
        }
      >
        <PanelRight />
      </Hint>
    </div>
  );
}
