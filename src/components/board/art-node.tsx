"use client";

import type { NodeProps } from "@xyflow/react";
import { memo, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { toNodeId } from "@/lib/board/doc";
import type { ArtData, ArtPreview } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import { CARD_BODY } from "./flow";
import type { ArtFlowNode } from "./flow";
import { NodeFrame } from "./node-frame";
import { PaintingDots } from "./painting-dots";
import { PortHandles } from "./port-handles";
import { useRuns } from "./use-board";
import { usePreviewRef } from "./use-preview-ref";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The air around a preview: more around art shown enlarged. */
const PAD = { fitted: 8, enlarged: 18 };

/** Art that fits at 1× or more is enlarged by a whole number, so its pixels stay square; larger art is fitted. */
function previewSize({ w, h }: ArtPreview) {
  const room = (pad: number) => Math.min((CARD_BODY.width - 2 * pad) / w, (CARD_BODY.height - 2 * pad) / h);
  const scale = room(PAD.fitted) >= 1 ? Math.max(1, Math.floor(room(PAD.enlarged))) : room(PAD.fitted);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

/** One clock for every painting node: the current second, ticking while any node shows it. */
const second = () => Math.floor(Date.now() / 1000);
let clockNow = second();
let clockTimer: ReturnType<typeof setInterval> | null = null;
const clockListeners = new Set<() => void>();

function tickClock() {
  clockNow = second();
  for (const listener of clockListeners) { listener(); }
}

function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (clockTimer === null) {
    clockTimer = setInterval(tickClock, 1000);
    tickClock();
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== null) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}

const clockSecond = () => clockNow;

/** Minutes and seconds since `since`, ticking. */
function Elapsed({ since }: { since: number }) {
  const now = useSyncExternalStore(subscribeClock, clockSecond, clockSecond);
  const seconds = Math.max(0, now - Math.floor(since / 1000));
  return (
    <span className="font-mono text-[10.5px] text-faint tabular-nums" data-testid="node-elapsed">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

function Status({ art, painting }: { art: ArtData; painting: boolean }) {
  if (painting) {
    return (
      <span className="flex items-center gap-1.5">
        <PaintingDots />
        Painting
      </span>
    );
  }
  if (art.built === null) { return "Not built yet"; }
  if (art.built.errors > 0) { return <Badge variant="destructive">{plural(art.built.errors, "error")}</Badge>; }
  return plural(art.built.assets, "asset");
}

function Preview({ art, painting }: { art: ArtData; painting: boolean }) {
  const { preview } = art;
  const previewRef = usePreviewRef(preview?.png ?? null);
  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-checker">
      {preview && (
        // The source is an object URL set by the ref; next/image has nothing to optimize.
        // oxlint-disable-next-line nextjs/no-img-element
        <img
          ref={previewRef}
          alt={art.title}
          data-testid="node-preview"
          style={previewSize(preview)}
          className={cn("max-w-none [image-rendering:pixelated]", painting && "opacity-30 saturate-60")}
        />
      )}
      {painting && (
        <>
          <div className="pointer-events-none absolute inset-0 painting-sheen motion-safe:animate-sheen motion-reduce:hidden" />
          <div className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-port-art/25">
            <div className="absolute inset-y-0 left-[-38%] w-[38%] bg-port-art motion-safe:animate-slide motion-reduce:hidden" />
          </div>
        </>
      )}
    </div>
  );
}

export const ArtNodeCard = memo(function ArtNodeCard({ id: flowId, data, selected }: NodeProps<ArtFlowNode>) {
  const id = toNodeId(flowId);
  const { art } = data;
  const state = useRuns().get(id)?.state;
  const painting = state?.status === "working";
  const size = art.preview ? `${art.preview.w}×${art.preview.h}` : null;

  return (
    <>
      <NodeFrame
        kind="art"
        title={<span className="min-w-0 truncate" title={art.title}>{art.title}</span>}
        meta={size}
        selected={selected}
        attached={data.attached}
        slots={data.slots}
        painting={painting}
        data-testid="art-node"
        data-title={art.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
        footer={
          <>
            <span className="flex min-w-0 items-center" data-testid="node-status">
              <Status art={art} painting={painting} />
            </span>
            {state?.status === "working" ? <Elapsed since={state.since} /> : <span className="font-mono text-[10.5px] text-faint">{size}</span>}
          </>
        }
      >
        <Preview art={art} painting={painting} />
      </NodeFrame>
      <PortHandles kind="art" wired={data.wired} />
    </>
  );
});
