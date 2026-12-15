"use client";

import { NodeToolbar, Position, useReactFlow } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { Copy, Maximize2, Trash2 } from "lucide-react";
import { memo, useCallback } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { toNodeId } from "@/lib/board/doc";
import type { ArtData } from "@/lib/board/doc";
import { cn } from "@/lib/utils";
import type { ArtFlowNode } from "./flow";
import { PortHandles } from "./port-handles";
import { getBoard, useRuns } from "./use-board";

/** Shows a PNG through an object URL that lives exactly as long as this picture is on screen. */
function usePreviewRef(png: Uint8Array | undefined) {
  return useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !png) { return; }
      const url = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [png],
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Status({ art, painting }: { art: ArtData; painting: boolean }) {
  if (painting) {
    return (
      <span className="flex items-center gap-1.5">
        <Spinner />
        Painting
      </span>
    );
  }
  if (art.built === null) { return "Not built yet"; }
  if (art.built.errors > 0) { return <Badge variant="destructive">{plural(art.built.errors, "error")}</Badge>; }
  return plural(art.built.assets, "asset");
}

export const ArtNodeCard = memo(function ArtNodeCard({ id: flowId, data, selected }: NodeProps<ArtFlowNode>) {
  const id = toNodeId(flowId);
  const { art } = data;
  const painting = useRuns().get(id)?.state.status === "working";
  const png = art.preview?.png;
  const previewRef = usePreviewRef(png);
  const flow = useReactFlow();
  const { store } = getBoard();

  return (
    <>
      <NodeToolbar isVisible={selected} position={Position.Top}>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" data-testid="node-open" onClick={() => store.focus(id)}>
            <Maximize2 data-icon="inline-start" />
            Open
          </Button>
          <Button variant="outline" size="sm" data-testid="node-duplicate" onClick={() => store.duplicate([id])}>
            <Copy data-icon="inline-start" />
            Duplicate
          </Button>
          {/* Takes the Delete key's path: the canvas hears a remove change and asks first. */}
          <Button variant="outline" size="sm" data-testid="node-delete" onClick={() => void flow.deleteElements({ nodes: [{ id }] })}>
            <Trash2 data-icon="inline-start" />
            Delete
          </Button>
        </div>
      </NodeToolbar>
      <Card
        size="sm"
        className={cn("size-full", selected && "ring-2 ring-ring", data.attached && "outline-2 outline-offset-2 outline-ring outline-dashed")}
        data-testid="art-node"
        data-title={art.title}
        data-selected={selected || undefined}
        data-attached={data.attached || undefined}
      >
        <CardContent className="flex min-h-0 flex-1">
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md bg-muted">
            {png && (
              // The source is an object URL set by the ref; next/image has nothing to optimize.
              // oxlint-disable-next-line nextjs/no-img-element
              <img ref={previewRef} alt={art.title} data-testid="node-preview" className="size-full object-contain [image-rendering:pixelated]" />
            )}
          </div>
        </CardContent>
        <CardHeader>
          <CardTitle className="line-clamp-2">{art.title}</CardTitle>
          <CardDescription data-testid="node-status">
            <Status art={art} painting={painting} />
          </CardDescription>
        </CardHeader>
      </Card>
      <PortHandles kind="art" wired={data.wired} />
    </>
  );
});
