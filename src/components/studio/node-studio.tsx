"use client";

import { ArrowLeft, History, PanelRight } from "lucide-react";
import { useMachineReducer } from "glimse/reducer";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import { Hint } from "@/components/editor/hint";
import { getBoard, useBoardSnapshot, useLeasedStudio, useStudioSnapshot } from "@/components/board/use-board";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NodeId } from "@/lib/board/doc";
import type { AssetInfo } from "@/lib/engine/runtime/protocol";
import type { ArtStudio, ArtStudioSnapshot } from "@/lib/studio/art-studio";
import { cn } from "@/lib/utils";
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
import { StageStatus } from "./stage-status";
import { Transport } from "./transport";
import type { Display } from "./transport";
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
  const source = node?.kind === "art" ? node.data.source : "";

  const [mode, setMode] = useState<Mode>("canvas");
  const [panelOpen, setPanelOpen] = useState(true);
  const [display, setDisplay] = useState<Display>({ animate: true, grid: true, highlight: true });
  const [filter, setFilter] = useState("");
  const [hover, setHover] = useState<Vec | null>(null);
  const [exported, dispatchExport] = useMachineReducer(exportArtMachine, { status: "idle" }, { input: { studio } });
  const notice = exportNotice(exported);

  const assets = useMemo(() => (build?.status === "loaded" ? build.assets : []), [build]);
  const info = assets.find((a) => a.name === selected) ?? null;
  const groups = useMemo(() => groupAssets(assets, filter), [assets, filter]);

  const playback = usePlayback(studio, state);
  const { step, last, seek, togglePlay } = playback;
  const stageView = useStageView(selected, playback.pic);
  const { zoom, fit } = stageView;

  function navigate(direction: 1 | -1) {
    const name = neighbor(groups, selected, direction);
    if (name !== null) { studio.select(name); }
  }

  const toggleDisplay = (key: keyof Display) => setDisplay((d) => ({ ...d, [key]: !d[key] }));
  useShortcuts({
    " ": togglePlay,
    ArrowLeft: () => seek(step - 1),
    ArrowRight: () => seek(step + 1),
    Home: () => seek(0),
    End: () => seek(last),
    ArrowUp: () => navigate(-1),
    ArrowDown: () => navigate(1),
    g: () => toggleDisplay("grid"),
    G: () => toggleDisplay("grid"),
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
      <OpenNodeHeader
        title={node?.data.title}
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
              <CanvasMode
                playback={playback}
                stageView={stageView}
                display={display}
                onToggleDisplay={toggleDisplay}
                hover={hover}
                onHover={setHover}
                snapshot={state}
                info={info}
              />
            ) : (
              <CodeView studio={studio} source={source} build={build} building={state.building} />
            )}
            {notice !== null && <Notice notice={notice} onDismiss={() => dispatchExport({ type: "dismiss" })} />}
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
            payload={playback.payload}
            step={step}
            onSeek={seek}
            pic={playback.pic}
            hover={hover}
          />
        )}
      </main>
    </div>
  );
}

type CanvasModeProps = {
  playback: PlaybackControls;
  stageView: StageView;
  display: Display;
  onToggleDisplay: (key: keyof Display) => void;
  hover: Vec | null;
  onHover: (cell: Vec | null) => void;
  snapshot: ArtStudioSnapshot;
  info: AssetInfo | null;
};

/** The selected asset painting itself on the stage, with its build status and the replay controls. */
function CanvasMode({ playback, stageView, display, onToggleDisplay, hover, onHover, snapshot, info }: CanvasModeProps) {
  const { payload, pic, step, playing, atEnd } = playback;
  const { geo } = stageView;
  const animated = (payload?.anim.length ?? 0) > 1;
  const frames = useMemo(
    () => (payload && animated && display.animate && atEnd && !playing ? payload.anim : []),
    [payload, animated, display.animate, atEnd, playing],
  );
  const change = display.highlight && !atEnd && payload ? (payload.steps[step] ?? null) : null;
  const empty = snapshot.build?.status === "loaded" && snapshot.build.assets.length === 0;

  return (
    <>
      <CanvasStage
        pic={pic}
        frames={frames}
        change={change}
        grid={display.grid}
        geo={geo}
        stage={stageView.stage}
        label={payload ? { name: payload.name, kind: payload.kind } : null}
        hover={hover}
        onStageChange={stageView.setStage}
        onHover={onHover}
        onPan={stageView.pan}
        onZoom={stageView.zoom}
      />
      <StageStatus build={snapshot.build} info={info} building={snapshot.building} />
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
          onSeek={playback.seek}
          onTogglePlay={playback.togglePlay}
          onSpeedChange={playback.setSpeed}
          onDisplayChange={onToggleDisplay}
          onZoom={(direction) => stageView.zoom(direction)}
          onFit={stageView.fit}
        />
      )}
    </>
  );
}

type OpenNodeHeaderProps = {
  title: string | undefined;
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

function OpenNodeHeader({ title, historyOpen, onHistoryOpenChange, mode, onModeChange, exportTarget, canExportAll, exporting, onExport, panelOpen, onPanelOpenChange }: OpenNodeHeaderProps) {
  const { store } = getBoard();
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
      <Button variant="ghost" data-testid="back-to-board" onClick={() => store.unfocus()}>
        <ArrowLeft data-icon="inline-start" />
        Board
      </Button>
      <h2 className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="node-title">
        {title}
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
          if (next) { onModeChange(next.value); }
        }}
      >
        {MODES.map(({ value, label }) => (
          <ToggleGroupItem key={value} value={value} data-testid={`mode-${value}`}>
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ExportMenu target={exportTarget} canExportAll={canExportAll} busy={exporting} onExport={onExport} />
      <Hint
        label={panelOpen ? "Hide assets" : "Show assets"}
        side="bottom"
        render={<Button variant="ghost" size="icon" aria-label="Toggle assets" aria-pressed={panelOpen} onClick={() => onPanelOpenChange(!panelOpen)} />}
      >
        <PanelRight />
      </Hint>
    </div>
  );
}
