"use client";

import { useEffect, useState } from "react";
import type { EngineClientApi } from "@laken/engine/runtime/client";

import type { SlotArt } from "@/lib/board/slots";
import { cn } from "@laken/ui/lib/utils";
import { pngSize, thumbSize } from "./slot-view";
import { getBoard } from "./use-board";
import { usePreviewRef } from "./use-preview-ref";

const made = new Map<string, Promise<Uint8Array | null>>();
const MADE_KEPT = 48;

function madePng(client: Pick<EngineClientApi, "exportAsset">, source: string, asset: string): Promise<Uint8Array | null> {
  const key = `${asset}\n${source}`;
  const png = made.get(key) ?? client.exportAsset(source, asset, "png", 1).then((file) => file.bytes, () => null);
  made.delete(key);
  made.set(key, png);
  for (const old of made.keys()) {
    if (made.size <= MADE_KEPT) { break; }
    made.delete(old);
  }
  return png;
}

export function SlotThumb({ art, asset }: { art: SlotArt | null; asset: string | null }) {
  const preview = art?.preview?.asset === asset ? art.preview : null;
  const source = preview === null && art !== null ? art.source : null;
  const [loaded, setLoaded] = useState<Uint8Array | null>(null);
  useEffect(() => {
    if (source === null || asset === null) { return; }
    let current = true;
    void madePng(getBoard().client, source, asset).then((png) => {
      if (current) { setLoaded(png); }
    });
    return () => {
      current = false;
    };
  }, [source, asset]);
  const png = preview?.png ?? (source === null ? null : loaded);
  const ref = usePreviewRef(png);
  const art1x = preview ?? (png && pngSize(png));
  const size = art1x && thumbSize(art1x.w, art1x.h);

  return (
    <span className={cn("grid size-8 shrink-0 place-items-center overflow-hidden border", art === null ? "border-dashed border-faint" : "border-ink bg-checker")}>
      {png && size && (
        // oxlint-disable-next-line nextjs/no-img-element
        <img ref={ref} alt="" style={size} className="max-w-none [image-rendering:pixelated]" />
      )}
    </span>
  );
}
