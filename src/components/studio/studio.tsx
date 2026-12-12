"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from "react";

import { TooltipProvider } from "@/components/ui/tooltip";
import { Replay } from "@/lib/studio/replay";
import { DEFAULT_TITLE } from "@/lib/studio/store";
import { cn } from "@/lib/utils";
import { groupAssets, neighbor } from "./asset-groups";
import { AssetPanel } from "./asset-panel";
import { CanvasStage, type StageSize } from "./canvas-stage";
import { type ChatHandle, ChatPanel } from "./chat-panel";
import { CodeView } from "./code-view";
import type { Example } from "./examples-menu";
import { Notice, type NoticeValue } from "./notice";
import { createPlayback, playbackReducer, resolvePlayback, stepsPerSecond } from "./playback";
import { type Replacement, ReplaceDialog } from "./replace-dialog";
import { StageEmpty } from "./stage-empty";
import { StageStatus } from "./stage-status";
import { type Mode, StudioTopBar } from "./studio-top-bar";
import { type Display, Transport } from "./transport";
import { useAsset, useStudio } from "./use-studio";
import { geometry, nextZoom, resolveView, type Vec, viewReducer } from "./viewport";

function handlesOwnKeys(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select, [role='menu'], [role='slider'], [role='dialog']") !== null)
  );
}

export function Studio() {
  const { store, state } = useStudio();
  const { build, selected, version } = state;

  const [mode, setMode] = useState<Mode>("canvas");
  const [chatOpen, setChatOpen] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [display, setDisplay] = useState<Display>({ animate: true, grid: true, highlight: true });
  const [filter, setFilter] = useState("");
  const [stage, setStage] = useState<StageSize | null>(null);
  const [hover, setHover] = useState<Vec | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [pending, setPending] = useState<Replacement | null>(null);
  const chat = useRef<ChatHandle>(null);
  const [playback, dispatchPlayback] = useReducer(playbackReducer, state.replay, createPlayback);
  const [viewState, dispatchView] = useReducer(viewReducer, { target: null, zoom: "fit", pan: { x: 0, y: 0 } });

  // Claude repainted the selected asset: replay it from the first step.
  if (playback.cue !== state.replay) dispatchPlayback({ type: "replay", target: selected, cue: state.replay });

  const assets = useMemo(() => (build?.status === "loaded" ? build.assets : []), [build]);
  const info = assets.find((a) => a.name === selected) ?? null;
  const groups = useMemo(() => groupAssets(assets, filter), [assets, filter]);

  const loaded = useAsset(selected, true);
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
    if (!playing || !ready) return;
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
    if (stage && art.width > 0) dispatchView({ type: "zoom", target: selected, direction, anchor, stage, art });
  }
  function fit() {
    dispatchView({ type: "fit", target: selected });
  }
  function navigate(direction: 1 | -1) {
    const name = neighbor(groups, selected, direction);
    if (name !== null) store.select(name);
  }
  function replace(replacement: Replacement) {
    setPending(null);
    if (replacement.kind === "example") {
      void store.open({ title: replacement.example.name, source: replacement.example.source });
      return;
    }
    // The chat goes first, so nothing it still has running can write into the blank file.
    chat.current?.reset();
    void store.open({ title: DEFAULT_TITLE, source: "" });
    setMode("canvas");
  }
  /** Ask first when there is art to lose. */
  function request(replacement: Replacement) {
    if (state.source.trim() === "") replace(replacement);
    else setPending(replacement);
  }
  const requestExample = (example: Example) => request({ kind: "example", example });

  function pan(delta: Vec) {
    if (stage && art.width > 0) dispatchView({ type: "pan", target: selected, delta, stage, art });
  }
  const dismissNotice = useCallback(() => setNotice(null), []);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || handlesOwnKeys(event.target)) return;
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
    }
  });
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    // Space would also click a focused button when released.
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && !handlesOwnKeys(event.target)) event.preventDefault();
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
    <TooltipProvider delay={400}>
      <div className="flex h-dvh flex-col overflow-hidden bg-chrome text-foreground">
        <StudioTopBar
          store={store}
          title={state.title}
          mode={mode}
          onModeChange={setMode}
          onOpenExample={requestExample}
          onNew={() => request({ kind: "blank" })}
          exportTarget={exportTarget}
          canExportAll={assets.length > 0}
          onNotice={setNotice}
          chatOpen={chatOpen}
          panelOpen={panelOpen}
          onToggleChat={() => setChatOpen((open) => !open)}
          onTogglePanel={() => setPanelOpen((open) => !open)}
        />
        <div className={cn("flex min-h-0 flex-1 pr-2 pb-2", !chatOpen && "pl-2")}>
          <ChatPanel ref={chat} store={store} open={chatOpen} />
          <main className="flex min-w-0 flex-1 overflow-hidden rounded-xl border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
            <div className="relative min-w-0 flex-1">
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
                  {empty && <StageEmpty onOpen={requestExample} />}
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
                <CodeView store={store} source={state.source} build={build} building={state.building} />
              )}
              {notice !== null && <Notice notice={notice} onDismiss={dismissNotice} />}
            </div>
            {panelOpen && (
              <AssetPanel
                store={store}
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
        <ReplaceDialog pending={pending} onConfirm={replace} onCancel={() => setPending(null)} />
      </div>
    </TooltipProvider>
  );
}
