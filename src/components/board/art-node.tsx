"use client";

import type { NodeProps } from "@xyflow/react";
import { memo, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toNodeId } from "@/lib/board/doc";
import type { ArtCard } from "@/lib/board/delta";
import type { ArtPreview } from "@/lib/board/doc";
import { artStatus } from "@/lib/board/status";
import type { ArtStatus } from "@/lib/board/status";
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
    <span className="text-faint tabular-nums" data-testid="node-elapsed">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

/** How a run ended, with what happened on hover. A failure stands out; the rest stay quiet. */
function Outcome({ label, detail, failed = false }: { label: string; detail: string; failed?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger render={failed ? <Badge variant="destructive" /> : <span />} data-testid="node-outcome">
        {label}
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64 [overflow-wrap:anywhere]" data-testid="node-outcome-detail">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}

function Status({ art, status }: { art: ArtCard; status: ArtStatus }) {
  switch (status.kind) {
    case "working":
      return (
        <span className="flex items-center gap-2">
          <PaintingDots />
          Painting
        </span>
      );
    case "failed":
      return <Outcome label="Failed" detail={status.error} failed />;
    case "stopped":
      return <Outcome label="Stopped" detail={`Stopped before ${status.model} answered.`} />;
    case "interrupted":
      return <Outcome label="Interrupted" detail={`Laken stopped before ${status.model} answered.`} />;
    case "done":
    case "unfinished":
    case "unprompted":
      break;
  }
  if (art.built === null) { return "Not built yet"; }
  if (art.built.errors > 0) { return <Badge variant="destructive">{plural(art.built.errors, "error")}</Badge>; }
  return plural(art.built.assets, "asset");
}

function Preview({ art, painting }: { art: ArtCard; painting: boolean }) {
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
  const status = artStatus(art, useRuns().get(id)?.state);
  const painting = status.kind === "working";
  const size = art.preview ? `${art.preview.w}×${art.preview.h}` : null;

  return (
    <>
      <NodeFrame
        kind="art"
        title={<span className="min-w-0 truncate" title={art.title}>{art.title}</span>}
        selected={selected}
        attached={data.attached}
        slots={data.slots}
        component={art.component}
        data-testid="art-node"
        data-title={art.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
        data-component={art.component || undefined}
        tag={painting ? <span className="flex h-control-sm items-center bg-tip px-2 whitespace-nowrap text-tip-foreground shadow-tip" data-testid="node-painting-tag">painting…</span> : undefined}
        footer={
          <>
            <span className="flex min-w-0 items-center" data-testid="node-status">
              <Status art={art} status={status} />
            </span>
            {status.kind === "working" ? <Elapsed since={status.since} /> : <span className="text-faint tabular-nums">{size}</span>}
          </>
        }
      >
        <Preview art={art} painting={painting} />
      </NodeFrame>
      <PortHandles kind="art" wired={data.wired} />
    </>
  );
});
